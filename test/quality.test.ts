import { expect, it } from "vitest"
import { captureRate, recordingWarning, videoBitrate } from "../src/shared/quality.ts"
import { videoStats, webmTiming } from "../src/shared/webm.ts"

it("scales the encoding budget to captured pixels and expected motion within fixed bounds", () => {
  expect(videoBitrate(40, 30, 60)).toBe(1_200_000)
  expect(videoBitrate(1280, 720, 30)).toBe(2_600_000)
  expect(videoBitrate(1280, 720, 60)).toBeGreaterThan(videoBitrate(1280, 720, 30))
  expect(videoBitrate(2560, 1600, 60)).toBe(7_500_000)
  expect(captureRate(4, true)).toBe(60)
  expect(captureRate(12, false)).toBe(30)
  expect(captureRate(4)).toBe(30)
  expect(captureRate(8)).toBe(60)
})

it("warns before either the tab time or byte budget runs out", () => {
  expect(recordingWarning(300_000, 107_999_999)).toBe("")
  expect(recordingWarning(324_000, 0)).toContain("6 minutes")
  expect(recordingWarning(130_000, 108_000_000)).toContain("120 MB")
})

// Minimal streaming WebM with audio before video, unknown-sized segment and
// clusters, and compressed bytes that look like the start of another block.
const field = (id: number[], ...bytes: number[]) => [...id, 0x80 + bytes.length, ...bytes]
const cluster = (ms: number) => [0x1f, 0x43, 0xb6, 0x75, 0xff, ...field([0xe7], ms)]
const packet = (id: number, track: number, offset: number, flags = 0) =>
  field([id], 0x80 + track, (offset >> 8) & 255, offset & 255, flags, 0xa3, 0x85, 0x82, 0, 0, 0, 1)
const stream = (...blocks: number[]) =>
  new Uint8Array([
    ...field([0x1a, 0x45, 0xdf, 0xa3]),
    0x18,
    0x53,
    0x80,
    0x67,
    0x01,
    255,
    255,
    255,
    255,
    255,
    255,
    255,
    ...field([0x15, 0x49, 0xa9, 0x66], ...field([0x2a, 0xd7, 0xb1], 0x07, 0xa1, 0x20)),
    ...field(
      [0x16, 0x54, 0xae, 0x6b],
      ...field([0xae], ...field([0xd7], 1), ...field([0x83], 2)),
      ...field(
        [0xae],
        ...field([0xd7], 2),
        ...field([0x83], 1),
        ...field([0xe0], ...field([0xb0], 5, 0), ...field([0xba], 2, 0xd0)),
      ),
    ),
    ...cluster(0),
    ...packet(0xa3, 1, 0),
    ...packet(0xa3, 2, 6, 128),
    ...blocks,
  ])

it("indexes actual presentation times without mistaking audio, invisible or skipped frames for video", () => {
  const bytes = stream(
    ...packet(0xa3, 2, 40),
    ...packet(0xa3, 2, 56, 8),
    ...packet(0xa3, 1, 64),
    ...cluster(200),
    ...field([0xa0], ...packet(0xa1, 2, -10)),
    ...packet(0xa3, 2, 92),
  )
  expect(videoStats(bytes, 200)).toEqual({
    width: 1280,
    height: 720,
    times: [3, 20, 95, 146],
    bitrate: bytes.length * 40,
  })
})

it("leaves unsupported or malformed video available for ordinary playback without a false index", () => {
  expect(webmTiming(new Uint8Array())).toBeUndefined()
  expect(webmTiming(stream().slice(0, -1))).toBeUndefined()
  expect(webmTiming(stream(0xa3, 0xff))).toBeUndefined()
  expect(webmTiming(stream(...packet(0xa3, 2, 50, 2)))).toBeUndefined()
  expect(webmTiming(stream(...packet(0xa3, 2, 2)))).toBeUndefined()
  expect(videoStats(stream(), 0)).toBeUndefined()
})
