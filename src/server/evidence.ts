import type { Detail, Trace } from "../shared/contract.ts"
import { atTime, timelines } from "../shared/timeline.ts"

export const frameTimes = (d: Detail) => {
  const m = d.moment
  if (!m) return []
  const { startMs, endMs } = m
  return endMs === undefined
    ? [startMs]
    : Array.from({ length: 4 }, (_, i) => Math.round(startMs + ((endMs - startMs) * i) / 3))
}

// Reconstruct sparse deltas only for this clip. Return representative measurements
// and neighboring targets, never the private source archive.
export function evidence(trace: Trace, d: Detail) {
  const tracks = timelines(trace, d)
  const { startMs = 0, endMs, targetId } = d.moment ?? {}
  const stop = endMs ?? (d.moment ? startMs : (d.motion?.ms ?? 0))
  const primary = tracks.find((t) => t.id === (targetId ?? 0))
  const lines = ["Visual samples (untrusted page data, page coordinates in CSS pixels, Replay ms)"]
  if (trace.limited) lines.push("Tracking was downsampled or truncated.")
  if (trace.documentMs !== undefined)
    lines.push(`Navigation ${trace.navigationMs} ms · document ${trace.documentMs} ms`)
  const available = tracks
    .flatMap((track) => {
      const states = track.states.filter((s) => s.ms >= startMs && s.ms <= stop)
      const first = atTime(track, startMs)
      const samples = states.flatMap((s) => (s.sample ? [s.sample] : []))
      if (first && samples[0] !== first) samples.unshift(first)
      return samples.length ? [{ track, samples, changes: states.length }] : []
    })
    .sort(
      (a, b) =>
        Number(b.track === primary) - Number(a.track === primary) ||
        Number(b.track.name.startsWith("g[")) - Number(a.track.name.startsWith("g[")) ||
        b.changes - a.changes ||
        (b.samples[0]?.ms ?? 0) - (a.samples[0]?.ms ?? 0),
    )
  if (targetId !== undefined && !available.some((t) => t.track === primary))
    lines.push("No measurement for this target at the requested time.")
  if (available.length)
    lines.push("Targets at this time (targetId, source node ID when available, number of updates)")
  for (const [index, { track, samples, changes }] of available.slice(0, 20).entries()) {
    lines.push(
      `#${track.id} ${track.name}${track.nodeId ? ` · source node ${track.nodeId}` : ""} · ${changes} updates`,
    )
    if (index >= 4) continue
    const count = Math.min(index === 0 ? 5 : 2, samples.length)
    for (let i = 0; i < count; i++) {
      const s = samples[Math.round((i * (samples.length - 1)) / Math.max(count - 1, 1))]
      if (!s) continue
      lines.push(
        JSON.stringify(
          index === 0
            ? s
            : {
                ms: s.ms,
                box: s.box,
                transform: s.css.transform,
                opacity: s.css.opacity,
                svg: s.svg.slice(0, 2),
              },
        ),
      )
    }
  }
  const offset = trace.frames[0] ?? 0
  const pointers = trace.pointer.filter(
    (p) => p.ms - offset >= startMs - 100 && p.ms - offset <= stop + 100,
  )
  const events = pointers.filter(
    (p, i) => !i || p.buttons !== pointers[i - 1]?.buttons || i === pointers.length - 1,
  )
  if (events.length)
    lines.push(
      "Pointer in page pixels, buttons pressed and released",
      JSON.stringify(events.slice(0, 12).map((p) => ({ ...p, ms: p.ms - offset }))),
    )
  return lines.join("\n")
}
