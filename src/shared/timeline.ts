import {
  type Activity,
  type Box,
  type Detail,
  JS_WINDOW_MS,
  type Moment,
  type PageMarker,
  RECORD_BYTES,
  RECORD_MS,
  type Sample,
  type Trace,
} from "./contract.ts"

export const timecode = (ms: number) => {
  const t = Math.max(0, Math.round(ms))
  return `${Math.floor(t / 60000)}:${String(Math.floor(t / 1000) % 60).padStart(2, "0")}.${String(t % 1000).padStart(3, "0")}`
}
export const momentLabel = (m: Moment) =>
  timecode(m.startMs) +
  (m.endMs === undefined ? "" : `–${timecode(m.endMs)}`) +
  (m.name ? ` · ${m.name}` : "") +
  (m.region
    ? ` · Fixed area ${m.region.width}×${m.region.height} · recording x ${m.region.x}, y ${m.region.y}`
    : "")

const latest = <T extends { ms: number }>(events: readonly T[], ms: number) => {
  let low = 0,
    high = events.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if ((events[mid]?.ms ?? Infinity) <= ms) low = mid + 1
    else high = mid
  }
  return events[low - 1]
}

export const replayMs = (trace: Trace, ms: number) => Math.max(0, ms - (trace.frames[0] ?? 0))
const traceMs = (trace: Trace, ms: number) => ms + (trace.frames[0] ?? 0)
export const pageAt = (trace: Trace, ms: number) => latest(trace.pages ?? [], traceMs(trace, ms))

// Chrome fits the tab into the encoded frame with centered padding. Keep
// fractional edges until sampling pixels. Never infer bars from page colours.
export const tabContent = (view: Pick<Box, "width" | "height">, width: number, height: number) => {
  const scale = Math.min(width / view.width, height / view.height)
  const w = Math.min(width, view.width * scale)
  const h = Math.min(height, view.height * scale)
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h }
}

// Navigation commits before the renderer paints and the encoder receives its
// first new raster. Use actual capture cadence, including on a busy machine.
export const markerLanding = (trace: Trace, index: number, duration: number) => {
  const marker = trace.pages?.[index]
  if (!marker || !index) return 0
  const next = trace.pages?.[index + 1]
  const start = Math.min(duration, replayMs(trace, marker.ms))
  const end = next ? Math.min(duration, replayMs(trace, next.ms)) : duration
  let low = 0,
    high = trace.frames.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if ((trace.frames[mid] ?? 0) <= marker.ms) low = mid + 1
    else high = mid
  }
  const frame = trace.frames[low + 2]
  const landing = frame === undefined ? end : replayMs(trace, frame)
  return Math.min(landing, start + Math.floor((end - start) / 2))
}
export const pagesDuring = (trace: Trace, start: number, end: number) => {
  const first = pageAt(trace, start)
  return (trace.pages ?? []).filter((p) => {
    const ms = replayMs(trace, p.ms)
    return p === first || (ms > start && ms <= end)
  })
}

// Video overlays and saved crops stay relative to the original recording box.
// Only translate back to page coordinates for a measurement at a specific time.
type Point = Pick<Box, "x" | "y">
export const pagePosition = <T extends Point>(trace: Trace, area: Box, ms: number, point: T) => {
  const origin = latest(trace.scroll ?? [], traceMs(trace, ms))
  if (!origin) return point
  return { ...point, x: point.x + origin.x - area.x, y: point.y + origin.y - area.y }
}

export const pointerAt = (trace: Trace, ms: number) => {
  const p = latest(trace.pointer, traceMs(trace, ms))
  const marker = pageAt(trace, ms)
  return p && (!marker || p.ms >= marker.ms) ? p : undefined
}

export function activitySummary(
  activity: Activity | undefined,
  start: number,
  end = start,
  pages?: readonly PageMarker[],
) {
  if (!activity) return []
  const top = new Map<number | undefined, Map<string, number>>()
  const documents = new Set(pages?.map((p) => p.document))
  for (const window of activity) {
    if (window.ms > end) break
    if (window.ms + JS_WINDOW_MS <= start) continue
    if (window.document !== undefined && documents.size && !documents.has(window.document)) continue
    const calls = top.get(window.document) ?? new Map<string, number>()
    top.set(window.document, calls)
    for (const call of window.calls) {
      const label = `${call.caller ? `${call.caller} → ` : ""}${call.name} · line ${call.line}, column ${call.column}`
      calls.set(label, (calls.get(label) ?? 0) + call.count)
    }
  }
  const span = `${timecode(Math.floor(start / JS_WINDOW_MS) * JS_WINDOW_MS)}–${timecode((Math.floor(end / JS_WINDOW_MS) + 1) * JS_WINDOW_MS)}`
  return [
    `Page JS · ${span} · sampled stacks across the page (nearest named caller → function), including unrelated work. Samples cannot identify what drew a pixel.`,
    ...(top.size
      ? [...top].slice(0, 20).flatMap(([document, calls]) =>
          [...calls]
            .sort((a, b) => b[1] - a[1])
            .slice(0, top.size === 1 ? 6 : 3)
            .map(
              ([label, n]) =>
                `${document === undefined ? "" : `Document ${document} · `}${label} · ${n} sample${n === 1 ? "" : "s"}`,
            ),
        )
      : ["No named functions sampled in this window."]),
  ]
}

