// The contract between the Atelier server, the canvas app and the MCP bridge.
// Paths are always relative to design/ and use "/" (e.g. "boards/01-home/opus.html").
import { Schema } from "effect"
import { Graphics } from "./graphics.ts"
import { ClipSignals, Organization } from "./librarySchema.ts"
import { RECORD_BYTES, RECORD_MS } from "./quality.ts"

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

/** Measured facts of a captured link page (V-22): agents name fonts poorly from screenshots. */
export const LinkFacts = Schema.Struct({
  title: Schema.String,
  /** Computed background colour of the page body. */
  background: Schema.String,
  /** Main colours (text + backgrounds) with their share of the visible area/text, largest first. */
  colors: Schema.Array(Schema.Struct({ color: Schema.String, share: Schema.Number })),
  /** Font families in use with sizes and weights, by share of visible text, largest first. */
  fonts: Schema.Array(
    Schema.Struct({
      family: Schema.String,
      share: Schema.Number,
      sizes: Schema.Array(Schema.String),
      weights: Schema.Array(Schema.String),
    }),
  ),
})
export type LinkFacts = typeof LinkFacts.Type

export const Theme = Schema.Literals(["light", "dark"])
export type Theme = typeof Theme.Type

export const PAGE_HEIGHT_LIMIT = 16_000
const CaptureVariant = Schema.Struct({
  capturedAt: Schema.optional(Schema.Int),
  clipped: Schema.optional(Schema.Boolean),
  status: Schema.Literals(["idle", "pending", "ok", "failed"]),
  /** Design-relative path of the screenshot (website, max 1440×16000). Show it via /d/<png>?v=<reference version>. */
  png: Schema.optional(Schema.String),
  /** Direct image responses retain their original format, including animated GIFs. */
  original: Schema.optional(Schema.String),
  facts: Schema.optional(LinkFacts),
  error: Schema.optional(Schema.String),
})
export type CaptureVariant = typeof CaptureVariant.Type

/** The original cache entry is light or direct media. Websites also have a dark capture. */
export const LinkCapture = Schema.Struct({
  ...CaptureVariant.fields,
  dark: Schema.optional(CaptureVariant),
})
export type LinkCapture = typeof LinkCapture.Type

export const Styles = Schema.Struct({
  /** Bumps on every successful rebuild. The stylesheet URL is /d/.atelier/styles.css?v=<version>. */
  version: Schema.Number,
  /** Last Tailwind compile error (the last good CSS stays in use), or null. */
  error: Schema.NullOr(Schema.String),
})
export type Styles = typeof Styles.Type

// ---------- Comments (design/comments.json, written only by the server) ----------

/** CSS px relative to the frame's page (document), as measured at the frame's viewport width. */
export const Box = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
})
export type Box = typeof Box.Type

/** An element in a frame or system page (V-11). */
export const ElementAnchor = Schema.Struct({
  kind: Schema.tag("element"),
  path: Schema.String,
  /** Nearest data-name or id, then nth-of-type steps, e.g. [data-name="hero"] > h1:nth-of-type(1). */
  selector: Schema.String,
  /** data-name of the element itself, if any. */
  dataName: Schema.NullOr(Schema.String),
  box: Box,
  /** outerHTML snapshot taken at selection/comment time, at most 4 KB (truncated with "…"). */
  html: Schema.String,
})
export type ElementAnchor = typeof ElementAnchor.Type

/** Website rectangles are in source pixels, independent of the canvas zoom. */
const PixelBox = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
})
// A browser tab may be wider than the isolated 1440 px page, or scrolled past its cap.
export const FilmRegion = PixelBox.check(
  Schema.makeFilter(
    (b) =>
      b.x >= 0 &&
      b.y >= 0 &&
      b.width > 0 &&
      b.height > 0 &&
      b.width <= 8192 &&
      b.height <= 8192 &&
      b.x + b.width <= 100000000 &&
      b.y + b.height <= 100000000,
  ),
)
export const Region = PixelBox.check(
  Schema.makeFilter(
    (b) =>
      b.x >= 0 &&
      b.y >= 0 &&
      b.width > 0 &&
      b.height > 0 &&
      b.x + b.width <= 1440 &&
      b.y + b.height <= PAGE_HEIGHT_LIMIT,
  ),
)
export { RECORD_BYTES, RECORD_MS }
export const recordingLimits = `${RECORD_MS / 60000} min or ${RECORD_BYTES / 1000000} MB`
export const Milliseconds = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: RECORD_MS }))
export const containsRegion = (area: Box, b: Box) =>
  b.x >= area.x &&
  b.y >= area.y &&
  b.width > 0 &&
  b.height > 0 &&
  b.x + b.width <= area.x + area.width &&
  b.y + b.height <= area.y + area.height
