// Tool implementations behind POST /_atelier/api/tool (SPEC §5): guide, overview, view, comments, reply, work, propose.
// Every call is written to the session log with who called, timings, the full text result and the PNG.

import path from "node:path"
import { Context, Effect, FileSystem, Layer, Schema } from "effect"
import type { ToolCall, ToolMeta, ToolResult } from "../mcp/protocol.ts"
import { DESIGN_DIR, normalizeDesignPath } from "../project/paths.ts"
import { templatesDir } from "../root.ts"
import type {
  Anchor,
  Frame,
  LinkFacts,
  Project,
  Reference,
  Theme,
  Thread,
} from "../shared/contract.ts"
import {
  containsRegion,
  type Detail,
  detailAnchor,
  detailPath,
  motionPath,
  PAGE_HEIGHT_LIMIT,
  sheetPath,
  Trace,
  tracePath,
} from "../shared/contract.ts"
import { concise } from "../shared/library.ts"
import { motionSummary } from "../shared/motionStudy.ts"
import { designUrl, markdownUrl } from "../shared/paths.ts"
import { anchorTheme, currentTheme, pinText } from "../shared/rounds.ts"
import { projectSessions } from "../shared/sessions.ts"
import { momentLabel } from "../shared/timeline.ts"
import { Capture } from "./Capture.ts"
import { Comments } from "./Comments.ts"
import { evidence, frameTimes } from "./evidence.ts"
import { describeDetail, history, pageText, renderWork, source } from "./history.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { ProjectState } from "./ProjectState.ts"
import { referenceIndex, referenceSummary } from "./referenceSummary.ts"
import { ServerConfig } from "./ServerConfig.ts"
import { SessionLog } from "./SessionLog.ts"
import { StudioStore } from "./Studio.ts"

export class ToolError extends Schema.TaggedError<ToolError>()("ToolError", {
  message: Schema.String,
}) {}

// Keep timestamps stable across offset pages.
const timestamp = (ms: number) => {
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? String(ms) : date.toISOString()
}

const pct = (n: number) => `${Math.round(n * 100)}%`
const savedDetails = (ref?: Reference) => [...(ref?.details ?? []), ...(ref?.recordings ?? [])]
const describeSaved = (ref: Reference, theme?: Theme) =>
  savedDetails(ref)
    .filter((saved) => !theme || saved.theme === theme)
    .map((saved) => `    ${saved.theme}${describeDetail(detailAnchor(saved))}`)

export const renderFacts = (f: LinkFacts): string =>
  [
    `title "${f.title}", background ${f.background}`,
    `fonts: ${f.fonts.map((x) => `${x.family} ${pct(x.share)} (sizes ${x.sizes.join(", ")}; weights ${x.weights.join(", ")})`).join(" · ") || "none measured"}`,
    `colours: ${f.colors.map((c) => `${c.color} ${pct(c.share)}`).join(", ") || "none measured"}`,
  ].join("\n")

export const renderOverview = (project: Project, vh: ReadonlySet<string>, offset = 0): string => {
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
  lines.push(
    history(project),
    "Use comments with status all for every thread, including resolved notes.",
    "",
  )
  if (project.commentsError) lines.push(project.commentsError)
  const claimants = new Map<string, string>()
  for (const r of project.studio?.rounds ?? [])
    for (const job of r.jobs)
      for (const file of job.outputs) claimants.set(file, job.agent ?? "unclaimed")
  const open = project.comments.filter((t) => t.status === "open").length
  lines.push(`Open comments: ${open}${open > 0 ? " (call comments)" : ""}`, "", "## Boards")
  if (project.boards.length === 0) lines.push("No boards yet. Claim a queued job before designing.")
  for (const board of project.boards) {
    lines.push(`- **${board.name}**`)
    for (const f of board.frames) {
      lines.push(
        `  - ${f.path} · agent ${claimants.get(f.path) ?? f.agent} · ${f.size.width}x${f.size.height} · "${f.title}" · changed ${timestamp(f.changedAt)}${vh.has(f.path) ? " · **uses vh?**" : ""}`,
      )
    }
  }
  lines.push("", "## Design system")
  for (const f of project.system) {
    lines.push(
      `- ${f.path} · ${claimants.has(f.path) ? `agent ${claimants.get(f.path)} · ` : ""}"${f.title}" · changed ${timestamp(f.changedAt)}${vh.has(f.path) ? " · **uses vh?**" : ""}`,
    )
  }
  for (const doc of project.systemDocs) lines.push(`- ${doc.path}`)
  if (project.designMd)
    lines.push(`- ${project.designMd.path} · changed ${timestamp(project.designMd.changedAt)}`)
  lines.push("", "## References")
  if (project.references.length === 0)
    lines.push("None yet. The owner adds them to design/references/.")
  else
    lines.push(
      'Use overview with path for saved details, query "" to browse or detail for a single measurement.',
      ...referenceIndex(project),
    )
  if (vh.size > 0) {
    lines.push(
      "",
      "Frames marked **uses vh?** grew after display: replace vh/dvh/svh heights with pixel minimums like min-h-[900px].",
    )
  }
  return pageText(lines.join("\n"), offset, "overview")
}

