import { Schema } from "effect"

export const categories = [
  "Typography",
  "Colour",
  "Layout",
  "Navigation",
  "Motion",
  "Illustration",
  "Canvas",
  "3D & WebGL",
] as const
const Category = Schema.Literals(categories)
export type Category = typeof Category.Type

const Tags = Schema.Array(Category).check(Schema.isMaxLength(categories.length))
export const Organization = Schema.Struct({
  path: Schema.String,
  collections: Schema.Array(
    Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(48),
      Schema.isPattern(/^[^,\p{Cc}]+$/u),
    ),
  ).check(Schema.isMaxLength(12)),
  include: Tags,
  exclude: Tags,
})
export type Organization = typeof Organization.Type

/** Only a short index of the visual trace. Never index DOM text, scripts or narration. */
export const ClipSignals = Schema.Struct({
  canvas: Schema.Boolean,
  svg: Schema.Boolean,
  marks: Schema.optional(Schema.Array(Schema.Int).check(Schema.isMaxLength(4))),
  limited: Schema.optional(Schema.Boolean),
  webgl: Schema.optional(Schema.Literals([1, 2])),
  video: Schema.optional(
    Schema.Struct({ width: Schema.Int, height: Schema.Int, frames: Schema.Int }),
  ),
  engine: Schema.optional(Schema.String.check(Schema.isPattern(/^three\.js r[1-9]\d{0,3}$/))),
  timings: Schema.Array(
    Schema.Struct({ startMs: Schema.Int, timing: Schema.String.check(Schema.isMaxLength(130)) }),
  ).check(Schema.isMaxLength(3)),
  colors: Schema.Array(Schema.String.check(Schema.isMaxLength(45))).check(Schema.isMaxLength(3)),
})
export type ClipSignals = typeof ClipSignals.Type