const sameRegion = (a?: Box, b?: Box) =>
  a?.x === b?.x && a?.y === b?.y && a?.width === b?.width && a?.height === b?.height

export const Moment = Schema.Struct({
  region: Schema.optional(FilmRegion),
  startMs: Milliseconds,
  endMs: Schema.optional(Milliseconds),
  targetId: Schema.optional(Schema.Int),
  name: Schema.optional(Schema.String.check(Schema.isMaxLength(160))),
}).check(Schema.makeFilter((m) => m.endMs === undefined || m.endMs > m.startMs))
export type Moment = typeof Moment.Type
const Hex = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/))
const Metric = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40))
/** Measured in the isolated live page. A CSS stack alone cannot identify the font used. */
export const StyleSample = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("color"), hex: Hex }),
  Schema.Struct({
    kind: Schema.Literal("palette"),
    colors: Schema.Array(Hex).check(Schema.isMinLength(1), Schema.isMaxLength(9)),
  }),
  Schema.Struct({
    kind: Schema.Literal("font"),
    family: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
    rendered: Schema.optional(
      Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))).check(
        Schema.isMaxLength(6),
      ),
    ),
    size: Metric,
    weight: Metric,
    tracking: Metric,
    lineHeight: Metric,
    hex: Hex,
  }),
])
export type StyleSample = typeof StyleSample.Type
export const DetailId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/))
export const TabFocus = Schema.Struct({ ms: Milliseconds, away: Schema.Boolean })
export const TabView = Schema.Struct({
  width: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8192 })),
  height: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8192 })),
  dpr: Schema.Number.check(Schema.isBetween({ minimum: 0.1, maximum: 32 })),
})
export const Detail = Schema.Struct({
  tab: Schema.optional(TabView),
  previous: Schema.optional(DetailId),
  sample: Schema.optional(StyleSample),
  pagePath: Schema.optional(Schema.String),
  moment: Schema.optional(Moment),
  id: DetailId,
  box: FilmRegion,
  source: Schema.Literals(["page", "still"]),
  element: Schema.optional(Schema.String),
  motion: Schema.optional(
    Schema.Struct({
      box: FilmRegion,
      ms: Schema.Int,
      fromStart: Schema.Boolean,
      microphone: Schema.optional(Schema.Boolean),
      endedBy: Schema.optional(Schema.Literals(["manual", "time", "size", "navigation", "closed"])),
      history: Schema.optional(Schema.Literals(["saved", "partial"])),
    }),
  ),
}).check(
  Schema.makeFilter(
    (d) =>
      (d.tab
        ? d.source === "still" &&
          d.box.width <= d.tab.width &&
          d.box.height <= d.tab.height &&
          (!d.motion ||
            (d.motion.box.width === d.tab.width && d.motion.box.height === d.tab.height))
        : Schema.is(Region)(d.box) && (!d.motion || Schema.is(Region)(d.motion.box))) &&
      (!d.sample || (d.source === "still" && !d.motion && !d.moment)) &&
      (!d.moment?.region || (!!d.motion && containsRegion(d.motion.box, d.moment.region))),
  ),
)
export type Detail = typeof Detail.Type
export const detailPath = (d: Detail) => `.atelier/details/${d.id}.png`
export const Inspect = Schema.Struct({
  recordLoad: Schema.optional(Schema.Boolean),
  graphics: Schema.optional(Schema.Boolean),
  path: Schema.String,
  theme: Theme,
  box: Schema.optional(Region),
})
export type Inspect = typeof Inspect.Type
export const CARD_WIDTH = 320
export const PAGE_WIDTH = 1440
export const cardBox = (box: Box) => {
  const scale = CARD_WIDTH / PAGE_WIDTH
  return {
    x: box.x * scale,
    y: box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
  }
}
export const motionPath = (d: Detail) => `.atelier/details/${d.id}.webm`
export const sheetPath = (d: Detail) => `.atelier/details/${d.id}.frames.png`

