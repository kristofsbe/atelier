import type { PixelStudy } from "./contract.ts"
import { timecode } from "./timeline.ts"

type Sample = PixelStudy["samples"][number]
const tenth = (n: number) => Math.round(n * 10) / 10

// Look for a distinct repeat in the fixed area's mean colour. Require at least
// two cycles and a pronounced difference at intervening lags. A fade is not a loop.
function colorPeriod(samples: readonly Sample[]) {
  const values = samples.map(({ color }) =>
    [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)),
  )
  const difference = (lag: number) => {
    let sum = 0
    for (let i = lag; i < values.length; i++) {
      const earlier = values[i - lag]
      values[i]?.forEach((value, k) => {
        sum += Math.abs(value - (earlier?.[k] ?? 0))
      })
    }
    return sum / (3 * (values.length - lag))
  }
  let peak = 0
  for (let lag = 1; lag <= (values.length - 1) / 2; lag++) {
    const delta = difference(lag)
    peak = Math.max(peak, delta)
    if (lag >= 4 && peak >= 3 && delta < peak * 0.18 && delta < difference(lag + 1)) {
      return Math.round(
        (((samples.at(-1)?.ms ?? 0) - (samples[0]?.ms ?? 0)) * lag) / (values.length - 1),
      )
    }
  }
}

export function motionStats({ samples }: PixelStudy) {
  let distance = 0
  let stationary: Sample | undefined
  let longest = 0
  let fastest = 0
  let strongest = 0
  const tracked = samples.filter((s) => s.point)
  const distances = samples.map(({ point, ms, change }, index) => {
    if (change > (samples[strongest]?.change ?? 0)) strongest = index
    const before = samples[index - 1]
    if (!point || !before?.point) return undefined
    distance += Math.hypot(point.x - before.point.x, point.y - before.point.y)
    stationary ??= before
    const origin = stationary.point
    if (origin && Math.hypot(point.x - origin.x, point.y - origin.y) < 0.5)
      longest = Math.max(longest, ms - stationary.ms)
    else stationary = samples[index]
    return distance
  })
  // The decoder can return a frame twice. Average over ~100 ms to reduce
  // false peaks on the following frame, keeping longer sample intervals intact.
  const speeds = samples.map(({ ms }, index) => {
    const d = distances[index]
    if (d === undefined) return undefined
    let start = index - 1
    while (samples[start - 1]?.point && ms - (samples[start]?.ms ?? 0) < 100) start--
    const dt = ms - (samples[start]?.ms ?? 0)
    if (dt < 100 && (tracked.at(-1)?.ms ?? 0) - (tracked[0]?.ms ?? 0) >= 100) return undefined
    const speed = tenth(((d - (distances[start] ?? 0)) * 1000) / dt)
    fastest = Math.max(fastest, speed)
    return speed
  })
  const first = tracked[0]
  const last = tracked.at(-1)
  const path =
    first?.point && last?.point && first !== last
      ? `${timecode(first.ms)} → ${timecode(last.ms)} · ${tenth(distance)} px travelled · Δx ${tenth(last.point.x - first.point.x)}, Δy ${tenth(last.point.y - first.point.y)} · peak ${fastest} px/s${longest >= 150 ? ` · nearly still for ${longest} ms` : ""}`
      : undefined
  const period = colorPeriod(samples)
  const colors = `Mean colour ${samples[0]?.color} → ${samples.at(-1)?.color}${period ? ` · apparent colour cycle ≈ ${period} ms` : ""}`
  return { speeds, strongest, path, colors, tracked }
}

export function motionSummary(study: PixelStudy) {
  const { samples, region: box } = study
  const { path, colors, strongest, tracked } = motionStats(study)
  const peak = samples[strongest]
  return [
    `Pixel study ${samples[0]?.ms}–${samples.at(-1)?.ms} ms · seed ${study.seedMs} ms · fixed recording area ${box.width}×${box.height} at (${box.x}, ${box.y})`,
    path ?? "No reliable path",
    `${tracked.length}/${samples.length} matched positions · screen motion includes scrolling`,
    colors,
    peak?.change ? `Largest frame change near ${peak.ms} ms` : "No sampled colour change",
  ].join(" · ")
}
