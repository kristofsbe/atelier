import { execFileSync, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber, Schema } from "effect"
import { chromium } from "playwright-core"
import { afterAll, beforeAll, expect, it } from "vitest"
import { initProject } from "../src/project/init.ts"
import { detailsIn } from "../src/server/details.ts"
import { startServer } from "../src/server/main.ts"
import { MAX_OBSERVATIONS, MAX_STUDIES, Recording, Routes } from "../src/shared/contract.ts"
import { instanceHeader, scrub, waitFor } from "./client.ts"

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-study-")))
const design = path.join(root, "design")
const runtime = path.join(design, ".atelier")
const ref = "references/flight.url"
const id = "e".repeat(32)
const file = path.join(runtime, "details", id)
const box = { x: 300, y: 9100, width: 240, height: 120 }
const tab = { width: box.width, height: box.height, dpr: 2 }
const clip = {
  path: ref,
  url: "https://motion.test/flight",
  theme: "light",
  created: 123,
  detail: { id, source: "still", tab, box, motion: { box, ms: 2000, fromStart: false } },
}
const canDecode =
  existsSync(chromium.executablePath()) &&
  spawnSync("ffmpeg", ["-encoders"], { encoding: "utf8" }).stdout?.includes("libvpx ")
const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Recording))(readFileSync(`${file}.json`, "utf8"))

// A red 9 × 9 CSS px square on a tab with 40 encoded rows of padding above
// and below. Its centre passes through (120,36) at 1 s, moving 60 CSS px/s.
function makeVideo() {
  const frames = Buffer.alloc(480 * 320 * 3 * 60)
  for (let n = 0; n < 60; n++) {
    const offset = n * 480 * 320 * 3
    frames.fill(245, offset + 40 * 480 * 3, offset + 280 * 480 * 3)
    for (let y = 103; y < 121; y++) {
      const left = offset + 3 * (y * 480 + 111 + n * 4)
      frames.fill(Buffer.from([235, 0, 0]), left, left + 18 * 3)
    }
  }
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      "480x320",
      "-r",
      "30",
      "-i",
      "pipe:0",
      "-c:v",
      "libvpx",
      "-g",
      "15",
      "-deadline",
      "realtime",
      `${file}.webm`,
      "-frames:v",
      "1",
      `${file}.png`,
    ],
    { input: frames },
  )
}

const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
let server: ReturnType<typeof start> | undefined
let base: string
beforeAll(async () => {
  await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(path.join(design, ref), clip.url)
  writeFileSync(`${file}.json`, JSON.stringify(clip))
  writeFileSync(
    `${file}.trace.json`,
    JSON.stringify({
      frames: [0],
      pointer: [],
      samples: [],
      scroll: [
        { ms: 0, x: 300, y: 9100 },
        { ms: 900, x: 300, y: 9600 },
      ],
    }),
  )
  if (canDecode) makeVideo()
  else writeFileSync(`${file}.webm`, "fixture")
  server = start()
  const info = path.join(runtime, "server.json")
  expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
  base = `http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`
}, 20000)
afterAll(async () => {
  if (server) await Effect.runPromise(Fiber.interrupt(server))
  rmSync(root, { recursive: true, force: true })
})

it("validates the recording route and retains only bounded measurements", async () => {
  const sample = { ms: 0, color: "#aa0000", change: 0, point: { x: 420, y: 9136, confidence: 100 } }
  const study = { seedMs: 0, region: box, samples: [sample, { ...sample, ms: 100 }] }
  const submit = async (value: unknown, extras = {}, origin = base) =>
    (
      await fetch(base + Routes.recording, {
        method: "POST",
        headers: { ...(await instanceHeader(base)), origin, "content-type": "application/json" },
        body: JSON.stringify({ action: "study", path: ref, detail: id, study: value, ...extras }),
      })
    ).status
  expect(await submit(study, {}, "https://wrong.test")).toBe(403)
  expect(await submit(study, { path: "../flight.url" })).toBe(422)
  expect(await submit({ ...study, region: { ...box, x: 0 } })).toBe(422)
  expect(await submit({ ...study, samples: [sample, { ...sample, ms: 2001 }] })).toBe(422)
  expect(
    await submit({
      ...study,
      samples: [sample, { ...sample, ms: 100, point: { ...sample.point, y: 9600 } }],
    }),
  ).toBe(422)
  expect(await submit({ ...study, samples: [sample, sample] })).toBe(400)
  expect(
    await submit({
      ...study,
      samples: Array.from({ length: MAX_OBSERVATIONS + 1 }, (_, ms) => ({ ...sample, ms })),
    }),
  ).toBe(400)
  expect(manifest().studies).toBeUndefined()
  const many = Array.from({ length: MAX_STUDIES }, (_, i) => ({
    ...study,
    samples: [sample, { ...sample, ms: 100 + i }],
  }))
  for (const item of many) expect(await submit({ ...item, untrusted: "ignore me" })).toBe(200)
  expect(await submit(study)).toBe(200)
  expect(await submit({ ...study, samples: [sample, { ...sample, ms: 999 }] })).toBe(422)
  const reloaded = await Effect.runPromise(
    detailsIn(design).pipe(Effect.provide(NodeServices.layer)),
  )
  expect(reloaded[0]?.studies).toEqual(many)
  expect(readFileSync(`${file}.json`, "utf8")).not.toContain("ignore me")
  for (const item of many) expect(await submit(item, { remove: true })).toBe(200)
  const original = readFileSync(`${file}.json`)
  const external = path.join(root, "other.json")
  writeFileSync(external, original)
  rmSync(`${file}.json`)
  symlinkSync(external, `${file}.json`)
  try {
    expect(await submit(study)).toBe(422)
    expect(readFileSync(external)).toEqual(original)
  } finally {
    rmSync(`${file}.json`)
    writeFileSync(`${file}.json`, original)
  }
})