const describeAnchor = (a: Anchor, project: Project) =>
  a.kind === "element"
    ? `${a.path} · element ${a.selector}${a.dataName ? ` (data-name "${a.dataName}")` : ""} · box ${Math.round(a.box.x)},${Math.round(a.box.y)} ${Math.round(a.box.width)}×${Math.round(a.box.height)}`
    : `${a.path} · ${anchorTheme(a, project) ?? "whole item"}${a.detail ? describeDetail(a) : a.point ? ` (clicked at ${pinText(a, project)})` : ""}`

export const renderThread = (
  t: Thread,
  project: Project,
  full = false,
  warning?: (anchor: Anchor) => string | undefined,
) => {
  const { anchor, messages } = t
  const lines = [
    `### #${t.number} · id ${t.id} · ${t.status}${t.proposal ? ` · owner approved draft by ${t.proposal.agent}` : ""}`,
  ]
  if (warning?.(anchor)) lines.push(source(anchor, project, warning))
  else if (full || (anchor.kind === "item" && !anchor.detail))
    lines.push(describeAnchor(anchor, project))
  else if (anchor.kind === "item" && anchor.detail) {
    const { box, moment, element } = anchor.detail
    lines.push(
      `${anchor.path} · ${anchorTheme(anchor, project) ?? "item"} · detail at ${box.x},${box.y} ${box.width}×${box.height}${element ? ` · ${element}` : ""}${moment ? ` · ${momentLabel(moment)}` : ""} · ${source(anchor, project)}`,
    )
  } else lines.push(source(anchor, project))
  if (full && anchor.kind === "element")
    lines.push("Element when the comment was made:", "```html", anchor.html, "```")
  if (!full && messages.length > 2)
    lines.push(`${messages.length} messages, showing first and last`)
  for (const m of full ? messages : messages.filter((_, i) => i === 0 || i === messages.length - 1))
    lines.push(
      full
        ? `- **${m.author}** (${timestamp(m.at)}): ${m.text}`
        : `- **${concise(m.author, 50)}** · ${concise(m.text, 240)}`,
    )
  return lines.join("\n")
}

const findFrame = (project: Project, p: string): Frame | undefined =>
  [...project.boards.flatMap((b) => b.frames), ...project.system].find((f) => f.path === p)
const findReference = (project: Project, p: string): Reference | undefined =>
  project.designMd?.path === p
    ? project.designMd
    : (project.systemDocs.find((d) => d.path === p) ??
      project.references.flatMap((g) => g.items).find((r) => r.path === p))

const summarize = (c: ToolCall): Record<string, unknown> =>
  c.tool === "propose"
    ? { path: c.path, detail: c.detail, agent: c.agent, count: c.notes.length }
    : { ...c }

export class Tools extends Context.Service<
  Tools,
  { readonly call: (call: ToolCall, meta?: ToolMeta) => Effect.Effect<ToolResult, ToolError> }
