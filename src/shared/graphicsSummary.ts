import type { Trace } from "./contract.ts"
import { type Graphics, shaderFeatures } from "./graphics.ts"
import { pagesDuring, replayMs } from "./timeline.ts"

// Counts cover whole overlapping windows. Keep surfaces and documents separate
// even when navigation and a draw land in the same quarter second.
export function graphicsSummary(trace: Trace, start: number, end = start) {
  const graphics = trace.graphics
  if (!graphics) return []
  const docs = new Set(pagesDuring(trace, start, end).map((page) => page.document))
  type Window = Graphics["windows"][number]
  const groups = new Map<number, Window[]>()
  for (const w of graphics.windows) {
    if (replayMs(trace, w.ms) > end || replayMs(trace, w.endMs) < start) continue
    if (docs.size && !docs.has(w.document)) continue
    const windows = groups.get(w.nodeId) ?? []
    windows.push(w)
    groups.set(w.nodeId, windows)
  }
  const lines: string[] = []
  for (const windows of [...groups.values()].slice(0, 8)) {
    const first = windows[0]
    const last = windows.at(-1)
    if (!first || !last) continue
    const sum = (field: keyof Window) => windows.reduce((n, w) => n + w[field], 0)
    const peak = (field: keyof Window) => Math.max(...windows.map((w) => w[field]))
    lines.push(
      `WebGL ${first.version} · document ${first.document} · canvas source node ${first.nodeId} · ${replayMs(trace, first.ms)}–${replayMs(trace, last.endMs)} ms`,
      `${sum("draws")} draw calls · ${sum("indexed")} indexed · ${sum("instanced")} instanced · ${sum("triangles")} in triangle modes`,
      `Peak per window · ${peak("programs")} programs · ${peak("vertexShaders")} vertex shaders · ${peak("fragmentShaders")} fragment shaders`,
      `${sum("uniforms")} uniform writes · ${sum("changed")} changed · ${sum("matrices")} matrix writes · ${sum("transforms")} matrix changes`,
    )
    for (const stage of ["vertex", "fragment"] as const) {
      const mask = windows.reduce((bits, w) => bits | w[`${stage}Features`], 0)
      const features = shaderFeatures.filter((_, i) => mask & (1 << i))
      if (features.length)
        lines.push(`Shader hints · ${stage} · ${features.join(", ")} (may include inactive code)`)
    }
    if (sum("translations") || sum("basisChanges"))
      lines.push(
        `Model or view matrices · ${sum("translations")} translation changes · ${sum("basisChanges")} basis changes (rotation, scale or shear)`,
      )
    if (sum("views") || sum("projections") || sum("cameraPositions"))
      lines.push(
        `Uniform changes · viewMatrix ${sum("views")} · projectionMatrix ${sum("projections")} · cameraPosition ${sum("cameraPositions")}`,
      )
    const exposed = windows.findLast((w) => w.camera || w.scene)
    if (exposed) {
      const camera = [
        ["", "perspective camera", "orthographic camera", "camera"][exposed.camera],
        exposed.fov ? `field of view ≈${exposed.fov}°` : "",
        exposed.zoomPercent ? `zoom ≈${exposed.zoomPercent / 100}×` : "",
      ]
        .filter(Boolean)
        .join(" · ")
      const scene = exposed.scene ? `scene with ${exposed.children} direct children` : ""
      lines.push(`Page globals (unverified) · ${[camera, scene].filter(Boolean).join(" · ")}`)
    }
  }
  if (!lines.length) lines.push("No WebGL draw calls observed in this interval.")
  if (graphics.limited || groups.size > 8) lines.push("Graphics coverage is incomplete.")
  lines.push(
    "Approximate windows for visible canvases. Calls can fail or draw offscreen. Uniform comparisons cover one tuple per write. Workers, frames and extensions can be missed.",
  )
  return lines
}
