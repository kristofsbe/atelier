import { Schema } from "effect"
import { expect, it } from "vitest"
import { evidence } from "../src/server/evidence.ts"
import { Journey } from "../src/server/journey.ts"
import { Detail, Trace } from "../src/shared/contract.ts"
import {
  markerLanding,
  pageAt,
  pagePosition,
  pointerAt,
  timelines,
  visibleAt,
} from "../src/shared/timeline.ts"

// The recording starts on a scrolled page, 40 ms after the capture clock starts.
// The marked pixels stay fixed while their position on each page changes.
const area = { x: 200, y: 120, width: 800, height: 500 }
const region = { x: 600, y: 370, width: 120, height: 76 }
const detail = Schema.decodeUnknownSync(Detail)({
  id: "c".repeat(32),
  source: "still",
  pagePath: "/intro",
  box: area,
  motion: { box: area, ms: 2500, fromStart: false },
  moment: { startMs: 530, targetId: 7, region },
})
const trace = Schema.decodeUnknownSync(Trace)({
  frames: [40, 100, 550, 1080],
  pages: [
    { ms: 0, document: 1, path: "/intro", kind: "document" },
    { ms: 150, document: 1, path: "/one", kind: "route" },
    { ms: 350, document: 1, path: "/one", kind: "resume" },
    { ms: 560, document: 2, path: "/two", kind: "document" },
  ],
  scroll: [
    { ms: 0, x: 200, y: 120 },
    { ms: 250, x: 230, y: 420 },
    { ms: 560, x: 200, y: 20 },
    { ms: 1010, x: 200, y: 720 },
  ],
  pointer: [
    { ms: 340, x: 310, y: 200, buttons: 1 },
    { ms: 510, x: 320, y: 200, buttons: 1 },
    { ms: 575, x: 330, y: 200, buttons: 0 },
  ],
  samples: [300, 450].map((ms) => ({ ms, box: region, css: {}, svg: [] })),
  tracks: [{ id: 7, nodeId: 1000015, name: "canvas", changes: [{ ms: 565, box: region }] }],
  activity: [
    { ms: 500, document: 1, calls: [{ name: "intro", line: 2, column: 1, count: 5 }] },
    { ms: 500, document: 2, calls: [{ name: "draw", line: 2, column: 1, count: 7 }] },
  ],
})

it("shares limited visual slots between busy documents", () => {
  const trip = new Journey(area, area)
  const raw = {
    events: [],
    partial: false,
    pointer: [],
    samples: [],
    frames: [],
    tracks: Array.from({ length: 104 }, (_, i) => ({
      id: i + 1,
      name: i < 96 ? "g" : "canvas",
      changes: [{ ms: 0, box: area }],
    })),
  }
  trip.start(Date.now(), "https://walk.test/start")
  trip.append(raw, true)
  trip.advance()
  trip.append(raw, false)
  expect(trip.limited).toBe(true)
  expect(trip.tracks).toHaveLength(104)
  for (const first of [true, false]) {
    const tracks = trip.tracks.filter((t) => t.id < 128 === first)
    expect(tracks.filter((t) => t.name === "g").length).toBeGreaterThan(40)
    expect(tracks.filter((t) => t.name === "canvas").length).toBeGreaterThan(2)
  }
})

it("jumps inside a scene at the captured frame cadence without crossing the next marker", () => {
  const slow = { ...trace, frames: [40, 100, 550, 567, 690, 810, 920] }
  expect(markerLanding(slow, 0, 2500)).toBe(0)
  expect(markerLanding(slow, 1, 2500)).toBe(210)
  expect(markerLanding(slow, 3, 2500)).toBe(770)
  expect(markerLanding(slow, 3, 540)).toBe(530)
})

it("uses the recording clock for routes, scroll and selection boundaries", () => {
  expect(pageAt(trace, 109)?.path).toBe("/intro")
  expect(pageAt(trace, 110)?.path).toBe("/one")
  expect(pagePosition(trace, area, 209, region)).toEqual(region)
  expect(pagePosition(trace, area, 210, region)).toEqual({ ...region, x: 630, y: 670 })
  expect(pageAt(trace, 520)?.path).toBe("/two")
  expect(pagePosition(trace, area, 520, region)).toEqual({ ...region, y: 270 })
  expect(pagePosition(trace, area, 970, region)).toEqual({ ...region, y: 970 })
  const tracks = timelines(trace, detail)
  for (const ms of [310, 520]) {
    expect(pointerAt(trace, ms - 1)?.buttons).toBe(1)
    expect(pointerAt(trace, ms)).toBeUndefined()
    expect(visibleAt(tracks, ms - 1)[0]?.track.id).toBe(0)
    expect(visibleAt(tracks, ms)).toHaveLength(0)
  }
  expect(visibleAt(tracks, 530)[0]?.sample.box).toEqual(region)
})

it("reports current document coordinates and separates JS samples in a shared 250 ms bucket", () => {
  const text = evidence(trace, detail)
  expect(text).toContain("530 ms · document 2 · /two · view origin 200,20 · crop origin 600,270")
  expect(text).toContain("#7 canvas · document 2 · source node 1000015")
  expect(text).toContain('"box":{"x":600,"y":270')
  expect(text).toContain('"x":330,"y":100')
  expect(text).not.toContain('"x":320')
  expect(text).toContain("Document 2 · draw")
  expect(text).not.toContain("Document 1 · intro")
  const range = evidence(trace, { ...detail, moment: { startMs: 150, endMs: 1050, region } })
  expect(range).toContain("110 · document 1 · route · /one")
  expect(range).toContain("310 · document 1 · resume · /one")
  expect(range).toContain("520 · document 2 · document · /two")
  expect(range).toContain("Document 1 · intro")
  expect(range).toContain("Document 2 · draw")
  expect(range).toContain("1050 ms · document 2 · /two · view origin 200,720 · crop origin 600,970")
  expect(range).toContain("Fixed crop at recording coordinates 600,370")
})
