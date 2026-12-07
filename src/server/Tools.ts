// Tool implementations behind POST /_atelier/api/tool (SPEC §5). M1: guide, overview, view.

import path from "node:path"
import { Context, Effect, FileSystem, Layer, Schema } from "effect"
import type { ToolCall, ToolResult } from "../mcp/protocol.ts"
import { normalizeDesignPath } from "../project/paths.ts"
import { templatesDir } from "../root.ts"
import type { Frame, Project, Reference } from "../shared/contract.ts"
import { Capture } from "./Capture.ts"
import { ProjectState } from "./ProjectState.ts"
import { ServerConfig } from "./ServerConfig.ts"

export class ToolError extends Schema.TaggedError<ToolError>()("ToolError", {
  message: Schema.String,
}) {}

const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return `${s} s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

export const renderOverview = (project: Project, vh: ReadonlySet<string>): string => {
  const lines: Array<string> = [
    `# ${project.name}`,
    "",
    `Project: ${project.root}. Paths are relative to design/.`,
    "",
  ]
  if (project.styles.error)
    lines.push(
      `**Tailwind compile error:** ${project.styles.error}`,
      "The last good CSS is still in use.",
      "",
    )
  lines.push("## Boards")
  if (project.boards.length === 0)
    lines.push("No boards yet. Create design/boards/01-home/<your-agent-label>.html.")
  for (const board of project.boards) {
    lines.push(`- **${board.name}**`)
    for (const f of board.frames) {
      lines.push(
        `  - ${f.path} · agent ${f.agent} · ${f.size.width}x${f.size.height} · "${f.title}" · changed ${ago(f.changedAt)}${vh.has(f.path) ? " · **uses vh?**" : ""}`,
      )
    }
  }
  lines.push("", "## Design system")
  for (const f of project.system)
    lines.push(
      `- ${f.path} · "${f.title}" · changed ${ago(f.changedAt)}${vh.has(f.path) ? " · **uses vh?**" : ""}`,
    )
  if (project.designMd)
    lines.push(`- ${project.designMd.path} · changed ${ago(project.designMd.changedAt)}`)
  lines.push("", "## References")
  if (project.references.length === 0)
    lines.push("None yet. The owner adds them to design/references/.")
  for (const g of project.references) {
    lines.push(`- **${g.name}**`)
    for (const r of g.items) lines.push(`  - ${r.path} · ${r.kind}${r.url ? ` · ${r.url}` : ""}`)
  }
  if (vh.size > 0)
    lines.push(
      "",
      "Frames marked **uses vh?** grew after display: replace vh/dvh/svh heights with pixel minimums like min-h-[900px].",
    )
  return lines.join("\n")
}

const findFrame = (project: Project, p: string): Frame | undefined =>
  [...project.boards.flatMap((b) => b.frames), ...project.system].find((f) => f.path === p)
const findReference = (project: Project, p: string): Reference | undefined =>
  project.designMd?.path === p
    ? project.designMd
    : project.references.flatMap((g) => g.items).find((r) => r.path === p)

export class Tools extends Context.Service<
  Tools,
  { readonly call: (call: ToolCall) => Effect.Effect<ToolResult, ToolError> }
>()("atelier/server/Tools") {
  static readonly layer = Layer.effect(
    Tools,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const state = yield* ProjectState
      const capture = yield* Capture
      const { port } = yield* ServerConfig
      const base = `http://127.0.0.1:${port}`

      const guide = (topic: "start" | "design-system") =>
        fs.readFileString(path.join(templatesDir, "guide", `${topic}.md`)).pipe(
          Effect.map((text) => ({ text })),
          Effect.mapError(
            () =>
              new ToolError({
                message: `The ${topic} guide is missing from the Atelier install (src/templates/guide/${topic}.md). Reinstall Atelier.`,
              }),
          ),
        )

      const overview = Effect.gen(function* () {
        const project = yield* state.current
        const vh = new Set(
          [...(yield* state.frameStates).values()].filter((s) => s.usesVh).map((s) => s.path),
        )
        return { text: renderOverview(project, vh) }
      })

      const view = Effect.fn("Tools.view")(function* (
        input: string,
        selector: string | undefined,
        full: boolean,
      ) {
        const p = normalizeDesignPath(input)
        if (!p)
          return yield* new ToolError({
            message: `"${input}" isn't a path inside design/. Use a path relative to design/, e.g. boards/01-home/opus.html.`,
          })
        const project = yield* state.current
        const frame = findFrame(project, p)
        const shotFor = () => {
          if (frame)
            return {
              url: `${base}/d/${encodeURI(p)}?v=${frame.version}`,
              width: frame.size.width,
              height: frame.size.height,
              what: `${frame.size.width}x${frame.size.height}`,
            }
          const ref = findReference(project, p)
          if (!ref) return undefined
          switch (ref.kind) {
            case "note":
              return {
                url: `${base}/_atelier/md/${encodeURI(p)}`,
                width: 900,
                height: 900,
                what: "note",
              }
            case "image":
              return {
                url: `${base}/d/${encodeURI(p)}`,
                width: 1440,
                height: 900,
                what: "image",
                media: "img" as const,
              }
            case "video":
              return {
                url: `${base}/d/${encodeURI(p)}`,
                width: 1440,
                height: 900,
                what: "video (first frame)",
                media: "video" as const,
              }
            default:
              return {
                error:
                  ref.kind === "link"
                    ? `${p} is a link (${ref.url ?? "no URL"}). Link screenshots arrive with link captures; for now ask the owner or open the URL yourself.`
                    : `${p} is a file Atelier can't render (only frames, system pages, images, video and notes).`,
              }
          }
        }
        const shot = shotFor()
        if (!shot)
          return yield* new ToolError({
            message: `Nothing at ${p}. Paths are relative to design/, e.g. boards/01-home/opus.html. Call overview to list frames and references.`,
          })
        if ("error" in shot) return yield* new ToolError({ message: shot.error ?? "" })
        const media = "media" in shot ? shot.media : undefined
        const png = yield* capture
          .screenshot({
            url: shot.url,
            width: shot.width,
            height: shot.height,
            selector: media ? undefined : selector,
            full: selector ? false : full,
            media,
          })
          .pipe(Effect.mapError((e) => new ToolError({ message: `${p}: ${e.message}` })))
        const vh = (yield* state.frameStates).get(p)?.usesVh
        const notes = [
          `${p} · ${shot.what}${selector ? ` · ${selector}` : full ? " · full page (max 6000 px)" : " · first viewport"}`,
          vh
            ? "Note: this frame grew after display (uses vh?). Replace vh/dvh/svh heights with pixel minimums."
            : undefined,
          project.styles.error
            ? `Note: Tailwind has a compile error, so this shows the last good CSS: ${project.styles.error}`
            : undefined,
        ].filter(Boolean)
        return { text: notes.join("\n"), png: Buffer.from(png).toString("base64") }
      })

      const call = (c: ToolCall): Effect.Effect<ToolResult, ToolError> => {
        switch (c.tool) {
          case "guide":
            return guide(c.topic ?? "start")
          case "overview":
            return overview
          case "view":
            return view(c.path, c.selector, c.full ?? true)
        }
      }
      return Tools.of({ call })
    }),
  )
}