export const sourcePath = (d: Detail) => `.atelier/source/${d.id}.json`
export const tracePath = (d: Detail) => `.atelier/details/${d.id}.trace.json`
export const Sample = Schema.Struct({
  ms: Schema.Int,
  box: Box,
  css: Schema.Record(Schema.String, Schema.String),
  svg: Schema.Array(
    Schema.Struct({ node: Schema.String, transform: Schema.String, d: Schema.String }),
  ),
})
export type Sample = typeof Sample.Type
/** Sparse changes in recording time. A null box ends a visible interval. */
export const Track = Schema.Struct({
  nodeId: Schema.optional(Schema.Int),
  id: Schema.Int,
  name: Schema.String,
  changes: Schema.Array(
    Schema.Struct({
      ms: Schema.Int,
      box: Schema.optional(Schema.NullOr(Box)),
      css: Schema.optional(Sample.fields.css),
      svg: Schema.optional(Sample.fields.svg),
    }),
  ),
})
// Only sanitized page activity summaries leave the profiler. Times use the Replay clock.
export const JS_WINDOW_MS = 250
export const functionNamePattern = /^[a-zA-Z_$][a-zA-Z0-9_$]{0,47}$/
const FunctionName = Schema.String.check(Schema.isPattern(functionNamePattern))
export const Activity = Schema.Array(
  Schema.Struct({
    ms: Milliseconds,
    document: Schema.optional(Schema.Int),
    calls: Schema.Array(
      Schema.Struct({
        name: FunctionName,
        caller: Schema.optional(FunctionName),
        line: Schema.Int,
        column: Schema.Int,
        count: Schema.Int,
      }),
    ),
  }),
)
export type Activity = typeof Activity.Type
// Markers and scroll offsets use the same clock as the visual tracks.
export const PageMarker = Schema.Struct({
  ms: Schema.Int,
  document: Schema.Int,
  path: Schema.String,
  kind: Schema.Literals(["document", "route", "resume"]),
})
export type PageMarker = typeof PageMarker.Type
export const Trace = Schema.Struct({
  graphics: Schema.optional(Graphics),
  /** Presentation times in the encoded video clock, independent of observer capture times. */
  video: Schema.optional(
    Schema.Struct({
      width: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8192 })),
      height: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8192 })),
      times: Schema.Array(Milliseconds).check(Schema.isMaxLength(24000)),
      bitrate: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000_000 })),
    }),
  ),
  focus: Schema.optional(Schema.Array(TabFocus).check(Schema.isMaxLength(256))),
  marks: Schema.optional(Schema.Array(Milliseconds).check(Schema.isMaxLength(256))),
  activity: Schema.optional(Activity),
  pages: Schema.optional(Schema.Array(PageMarker)),
  /** Current page CSS origin of the recorded rectangle, including any area offset. */
  scroll: Schema.optional(
    Schema.Array(Schema.Struct({ ms: Schema.Int, x: Schema.Number, y: Schema.Number })),
  ),
  pickedNode: Schema.optional(Schema.Int),
  navigationMs: Schema.optional(Schema.Int),
  documentMs: Schema.optional(Schema.Int),
  tracks: Schema.optional(Schema.Array(Track)),
  limited: Schema.optional(Schema.Boolean),
  samples: Schema.Array(Sample),
  pointer: Schema.Array(
    Schema.Struct({ ms: Schema.Int, x: Schema.Number, y: Schema.Number, buttons: Schema.Int }),
  ),
  frames: Schema.Array(Schema.Int),
})
export type Trace = typeof Trace.Type
const proposalFields = {
  startMs: Milliseconds,
  endMs: Schema.optional(Milliseconds),
  region: Schema.optional(FilmRegion),
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
}
const captureKey = { path: Schema.String, detail: DetailId }
const agentName = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_.-]{1,60}$/))
export const ProposalBatch = Schema.Struct({
  ...captureKey,
  agent: agentName,
  notes: Schema.Array(Schema.Struct(proposalFields)).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(24),
  ),
})
export type ProposalBatch = typeof ProposalBatch.Type
const ProposedNote = Schema.Struct({ id: DetailId, agent: agentName, ...proposalFields })
export type ProposedNote = typeof ProposedNote.Type
export const MAX_STUDIES = 6
export const MAX_OBSERVATIONS = 81
const Channel = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 255 }))
const Observation = Schema.Struct({
  ms: Milliseconds,
  color: Hex,
  change: Channel,
  // Absent once tracking is lost. Colour and change still describe the fixed region.
  point: Schema.optional(
    Schema.Struct({
      x: Schema.Finite,
      y: Schema.Finite,
      confidence: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    }),
  ),
})
export const PixelStudy = Schema.Struct({
  seedMs: Milliseconds,
  region: FilmRegion,
  samples: Schema.Array(Observation).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(MAX_OBSERVATIONS),
  ),
}).check(
  Schema.makeFilter(
    ({ seedMs, samples }) =>
      samples.some((s) => s.ms === seedMs) &&
      samples.every((s, i) => {
        const previous = samples[i - 1]
        if (!previous) return s.change === 0
        return (
          s.ms > previous.ms &&
          (s.ms <= seedMs ? !previous.point || !!s.point : !s.point || !!previous.point)
        )
      }),
  ),
)
export type PixelStudy = typeof PixelStudy.Type
export const RecordingAction = Schema.Union([
  Schema.Struct({
    ...captureKey,
    action: Schema.tag("study"),
    study: PixelStudy,
    remove: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ ...captureKey, action: Schema.tag("theme"), theme: Theme }),
  Schema.Struct({ ...captureKey, action: Schema.tag("dismiss"), id: DetailId }),
  Schema.Struct({ ...captureKey, action: Schema.tag("approve"), id: DetailId, ...proposalFields }),
])
export type RecordingAction = typeof RecordingAction.Type
export const Recording = Schema.Struct({
  signals: Schema.optional(ClipSignals),
  studies: Schema.optional(Schema.Array(PixelStudy).check(Schema.isMaxLength(MAX_STUDIES))),
  originalTheme: Schema.optional(Theme),
  drafts: Schema.optional(Schema.Array(ProposedNote)),
  reviewed: Schema.optional(Schema.Array(DetailId)),
  path: Schema.String,
  url: Schema.String,
  theme: Theme,
  created: Schema.Int,
  detail: Detail,
})
export type Recording = typeof Recording.Type