export interface Timeline {
  id: number
  name: string
  nodeId?: number | undefined
  states: readonly { ms: number; sample: Sample | null }[]
}

// An opt-in tab observer multiplexes canvas updates and hover measurements
// in the existing samples array. Surface IDs restart with each installation.
export function tabCanvasTracks(trace: Trace): Timeline[] {
  const boundaries = (trace.pages ?? []).filter((p) => p.kind !== "route")
  const tracks: Timeline[] = []
  const active = new Map<string, Timeline["states"][number][]>()
  let index = 0
  const advance = (time: number) => {
    while (index < boundaries.length && (boundaries[index]?.ms ?? Infinity) <= time) {
      const ms = replayMs(trace, boundaries[index++]?.ms ?? 0)
      for (const states of active.values()) states.push({ ms, sample: null })
      active.clear()
    }
  }
  for (const s of trace.samples) {
    const id = s.css.canvasId
    if (!id) continue
    advance(s.ms)
    const ms = replayMs(trace, s.ms)
    let states = active.get(id)
    if (s.css.visibility === "hidden") {
      states?.push({ ms, sample: null })
      continue
    }
    if (!states) {
      states = []
      active.set(id, states)
      tracks.push({ id: tracks.length + 1, name: "canvas", states })
    }
    states.push({ ms, sample: { ...s, ms } })
  }
  advance(Infinity)
  return tracks
}

// Source timestamps start at the record gesture. Replay time starts with the first video frame.
export const timelines = (trace: Trace, d?: Detail): Timeline[] => {
  const tracks: Timeline[] = []
  const samples = d?.tab ? trace.samples.filter((s) => !s.css.canvasId) : trace.samples
  if (samples.length) {
    const first = samples[0]?.ms ?? 0
    // Drop the heartbeat left behind at a document boundary or pause. If a
    // new sample shares its timestamp, that measurement takes precedence.
    const states: Timeline["states"][number][] = (trace.pages ?? [])
      .filter((p) => p.ms > first && p.kind !== "route")
      .map((p) => ({ ms: replayMs(trace, p.ms), sample: null }))
    for (const s of samples) {
      const ms = replayMs(trace, s.ms)
      states.push({ ms, sample: { ...s, ms } })
    }
    states.sort((a, b) => a.ms - b.ms)
    tracks.push({
      id: 0,
      nodeId: trace.pickedNode,
      name: d?.tab ? "Pointer target" : (d?.element ?? "Picked element"),
      states,
    })
  }
  if (d?.tab) tracks.push(...tabCanvasTracks(trace))
  for (const t of trace.tracks ?? []) {
    let last: Sample | null = null
    const states = t.changes.map((c) => {
      const ms = replayMs(trace, c.ms)
      const box = c.box === undefined ? last?.box : c.box
      const css: Record<string, string> = { ...last?.css, ...c.css }
      for (const k of Object.keys(css)) if (!css[k]) delete css[k]
      last = box ? { ms, box, css, svg: c.svg ?? last?.svg ?? [] } : null
      return { ms, sample: last }
    })
    tracks.push({ id: t.id, name: t.name, nodeId: t.nodeId, states })
  }
  return tracks
}

export const atTime = (track: Timeline, ms: number) => {
  const sample = latest(track.states, ms)?.sample
  // The original locked-element trace uses a 200 ms heartbeat.
  return sample && (track.id !== 0 || ms - sample.ms < 400) ? sample : null
}

export const visibleAt = (tracks: Timeline[], ms: number) =>
  tracks
    .flatMap((track) => {
      const sample = atTime(track, ms)
      return sample ? [{ track, sample }] : []
    })
    .sort((a, b) => {
      const score = ({ track, sample }: typeof a) =>
        sample.box.width * sample.box.height * (track.name.startsWith("g[") ? 0.05 : 1)
      return score(a) - score(b)
    })

export const recordingNotice = (motion: Detail["motion"]) => {
  if (!motion || motion.endedBy === "manual") return ""
  if (motion.endedBy === "navigation") return "Saved when the tab left the site."
  if (motion.endedBy === "closed") return "Saved when tab capture ended."
  if (!motion.endedBy)
    return "Older recording. Retina video may be cropped and highlights may be offset. Record again for full coverage."
  const limit =
    motion.endedBy === "time" ? `${RECORD_MS / 60000}-minute` : `${RECORD_BYTES / 1000000} MB`
  return `Saved automatically at the ${limit} limit.`
}
