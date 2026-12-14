import type { Trace } from "../shared/contract.ts"
import type { ClipSignals } from "../shared/librarySchema.ts"
import { RECORD_MS } from "../shared/quality.ts"
import { replayMs } from "../shared/timeline.ts"

// Allow only computed CSS values. Trace strings can also come from old files.
// Keep the numeric grammar narrow, including Chrome's exponential notation.
function cssNumber(text: string) {
  if (!/^[+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?$/i.test(text)) return NaN
  const n = Number(text)
  return Math.abs(n) <= 1e6 ? n : NaN
}

function validEasing(value: string) {
  if (/^(?:ease(?:-in-out|-in|-out)?|linear|step-start|step-end)$/.test(value)) return true
  const fn = /^(steps|cubic-bezier|linear)\(([a-zA-Z0-9.,% +-]+)\)$/.exec(value)
  if (!fn?.[2]) return false
  const args = fn[2].split(",").map((s) => s.trim())
  if (fn[1] === "steps") {
    const [count = "", position = "end"] = args
    return (
      args.length <= 2 &&
      /^\+?\d+$/.test(count) &&
      cssNumber(count) >= (position === "jump-none" ? 2 : 1) &&
      /^(?:start|end|jump-(?:start|end|none|both))$/.test(position)
    )
  }
  if (fn[1] === "cubic-bezier")
    return (
      args.length === 4 &&
      args.map(cssNumber).every((n, i) => (i % 2 ? Number.isFinite(n) : n >= 0 && n <= 1))
    )
  return (
    args.length >= 2 &&
    args.every((stop) => {
      const [output = "", ...positions] = stop.split(/ +/)
      return (
        Number.isFinite(cssNumber(output)) &&
        positions.length <= 2 &&
        positions.every((p) => p.endsWith("%") && Number.isFinite(cssNumber(p.slice(0, -1))))
      )
    })
  )
}

function validColor(value: string) {
  if (value.length > 45) return false
  const fn = /^(rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\(([a-zA-Z0-9.,% +/-]+)\)$/.exec(value)
  if (!fn?.[1] || !fn[2]) return false
  const name = fn[1]
  const legacy = fn[2].includes(",")
  if (legacy && !/^(?:rgba?|hsla?)$/.test(name)) return false
  const [body = "", alpha, extra] = fn[2].split("/")
  if (extra !== undefined || (legacy && alpha !== undefined)) return false
  const channels = body.trim().split(legacy ? / *, */ : / +/)
  if (
    name === "color" &&
    !/^(?:srgb|srgb-linear|display-p3|display-p3-linear|a98-rgb|prophoto-rgb|rec2020|xyz(?:-d50|-d65)?)$/.test(
      channels.shift() ?? "",
    )
  )
    return false
  const opacity = legacy && channels.length === 4 ? channels.pop() : alpha?.trim()
  if (opacity !== undefined) {
    const n = cssNumber(opacity.replace(/%$/, ""))
    if (!(n > 0 && n <= (opacity.endsWith("%") ? 100 : 1))) return false
  }
  if (channels.length !== 3) return false
  if (
    legacy &&
    name.startsWith("rgb") &&
    channels.some((c) => c.endsWith("%")) &&
    !channels.every((c) => c.endsWith("%"))
  )
    return false
  return channels.every((part, i) => {
    if (!legacy && part === "none") return true
    if ((name.startsWith("h") && i === 0) || (name.endsWith("ch") && i === 2))
      return Number.isFinite(cssNumber(part.replace(/(?:deg|grad|rad|turn)$/, "")))
    const n = cssNumber(part.replace(/%$/, ""))
    const percent = part.endsWith("%")
    if (name.startsWith("rgb")) return n >= 0 && n <= (percent ? 100 : 255)
    if (name.startsWith("h")) return percent && n >= 0 && n <= 100
    if (name !== "color" && i === 0)
      return n >= 0 && n <= (percent || !name.startsWith("ok") ? 100 : 1)
    return Number.isFinite(n) && !(name.endsWith("ch") && n < 0)
  })
}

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
      !(durationMs >= 1 && durationMs <= RECORD_MS) ||
      !(Math.abs(delay) <= RECORD_MS) ||
      easing.length > 130 ||
      !validEasing(easing)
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
    if (!Number.isSafeInteger(ms) || ms > duration) return
    if (hasSvg) svg = true
    if (!css) return
    if (css.tag === "canvas" || css.backingSize) canvas = true
    if (css.declaredEngine && /^three\.js r[1-9]\d{0,3}$/.test(css.declaredEngine))
      engine = css.declaredEngine
    for (const c of [css.color, css.backgroundColor]) {
      if (!c || !validColor(c)) continue
      if (colors.size < 128 || colors.has(c)) colors.set(c, (colors.get(c) ?? 0) + 1)
    }
    // Only a new duration followed by "ms delay" separates effects.
    // Commas inside linear(), steps() and cubic-bezier() belong to the easing.
    const active = css.activeTiming
    if (active && active.length <= 180) {
      for (const text of active.split(/, *(?=[0-9.eE+-]+ms delay )/, 2)) {
        const match = /^([0-9.eE+-]+)ms delay ([0-9.eE+-]+)ms (.+)$/.exec(text)
        if (match) timed(ms, cssNumber(match[1] ?? ""), match[3] ?? "", cssNumber(match[2] ?? ""))
      }
    }
    for (const key of ["animation 1", "animation 2", "animation 3"]) {
      const raw = css[key]
      if (!raw || raw.length > 512) continue
      try {
        const a = JSON.parse(raw)
        if (
          typeof a?.duration === "number" &&
          typeof a.easing === "string" &&
          (a.delay === undefined || typeof a.delay === "number")
        )
          timed(ms, a.duration, a.easing, a.delay)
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
