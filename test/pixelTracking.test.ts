import { Schema } from "effect"
import { expect, it } from "vitest"
import { around, studyTimes, trackPixels } from "../src/canvas/pixelTracking.ts"
import { type Box, MAX_OBSERVATIONS, PixelStudy } from "../src/shared/contract.ts"
import { motionStats, motionSummary } from "../src/shared/motionStudy.ts"

const area = { x: 200, y: 120, width: 280, height: 190 }
const region = around(area, 330.5, 210.5)
const times = studyTimes(0, 500, 1000)
const raster =
  (pixel: (x: number, y: number) => number) => (box: Box, width: number, height: number) => {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const c = pixel(box.x + (i * box.width) / width, box.y + (j * box.height) / height)
        data.set([c, 150, 70, 255], 4 * (j * width + i))
      }
    return data
  }

// Synthetic low-contrast, antialiased spot moving less than a pixel per sample.
const spot = (x: number, y: number) => 28 * Math.exp(-(x * x + y * y) / 18)

it("matches subtle movement in both directions in fixed recording coordinates", async () => {
  const result = await trackPixels(area, region, 500, times, async (ms) =>
    raster((x, y) => 120 + spot(x - 330 - (ms - 500) * 0.024, y - 210 + (ms - 500) * 0.012)),
  )
  expect(Schema.is(PixelStudy)(result)).toBe(true)
  expect(result.samples[0]?.ms).toBe(0)
  expect(result.samples.at(-1)?.ms).toBe(1000)
  for (const sample of result.samples) {
    expect(sample.point?.x).toBeCloseTo(330.5 + (sample.ms - 500) * 0.024, 0)
    expect(sample.point?.y).toBeCloseTo(210.5 - (sample.ms - 500) * 0.012, 0)
  }
  expect(motionSummary(result)).toContain("Δx 24, Δy -12")
  expect(motionStats(result).speeds.some((speed) => speed && speed > 20)).toBe(true)
})

it("stops a trail at ambiguity or disappearance and keeps measuring fixed pixels", async () => {
  const result = await trackPixels(area, region, 500, times, async (ms) =>
    raster((x, y) =>
      ms === 450 ? 220 : 120 + spot(x - 330, y - 210) + (ms === 550 ? spot(x - 350, y - 210) : 0),
    ),
  )
  for (const s of result.samples) expect(!!s.point).toBe(s.ms > 450 && s.ms < 550)
  expect(result.samples.find((s) => s.ms === 450)?.color).toBe("#dc9646")
  expect(motionSummary(result)).toContain("Largest frame change")
})

it("reports repeated colour on a featureless wave without inventing motion or a period for a fade", async () => {
  const wave = await trackPixels(area, region, 500, times, async (ms) =>
    raster(() => 140 + 80 * Math.sin((2 * Math.PI * ms) / 250)),
  )
  expect(motionStats(wave).tracked).toHaveLength(0)
  expect(motionSummary(wave)).toContain("cycle ≈ 250 ms")
  const fade = await trackPixels(area, region, 500, times, async (ms) =>
    raster(() => 120 + 0.1 * ms),
  )
  expect(motionSummary(fade)).not.toContain("cycle")
})

it("includes the seed and both bounds within a fixed budget, even near an end", () => {
  for (const end of [1, 11, 100, 1333, 4000, 360000]) {
    for (const seed of [0, 1, end - 1, end, Math.round(end / 3)]) {
      const { earlier, later } = studyTimes(0, seed, end)
      const all = [...earlier.reverse(), seed, ...later]
      expect(all[0]).toBe(0)
      expect(all.at(-1)).toBe(end)
      expect(all.length).toBeLessThanOrEqual(MAX_OBSERVATIONS)
      expect(all.every((ms, i) => ms > (all[i - 1] ?? -1))).toBe(true)
    }
  }
})

it("averages speed across repeated frames without mistaking a slow drift for a pause", () => {
  const study = (position: (i: number) => number) => ({
    seedMs: 0,
    region,
    samples: Array.from({ length: 41 }, (_, i) => ({
      ms: i * 25,
      change: 0,
      color: "#ff0000",
      point: { x: 330 + position(i), y: 210, confidence: 100 },
    })),
  })
  expect(motionStats(study((i) => 2 * Math.floor(i * 0.75))).path).toContain("peak 60 px/s")
  expect(motionStats(study((i) => i * 0.1)).path).not.toContain("still")
  expect(motionStats(study((i) => Math.min(10, i))).path).toContain("still for 750 ms")
})