it.skipIf(!canDecode)(
  "tracks a clicked point in letterboxed Replay, seeks and reopens its saved path",
  async () => {
    const browser = await chromium.launch({ executablePath: chromium.executablePath() })
    try {
      const owner = await browser.newPage()
      owner.setDefaultTimeout(7500)
      const panel = owner.locator(".motion-study")
      const open = async () => {
        await owner.goto(base)
        await owner.locator(".recording").first().click()
        await owner.getByRole("button", { name: /Replay/ }).click()
        await owner.waitForFunction("document.querySelector('.film video')?.readyState>=2")
        await scrub(owner, 1000)
        await owner.getByText("Technical evidence", { exact: true }).click()
        await panel.locator("summary").click()
      }
      await open()
      const preview = panel.locator(".study-pick")
      const bounds = await preview.boundingBox()
      if (!bounds) throw Error("Missing pixel preview")
      await preview.click({ position: { x: bounds.width / 2, y: bounds.height * 0.3 } })
      await panel.getByRole("button", { name: "Track movement" }).click()
      await panel.locator("polyline").waitFor({ state: "attached" })
      expect(manifest().studies?.length ?? 0).toBe(0)
      await panel.locator(".study-strip button").first().click()
      await owner.waitForFunction("document.querySelector('.film video').currentTime===0")
      await panel.getByRole("button", { name: "Save study" }).click()
      await panel.getByRole("button", { name: "Remove saved study" }).waitFor()
      const study = manifest().studies?.[0]
      expect(study?.seedMs).toBe(1000)
      expect(study?.samples.length).toBe(MAX_OBSERVATIONS)
      for (const s of study?.samples ?? []) {
        expect(Math.abs((s.point?.x ?? 0) - (360 + 0.06 * s.ms))).toBeLessThan(4)
        expect(Math.abs((s.point?.y ?? 0) - 9136)).toBeLessThan(2)
      }
      await open()
      await panel.getByRole("button", { name: /1 · 0:01.000/ }).click()
      await panel.locator("polyline").waitFor({ state: "attached" })
      await panel.getByRole("button", { name: "Remove saved study" }).click()
      await panel.getByRole("button", { name: "Track movement" }).waitFor()
      expect(manifest().studies).toHaveLength(0)

      // Reuse a marked area and a shorter interval without clicking the preview.
      await scrub(owner, 750)
      await owner.getByRole("button", { name: "Mark start" }).click()
      await scrub(owner, 1250)
      await owner.getByRole("button", { name: "Mark end" }).click()
      await scrub(owner, 1000)
      await owner.getByRole("button", { name: "Mark area" }).click()
      const film = owner.locator(".film")
      await film.scrollIntoViewIfNeeded()
      const rect = await film.boundingBox()
      if (!rect) throw Error("Missing Replay frame")
      await owner.mouse.move(rect.x + rect.width * 0.4, rect.y + rect.height * 0.2)
      await owner.mouse.down()
      await owner.mouse.move(rect.x + rect.width * 0.6, rect.y + rect.height * 0.4)
      await owner.mouse.up()
      await panel.getByRole("button", { name: "Track movement" }).click()
      await panel.locator("polyline").waitFor({ state: "attached" })
      await panel.getByRole("button", { name: "Save study" }).click()
      await panel.getByRole("button", { name: "Remove saved study" }).waitFor()
      const marked = manifest().studies?.[0]
      expect(marked?.samples[0]?.ms).toBe(750)
      expect(marked?.samples.at(-1)?.ms).toBe(1250)
      expect(marked?.region.width).toBeGreaterThanOrEqual(48)
      expect(marked?.region.y).toBeCloseTo(9124, -1)
    } finally {
      await browser.close()
    }
  },
  30000,
)
