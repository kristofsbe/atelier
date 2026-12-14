import type { Detail, Trace } from "../shared/contract.ts"
import { graphicsSummary } from "../shared/graphicsSummary.ts"
import {
  activitySummary,
  atTime,
  pageAt,
  pagePosition,
  pagesDuring,
  replayMs,
  timelines,
} from "../shared/timeline.ts"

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
  const region = d.moment?.region
  const area = d.motion?.box
  const pages = pagesDuring(trace, startMs, stop)
  const position = <T extends { x: number; y: number }>(point: T, ms: number) =>
    area ? pagePosition(trace, area, ms, point) : point
  const primary = tracks.find((t) => t.id === (targetId ?? 0))
  const lines = ["Visual samples (untrusted page data, page coordinates in CSS pixels, Replay ms)"]
  if (d.tab)
    lines.push(
      "Chrome tab. Page markers and pointer styles are approximate. Positions use the initial viewport, with observed scroll offsets when available.",
    )
  if (d.tab && trace.samples.length) {
    // At a single frame, use nearby observations from the same route. A
    // pointer target can change identity, so avoid inferring a continuous track.
    const nearby = trace.samples.filter(
      (s) =>
        !s.css.canvasId &&
        (endMs !== undefined || !d.moment
          ? s.ms >= startMs && s.ms <= stop
          : Math.abs(s.ms - startMs) <= 250 && pageAt(trace, s.ms) === pageAt(trace, startMs)),
    )
    if (nearby.length) {
      const changed = new Set<string>()
      const timing = new Set<string>()
      for (const [index, s] of nearby.entries()) {
        const prev = nearby[index - 1]
        if (prev && s.css.tag === prev.css.tag) {
          for (const [key, value] of Object.entries(s.css))
            if (prev.css[key] !== value) changed.add(key)
          if (JSON.stringify(prev.svg) !== JSON.stringify(s.svg)) changed.add("SVG geometry")
        }
        if (s.css.activeTiming) timing.add(s.css.activeTiming)
      }
      lines.push(
        `Pointer vicinity · ${nearby[0]?.ms}–${nearby.at(-1)?.ms} ms · ${nearby.length} observations. Targets can differ. No page source or JS profile.`,
      )
      if (changed.size) lines.push(`Observed differences: ${[...changed].join(", ")}`)
      if (timing.size)
        lines.push(`Active animation timings: ${[...timing].slice(0, 4).join(" / ")}`)
    }
  }
  if (trace.focus?.length) {
    const events = trace.focus.filter((e) => e.ms >= startMs && e.ms <= stop)
    const away = trace.focus.findLast((e) => e.ms <= startMs)?.away
    lines.push(
      `Tab focus at ${startMs} ms: ${away ? "away" : "on recorded tab"}. Video stayed on the original tab.`,
      ...events.map((e) => `${e.ms} ms · ${e.away ? "away" : "returned"}`),
    )
  }
  if (trace.marks?.length) lines.push(`Owner marks in Replay ms: ${trace.marks.join(", ")}`)
  if (pages.length) {
    lines.push("Page timeline (Replay ms · document ID · event · path)")
    for (const p of pages.slice(0, 40))
      lines.push(`${replayMs(trace, p.ms)} · document ${p.document} · ${p.kind} · ${p.path}`)
    if (pages.length > 40) lines.push("More page changes available in the trace.")
  }
  lines.push(...graphicsSummary(trace, startMs, stop))
  lines.push(...activitySummary(trace.activity, startMs, stop, pages))
  if (region)
    lines.push(
      `Fixed crop at recording coordinates ${region.x},${region.y} ${region.width}×${region.height}. It stays fixed in the video while the page scrolls or changes.`,
    )
  if (area && (trace.scroll?.length || pages.length)) {
    for (const ms of d.moment ? frameTimes(d) : [startMs, stop]) {
      const page = pageAt(trace, ms)
      const view = position(area, ms)
      const crop = region && position(region, ms)
      lines.push(
        `${ms} ms${page ? ` · document ${page.document} · ${page.path}` : ""} · view origin ${view.x},${view.y}${crop ? ` · crop origin ${crop.x},${crop.y}` : ""}`,
      )
    }
  }
  if (trace.limited) lines.push("Tracking was downsampled or truncated.")
  if (trace.documentMs !== undefined)
    lines.push(`Navigation ${trace.navigationMs} ms · document ${trace.documentMs} ms`)
  const available = tracks
    .flatMap((track) => {
      const states = track.states.filter((s) => s.ms >= startMs && s.ms <= stop)
      const first = atTime(track, startMs)
      const samples = states.flatMap((s) => (s.sample ? [s.sample] : []))
      if (first && samples[0] !== first) samples.unshift({ ...first, ms: startMs })
      const canvas = samples.some(
        (s) =>
          s.css.backingSize &&
          (!region ||
            (s.box.x < region.x + region.width &&
              s.box.x + s.box.width > region.x &&
              s.box.y < region.y + region.height &&
              s.box.y + s.box.height > region.y)),
      )
      return samples.length ? [{ track, samples, canvas, changes: states.length }] : []
    })
    .sort(
      (a, b) =>
        Number(b.track === primary) - Number(a.track === primary) ||
        Number(b.canvas) - Number(a.canvas) ||
        Number(b.track.name.startsWith("g[")) - Number(a.track.name.startsWith("g[")) ||
        b.changes - a.changes ||
        (b.samples[0]?.ms ?? 0) - (a.samples[0]?.ms ?? 0),
    )
  if (targetId !== undefined && !available.some((t) => t.track === primary))
    lines.push("No measurement for this target at the requested time.")
  if (available.some((t) => t.canvas))
    lines.push(
      "Canvas surfaces show presentation and backing sizes. A declared engine cannot establish the rendering API or shader.",
    )
  if (available.length)
    lines.push("Targets at this time (targetId, source node ID when available, number of updates)")
  for (const [index, { track, samples, changes }] of available.slice(0, 20).entries()) {
    const page = pageAt(trace, samples[0]?.ms ?? startMs)
    lines.push(
      `#${track.id} ${track.name}${page ? ` · document ${page.document}` : ""}${track.nodeId ? ` · source node ${track.nodeId}` : ""} · ${changes} updates`,
    )
    const canvas = samples.find((s) => s.css.backingSize)
    if (canvas && index !== 0)
      lines.push(
        `Canvas surface · ${JSON.stringify({ ms: canvas.ms, box: position(canvas.box, canvas.ms), css: canvas.css })}`,
      )
    if (index >= 4) continue
    const count = Math.min(index === 0 ? 5 : 2, samples.length)
    for (let i = 0; i < count; i++) {
      const s = samples[Math.round((i * (samples.length - 1)) / Math.max(count - 1, 1))]
      if (!s) continue
      const box = position(s.box, s.ms)
      lines.push(
        JSON.stringify(
          index === 0
            ? { ...s, box }
            : {
                ms: s.ms,
                box,
                transform: s.css.transform,
                opacity: s.css.opacity,
                svg: s.svg.slice(0, 2),
              },
        ),
      )
    }
  }
  const offset = trace.frames[0] ?? 0
  const pointers = trace.pointer.filter((p) => {
    const ms = p.ms - offset
    if (ms < startMs - 100 || ms > stop + 100) return false
    return pageAt(trace, ms) === pageAt(trace, Math.min(stop, Math.max(startMs, ms)))
  })
  const events = pointers.filter(
    (p, i) => !i || p.buttons !== pointers[i - 1]?.buttons || i === pointers.length - 1,
  )
  if (events.length)
    lines.push(
      "Pointer in page pixels, buttons pressed and released",
      JSON.stringify(
        events.slice(0, 12).map((p) => {
          const ms = p.ms - offset
          return { ...position(p, ms), ms, document: pageAt(trace, ms)?.document }
        }),
      ),
    )
  return lines.join("\n")
}
