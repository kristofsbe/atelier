// Bridge ↔ server tool protocol: POST /_atelier/api/tool with a bearer token.
import { Schema } from "effect"

export const GuideTopic = Schema.Literals(["start", "design-system"])

export const ToolCall = Schema.Union([
  Schema.Struct({ tool: Schema.tag("guide"), topic: Schema.optional(GuideTopic) }),
  Schema.Struct({ tool: Schema.tag("overview") }),
  Schema.Struct({
    tool: Schema.tag("view"),
    path: Schema.String,
    selector: Schema.optional(Schema.String),
    full: Schema.optional(Schema.Boolean),
  }),
])
export type ToolCall = typeof ToolCall.Type

export const ToolResult = Schema.Struct({
  text: Schema.String,
  /** Base64 PNG. */
  png: Schema.optional(Schema.String),
})
export type ToolResult = typeof ToolResult.Type

/** Non-200 responses carry a self-contained message (what went wrong + the fix). */
export const ToolFailure = Schema.Struct({ error: Schema.String })