export const Reference = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
  kind: ReferenceKind,
  version: Schema.Number,
  changedAt: Schema.Number,
  /** For kind "link": the URL and host. */
  url: Schema.optional(Schema.String),
  host: Schema.optional(Schema.String),
  /** For kind "link": an idle website or a saved capture. */
  capture: Schema.optional(LinkCapture),
  details: Schema.optional(Schema.Array(Recording)),
  recordings: Schema.optional(Schema.Array(Recording)),
})
export type Reference = typeof Reference.Type

/** One group per subfolder of references/, plus "Loose" for top-level files. */
export const ReferenceGroup = Schema.Struct({ name: Schema.String, items: Schema.Array(Reference) })
export type ReferenceGroup = typeof ReferenceGroup.Type

/** A whole item or detail: a reference or DESIGN.md. `point` is where it was clicked, in the item's own CSS px. */
export const ItemAnchor = Schema.Struct({
  kind: Schema.tag("item"),
  path: Schema.String,
  theme: Schema.optional(Theme),
  detail: Schema.optional(Detail),
  point: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number })),
})
export type ItemAnchor = typeof ItemAnchor.Type
export const detailAnchor = ({
  path,
  theme,
  detail,
}: Pick<Recording, "path" | "theme" | "detail">): ItemAnchor => {
  const { x, y } = cardBox(detail.box)
  return { kind: "item", path, theme, detail, point: { x, y } }
}

export const Anchor = Schema.Union([ElementAnchor, ItemAnchor])
export type Anchor = typeof Anchor.Type

export const Message = Schema.Struct({
  /** "owner", or the agent label that replied. */
  author: Schema.String,
  text: Schema.String,
  at: Schema.Number,
})
export type Message = typeof Message.Type

