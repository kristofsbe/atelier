// HTTP (SPEC §4, §8): canvas app, /d/* design files (CSP everywhere, stylesheet injection), markdown pages,
// SSE, frame-state, health and the tool API. One catch-all route so every request passes the same checks.

import path from "node:path"
import { Effect, FileSystem, type Layer, Schema, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, type HttpServerRequest, HttpServerResponse } from "effect/http"
import { ToolCall } from "../mcp/protocol.ts"
import { DESIGN_DIR, isInside, normalizeDesignPath } from "../project/paths.ts"
import { canvasDistDir } from "../root.ts"
import { FrameState, Routes } from "../shared/contract.ts"
import { injectStylesheet } from "./inject.ts"
import { renderMarkdownPage } from "./markdown.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { ProjectState } from "./ProjectState.ts"
import { ServerConfig } from "./ServerConfig.ts"
import { bearerAllowed, designHeaders, hostAllowed, originAllowed } from "./security.ts"
import { Tools } from "./Tools.ts"

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
}
const mimeOf = (file: string) =>
  MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream"

const textError = (status: number, message: string) =>
  HttpServerResponse.text(message, { status, headers: designHeaders })
const jsonError = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status })

export const HttpLive = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* ProjectRoot
    const state = yield* ProjectState
    const tools = yield* Tools
    const { port, token } = yield* ServerConfig
    const design = yield* fs.realPath(path.join(root, DESIGN_DIR))

    /** Resolve a design-relative path to a real file inside design/ (realpath containment), or undefined. */
    const resolveDesignFile = (rel: string) =>
      Effect.gen(function* () {
        const clean = normalizeDesignPath(rel)
        if (!clean || clean === ".atelier/server.json") return undefined
        const real = yield* fs.realPath(path.join(design, clean)).pipe(Effect.option)
        if (real._tag === "None" || !isInside(design, real.value)) return undefined
        if (real.value === path.join(design, ".atelier", "server.json")) return undefined
        const info = yield* fs.stat(real.value).pipe(Effect.option)
        return info._tag === "Some" && info.value.type === "File" ? real.value : undefined
      })

    const serveDesign = (rel: string) =>
      Effect.gen(function* () {
        const file = yield* resolveDesignFile(rel)
        if (!file) return textError(404, `Not found in design/: ${rel}`)
        if (file.toLowerCase().endsWith(".html")) {
          const html = yield* fs.readFileString(file)
          const { styles } = yield* state.current
          return HttpServerResponse.text(injectStylesheet(html, styles.version), {
            contentType: MIME[".html"],
            headers: designHeaders,
          })
        }
        return yield* HttpServerResponse.file(file, {
          contentType: mimeOf(file),
          headers: designHeaders,
        })
      })

    const serveMarkdown = (rel: string) =>
      Effect.gen(function* () {
        const file = yield* resolveDesignFile(rel)
        const ext = file ? path.extname(file).toLowerCase() : ""
        if (!file || (ext !== ".md" && ext !== ".txt"))
          return textError(404, `No markdown or text note at ${rel}`)
        const source = yield* fs.readFileString(file)
        return HttpServerResponse.text(
          renderMarkdownPage(source, path.basename(file), ext === ".txt"),
          {
            contentType: MIME[".html"],
            headers: designHeaders,
          },
        )
      })

    const serveCanvas = (urlPath: string) =>
      Effect.gen(function* () {
        const rel = urlPath === "/" ? "index.html" : urlPath.slice(1)
        const file = path.resolve(canvasDistDir, rel)
        if (!file.startsWith(canvasDistDir + path.sep) || !(yield* fs.exists(file))) {
          return urlPath === "/"
            ? HttpServerResponse.text(
                "The canvas isn't built. Run `pnpm build` in the Atelier checkout, then reload.",
                { status: 503 },
              )
            : HttpServerResponse.text("Not found", { status: 404 })
        }
        return yield* HttpServerResponse.file(file, {
          contentType: mimeOf(file),
          headers: {
            "cache-control": urlPath.startsWith("/assets/")
              ? "public, max-age=31536000, immutable"
              : "no-store",
          },
        })
      })

    const encoder = Sse.encoder
    const events = Stream.merge(
      state.changes.pipe(
        Stream.map((project) =>
          encoder.write({
            _tag: "Event",
            event: "project",
            id: undefined,
            data: JSON.stringify({ type: "project", project }),
          }),
        ),
      ),
      Stream.tick("15 seconds").pipe(Stream.map(() => ": keep-alive\n\n")),
    ).pipe(Stream.encodeText)

    const handle = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.gen(function* () {
        const headers = request.headers as Record<string, string | undefined>
        if (!hostAllowed(headers.host, port))
          return HttpServerResponse.text("Forbidden host", { status: 403 })
        const url = new URL(request.url, `http://127.0.0.1:${port}`)
        const p = url.pathname
        const method = request.method.toUpperCase()

        if (method === "GET" && p.startsWith(Routes.designPrefix))
          return yield* serveDesign(decodeURIComponent(p.slice(Routes.designPrefix.length)))
        if (method === "GET" && p.startsWith(Routes.markdownPrefix))
          return yield* serveMarkdown(decodeURIComponent(p.slice(Routes.markdownPrefix.length)))
        if (method === "GET" && p === Routes.project)
          return HttpServerResponse.jsonUnsafe(yield* state.current, {
            headers: { "cache-control": "no-store" },
          })
        if (method === "GET" && p === Routes.events) {
          return HttpServerResponse.stream(events, {
            contentType: "text/event-stream",
            headers: {
              "cache-control": "no-store",
              connection: "keep-alive",
              "x-accel-buffering": "no",
            },
          })
        }
        if (method === "POST" && p === Routes.frameState) {
          if (!originAllowed(headers.origin, port)) return jsonError(403, "Origin not allowed")
          const body = yield* request.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(FrameState)),
            Effect.option,
          )
          if (body._tag === "None") return jsonError(400, "Expected {path, height, usesVh}")
          yield* state.setFrameState(body.value)
          return HttpServerResponse.empty({ status: 204 })
        }
        if (p === Routes.health || p === Routes.tool) {
          if (!bearerAllowed(headers.authorization, token))
            return jsonError(401, "Missing or wrong bearer token")
          if (method === "GET" && p === Routes.health) {
            const project = yield* state.current
            return HttpServerResponse.jsonUnsafe({
              ok: true,
              name: project.name,
              root: project.root,
              pid: process.pid,
            })
          }
          if (method === "POST" && p === Routes.tool) {
            const call = yield* request.json.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(ToolCall)),
              Effect.option,
            )
            if (call._tag === "None") return jsonError(400, "Unknown tool or invalid parameters.")
            return yield* tools.call(call.value).pipe(
              Effect.map((result) => HttpServerResponse.jsonUnsafe(result)),
              Effect.catch((e) => Effect.succeed(jsonError(422, e.message))),
            )
          }
        }
        if (method === "GET" && (p === "/" || p.startsWith("/assets/") || p === "/favicon.svg"))
          return yield* serveCanvas(p)
        return HttpServerResponse.text("Not found", { status: 404 })
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Request failed", cause).pipe(
            Effect.as(HttpServerResponse.text("Internal error", { status: 500 })),
          ),
        ),
      )

    yield* router.add("*", "/*", handle)
    yield* router.add("*", "/", handle)
  }),
)

export type HttpLiveLayer = Layer.Layer<never>
