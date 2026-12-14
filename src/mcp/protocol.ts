// Bridge ↔ server tool protocol: POST /_atelier/api/tool with a bearer token. Body: ToolRequest.
import { Schema } from "effect"
import { FilmRegion, Milliseconds, ProposalBatch, Theme, WorkAction } from "../shared/contract.ts"

export const GuideTopic = Schema.Literals(["start", "design-system", "recordings"])
export const CommentStatusFilter = Schema.Literals(["open", "resolved", "all"])

const offset = Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
  description: "Use the continuation offset returned by the previous page.",
})
export const WorkQuery = Schema.Struct({
  ...WorkAction.fields,
  action: Schema.Literals(["claim", "read", "finish"]),
  offset,
  pick: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))).annotate({
    description:
      "With action read, fetch a frozen pick by its 1-based position, including saved HTML.",
  }),
})
export const CommentsQuery = Schema.Struct({
  status: Schema.optional(CommentStatusFilter),
  path: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String).annotate({
    description:
      "Thread ID or pin number for the full conversation and saved HTML. Includes resolved by default.",
  }),
  offset,
})

export const ReferenceQuery = Schema.Struct({
  query: Schema.optional(Schema.String).annotate({
    description:
      "Search reference summaries, owner notes, colours, fonts and clips. Empty string lists all.",
  }),
  category: Schema.optional(Schema.String).annotate({
    description:
      "Typography, Colour, Layout, Navigation, Motion, Illustration, Canvas or 3D & WebGL.",
  }),
  collection: Schema.optional(Schema.String),
  site: Schema.optional(Schema.String).annotate({
    description: "Exact website hostname, e.g. benji.org.",
  }),
  path: Schema.optional(Schema.String).annotate({
    description:
      "Reference path for detailed measurements. Offset paginates saved details for this path.",
  }),
  detail: Schema.optional(Schema.String).annotate({
    description: "Saved detail ID, including any pixel studies.",
  }),
  liked: Schema.optional(Schema.Boolean),
  offset,
})
export type ReferenceQuery = typeof ReferenceQuery.Type

export const FrameMotion = Schema.Struct({
  atMs: Schema.optional(Milliseconds).annotate({
    description:
      "HTML frame or specimen only. Seek CSS keyframes to this millisecond on the canvas clock. Shorter animations hold at the end.",
  }),
  reduced: Schema.optional(Schema.Boolean).annotate({
    description:
      "HTML frame or specimen only. Use true for the settled reduced-motion state, without atMs.",
  }),
})

export const ToolCall = Schema.Union([
  Schema.Struct({ tool: Schema.tag("propose"), ...ProposalBatch.fields }),
  Schema.Struct({ tool: Schema.tag("work"), ...WorkQuery.fields }),
  Schema.Struct({ tool: Schema.tag("guide"), topic: Schema.optional(GuideTopic) }),
  Schema.Struct({ tool: Schema.tag("overview"), ...ReferenceQuery.fields }),
  Schema.Struct({
    tool: Schema.tag("view"),
    ...FrameMotion.fields,
    path: Schema.String,
    theme: Schema.optional(Theme),
    detail: Schema.optional(Schema.String),
    startMs: Schema.optional(Milliseconds).annotate({
      description: "Recording timestamp in Replay milliseconds. Supply a detail ID.",
    }),
    endMs: Schema.optional(Milliseconds).annotate({
      description: "Optional end of a range, after startMs.",
    }),
    region: Schema.optional(FilmRegion).annotate({
      description:
        "With startMs, crop each frame to a fixed rectangle in the original recording box (CSS pixels). The result identifies its page position at each sampled time.",
    }),
    targetId: Schema.optional(Schema.Int).annotate({
      description: "Optional tracked element ID from comments or view.",
    }),
    motion: Schema.optional(Schema.Boolean),
    selector: Schema.optional(Schema.String),
    full: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ tool: Schema.tag("comments"), ...CommentsQuery.fields }),
  Schema.Struct({
    tool: Schema.tag("reply"),
    agent: Schema.String,
    id: Schema.String,
    text: Schema.String,
    resolve: Schema.optional(Schema.Boolean),
  }),
])
export type ToolCall = typeof ToolCall.Type

/** Who is calling, for the session log. */
export const ToolMeta = Schema.Struct({
  client: Schema.optional(
    Schema.Struct({ name: Schema.String, version: Schema.optional(Schema.String) }),
  ),
  protocol: Schema.optional(Schema.String),
  bridgePid: Schema.optional(Schema.Number),
  cwd: Schema.optional(Schema.String),
  /** The project param as the agent passed it, if any. */
  project: Schema.optional(Schema.String),
})
export type ToolMeta = typeof ToolMeta.Type

export const ToolRequest = Schema.Struct({ call: ToolCall, meta: Schema.optional(ToolMeta) })
export type ToolRequest = typeof ToolRequest.Type

export const ToolResult = Schema.Struct({
  text: Schema.String,
  /** Base64 PNG. */
  png: Schema.optional(Schema.String),
})
export type ToolResult = typeof ToolResult.Type

/** Non-200 responses carry a self-contained message (what went wrong + the fix). */
export const ToolFailure = Schema.Struct({ error: Schema.String })
