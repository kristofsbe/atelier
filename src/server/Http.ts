// HTTP (SPEC §4, §8): canvas app, /d/* design files (CSP everywhere, stylesheet injection), markdown pages,
// SSE, frame-state, health and the tool API. One catch-all route so every request passes the same checks.

import path from "node:path"
import { Effect, FileSystem, type Layer, Schema, Semaphore, Stream } from "effect"
import { Sse } from "effect/encoding"
import { HttpRouter, type HttpServerRequest, HttpServerResponse } from "effect/http"
import { ToolRequest } from "../mcp/protocol.ts"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR, isInside, normalizeDesignPath } from "../project/paths.ts"
import { canvasDistDir } from "../root.ts"
import { sensitiveLink } from "../shared/browser.ts"
import {
  CaptureLink,
  DropLink,
  FrameState,
  Inspect,
  LogBatch,
  NewComment,
  OwnerReply,
  type Project,
  RecordingAction,
  Routes,
  SelectionBody,
  StudioAction,
  ThreadStatus,
} from "../shared/contract.ts"
import { ListeningRequest, listenRoute } from "../shared/listen.ts"
import { siteName, websiteAddress } from "../shared/paths.ts"
import { outputs } from "../shared/rounds.ts"
import { Capture, MAX_DROP_BYTES } from "./Capture.ts"
import { Comments } from "./Comments.ts"
import { saveDetail } from "./details.ts"
import { advertise } from "./discovery.ts"
import { collectorOrigin, maxUpload, pairing, readCollection } from "./extension.ts"
import { injectStylesheet } from "./inject.ts"
import { listening, listeningInfo } from "./listening.ts"
import { renderMarkdownPage } from "./markdown.ts"
import { publicSite } from "./navigation.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { ProjectState } from "./ProjectState.ts"
import { ServerConfig } from "./ServerConfig.ts"
import { SessionLog } from "./SessionLog.ts"
import { StudioStore } from "./Studio.ts"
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

// HTTP byte positions are inclusive. Keep large positions exact until the file bounds are known.
const videoRange = (range: string, size: bigint) => {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match || (!match[1] && !match[2]) || !size) return
  const last = size - 1n
  if (!match[1]) {
    const suffix = BigInt(match[2] ?? 0)
    if (suffix === 0n) return
    return { start: suffix >= size ? 0n : size - suffix, end: last }
  }
  const start = BigInt(match[1])
  const end = match[2] ? BigInt(match[2]) : last
  if (start >= size || end < start) return
  return { start, end: end > last ? last : end }
}

