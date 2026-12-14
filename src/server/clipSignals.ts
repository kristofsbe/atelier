import type { Trace } from "../shared/contract.ts"
import type { ClipSignals } from "../shared/librarySchema.ts"
import { replayMs } from "../shared/timeline.ts"

// Keep only reusable measurements. A sample is an observation at an instant,
// not the start of an animation, or proof that it was triggered by a click.
export function clipSignals(trace: Trace, duration: number): ClipSignals {
  const counts = new Map<string, { startMs: number; timing: string; count: number }>()
  const colors = new Map<string, number>()
  let canvas = false,
    svg = false,
    engine: string | undefined
  const webgl = trace.graphics?.windows.find((w) => w.draws > 0)?.version
  const timed = (ms: number, durationMs: number, easing: string, delay = 0) => {
    if (
      !(durationMs >= 1 && durationMs <= 360000) ||
      !Number.isFinite(delay) ||
      !/^(?:ease(?:-in-out|-in|-out)?|linear|(?:cubic-bezier|steps)\([-+ .0-9,]+\))$/.test(easing)
    )
      return
    const timing = `${Math.round(durationMs)}ms ${easing}${delay ? ` · ${Math.round(delay)}ms delay` : ""}`
    if (timing.length > 130) return
    const previous = counts.get(timing)
    if (previous) {
      previous.count++
      previous.startMs = Math.min(ms, previous.startMs)
    } else if (counts.size < 128) counts.set(timing, { startMs: ms, timing, count: 1 })
  }
  const check = (time: number, css?: Readonly<Record<string, string>>, hasSvg = false) => {
    const ms = Math.round(replayMs(trace, time))
    if (ms > duration) return
    if (hasSvg) svg = true
    if (!css) return
    if (css.tag === "canvas" || css.backingSize) canvas = true
    if (css.declaredEngine && /^three\.js r[1-9]\d{0,3}$/.test(css.declaredEngine))
      engine = css.declaredEngine
    for (const c of [css.color, css.backgroundColor]) {
      if (!c || !/^rgba?\([\d.,% ]{1,35}\)$/.test(c) || (/, 0\)$/.test(c) && c.startsWith("rgba")))
        continue
      if (colors.size < 128 || colors.has(c)) colors.set(c, (colors.get(c) ?? 0) + 1)
    }
    for (const text of css.activeTiming
      ?.slice(0, 180)
      .split(/, (?=[\d.]+ms delay )/)
      .slice(0, 2) ?? []) {
      const match = /^([\d.]+)ms delay (-?[\d.]+)ms (.+)$/.exec(text)
      if (match) timed(ms, Number(match[1]), match[3] ?? "", Number(match[2]))
    }
    for (const key of ["animation 1", "animation 2", "animation 3"]) {
      const raw = css[key]
      if (!raw || raw.length > 512) continue
      try {
        const a = JSON.parse(raw)
        if (typeof a?.duration === "number" && typeof a.easing === "string")
          timed(ms, a.duration, a.easing, Number(a.delay ?? 0))
      } catch {
        /* Partial measurements from older traces are optional. */
      }
    }
  }
  for (const s of trace.samples) check(s.ms, s.css, s.svg.length > 0)
  for (const t of trace.tracks ?? []) for (const c of t.changes) check(c.ms, c.css, !!c.svg?.length)
  return {
    canvas: canvas || !!webgl,
    svg,
    ...(trace.marks?.length
      ? { marks: trace.marks.filter((ms) => ms <= duration).slice(0, 4) }
      : {}),
    ...(trace.limited || trace.graphics?.limited ? { limited: true } : {}),
    ...(webgl ? { webgl } : {}),
    ...(engine ? { engine } : {}),
    ...(trace.video
      ? {
          video: {
            width: trace.video.width,
            height: trace.video.height,
            frames: trace.video.times.length,
          },
        }
      : {}),
    colors: [...colors]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([color]) => color),
    timings: [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map(({ startMs, timing }) => ({ startMs, timing })),
  }
}