export const Thread = Schema.Struct({
  proposal: Schema.optional(Schema.Struct({ id: DetailId, agent: agentName })),
  id: Schema.String,
  /** Pin number shown on the canvas (1, 2, 3, … in creation order). */
  number: Schema.Number,
  anchor: Anchor,
  status: Schema.Literals(["open", "resolved"]),
  createdAt: Schema.Number,
  messages: Schema.Array(Message),
})
export type Thread = typeof Thread.Type

export const CommentsFile = Schema.Struct({
  version: Schema.Literal(1),
  threads: Schema.Array(Thread),
})
export type CommentsFile = typeof CommentsFile.Type

// The server owns rounds.json. A round freezes the direction and choices at dispatch.
// Threads stay append-only in comments.json, accessible across all rounds.
export const Verdict = Schema.Literals(["like", "dislike"])
export const Feedback = Schema.Struct({
  anchor: Anchor,
  verdict: Schema.NullOr(Verdict),
  picked: Schema.Boolean,
})
export type Feedback = typeof Feedback.Type
export const sameTarget = (a: Anchor, b: Anchor) =>
  a.path === b.path &&
  a.kind === b.kind &&
  (a.kind === "item"
    ? b.kind === "item" &&
      a.detail?.id === b.detail?.id &&
      a.detail?.moment?.startMs === b.detail?.moment?.startMs &&
      a.detail?.moment?.endMs === b.detail?.moment?.endMs &&
      a.detail?.moment?.targetId === b.detail?.moment?.targetId &&
      sameRegion(a.detail?.moment?.region, b.detail?.moment?.region) &&
      (a.theme ?? "light") === (b.theme ?? "light")
    : b.kind === "element" && a.selector === b.selector)

export const Assignment = Schema.Struct({
  id: Schema.String,
  direction: Schema.String,
  outputs: Schema.Array(Schema.String),
  agent: Schema.NullOr(Schema.String),
  claimedAt: Schema.optional(Schema.Number),
  finished: Schema.NullOr(Schema.Number),
})
export type Assignment = typeof Assignment.Type
// Only owner wording is frozen. The full conversation continues in comments.json.
export const RoundNote = Schema.Struct({
  id: Schema.String,
  number: Schema.Number,
  anchor: Anchor,
  text: Schema.String,
  priority: Schema.Boolean,
  status: Schema.optional(Schema.Literals(["open", "resolved"])),
})
export type RoundNote = typeof RoundNote.Type
const RoundKind = Schema.Literals(["mockups", "system"])
export const Round = Schema.Struct({
  number: Schema.Int,
  kind: RoundKind,
  motion: Schema.optional(Schema.Boolean),
  created: Schema.Number,
  brief: Schema.String,
  focus: Schema.String,
  references: Schema.Array(Schema.String),
  priorityReferences: Schema.optional(Schema.Array(Schema.String)),
  collections: Schema.optional(Schema.Array(Schema.String)),
  liked: Schema.optional(Schema.Boolean),
  notes: Schema.optional(Schema.Array(RoundNote)),
  broad: Schema.optional(Schema.Boolean),
  feedback: Schema.Array(Feedback),
  jobs: Schema.Array(Assignment),
})
export type Round = typeof Round.Type
export const Studio = Schema.Struct({
  organization: Schema.optional(Schema.Array(Organization)),
  version: Schema.Literal(1),
  brief: Schema.String,
  feedback: Schema.Array(Feedback),
  rounds: Schema.Array(Round),
})
export type Studio = typeof Studio.Type

export const StudioAction = Schema.Union([
  Schema.Struct({ action: Schema.tag("organize"), entry: Organization }),
  Schema.Struct({ action: Schema.tag("brief"), brief: Schema.String }),
  Schema.Struct({
    action: Schema.tag("round"),
    kind: RoundKind,
    motion: Schema.optional(Schema.Boolean),
    brief: Schema.String,
    focus: Schema.String,
    directions: Schema.Array(Schema.String),
    noteIds: Schema.optional(Schema.Array(Schema.String)),
    excludeNoteIds: Schema.optional(Schema.Array(Schema.String)),
    collections: Schema.optional(Schema.Array(Schema.String)),
    liked: Schema.optional(Schema.Boolean),
    broad: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ action: Schema.tag("feedback"), feedback: Feedback }),
  Schema.Struct({
    action: Schema.tag("release"),
    job: Schema.String,
    agent: Schema.String,
    claimedAt: Schema.optional(Schema.Number),
  }),
  Schema.Struct({
    action: Schema.tag("reopen"),
    job: Schema.String,
    agent: Schema.String,
    finished: Schema.Number,
  }),
])
export type StudioAction = typeof StudioAction.Type

