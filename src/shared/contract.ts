// The contract between the Atelier server, the canvas app and the MCP bridge.
// Paths are always relative to design/ and use "/" (e.g. "boards/01-home/opus.html").
import { Schema } from "effect"

// ---------- Project model (GET /_atelier/api/project, SSE "project") ----------

export const FrameSize = Schema.Struct({ width: Schema.Number, height: Schema.Number })
export type FrameSize = typeof FrameSize.Type

/** An HTML page rendered as a frame: a board frame or a system page. */
export const Frame = Schema.Struct({
  path: Schema.String,
  /** Board folder name ("01-home"), or "system" for system pages. */
  board: Schema.String,
  /** Agent label: file name before the first "-" or "." ("opus-v2.html" → "opus"). Empty for system pages. */
  agent: Schema.String,
  /** From <title>, falling back to the file name. */
  title: Schema.String,
  /** From <meta name="atelier:size" content="1440x900">; default 1440x900. Height is the viewport height. */
  size: FrameSize,
  /** Content version: bumps on every content change. Use it in the frame URL (?v=). */
  version: Schema.Number,
  /** Last change, epoch ms. */
  changedAt: Schema.Number,
})
export type Frame = typeof Frame.Type

export const Board = Schema.Struct({ name: Schema.String, frames: Schema.Array(Frame) })
export type Board = typeof Board.Type

export const ReferenceKind = Schema.Literals(["image", "video", "link", "note", "file"])
export type ReferenceKind = typeof ReferenceKind.Type

export const Reference = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
  kind: ReferenceKind,
  version: Schema.Number,
  changedAt: Schema.Number,
  /** For kind "link": the URL and host. Captures arrive in M2. */
  url: Schema.optional(Schema.String),
  host: Schema.optional(Schema.String),
})
export type Reference = typeof Reference.Type

/** One group per subfolder of references/, plus "Loose" for top-level files. */
export const ReferenceGroup = Schema.Struct({ name: Schema.String, items: Schema.Array(Reference) })
export type ReferenceGroup = typeof ReferenceGroup.Type

export const Styles = Schema.Struct({
  /** Bumps on every successful rebuild. The stylesheet URL is /d/.atelier/styles.css?v=<version>. */
  version: Schema.Number,
  /** Last Tailwind compile error (the last good CSS stays in use), or null. */
  error: Schema.NullOr(Schema.String),
})
export type Styles = typeof Styles.Type

export const Project = Schema.Struct({
  name: Schema.String,
  /** Absolute, realpath'd project folder (the folder that contains design/). */
  root: Schema.String,
  boards: Schema.Array(Board),
  /** system/*.html; specimen.html and components.html first. */
  system: Schema.Array(Frame),
  /** "system/DESIGN.md" if it exists. Render via GET /_atelier/md/<path>. */
  designMd: Schema.NullOr(Reference),
  references: Schema.Array(ReferenceGroup),
  styles: Styles,
})
export type Project = typeof Project.Type

// ---------- Live events (GET /_atelier/api/events, text/event-stream) ----------
// Each SSE message has `event: <type>` and `data: <JSON of the ServerEvent object>`, e.g. {"type":"project","project":{…}}.
// "project": the full Project, sent on connect and after any change.
//   The CSS is always rebuilt BEFORE a change is announced.
//   Compare each frame's `version` to the one you show: if it changed, reload that frame
//   through a hidden buffer. If only `styles.version` changed, swap the stylesheet <link>
//   in every open frame without reloading.

export const ServerEvent = Schema.Union([
  Schema.Struct({ type: Schema.tag("project"), project: Project }),
])
export type ServerEvent = typeof ServerEvent.Type

// ---------- Canvas → server ----------

/** POST /_atelier/api/frame-state (same-origin only). The canvas reports measured frames. */
export const FrameState = Schema.Struct({
  path: Schema.String,
  /** Measured full height in CSS px. */
  height: Schema.Number,
  /** True if the frame grew after it was shown at full height ("uses vh?"). */
  usesVh: Schema.Boolean,
})
export type FrameState = typeof FrameState.Type

// ---------- Routes ----------
export const Routes = {
  /** Canvas app (index.html + /assets/*). */
  canvas: "/",
  project: "/_atelier/api/project",
  events: "/_atelier/api/events",
  frameState: "/_atelier/api/frame-state",
  /** Bearer token. */
  health: "/_atelier/api/health",
  /** Bearer token. Body: ToolCall. */
  tool: "/_atelier/api/tool",
  /** GET /_atelier/md/<path relative to design/>: markdown rendered as a script-less page. */
  markdownPrefix: "/_atelier/md/",
  /** GET /d/<path relative to design/>: design files with the CSP. HTML gets the stylesheet injected. */
  designPrefix: "/d/",
} as const

export const stylesheetHref = (version: number) => `/d/.atelier/styles.css?v=${version}`

// ---------- server.json (design/.atelier/server.json, mode 0600) ----------
export const ServerInfo = Schema.Struct({
  port: Schema.Number,
  pid: Schema.Number,
  token: Schema.String,
  startedAt: Schema.String,
})
export type ServerInfo = typeof ServerInfo.Type