>()("atelier/server/Tools") {
  static readonly layer = Layer.effect(
    Tools,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const state = yield* ProjectState
      const capture = yield* Capture
      const studio = yield* StudioStore
      const comments = yield* Comments
      const log = yield* SessionLog
      const root = yield* ProjectRoot
      const config = yield* ServerConfig
      const { port } = config
      const base = `http://127.0.0.1:${port}`

      const guide = (topic: "start" | "design-system" | "recordings") =>
        fs.readFileString(path.join(templatesDir, "guide", `${topic}.md`)).pipe(
          Effect.map((text): ToolResult => ({ text })),
          Effect.mapError(
            () =>
              new ToolError({
                message: `The ${topic} guide is missing from the Atelier install (src/templates/guide/${topic}.md). Reinstall Atelier.`,
              }),
          ),
        )

      const overview = Effect.fn("Tools.overview")(function* (offset: number) {
        const project = yield* state.current
        const vh = new Set(
          [...(yield* state.frameStates).values()].filter((s) => s.usesVh).map((s) => s.path),
        )
        return { text: renderOverview(project, vh, offset) } satisfies ToolResult
      })

      /** Render a frame/system page/reference to PNG. Shared by view and the comments selection crop. */
      const shoot = Effect.fn("Tools.shoot")(
        function* (
          p: string,
          selector: string | undefined,
          full: boolean,
          theme?: Theme,
          atMs?: number,
          reduced?: boolean,
        ) {
          const project = yield* state.current
          if (theme && !findReference(project, p)?.capture?.dark)
            return yield* new ToolError({
              message: `${p}: theme applies only to website references. Omit theme or check overview.`,
            })
          const frame = findFrame(project, p)
          if (frame) {
            const png = yield* capture.screenshot({
              url: base + designUrl(p, frame.version),
              width: frame.size.width,
              height: frame.size.height,
              selector,
              atMs,
              reduced,
              specimen: frame.board === "system" && p.endsWith("/specimen.html"),
              full: selector ? false : full,
            })
            return {
              png,
              what: `${frame.size.width}x${frame.size.height}${selector ? ` · ${selector}` : full ? " · full page (max 6000 px)" : " · first viewport"}`,
            }
          }
          const ref = findReference(project, p)
          if (!ref) {
            return yield* new ToolError({
              message: `Nothing at ${p}. Paths are relative to design/, e.g. boards/01-home/opus.html. Call overview to list frames and references.`,
            })
          }
          const image = ref.kind === "image" ? ref.path : ref.capture?.original
          if (image) {
            const gif = image.toLowerCase().endsWith(".gif")
            const png = yield* capture.screenshot({
              url: base + designUrl(image, ref.version),
              width: 1440,
              height: 900,
              full: true,
              media: gif ? "gif" : "img",
            })
            return {
              png,
              what: gif
                ? `GIF · up to four frames, left to right then top to bottom. Original: ${image}`
                : `image · ${image}`,
            }
          }
          switch (ref.kind) {
            case "note": {
              const png = yield* capture.screenshot({
                url: base + markdownUrl(p, ref.version),
                width: 900,
                height: 900,
                full: true,
              })
              return { png, what: "note" }
            }
            case "video": {
              const png = yield* capture.screenshot({
                url: base + designUrl(p, ref.version),
                width: 1440,
                height: 900,
                full: true,
                media: "video",
              })
              return { png, what: "video · up to four frames, left to right then top to bottom" }
            }
            case "link": {
              const preference = theme ?? "light"
              const c = preference === "dark" ? ref.capture?.dark : ref.capture
              const name = ref.capture?.dark ? `${ref.url} · ${preference}` : (ref.url ?? "link")
              if (c?.status === "idle")
                return yield* new ToolError({
                  message: "Saved URL without a screenshot. See overview for saved details.",
                })
              if (!c || c.status === "pending") {
                return yield* new ToolError({
                  message: `${p} (${name}) is still being captured. Try again in a few seconds.`,
                })
              }
              if (c.status === "failed" || !c.png) {
                return yield* new ToolError({
                  message: `${p}: the capture of ${name} failed (${c.error ?? "unknown"}). Check overview for other available captures.`,
                })
              }
              const png = yield* fs.readFile(path.join(root, DESIGN_DIR, c.png)).pipe(
                Effect.mapError(
                  () =>
                    new ToolError({
                      message: `${p}: the capture file is missing. Ask the owner to re-add the link.`,
                    }),
                ),
              )
              return {
                png,
                what: `link ${name} (${c.clipped ? `first ${PAGE_HEIGHT_LIMIT} px only` : "saved page screenshot"})${c.facts ? `\nMeasured: ${renderFacts(c.facts)}` : ""}`,
              }
            }
            default:
              return yield* new ToolError({
                message: `${p} is a file Atelier can't render (only frames, system pages, images, video, notes and links).`,
              })
          }
        },
        (e) =>
          e.pipe(
            Effect.mapError((err) =>
              err instanceof ToolError ? err : new ToolError({ message: err.message }),
            ),
          ),
      )

      const detailShot = Effect.fn("Tools.detail")(function* (
        a: Anchor,
        d: Detail,
        motion = !!d.moment,
      ) {
        const p = yield* state.current
        const ref = findReference(p, a.path)
        const theme = anchorTheme(a, p)
        const side = theme === "dark" ? ref?.capture?.dark : ref?.capture
        const rel = motion
          ? d.motion && (d.moment ? motionPath(d) : sheetPath(d))
          : d.source === "still"
            ? detailPath(d)
            : side?.png
        const missing = new ToolError({
          message: "Missing detail or recording. Check comments and the project capture files.",
        })
        if (!rel || !theme) return yield* missing
        const file = path.join(root, DESIGN_DIR, rel)
        if ((yield* fs.realPath(file).pipe(Effect.mapError(() => missing))) !== file)
          return yield* missing
        const png = yield* Effect.gen(function* () {
          if (d.moment && motion && d.motion) {
            const region = d.moment.region
            const box = d.motion.box
            if (region && !containsRegion(box, region)) return yield* missing
            return yield* capture.screenshot({
              url: base + designUrl(rel, 1),
              width: 1440,
              height: 900,
              full: true,
              media: "video",
              times: frameTimes(d),
              crop: region || d.tab ? { region: region ?? box, box, tab: !!d.tab } : undefined,
            })
          }
          const bytes = yield* fs.readFile(file).pipe(Effect.mapError(() => missing))
          return motion || d.source === "still"
            ? bytes
            : yield* capture.crop(bytes, d.box).pipe(Effect.mapError(() => missing))
        })
        let tracking = ""
        if (motion) {
          const trace = path.join(root, DESIGN_DIR, tracePath(d))
          const data = yield* Effect.gen(function* () {
            if ((yield* fs.realPath(trace)) !== trace) return
            return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Trace))(
              yield* fs.readFileString(trace),
            )
          }).pipe(Effect.orElseSucceed(() => undefined))
          tracking = data ? `\n${evidence(data, d)}` : "\nNo tracking data available."
          const moment = d.moment
          const studies = ref?.recordings
            ?.find((c) => c.detail.id === d.id)
            ?.studies?.filter(
              (s) =>
                !moment ||
                ((s.samples[0]?.ms ?? 0) <= (moment.endMs ?? moment.startMs) &&
                  (s.samples.at(-1)?.ms ?? 0) >= moment.startMs),
            )
          if (studies?.length) tracking += `\n${studies.map(motionSummary).join("\n")}`
        }
        if (d.tab && d.motion) {
          const entry = projectSessions(p).get(d.id)
          const first = entry?.take[0]
          const chapter = entry?.session.chapters[entry.part]
          if (entry && first && chapter && entry.take.length > 1) {
            const offset = chapter.start - first.start
            tracking += `\nAutomatic save ${entry.take.indexOf(chapter) + 1}/${entry.take.length} · starts at ${offset} ms on the recording clock. Use local 0–${chapter.duration} ms for this detail’s view and notes.`
          }
          for (const linked of p.references.flatMap((g) =>
            g.items.flatMap((r) => r.recordings ?? []),
          )) {
            if (linked.detail.id === d.previous || linked.detail.previous === d.id)
              tracking += `\n${linked.detail.id === d.previous ? "Previous" : "Next"} clip · view(${JSON.stringify({ path: linked.path, detail: linked.detail.id, motion: true })})`
          }
        }
        return {
          png,
          what: `${theme}${describeDetail(a)}${motion ? (d.moment ? ` · frame times ${frameTimes(d).join(", ")} ms` : " · sampled frames, left to right then top to bottom") : ""}${tracking}`,
        }
      })
      const view = Effect.fn("Tools.view")(function* ({
        path: input,
        selector,
        full = true,
        theme,
        detail,
        motion,
        startMs,
        endMs,
        targetId,
        region,
        atMs,
        reduced,
      }: Extract<ToolCall, { tool: "view" }>) {
        const p = normalizeDesignPath(input)
        if (!p)
          return yield* new ToolError({
            message: `"${input}" isn't a path inside design/. Use a path relative to design/, e.g. boards/01-home/opus.html.`,
          })
        const project = yield* state.current
        if (atMs !== undefined || reduced !== undefined) {
          if (
            !findFrame(project, p) ||
            [theme, detail, motion, startMs, endMs, targetId, region].some((v) => v !== undefined)
          )
            return yield* new ToolError({
              message:
                "Use atMs or reduced only on an HTML frame or specimen. Omit website and recording options.",
            })
          if (reduced && atMs !== undefined)
            return yield* new ToolError({
              message: "Use atMs for a specific time or reduced: true for the settled state.",
            })
        }
        if ((motion || startMs !== undefined) && !detail)
          return yield* new ToolError({
            message: "Pass the detail ID from comments to see recorded motion.",
          })
        const sources =
          detail !== undefined
            ? [
                ...savedDetails(findReference(project, p)).map(detailAnchor),
                ...project.comments.map((t) => t.anchor),
                ...(project.studio?.feedback.map((f) => f.anchor) ?? []),
                ...(project.studio?.rounds.flatMap((r) => [
                  ...r.feedback.map((f) => f.anchor),
                  ...(r.notes ?? []).map((n) => n.anchor),
                ]) ?? []),
                yield* comments.selection,
              ]
            : []
        const anchor = sources.find(
          (a) =>
            a?.path === p &&
            a.kind === "item" &&
            a.detail?.id === detail &&
            (!theme || theme === a.theme),
        )
        if (detail !== undefined && !anchor)
          return yield* new ToolError({
            message:
              "No matching detail on this page. Check comments or overview for its ID and theme.",
          })
        if (
          (startMs === undefined &&
            (endMs !== undefined || targetId !== undefined || region !== undefined)) ||
          (startMs !== undefined &&
            (anchor?.kind !== "item" ||
              !anchor.detail?.motion ||
              (region && !containsRegion(anchor.detail.motion.box, region)) ||
              (endMs ?? startMs) > anchor.detail.motion.ms ||
              (endMs !== undefined && endMs <= startMs)))
        )
          return yield* new ToolError({
            message:
              "Use startMs within the recording and an optional later endMs within its duration. Keep region inside the recorded page rectangle.",
          })
        const ref = findReference(project, p)
        const variant = theme === "dark" ? ref?.capture?.dark : ref?.capture
        if (!detail && ref?.capture?.dark && variant?.status !== "ok") {
          return {
            text: [
              `${p} · ${theme ?? "light"} · No page screenshot (${variant?.status}). Viewing a saved URL never visits the site.`,
              ...describeSaved(ref, theme),
            ].join("\n"),
          } satisfies ToolResult
        }
        const selected =
          anchor?.kind === "item" && anchor.detail
            ? {
                ...anchor,
                detail: {
                  ...anchor.detail,
                  moment: startMs === undefined ? undefined : { startMs, endMs, targetId, region },
                },
              }
            : undefined
        const { png, what } = yield* (
          selected
            ? detailShot(selected, selected.detail, !!motion || startMs !== undefined)
            : shoot(p, selector, full, theme, atMs, reduced)
        ).pipe(
          Effect.mapError(
            (e) =>
              new ToolError({
                message: e.message.startsWith(p) ? e.message : `${p}: ${e.message}`,
              }),
          ),
        )
        const vh = (yield* state.frameStates).get(p)?.usesVh
        const notes = [
          `${p} · ${what}`,
          reduced
            ? "Reduced motion · settled state"
            : atMs !== undefined || reduced === false
              ? `Motion time · ${atMs ?? 0} ms`
              : undefined,
          vh
            ? "Note: this frame grew after display (uses vh?). Replace vh/dvh/svh heights with pixel minimums."
            : undefined,
          project.styles.error
            ? `Note: Tailwind has a compile error, so this shows the last good CSS: ${project.styles.error}`
            : undefined,
        ].filter(Boolean)
        return {
          text: notes.join("\n"),
          png: Buffer.from(png).toString("base64"),
        } satisfies ToolResult
      })

      // A selector may still match a different sibling after a save.
      const verifyAnchors = Effect.fn("Tools.verifyAnchors")(function* (
        targets: readonly Anchor[],
      ) {
        const anchors = targets.filter((a) => a.kind === "element")
        const checks = anchors.length
          ? yield* capture
              .elementStatuses(anchors)
              .pipe(Effect.provideService(ServerConfig, config))
          : []
        const issues = new Map<Anchor, string>()
        anchors.forEach((a, i) => {
          const status = checks[i]
          if (status !== "ok")
            issues.set(
              a,
              status === "changed"
                ? "Changed since selection"
                : status === "missing"
                  ? "Selected element missing"
                  : "Selection could not be verified",
            )
        })
        return (anchor: Anchor) => issues.get(anchor)
      })

      const listComments = Effect.fn("Tools.comments")(function* (
        c: Extract<ToolCall, { tool: "comments" }>,
      ) {
        const { path: pathFilter, offset = 0 } = c
        const id = c.id?.trim().replace(/^#/, "")
        const status = c.status ?? (id === undefined ? "open" : "all")
        const filter = pathFilter === undefined ? undefined : normalizeDesignPath(pathFilter)
        if (pathFilter !== undefined && !filter)
          return yield* new ToolError({ message: `"${pathFilter}" isn't a path inside design/.` })
        const project = yield* state.current
        const showSelection = offset === 0 && id === undefined
        const selected = showSelection && (yield* comments.selection)
        const selection = selected && currentTheme(selected, project.references)
        const threads = project.comments.filter(
          (t) =>
            (status === "all" || t.status === status) &&
            (!filter || t.anchor.path === filter) &&
            (id === undefined || t.id === id || String(t.number) === id),
        )
        const warning = yield* verifyAnchors([
          ...(selection ? [selection] : []),
          ...threads.map((t) => t.anchor),
        ])
        const lines: Array<string> = showSelection ? ["## Current selection"] : []
        let png: Uint8Array | undefined
        if (showSelection && !selection) {
          lines.push(
            "Nothing selected. (The owner selects an element or a reference on the canvas.)",
          )
        } else if (selection) {
          lines.push(describeAnchor(selection, project))
          if (selection.kind === "element") lines.push("```html", selection.html, "```")
          if (warning(selection)) lines.push(source(selection, project, warning))
          else {
            const shot = yield* (
              selection.kind === "item" && selection.detail
                ? detailShot(selection, selection.detail)
                : shoot(
                    selection.path,
                    selection.kind === "element" ? selection.selector : undefined,
                    selection.kind === "item",
                    anchorTheme(selection, project),
                  )
            ).pipe(Effect.result)
            if (shot._tag === "Success") {
              png = shot.success.png
            } else lines.push(`(No image: ${shot.failure.message})`)
          }
        }
        const body = [`## Comments (${status}${filter ? `, ${filter}` : ""}): ${threads.length}`]
        if (project.commentsError) body.push(project.commentsError)
        if (!threads.length) body.push("None.")
        else if (id === undefined)
          body.push(
            "Use comments with id for full messages and saved HTML, including resolved threads.",
          )
        for (const t of threads) body.push("", renderThread(t, project, id !== undefined, warning))
        const header = lines.join("\n")
        const text =
          (header
            ? (header.length > 6000 ? `${header.slice(0, 6000)}… (selection shortened)` : header) +
              "\n"
            : "") + pageText(body.join("\n"), offset, "comments using the same filters")
        return png ? { text, png: Buffer.from(png).toString("base64") } : { text }
      })

      const reply = Effect.fn("Tools.reply")(function* (
        agent: string,
        id: string,
        text: string,
        resolve: boolean | undefined,
      ) {
        if (!agent.trim() || agent.trim().toLowerCase() === "owner")
          return yield* new ToolError({
            message:
              "reply needs your agent label in agent (e.g. opus). The owner label is reserved.",
          })
        const t = yield* comments
          .reply(id, agent.trim(), text, resolve)
          .pipe(Effect.tap(() => state.republish))
          .pipe(Effect.mapError((e) => new ToolError({ message: e.message })))
        return {
          text: `Replied to #${t.number} (${t.id}); the thread is ${t.status}.`,
        } satisfies ToolResult
      })

      const run = (c: ToolCall): Effect.Effect<ToolResult, ToolError> => {
        switch (c.tool) {
          case "propose":
            return state.editDetail({ ...c, action: "propose" }).pipe(
              Effect.map((text) => ({ text })),
              Effect.mapError((e) => new ToolError({ message: e.message })),
            )
          case "work":
            return Effect.gen(function* () {
              const agent = c.agent.trim()
              if (!agent || agent.toLowerCase() === "owner")
                return yield* new ToolError({
                  message: "Use your unique agent label. The owner label is reserved.",
                })
              let id = c.job
              if (c.action !== "read") {
                if (c.offset !== undefined || c.pick !== undefined)
                  return yield* new ToolError({ message: "Use action read for offset or pick." })
                const result = yield* studio
                  .change({ ...c, action: c.action }, yield* state.current)
                  .pipe(Effect.mapError((e) => new ToolError({ message: e.message })))
                if (c.action === "finish") yield* state.refresh
                yield* state.republish
                if (c.action === "finish")
                  return { text: `Finished ${c.job}. Outputs are available for review.` }
                if ("id" in result) id = result.id
              }
              const p = yield* state.current
              const assigned = p.studio?.rounds.find((r) => r.number === c.round)
              const job = assigned?.jobs.find((j) => (id ? j.id === id : j.agent === agent))
              if (!assigned || !job)
                return yield* new ToolError({
                  message: "Unknown assignment. Check overview and supply its round and job ID.",
                })
              const warning = yield* verifyAnchors([
                ...assigned.feedback.filter((f) => f.picked).map((f) => f.anchor),
                ...(assigned.notes ?? []).filter((n) => n.priority).map((n) => n.anchor),
                ...assigned.feedback.filter((f) => !f.picked).map((f) => f.anchor),
              ])
              const vh = new Set(
                [...(yield* state.frameStates).values()].filter((s) => s.usesVh).map((s) => s.path),
              )
              const text = renderWork(p, assigned, job, c.offset ?? 0, warning, vh, c.pick)
              if (c.offset) return { text }
              return { text: (c.action === "claim" ? "Claimed. " : "Read only. ") + text }
            })
          case "guide":
            return guide(c.topic ?? "start")
          case "overview":
            if (Object.keys(c).some((k) => k !== "tool" && k !== "offset"))
              return Effect.map(state.current, (p) => ({ text: referenceSummary(p, c) }))
            return overview(c.offset ?? 0)
          case "view":
            return view(c)
          case "comments":
            return listComments(c)
          case "reply":
            return reply(c.agent, c.id, c.text, c.resolve)
        }
      }

      const call = (c: ToolCall, meta?: ToolMeta) =>
        Effect.gen(function* () {
          const started = Date.now()
          const result = yield* run(c).pipe(Effect.result)
          const ms = Date.now() - started
          if (result._tag === "Failure") {
            yield* log.event("tool.call", {
              tool: c.tool,
              params: summarize(c),
              meta,
              ms,
              ok: false,
              error: result.failure.message,
            })
            return yield* result.failure
          }
          const png = result.success.png ? Buffer.from(result.success.png, "base64") : undefined
          const pngFile = png
            ? yield* log.view(`${c.tool}-${"path" in c && c.path ? c.path : "selection"}`, png)
            : undefined
          yield* log.event("tool.call", {
            tool: c.tool,
            params: summarize(c),
            meta,
            ms,
            ok: true,
            text: result.success.text,
            png: png ? { bytes: png.length, file: pngFile } : undefined,
          })
          return result.success
        })

      return Tools.of({ call })
    }),
  )
}
