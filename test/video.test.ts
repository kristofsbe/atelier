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
import { Effect, Fiber } from "effect"
import { chromium } from "playwright-core"
import { afterAll, beforeAll, expect, it } from "vitest"
import { initProject } from "../src/project/init.ts"
import { startServer } from "../src/server/main.ts"
import { designHeaders } from "../src/server/security.ts"
import { tabContent } from "../src/shared/timeline.ts"
import { frameColor, mcpSession, scrub, waitFor } from "./client.ts"

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-video-")))
const design = path.join(root, "design")
const runtime = path.join(design, ".atelier")
const ref = "references/figure.url"
const id = "a".repeat(32)
const file = path.join(runtime, "details", id)
const encoders = spawnSync("ffmpeg", ["-encoders"], { encoding: "utf8" }).stdout
const vp9 = encoders?.includes("libvpx-vp9")
const vp8 = encoders?.includes("libvpx ")
const tabs = [
  {
    name: "letterbox",
    id: "b".repeat(32),
    width: 1728,
    height: 997,
    region: { x: 1056, y: 330, width: 27, height: 10 },
    // Chrome's 2560×1600 frame with ~61 rows of padding above and below.
    active: "0:60:2560:1478",
    marker: "1564:550:40:14",
  },
  {
    name: "pillarbox",
    id: "c".repeat(32),
    width: 1300,
    height: 1000,
    region: { x: 120, y: 720, width: 10, height: 26 },
    active: "240:0:2080:1600",
    marker: "432:1152:16:42",
  },
]
function makeTab({ name, id, width, height, region, active, marker }: (typeof tabs)[number]) {
  const media = path.join(runtime, "details", id)
  const url = `https://motion.test/${name}`
  const ref = `references/${name}.url`
  const box = { x: 0, y: 0, width, height }
  const detail = {
    id,
    source: "still",
    tab: { width, height, dpr: 2 },
    pagePath: `/${name}`,
    box,
    motion: { box, ms: 2000, fromStart: false, endedBy: "manual" },
  }
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=black:s=2560x1600:r=4:d=2,drawbox=${active}:blue:t=fill,drawbox=${marker}:red:t=fill`,
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    `${media}.webm`,
    "-frames:v",
    "1",
    `${media}.png`,
  ])
  writeFileSync(path.join(design, ref), url)
  writeFileSync(
    `${media}.json`,
    JSON.stringify({ path: ref, url, theme: "light", created: Date.now(), detail }),
  )
  writeFileSync(
    `${media}.trace.json`,
    JSON.stringify({
      frames: [0],
      pointer: [
        { ms: 500, x: region.x + region.width / 2, y: region.y + region.height / 2, buttons: 0 },
      ],
      samples: [{ ms: 500, box: region, css: {}, svg: [] }],
    }),
  )
}
const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
let server: ReturnType<typeof start> | undefined
let base: string

beforeAll(async () => {
  await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
  mkdirSync(path.dirname(file), { recursive: true })
  if (vp8) for (const tab of tabs) makeTab(tab)
  if (vp9) {
    // Mux a finite-duration VP9 clip with a seek index, unlike a streaming MediaRecorder WebM.
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=400x180:r=10:d=3",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=400x180:r=10:d=16",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0,drawbox=x=320:y=130:w=80:h=50:color=red:t=fill",
      "-c:v",
      "libvpx-vp9",
      "-g",
      "10",
      "-speed",
      "5",
      "-an",
      `${file}.webm`,
    ])
    execFileSync("ffmpeg", ["-v", "error", "-i", `${file}.webm`, "-frames:v", "1", `${file}.png`])
    const url = "https://motion.test/page"
    mkdirSync(path.join(runtime, "captures"), { recursive: true })
    for (const name of ["figure.url", "figure.url.dark"]) {
      const cache = path.join(runtime, "captures", name)
      writeFileSync(`${cache}.json`, JSON.stringify({ url, status: "ok" }))
      writeFileSync(`${cache}.png`, readFileSync(`${file}.png`))
    }
    writeFileSync(path.join(design, ref), url)
    const box = { x: 840, y: 39, width: 200, height: 90 }
    const detail = {
      id,
      source: "still",
      box: { ...box, width: 10, height: 10 },
      motion: { box, ms: 19000, fromStart: true },
    }
    writeFileSync(
      `${file}.json`,
      JSON.stringify({ path: ref, url, theme: "light", created: Date.now(), detail }),
    )
    writeFileSync(`${file}.trace.json`, JSON.stringify({ samples: [], frames: [0], pointer: [] }))
  }
  server = start()
  const info = path.join(runtime, "server.json")
  expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
  base = `http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`
}, 20000)

afterAll(async () => {
  if (server) await Effect.runPromise(Fiber.interrupt(server))
  rmSync(root, { recursive: true, force: true })
})

it("streams single video byte ranges after containment checks and retains design headers", async () => {
  const media = `${base}/d/references/clip.mp4`
  const bytes = "0123456789"
  writeFileSync(path.join(design, "references/clip.mp4"), bytes)
  const full = await fetch(media)
  expect(full.status).toBe(200)
  expect(full.headers.get("accept-ranges")).toBe("bytes")
  expect(await full.text()).toBe(bytes)
  const head = await fetch(media, { method: "HEAD", headers: { range: "bytes=0-1" } })
  expect(head.status).toBe(200)
  expect(head.headers.get("content-length")).toBe("10")
  expect(await head.text()).toBe("")
  for (const [range, start, end] of [
    ["bytes=0-0", 0, 0],
    ["bytes=3-5", 3, 5],
    ["bytes=7-", 7, 9],
    ["bytes=-3", 7, 9],
    ["bytes=9-9999999999999999999999", 9, 9],
    ["bytes=-20", 0, 9],
  ] as const) {
    const res = await fetch(media, { headers: { range } })
    expect(res.status).toBe(206)
    expect(res.headers.get("accept-ranges")).toBe("bytes")
    expect(res.headers.get("content-type")).toBe("video/mp4")
    expect(res.headers.get("content-range")).toBe(`bytes ${start}-${end}/10`)
    expect(res.headers.get("content-length")).toBe(String(end - start + 1))
    for (const [key, value] of Object.entries(designHeaders))
      expect(res.headers.get(key)).toBe(value)
    expect(await res.text()).toBe(bytes.slice(start, end + 1))
  }
  for (const range of ["bytes=10-", "bytes=5-3", "bytes=-0", "bytes=-", "bytes=x"]) {
    const res = await fetch(media, { headers: { range } })
    expect(res.status).toBe(416)
    expect(res.headers.get("content-range")).toBe("bytes */10")
    expect(res.headers.get("accept-ranges")).toBe("bytes")
    for (const [key, value] of Object.entries(designHeaders))
      expect(res.headers.get(key)).toBe(value)
    expect(await res.text()).toBe("")
  }
  const headers = { range: "bytes=1-2" }
  writeFileSync(path.join(design, "empty.webm"), "")
  const empty = await fetch(`${base}/d/empty.webm`, { headers })
  expect(empty.status).toBe(416)
  expect(empty.headers.get("content-range")).toBe("bytes */0")
  const conditional = (tag: string) => fetch(media, { headers: { ...headers, "if-range": tag } })
  expect(await (await conditional('"stale"')).text()).toBe(bytes)
  expect(await (await conditional(full.headers.get("etag") ?? "")).text()).toBe("12")
  expect(await (await fetch(media, { headers: { range: "bytes=1-2,4-5" } })).text()).toBe(bytes)
  symlinkSync(path.join(runtime, "server.json"), path.join(design, "private.webm"))
  expect((await fetch(`${base}/d/private.webm`, { headers })).status).toBe(404)
  expect((await fetch(`${base}/d/.atelier/styles.css`, { headers })).status).toBe(200)
})

it.skipIf(!vp9)(
  "decodes the annotated VP9 frame when scrubbing, reopening Review and calling view",
  async () => {
    const browser = await chromium.launch({ channel: "chrome" })
    try {
      const owner = await browser.newPage()
      owner.setDefaultTimeout(7500)
      const prefix = await fetch(`${base}/d/.atelier/details/${id}.webm`, {
        headers: { range: "bytes=0-63" },
      })
      const clip = readFileSync(`${file}.webm`)
      expect(prefix.status).toBe(206)
      expect(prefix.headers.get("content-range")).toBe(`bytes 0-63/${clip.length}`)
      expect(Buffer.from(await prefix.arrayBuffer())).toEqual(clip.subarray(0, 64))
      await owner.goto(base)
      await owner.locator(".recording").filter({ hasText: "First visit" }).click()
      await owner.getByRole("button", { name: /Replay/ }).click()
      await owner.waitForFunction("document.querySelector('.film video')?.readyState>=2")
      await scrub(owner, 5000)
      expect(await owner.evaluate("document.querySelector('.film video').seekable.end(0)")).toBe(19)
      expect(await frameColor(owner)).toBe("blue")
      await scrub(owner, 1000)
      expect(await frameColor(owner)).toBe("red")
      await scrub(owner, 5000)
      // An older clip with no element tracks still accepts a fixed pixel area.
      await owner.getByRole("button", { name: "Mark area" }).click()
      const film = await owner.locator(".pick-frame").boundingBox()
      if (!film) throw Error("Missing replay")
      await owner.mouse.move(film.x + film.width * 0.82, film.y + film.height * 0.76)
      await owner.mouse.down()
      await owner.mouse.move(film.x + film.width * 0.96, film.y + film.height * 0.95)
      await owner.mouse.up()
      await owner.locator(".marked-area").waitFor()
      await owner.getByPlaceholder("Comment on this moment").fill("Blue frame")
      await owner.getByText("Save note", { exact: true }).click()
      await owner.locator(".time-note").waitFor()
      await owner.reload()
      await owner.getByRole("button", { name: "Review" }).click()
      await owner.locator(".entry").filter({ hasText: "Blue frame" }).click()
      await owner.waitForFunction(`(()=>{
      const v=document.querySelector('.film video')
      return v && v.paused && !v.seeking && v.currentTime===5 && v.readyState>=2
    })()`)
      expect(await frameColor(owner)).toBe("blue")
      await owner.locator(".marked-area").waitFor()
      const region = { x: 1005, y: 109, width: 30, height: 15 }
      const { results } = await mcpSession(root, [
        ...[1000, 5000].map((startMs) => ({
          name: "view",
          arguments: { path: ref, detail: id, startMs },
        })),
        { name: "view", arguments: { path: ref, detail: id, startMs: 5000, region } },
        {
          name: "view",
          arguments: { path: ref, detail: id, startMs: 5000, region: { ...region, x: 830 } },
        },
      ])
      expect(await frameColor(owner, results[0]?.content[1]?.data ?? "")).toBe("red")
      expect(await frameColor(owner, results[1]?.content[1]?.data ?? "")).toBe("blue")
      const crop = results[2]?.content[1]?.data ?? ""
      expect(await frameColor(owner, crop)).toBe("red")
      expect(Buffer.from(crop, "base64").readUInt32BE(16)).toBe(60)
      expect(Buffer.from(crop, "base64").readUInt32BE(20)).toBe(30)
      expect(results[3]?.isError).toBe(true)
    } finally {
      await browser.close()
    }
  },
  30000,
)

it("centers only the active tab raster at matching, wider and narrower ratios", () => {
  const wide = tabContent({ width: 1728, height: 997 }, 2560, 1600)
  expect(wide.y).toBeCloseTo(61.48, 2)
  expect(wide.x).toBe(0)
  expect(tabContent({ width: 1300, height: 1000 }, 2560, 1600)).toEqual({
    x: 240,
    y: 0,
    width: 2080,
    height: 1600,
  })
  expect(tabContent({ width: 1280, height: 800 }, 2560, 1600)).toEqual({
    x: 0,
    y: 0,
    width: 2560,
    height: 1600,
  })
})

it.skipIf(!vp8).each(tabs)(
  "aligns $name VP8 pixels, Replay pointers, zoomed notes and MCP crops",
  async ({ name, id, width, height, region }) => {
    const browser = await chromium.launch({ channel: "chrome" })
    try {
      const owner = await browser.newPage({ viewport: { width: 1440, height: 960 } })
      owner.setDefaultTimeout(7500)
      await owner.goto(base)
      await owner.locator(".recording").filter({ hasText: name }).click()
      await owner.getByRole("button", { name: /Replay/ }).click()
      await scrub(owner, 500)
      const cursor = owner.locator(".film .cursor")
      await cursor.waitFor()
      await cursor.click({ force: true })
      await owner.getByText("Focus target", { exact: true }).click()
      const marker = await cursor.boundingBox()
      if (!marker) throw Error("Missing cursor")
      const x = marker.x + marker.width / 2,
        y = marker.y + marker.height / 2
      // Sample the projected video under the pointer after zoom.
      await owner.mouse.move(0, 0)
      const image = await owner.screenshot({
        clip: { x: x - 2, y: y - 2, width: 4, height: 4 },
        style: ".film .cursor,.film .track {visibility:hidden}",
      })
      expect(await frameColor(owner, image.toString("base64"))).toBe("red")
      await owner.getByText("Mark area", { exact: true }).click()
      await owner.mouse.move(x - 35, y - 35)
      await owner.mouse.down()
      await owner.mouse.move(x + 35, y + 35)
      await owner.mouse.up()
      await owner.getByPlaceholder("Comment on this moment").fill(name)
      await owner.getByText("Save note", { exact: true }).click()
      await owner.locator(".time-note").waitFor()
      const { threads } = JSON.parse(readFileSync(path.join(design, "comments.json"), "utf8"))
      const saved = threads.find(
        (t: { anchor: { detail: { id: string } } }) => t.anchor.detail.id === id,
      ).anchor.detail.moment
      expect(saved.targetId).toBe(0)
      const centerX = saved.region.x + saved.region.width / 2
      const centerY = saved.region.y + saved.region.height / 2
      expect(Math.abs(centerX - (region.x + region.width / 2))).toBeLessThanOrEqual(1)
      expect(Math.abs(centerY - (region.y + region.height / 2))).toBeLessThanOrEqual(1)
      await owner.reload()
      await owner.getByRole("button", { name: "Review" }).click()
      await owner.locator(".entry").filter({ hasText: name }).click()
      await owner.locator(".marked-area").waitFor()
      await owner.waitForFunction(
        "document.querySelector('.film video')?.currentTime===.5 && document.querySelector('.film video').readyState>=2",
      )
      const args = { path: `references/${name}.url`, detail: id, startMs: 500 }
      const { results } = await mcpSession(root, [
        { name: "view", arguments: { ...args, region } },
        { name: "view", arguments: { ...args, region: saved.region } },
        { name: "view", arguments: args },
      ])
      for (const result of results.slice(0, 2))
        expect(await frameColor(owner, result?.content[1]?.data ?? "")).toBe("red")
      const full = Buffer.from(results[2]?.content[1]?.data ?? "", "base64")
      expect(
        Math.abs(full.readUInt32BE(20) - (full.readUInt32BE(16) * height) / width),
      ).toBeLessThan(2)
    } finally {
      await browser.close()
    }
  },
  30000,
)
