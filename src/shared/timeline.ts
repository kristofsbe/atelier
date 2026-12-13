import {
  type Activity,
  type Detail,
  JS_WINDOW_MS,
  type Moment,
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
    ? ` · Fixed area ${m.region.x},${m.region.y} · ${m.region.width}×${m.region.height}`
    : "")

export function activitySummary(activity: Activity | undefined, start: number, end = start) {
  if (!activity) return []
  const top = new Map<string, number>()
  for (const window of activity) {
    if (window.ms > end) break
    if (window.ms + JS_WINDOW_MS <= start) continue
    for (const call of window.calls) {
      const label = `${call.caller ? `${call.caller} → ` : ""}${call.name} · line ${call.line}, column ${call.column}`
      top.set(label, (top.get(label) ?? 0) + call.count)
    }
  }
  const span = `${timecode(Math.floor(start / JS_WINDOW_MS) * JS_WINDOW_MS)}–${timecode((Math.floor(end / JS_WINDOW_MS) + 1) * JS_WINDOW_MS)}`
  return [
    `Page JS · ${span} · sampled stacks across the page (nearest named caller → function), including unrelated work. Samples cannot identify what drew a pixel.`,
    ...(top.size
      ? [...top]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([label, n]) => `${label} · ${n} sample${n === 1 ? "" : "s"}`)
      : ["No named functions sampled in this window."]),
  ]
}

export interface Timeline {
  id: number
  name: string
  nodeId?: number | undefined
  states: readonly { ms: number; sample: Sample | null }[]
}

// Source timestamps start at the record gesture. Replay time starts with the first video frame.
export const timelines = (trace: Trace, d: Detail): Timeline[] => {
  const offset = trace.frames[0] ?? 0
  const tracks: Timeline[] = []
  if (trace.samples.length) {
    tracks.push({
      id: 0,
      nodeId: trace.pickedNode,
      name: d.element ?? "Picked element",
      states: trace.samples.map((s) => {
        const ms = Math.max(0, s.ms - offset)
        return { ms, sample: { ...s, ms } }
      }),
    })
  }
  for (const t of trace.tracks ?? []) {
    let last: Sample | null = null
    const states = t.changes.map((c) => {
      const ms = Math.max(0, c.ms - offset)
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
  let low = 0,
    high = track.states.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if ((track.states[mid]?.ms ?? Infinity) <= ms) low = mid + 1
    else high = mid
  }
  const sample = track.states[low - 1]?.sample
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
  if (!motion.endedBy)
    return "Older recording. Retina video may be cropped and highlights may be offset. Record again for full coverage."
  const limit =
    motion.endedBy === "time" ? `${RECORD_MS / 60000}-minute` : `${RECORD_BYTES / 1000000} MB`
  return `Saved automatically at the ${limit} limit.`
}
