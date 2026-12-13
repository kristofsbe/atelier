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
import { frameColor, mcpSession, scrub, waitFor } from "./client.ts"

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-video-")))
const design = path.join(root, "design")
const runtime = path.join(design, ".atelier")
const ref = "references/figure.url"
const id = "a".repeat(32)
const file = path.join(runtime, "details", id)
const ffmpeg = spawnSync("ffmpeg", ["-encoders"], { encoding: "utf8" }).stdout?.includes(
  "libvpx-vp9",
)
const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
let server: ReturnType<typeof start> | undefined
let base: string

beforeAll(async () => {
  await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
  mkdirSync(path.dirname(file), { recursive: true })
  if (ffmpeg) {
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

it.skipIf(!ffmpeg)(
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
      await owner.locator(".recording").click()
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
