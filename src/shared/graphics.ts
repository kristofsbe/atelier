import { Schema } from "effect"

// Only these counters can cross from the page into graphics evidence. The
// isolated observer supplies timestamps, source node and document identity.
const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000000 }))
export const shaderFeatures = [
  "time",
  "trigonometry",
  "texture sampling",
  "noise",
  "discard",
  "lighting",
  "branches",
  "loops",
] as const
const features = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))
export const DrawStats = Schema.Struct({
  version: Schema.Literals([1, 2]),
  draws: count,
  indexed: count,
  instanced: count,
  triangles: count,
  programs: count,
  vertexShaders: count,
  fragmentShaders: count,
  vertexFeatures: features,
  fragmentFeatures: features,
  uniforms: count,
  changed: count,
  matrices: count,
  transforms: count,
  translations: count,
  basisChanges: count,
  views: count,
  projections: count,
  cameraPositions: count,
  camera: Schema.Literals([0, 1, 2, 3]),
  fov: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 180 })),
  zoomPercent: count,
  scene: Schema.Literals([0, 1]),
  children: count,
})
export const graphicsLimit = 2048
export const Graphics = Schema.Struct({
  limited: Schema.Boolean,
  windows: Schema.Array(
    Schema.Struct({
      ms: count,
      endMs: count,
      document: count,
      nodeId: Schema.Int,
      ...DrawStats.fields,
    }),
  ).check(Schema.isMaxLength(graphicsLimit)),
})
export type Graphics = typeof Graphics.Type