const serveVideo = Effect.fn(function* (
  file: string,
  size: bigint,
  range: string | undefined,
  validator: string | undefined,
) {
  const headers = { ...designHeaders, "content-type": mimeOf(file), "accept-ranges": "bytes" }
  // Ignore unsupported units and multipart ranges. A stale If-Range needs the complete file.
  if (!range || !/^bytes=/i.test(range) || range.includes(","))
    return yield* HttpServerResponse.file(file, { headers })
  if (validator !== undefined) {
    const full = yield* HttpServerResponse.file(file, { headers })
    if (validator !== full.headers.etag && validator !== full.headers["last-modified"]) return full
  }
  const bounds = videoRange(range, size)
  if (!bounds)
    return HttpServerResponse.empty({
      status: 416,
      headers: { ...headers, "content-range": `bytes */${size}`, "content-length": "0" },
    })
  const { start, end } = bounds
  return yield* HttpServerResponse.file(file, {
    status: 206,
    offset: start,
    bytesToRead: end - start + 1n,
    headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}` },
  })
})

/** A dropped file's name, made safe: no folders, no leading dots, no control characters. */
export const safeFileName = (raw: string) => {
  const base = raw.split(/[\\/]/).pop() ?? ""
  const clean = base
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what we strip
    .replace(/[\u0000-\u001f:*?"<>|]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120)
  return clean || "dropped"
}

export const parseHttpUrl = (raw: string) => {
  // Legacy HTTP shortcuts remain readable, but cannot be visited.
  if (/^http:\/\//i.test(raw.trim())) return URL.parse(raw) ?? undefined
  const url = websiteAddress(raw)
  return url && publicSite(url) ? url : undefined
}

/** <host>-<slug>.url (SPEC §3 "Dropping references"). */
export const linkFileName = (url: URL) => {
  const host = siteName(url.hostname)
  const slug = url.pathname
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
  return `${host}-${slug || "home"}.url`
}

const textError = (status: number, message: string) =>
  HttpServerResponse.text(message, { status, headers: designHeaders })
const jsonError = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status })

export const HttpLive = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* ProjectRoot
    const state = yield* ProjectState
    const studio = yield* StudioStore
    const capture = yield* Capture
    const scope = yield* Effect.scope
    const grant = pairing()
    const listen = listening()
    let fresh = ""
    let inspecting = false
    const uploads = yield* Semaphore.make(1)
    const tools = yield* Tools
    const comments = yield* Comments
    const log = yield* SessionLog
    const { port, token } = yield* ServerConfig
    const design = yield* fs.realPath(path.join(root, DESIGN_DIR))
    const stopAdvertising = advertise(port, grant.id)
    yield* Effect.addFinalizer(() => Effect.sync(stopAdvertising))

    // Reject private runtime files by requested path and again after resolving aliases.
    const privateFile = (name: string) =>
      /^\.atelier\/(?!styles\.css$|(?:captures|details)\/)/i.test(name)
    const resolveDesignFile = (rel: string) =>
      Effect.gen(function* () {
        const clean = normalizeDesignPath(rel)
        if (!clean || privateFile(clean)) return undefined
        const real = yield* fs.realPath(path.join(design, clean)).pipe(Effect.option)
        if (
          real._tag === "None" ||
          !isInside(design, real.value) ||
          privateFile(path.relative(design, real.value))
        )
          return undefined
        const info = yield* fs.stat(real.value).pipe(Effect.option)
        return info._tag === "Some" && info.value.type === "File"
          ? { file: real.value, size: info.value.size }
          : undefined
      })

    const serveDesign = (rel: string, range: string | undefined, validator: string | undefined) =>
      Effect.gen(function* () {
        const resolved = yield* resolveDesignFile(rel)
        if (!resolved) return textError(404, `Not found in design/: ${rel}`)
        const { file, size } = resolved
        if (mimeOf(file).startsWith("video/"))
          return yield* serveVideo(file, size, range, validator)
        if (file.toLowerCase().endsWith(".html")) {
          const html = yield* fs.readFileString(file)
          const { styles, studio } = yield* state.current
          // New artwork owns its CSS. Legacy boards keep automatic Tailwind injection.
          if (studio?.rounds.some((r) => outputs(r).includes(normalizeDesignPath(rel) ?? "")))
            return HttpServerResponse.text(html, {
              contentType: MIME[".html"],
              headers: designHeaders,
            })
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
        const file = (yield* resolveDesignFile(rel))?.file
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
        if (urlPath === "/") {
          const html = yield* fs.readFileString(file)
          return HttpServerResponse.text(html.replace("__ATELIER_INSTANCE__", grant.id), {
            contentType: MIME[".html"],
            headers: {
              "content-security-policy": "frame-ancestors 'none'",
              "cache-control": "no-store",
            },
          })
        }
        return yield* HttpServerResponse.file(file, {
          contentType: mimeOf(file),
          headers: {
            "content-security-policy": "frame-ancestors 'none'",
            "cache-control": urlPath.startsWith("/assets/")
              ? "public, max-age=31536000, immutable"
              : "no-store",
          },
        })
      })

    const canvasProject = (project: Project): Project => ({
      ...project,
      chromeConnected: grant.connected,
    })
    const encoder = Sse.encoder
    const events = Stream.merge(
      state.changes.pipe(
        Stream.map((project) =>
          encoder.write({
            _tag: "Event",
            event: "project",
            id: grant.id,
            data: JSON.stringify({ type: "project", project: canvasProject(project) }),
          }),
        ),
      ),
      Stream.tick("15 seconds").pipe(Stream.map(() => ": keep-alive\n\n")),
    ).pipe(Stream.encodeText)

    const decodeJson = <A, I>(
      request: HttpServerRequest.HttpServerRequest,
      schema: Schema.Codec<A, I>,
    ) => request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)), Effect.option)

    /** A free name in references/ ("x.png", then "x-2.png", "x-3.png", …). */
    const freeReferencePath = (name: string) =>
      Effect.gen(function* () {
        const ext = path.extname(name)
        const stem = name.slice(0, name.length - ext.length)
        for (let n = 1; ; n++) {
          const candidate = `references/${n === 1 ? name : `${stem}-${n}${ext}`}`
          if (!(yield* fs.exists(path.join(design, candidate)))) return candidate
        }
      })

    const saveReference = (name: string, bytes: Uint8Array, reuseUrl?: string) =>
      uploads.withPermit(
        Effect.gen(function* () {
          if (reuseUrl) {
            const existing = (yield* state.current).references
              .flatMap((g) => g.items)
              .find((r) => r.url === reuseUrl)
            if (existing) return existing.path
          }
          yield* fs.makeDirectory(path.join(design, "references"), { recursive: true })
          if (
            (yield* fs.realPath(path.join(design, "references"))) !==
            path.join(design, "references")
          )
            return yield* Effect.fail(new Error("Cannot upload through a symlink."))
          const rel = yield* freeReferencePath(name)
          yield* writeAtomic(path.join(design, rel), bytes).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          )
          yield* state.refresh
          return rel
        }),
      )

    const commentResult = <E extends { message: string }>(effect: Effect.Effect<unknown, E>) =>
      effect.pipe(
        Effect.tap(() => state.republish),
        Effect.map((thread) => HttpServerResponse.jsonUnsafe(thread)),
        Effect.catch((e) => Effect.succeed(jsonError(422, e.message))),
      )

    const inspect = (input: Inspect) =>
      Effect.gen(function* () {
        const find = (project: Project) =>
          project.references.flatMap((g) => g.items).find((r) => r.path === input.path)
        const ref = find(yield* state.current)
        if (
          !ref?.url ||
          ref.kind !== "link" ||
          ref.capture?.original ||
          !publicSite(new URL(ref.url))
        )
          return jsonError(400, "Choose a saved public HTTPS website.")
        const result = yield* capture.inspect(ref.url, input)
        if (!result) return HttpServerResponse.empty({ status: 204 })
        if (find(yield* state.current)?.url !== ref.url)
          return jsonError(409, "The website reference changed.")
        const { detail } = result
        const entry = {
          path: input.path,
          theme: input.theme,
          url: ref.url,
          created: Date.now(),
          detail,
        }
        const saved = yield* saveDetail(design, entry, result).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
        )
        yield* state.addDetail(saved)
        yield* log.event("capture.detail", { path: input.path, theme: input.theme, detail })
        return HttpServerResponse.jsonUnsafe(detail)
      }).pipe(Effect.catch((e) => Effect.succeed(jsonError(422, e.message))))

    const collect = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.gen(function* () {
        const { origin, authorization } = request.headers
        const action = request.headers["x-atelier-action"]
        const project = (yield* state.current).name
        if (origin !== collectorOrigin || request.headers["x-atelier-instance"] !== grant.id)
          return jsonError(403, "Refresh projects and reconnect.")
        if (action === "discover")
          return HttpServerResponse.jsonUnsafe({
            project,
            connected: grant.authorized(origin, authorization),
          })
        if (action === "connect") {
          const approval = grant.request(authorization)
          return approval
            ? HttpServerResponse.jsonUnsafe({ approval })
            : jsonError(400, "Invalid connection request.")
        }
        if (!grant.authorized(origin, authorization))
          return jsonError(403, "Connect Chrome to this project again.")
        if (action === "status") return HttpServerResponse.jsonUnsafe({ project, fresh })
        if (action === "disconnect") {
          grant.revoke()
          yield* state.republish
          return HttpServerResponse.jsonUnsafe({ ok: true })
        }
        if (action !== "collect") return jsonError(400, "Unknown collection action.")
        const size = Number(request.headers["content-length"])
        if (!Number.isSafeInteger(size) || size < 12 || size > maxUpload)
          return jsonError(413, "Invalid collection size.")
        const bytes = yield* request.arrayBuffer
        const decoded = yield* Effect.try(() => readCollection(Buffer.from(bytes))).pipe(
          Effect.option,
        )
        if (decoded._tag === "None" || !decoded.value)
          return jsonError(400, "Invalid website or capture. Choose a public HTTPS page.")
        if (!grant.authorized(origin, authorization))
          return jsonError(403, "Pairing changed during upload.")
        const { action: kind, url, theme, result } = decoded.value
        if (kind === "validate") return HttpServerResponse.jsonUnsafe({ ok: true })
        const previous = result?.detail.previous
        if (
          previous &&
          !(yield* state.current).references.some((g) =>
            g.items.some((r) =>
              r.recordings?.some((c) => c.detail.tab && c.detail.id === previous),
            ),
          )
        )
          return jsonError(409, "The previous clip is unavailable.")
        const ref = yield* saveReference(
          linkFileName(url),
          new TextEncoder().encode(`${url.href}\n`),
          url.href,
        )
        const stored = (yield* state.current).references
          .flatMap((g) => g.items)
          .find((r) => r.path === ref)
        if (stored?.url !== url.href) return jsonError(409, "The website reference changed.")
        if (
          kind === "capture" &&
          !stored.capture?.original &&
          !(yield* state.captureLink(ref, true))
        )
          return jsonError(400, "Capture unavailable for this reference.")
        if (kind === "fresh" || kind === "fresh-webgl") {
          if (inspecting) return jsonError(409, "Finish the open inspector first.")
          inspecting = true
          fresh = "Recording in a separate Chrome window"
          yield* inspect({
            path: ref,
            theme,
            recordLoad: true,
            graphics: kind === "fresh-webgl",
          }).pipe(
            Effect.tap((response) =>
              Effect.sync(() => {
                fresh =
                  response.status === 200
                    ? "Fresh visit saved"
                    : response.status === 204
                      ? "Fresh visit cancelled"
                      : "Fresh visit failed. Check the URL in Atelier."
              }),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                inspecting = false
              }),
            ),
            Effect.forkIn(scope),
          )
        }
        if (result) {
          const entry = {
            path: ref,
            url: url.href,
            theme,
            detail: result.detail,
            created: Date.now(),
          }
          const saved = yield* saveDetail(design, entry, result).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
          )
          yield* state.addDetail(saved)
        }
        yield* log.event("extension.collect", { kind, path: ref, theme, id: result?.detail.id })
        return HttpServerResponse.jsonUnsafe({ ok: true, id: result?.detail.id })
      }).pipe(
        Effect.catch(() =>
          Effect.succeed(
            jsonError(422, "Could not save to this project. Check its references folder."),
          ),
        ),
      )

    const handle = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.gen(function* () {
        const headers = request.headers as Record<string, string | undefined>
        if (!hostAllowed(headers.host, port))
          return HttpServerResponse.text("Forbidden host", { status: 403 })
        const url = new URL(request.url, `http://127.0.0.1:${port}`)
        const p = url.pathname
        const method = request.method.toUpperCase()

        if ((method === "GET" || method === "HEAD") && p.startsWith(Routes.designPrefix))
          return yield* serveDesign(
            decodeURIComponent(p.slice(Routes.designPrefix.length)),
            method === "GET" ? headers.range : undefined,
            headers["if-range"],
          )
        if (method === "GET" && p.startsWith(Routes.markdownPrefix))
          return yield* serveMarkdown(decodeURIComponent(p.slice(Routes.markdownPrefix.length)))
        if (method === "GET" && p === Routes.project)
          return HttpServerResponse.jsonUnsafe(canvasProject(yield* state.current), {
            headers: { "cache-control": "no-store", "x-atelier-instance": grant.id },
          })
        if (method === "GET" && p === Routes.events) {
          yield* log.event("sse.connect", { userAgent: headers["user-agent"] })
          return HttpServerResponse.stream(events, {
            contentType: "text/event-stream",
            headers: {
              "cache-control": "no-store",
              connection: "keep-alive",
              "x-accel-buffering": "no",
            },
          })
        }
        if (method === "POST" && p === Routes.collect) return yield* collect(request)
        if (method === "GET" && p === listenRoute)
          return HttpServerResponse.jsonUnsafe(listeningInfo(), {
            headers: { "cache-control": "no-store" },
          })
        const json =
          headers["content-type"]?.split(";")[0]?.trim().toLowerCase() === "application/json"
        if (method === "POST" && p.startsWith("/_atelier/api/") && p !== Routes.tool) {
          if (!originAllowed(headers.origin, port)) return jsonError(403, "Origin not allowed")
          if (headers["x-atelier-instance"] !== grant.id)
            return HttpServerResponse.jsonUnsafe(
              { error: "This session ended. Reload Atelier and check the project." },
              { status: 409, headers: { "x-atelier-stale": "1" } },
            )
          if (p !== Routes.dropFile && p !== Routes.pairing && !json)
            return jsonError(415, "Expected application/json.")
        }
        if (method === "POST" && p === Routes.frameState) {
          const body = yield* request.json.pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(FrameState)),
            Effect.option,
          )
          if (body._tag === "None") return jsonError(400, "Expected {path, height, usesVh}")
          yield* state.setFrameState(body.value)
          return HttpServerResponse.empty({ status: 204 })
        }
        if (method === "POST" && p === Routes.pairing) {
          const action = headers["x-atelier-action"]
          if (action === "revoke") {
            grant.revoke()
            yield* state.republish
            return HttpServerResponse.empty({ status: 204 })
          }
          if (action !== "approve" || !grant.approve(headers["x-atelier-approval"]))
            return jsonError(403, "Connection expired. Click Connect again in Chrome.")
          yield* state.republish
          return HttpServerResponse.empty({ status: 204 })
        }
        if (method === "POST" && p === Routes.capture) {
          const body = yield* decodeJson(request, CaptureLink)
          if (
            body._tag === "None" ||
            !(yield* state.captureLink(body.value.path, body.value.refresh))
          )
            return jsonError(400, "Choose a saved public HTTPS website.")
          return HttpServerResponse.empty({ status: 204 })
        }
        if (method === "POST" && p === Routes.inspect) {
          const body = yield* decodeJson(request, Inspect)
          if (body._tag === "None") return jsonError(400, "Expected a website path and theme.")
          if (body.value.graphics && (!body.value.recordLoad || body.value.box))
            return jsonError(400, "WebGL inspection requires a fresh page load.")
          if (inspecting) return jsonError(409, "Finish the open inspector first.")
          inspecting = true
          return yield* inspect(body.value).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                inspecting = false
              }),
            ),
          )
        }
        if (method === "POST" && p === listenRoute) {
          if (headers["x-atelier-confirm"] !== "listen")
            return jsonError(403, "Confirm analysis in Replay.")
          const body = yield* decodeJson(request, ListeningRequest)
          if (body._tag === "None") return jsonError(400, "Invalid listening request.")
          return yield* listen(yield* state.current, body.value).pipe(
            Effect.map((receipt) => HttpServerResponse.jsonUnsafe(receipt)),
            Effect.catch((e) => Effect.succeed(jsonError(422, e.message))),
          )
        }
        if (method === "POST" && p === Routes.recording) {
          const body = yield* decodeJson(request, RecordingAction)
          if (body._tag === "None") return jsonError(400, "Invalid recording change.")
          return yield* state.editDetail(body.value).pipe(
            Effect.map((message) => HttpServerResponse.jsonUnsafe({ message })),
            Effect.catch((e) => Effect.succeed(jsonError(422, e.message))),
          )
        }
        if (method === "POST" && p === Routes.studio) {
          const body = yield* decodeJson(request, StudioAction)
          if (body._tag === "None") return jsonError(400, "Invalid studio action.")
          return yield* commentResult(studio.change(body.value, yield* state.current))
        }
        if (method === "POST" && p === Routes.selection) {
          const body = yield* decodeJson(request, SelectionBody)
          if (body._tag === "None") return jsonError(400, "Expected {selection: Anchor | null}")
          yield* comments.select(body.value.selection)
          return HttpServerResponse.empty({ status: 204 })
        }
        if (method === "POST" && p === Routes.comments) {
          const body = yield* decodeJson(request, NewComment)
          if (body._tag === "None") return jsonError(400, "Expected {anchor, text}")
          return yield* commentResult(comments.create(body.value.anchor, body.value.text, "owner"))
        }
        if (method === "POST" && p === Routes.commentReply) {
          const body = yield* decodeJson(request, OwnerReply)
          if (body._tag === "None") return jsonError(400, "Expected {id, text, resolve?}")
          return yield* commentResult(
            comments.reply(body.value.id, "owner", body.value.text, body.value.resolve),
          )
        }
        if (method === "POST" && p === Routes.commentStatus) {
          const body = yield* decodeJson(request, ThreadStatus)
          if (body._tag === "None") return jsonError(400, "Expected {id, status}")
          return yield* commentResult(comments.setStatus(body.value.id, body.value.status, "owner"))
        }
        if (method === "POST" && p === Routes.dropFile) {
          const name = safeFileName(decodeURIComponent(headers["x-file-name"] ?? ""))
          const length = Number(headers["content-length"] ?? 0)
          if (length > MAX_DROP_BYTES)
            return jsonError(413, `Files over ${MAX_DROP_BYTES / 1e6} MB aren't accepted.`)
          const bytes = new Uint8Array(yield* request.arrayBuffer)
          if (bytes.length > MAX_DROP_BYTES)
            return jsonError(413, `Files over ${MAX_DROP_BYTES / 1e6} MB aren't accepted.`)
          const rel = yield* saveReference(name, bytes)
          yield* log.event("drop.file", { name, path: rel, bytes: bytes.length })
          return HttpServerResponse.jsonUnsafe({ path: rel })
        }
        if (method === "POST" && p === Routes.dropLink) {
          const body = yield* decodeJson(request, DropLink)
          const url = body._tag === "Some" ? parseHttpUrl(body.value.url) : undefined
          if (!url || sensitiveLink(url))
            return jsonError(400, "Enter a public domain or HTTPS address without credentials.")
          const rel = yield* saveReference(
            linkFileName(url),
            new TextEncoder().encode(`${url.href}\n`),
            url.href,
          )
          yield* log.event("drop.link", { url: url.href, path: rel })
          return HttpServerResponse.jsonUnsafe({ path: rel })
        }
        if (method === "POST" && p === Routes.log) {
          const body = yield* decodeJson(request, LogBatch)
          if (body._tag === "None") return jsonError(400, "Expected {events: [{type, at, data?}]}")
          for (const e of body.value.events.slice(0, 1000))
            yield* log.event(`canvas.${e.type}`, e.data ?? {}, "canvas", e.at)
          // A pagehide batch can finish after shutdown starts. Keep Chrome from
          // reusing that connection when a new instance takes the same port.
          return HttpServerResponse.empty({ status: 204, headers: { connection: "close" } })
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
            if (!json) return jsonError(415, "Expected application/json.")
            const body = yield* decodeJson(request, ToolRequest)
            if (body._tag === "None") return jsonError(400, "Unknown tool or invalid parameters.")
            return yield* tools.call(body.value.call, body.value.meta).pipe(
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

    /** Log every request except static canvas assets, the event stream and the log route itself. */
    const logged = (request: HttpServerRequest.HttpServerRequest) =>
      Effect.gen(function* () {
        const started = Date.now()
        const response = yield* handle(request)
        const p = new URL(request.url, `http://127.0.0.1:${port}`).pathname
        if (!p.startsWith("/assets/") && p !== Routes.log && p !== Routes.events) {
          yield* log.event("http", {
            method: request.method,
            url: p,
            status: response.status,
            ms: Date.now() - started,
            from: (request.headers as Record<string, string | undefined>)["user-agent"]?.includes(
              "HeadlessChrome",
            )
              ? "capture"
              : undefined,
          })
        }
        return response
      })

    yield* router.add("*", "/*", logged)
    yield* router.add("*", "/", logged)
  }),
)

export type HttpLiveLayer = Layer.Layer<never>
