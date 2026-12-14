import { type Box, MAX_OBSERVATIONS, type PixelStudy } from "../shared/contract.ts"

type Sample = PixelStudy["samples"][number]
type Point = NonNullable<Sample["point"]>
type Read = (box: Box, width: number, height: number) => Uint8ClampedArray
const tenth = (n: number) => Math.round(n * 10) / 10
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
const radius = 32
const tile = 16

export function around(area: Box, x: number, y: number, size = 21): Box {
  const width = Math.min(size, area.width)
  const height = Math.min(size, area.height)
  return {
    x: clamp(Math.floor(x - width / 2 + 0.5), area.x, area.x + area.width - width),
    y: clamp(Math.floor(y - height / 2 + 0.5), area.y, area.y + area.height - height),
    width,
    height,
  }
}

function variance(data: Uint8ClampedArray) {
  let total = 0
  for (let c = 0; c < 3; c++) {
    let sum = 0
    let square = 0
    for (let i = c; i < data.length; i += 4) {
      const n = data[i] ?? 0
      sum += n
      square += n * n
    }
    const count = data.length / 4
    total += square / count - (sum / count) ** 2
  }
  return total / 3
}

// Match an immutable patch in a small search window. Never update the template
// with an uncertain match or jump to a similar object after losing the trail.
function tracker(area: Box, region: Box, read: Read) {
  const x = region.x + region.width / 2
  const y = region.y + region.height / 2
  const patch = around(area, x, y)
  const template = read(patch, patch.width, patch.height)
  const contrast = variance(template)
  const seed = contrast < 4 ? undefined : { x, y, confidence: 100 }
  function next(read: Read, previous: Point): Point | undefined {
    const left = Math.round(patch.x + previous.x - x)
    const top = Math.round(patch.y + previous.y - y)
    const sx = Math.max(area.x, left - radius)
    const sy = Math.max(area.y, top - radius)
    const width = Math.min(area.x + area.width, left + patch.width + radius) - sx
    const height = Math.min(area.y + area.height, top + patch.height + radius) - sy
    const data = read({ x: sx, y: sy, width, height }, width, height)
    const cols = width - patch.width + 1
    const rows = height - patch.height + 1
    const errors = new Float32Array(cols * rows)
    let best = Infinity
    let bx = 0
    let by = 0
    // Score every whole-pixel translation on a sparse RGB grid. Keep the
    // runner-up outside the winning neighbourhood to detect repeated textures.
    for (let v = 0; v < rows; v++) {
      for (let u = 0; u < cols; u++) {
        let sum = 0
        for (let j = 0; j < patch.height; j += 2) {
          let a = 4 * j * patch.width
          let b = 4 * ((v + j) * width + u)
          for (let i = 0; i < patch.width; i += 2, a += 8, b += 8) {
            for (let c = 0; c < 3; c++) sum += ((template[a + c] ?? 0) - (data[b + c] ?? 0)) ** 2
          }
        }
        errors[v * cols + u] = sum
        if (sum < best) {
          best = sum
          bx = u
          by = v
        }
      }
    }
    let second = Infinity
    for (let k = 0; k < errors.length; k++)
      if (Math.abs((k % cols) - bx) > 3 || Math.abs(Math.floor(k / cols) - by) > 3)
        second = Math.min(second, errors[k] ?? Infinity)
    const scale = 3 * Math.ceil(patch.width / 2) * Math.ceil(patch.height / 2) * contrast
    const confidence = Math.round(100 * Math.min(1 - best / scale, (second - best) / (second + 1)))
    if (confidence < 32 || !Number.isFinite(confidence)) return

    // The local minimum between neighbouring pixels resolves slow, subpixel motion.
    const refine = (i: number, step: number) => {
      if (best === 0) return 0
      const a = errors[i - step] ?? best
      const b = errors[i + step] ?? best
      const curve = a + b - 2 * best
      return curve > 0 ? clamp((a - b) / (2 * curve), -0.5, 0.5) : 0
    }
    const k = by * cols + bx
    const dx = bx && bx < cols - 1 ? refine(k, 1) : 0
    const dy = by && by < rows - 1 ? refine(k, cols) : 0
    return {
      x: tenth(x + sx + bx - patch.x + dx),
      y: tenth(y + sy + by - patch.y + dy),
      confidence,
    }
  }
  return { seed, next }
}

function observe(data: Uint8ClampedArray, previous?: Uint8ClampedArray) {
  let color = "#"
  let delta = 0
  for (let c = 0; c < 3; c++) {
    let sum = 0
    for (let i = c; i < data.length; i += 4) {
      const value = data[i] ?? 0
      sum += value
      delta += Math.abs(value - (previous?.[i] ?? value))
    }
    color += Math.round(sum / (tile * tile))
      .toString(16)
      .padStart(2, "0")
  }
  return { color, change: tenth(delta / (tile * tile * 3)) }
}

// Split the budget proportionally around the seed. Always include both endpoints.
export function studyTimes(start: number, seed: number, end: number) {
  const step = Math.max(1000 / 60, (end - start) / (MAX_OBSERVATIONS - 1))
  const budget = MAX_OBSERVATIONS - 1
  const before = Math.min(
    budget - Number(seed < end),
    Math.max(1, Math.round((seed - start) / step)),
  )
  const after = Math.max(1, Math.round((end - seed) / step))
  const side = (span: number, count: number) =>
    Array.from({ length: span ? count : 0 }, (_, i) => seed + Math.round((span * (i + 1)) / count))
  const earlier = side(start - seed, before)
  const later = side(end - seed, Math.min(budget - earlier.length, after))
  return { earlier, later }
}

export async function trackPixels(
  area: Box,
  region: Box,
  seedMs: number,
  times: ReturnType<typeof studyTimes>,
  frame: (ms: number) => Promise<Read>,
): Promise<PixelStudy> {
  const read = await frame(seedMs)
  const { seed, next } = tracker(area, region, read)
  const frames = [{ ms: seedMs, point: seed, data: read(region, tile, tile) }]
  for (const side of [times.earlier, times.later]) {
    let point: Point | undefined = seed
    for (const ms of side) {
      const pixels = await frame(ms)
      point = point && next(pixels, point)
      frames.push({ ms, point, data: pixels(region, tile, tile) })
    }
  }
  frames.sort((a, b) => a.ms - b.ms)
  const samples = frames.map(({ ms, point, data }, i) => ({
    ms,
    point,
    ...observe(data, frames[i - 1]?.data),
  }))
  return { seedMs, region, samples }
}