export const WorkAction = Schema.Struct({
  action: Schema.Literals(["claim", "finish"]),
  round: Schema.Int,
  agent: Schema.String,
  job: Schema.optional(Schema.String),
})
export type WorkAction = typeof WorkAction.Type

export const Project = Schema.Struct({
  chromeConnected: Schema.optional(Schema.Boolean),
  name: Schema.String,
  /** Absolute, realpath'd project folder (the folder that contains design/). */
  root: Schema.String,
  boards: Schema.Array(Board),
  studio: Schema.NullOr(Studio),
  systemDocs: Schema.Array(Reference),
  /** system/*.html; specimen.html and components.html first. */
  system: Schema.Array(Frame),
  /** "system/DESIGN.md" if it exists. Render via GET /_atelier/md/<path>. */
  designMd: Schema.NullOr(Reference),
  references: Schema.Array(ReferenceGroup),
  styles: Styles,
  /** All comment threads (open and resolved). */
  comments: Schema.Array(Thread),
  commentsError: Schema.optional(Schema.String),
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

/** POST /_atelier/api/selection (same-origin). The canvas reports the current selection, or null. */
export const SelectionBody = Schema.Struct({ selection: Schema.NullOr(Anchor) })
export type SelectionBody = typeof SelectionBody.Type

/** POST /_atelier/api/comments (same-origin): the owner starts a thread. Returns the Thread. */
export const NewComment = Schema.Struct({ anchor: Anchor, text: Schema.String })
/** POST /_atelier/api/comments/reply (same-origin): the owner replies (author "owner"). Returns the Thread. */
export const OwnerReply = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  resolve: Schema.optional(Schema.Boolean),
})
/** POST /_atelier/api/comments/status (same-origin): resolve or reopen. Returns the Thread. */
export const ThreadStatus = Schema.Struct({
  id: Schema.String,
  status: Schema.Literals(["open", "resolved"]),
})

/** POST /_atelier/api/drop/link (same-origin): a dropped URL → references/<host>-<slug>.url. Returns DropResult. */
export const DropLink = Schema.Struct({ url: Schema.String })
export const CaptureLink = Schema.Struct({
  path: Schema.String,
  refresh: Schema.optional(Schema.Boolean),
})
/** POST /_atelier/api/drop/file (same-origin): raw file bytes as the body, header `x-file-name` (encodeURIComponent'd). */
export const DropResult = Schema.Struct({ path: Schema.String })

/** POST /_atelier/api/log (same-origin): canvas events for the session log. Batch them (e.g. every 2 s). */
export const LogBatch = Schema.Struct({
  events: Schema.Array(
    Schema.Struct({
      /** e.g. "frame.load", "frame.swap", "select", "comment.create", "drop", "error". */
      type: Schema.String,
      at: Schema.Number,
      data: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
})
export type LogBatch = typeof LogBatch.Type

// ---------- Routes ----------
export const Routes = {
  /** Canvas app (index.html + /assets/*). */
  canvas: "/",
  project: "/_atelier/api/project",
  events: "/_atelier/api/events",
  frameState: "/_atelier/api/frame-state",
  selection: "/_atelier/api/selection",
  pairing: "/_atelier/api/pairing",
  recording: "/_atelier/api/recording",
  collect: "/_atelier/api/collect",
  inspect: "/_atelier/api/inspect",
  capture: "/_atelier/api/capture",
  studio: "/_atelier/api/studio",
  comments: "/_atelier/api/comments",
  commentReply: "/_atelier/api/comments/reply",
  commentStatus: "/_atelier/api/comments/status",
  dropFile: "/_atelier/api/drop/file",
  dropLink: "/_atelier/api/drop/link",
  log: "/_atelier/api/log",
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
