import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Effect, Schema } from "effect"
import { chromium } from "playwright-core"
import { expect, it, vi } from "vitest"
import { ToolCall } from "../src/mcp/protocol.ts"
import { Capture } from "../src/server/Capture.ts"
import { ServerConfig } from "../src/server/ServerConfig.ts"
import { type ElementAnchor, RECORD_MS } from "../src/shared/contract.ts"
import { webmTiming } from "../src/shared/webm.ts"
import { connect, frameColor, waitFor } from "./client.ts"

const study = `<!doctype html><meta name="atelier:size" content="400x300">
<style>
@keyframes reveal {from { background:red } to { background:blue }}
body {margin:0}
main,aside {height:140px;animation:reveal 1s linear 200ms both paused}
@media (prefers-reduced-motion: reduce) {
  html[data-atelier-reduced] main {animation:none;background:lime}
}
</style>
<main data-name="motion"></main><aside></aside>
<script>document.body.innerHTML=""</script>`

it("seeks scriptless frames and specimen crops through MCP on the canvas clock", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-view-")))
  const design = path.join(root, "design")
  const serverFile = path.join(design, ".atelier/server.json")
  const board = "boards/study/a.html"
  const specimen = "system/specimen.html"
  mkdirSync(path.dirname(path.join(design, board)), { recursive: true })
  mkdirSync(path.join(design, "system"))
  for (const p of [board, specimen]) writeFileSync(path.join(design, p), study)
  const server = spawn(process.execPath, [path.resolve(import.meta.dirname, "../src/cli.ts")], {
    cwd: root,
    stdio: "ignore",
  })
  const chrome = await chromium.launch({ channel: "chrome" })
  let client: Awaited<ReturnType<typeof connect>> | undefined
  try {
    expect(await waitFor(() => existsSync(serverFile), 15000)).toBe(true)
    const page = await chrome.newPage()
    client = await connect(root)
    const view = async (args: Record<string, unknown>) => {
      const result = await client?.call("view", { path: board, selector: "main", ...args })
      const png = result?.content[1]?.data
      if (!png) throw Error(result?.content[0]?.text)
      return frameColor(page, png)
    }
    expect(await view({ atMs: 0 })).toBe("red")
    expect(await view({ atMs: 700 })).toBe("[128,0,128]")
    expect(await view({ atMs: 1600 })).toBe("blue")
    expect(await view({ path: specimen, atMs: 1200, selector: "aside" })).toBe("red")
    expect(await view({ path: specimen, atMs: 1200 })).toBe("blue")
    expect(await view({ path: specimen, reduced: true })).toBe("[0,255,0]")
    for (const extra of [
      { startMs: 200 },
      { motion: true },
      { reduced: true },
      { path: "system/DESIGN.md" },
    ])
      expect((await client.call("view", { path: board, atMs: 0, ...extra }))?.isError).toBe(true)
    for (const atMs of [-1, 0.1, 360001, "100"])
      expect(Schema.is(ToolCall)({ tool: "view", path: board, atMs })).toBe(false)
  } finally {
    await chrome.close()
    await client?.close()
    server.kill("SIGINT")
    await waitFor(() => !existsSync(serverFile), 5000)
    rmSync(root, { recursive: true, force: true })
  }
}, 40000)

it("replaces a disconnected browser once, shares the launch and leaves ordinary errors alone", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "atelier-disconnect-"))
  const file = path.join(root, "study.html")
  writeFileSync(file, study)
  const launch = chromium.launch.bind(chromium)
  const spy = vi.spyOn(chromium, "launch").mockImplementationOnce(async (opts) => {
    const browser = await launch(opts)
    vi.spyOn(browser, "newContext").mockImplementation(async () => {
      await browser.close()
      throw Error("Browser disconnected during capture")
    })
    return browser
  })
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const capture = yield* Capture
        const shot = { url: pathToFileURL(file).href, width: 300, height: 200, full: true }
        const shots = yield* Effect.all([capture.screenshot(shot), capture.screenshot(shot)], {
          concurrency: 2,
        })
        expect(shots[0]).toEqual(shots[1])
        const error = yield* Effect.flip(capture.screenshot({ ...shot, selector: "missing" }))
        expect(error.message).toMatch(/No element matches/)
        expect(spy).toHaveBeenCalledTimes(2)
      }).pipe(Effect.provide(Capture.layer)),
    )
  } finally {
    spy.mockRestore()
    rmSync(root, { recursive: true, force: true })
  }
}, 20000)

it("compares saved selectors once per local frame without loading page resources", async () => {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(req.url ?? "")
    res.setHeader("content-type", "text/html")
    res.end(
      `<h1 id="a">Title</h1><p>New</p><img src="http://${req.headers.host}/unexpected"><script>document.body.remove()</script>`,
    )
  })
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok))
  try {
    const address = server.address()
    if (!address || typeof address === "string") throw Error("No port")
    const anchor: ElementAnchor = {
      kind: "element",
      path: "boards/a/page.html",
      selector: "#a",
      dataName: null,
      box: { x: 0, y: 0, width: 40, height: 40 },
      html: '<h1 id="a">Title</h1>',
    }
    const statuses = await Effect.runPromise(
      Effect.gen(function* () {
        const capture = yield* Capture
        return yield* capture.elementStatuses([
          anchor,
          { ...anchor, path: "system/specimen.html", selector: "#lost" },
          { ...anchor, selector: "p", html: "<p>Old</p>" },
          { ...anchor, path: "https://example.test/a.html" },
          { ...anchor, path: "boards/../references/index.html" },
          ...Array.from({ length: 124 }, () => anchor),
        ])
      }).pipe(
        Effect.provide(Capture.layer),
        Effect.provide(ServerConfig.layer({ port: address.port, token: "" })),
      ),
    )
    expect(statuses.slice(0, 5)).toEqual(["ok", "missing", "changed", "unknown", "unknown"])
    expect(statuses.at(-1)).toBe("unknown")
    expect(requests).toEqual(["/d/boards/a/page.html?v=1", "/d/system/specimen.html?v=1"])
  } finally {
    server.close()
  }
}, 15000)

it("retains the WebM frame index across a small recorder flush past auto-save", () => {
  // Unknown-length Segment and Cluster, one video track and two SimpleBlocks.
  const header = Buffer.from(
    "1a45dfa38018538067ff1654ae6b90ae8ed78101838101e086b08150ba813c1f43b675ffe783",
    "hex",
  )
  const frame = (offset: number) => [0xa3, 0x85, 0x81, offset >> 8, offset, 0, 1]
  const stream = (extra: number) =>
    new Uint8Array([
      ...header,
      RECORD_MS >> 16,
      RECORD_MS >> 8,
      RECORD_MS,
      ...frame(0),
      ...frame(extra),
    ])
  expect(webmTiming(stream(16))?.times).toEqual([RECORD_MS])
  expect(webmTiming(stream(6000))).toBeUndefined()
})

it("clamps late streaming seeks to the last decoded frame even when Chrome reports Infinity", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  const decoder = await browser.newPage()
  const launch = vi.spyOn(chromium, "launch").mockResolvedValue(browser)
  try {
    const data = await decoder.evaluate<string>(`(async () => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext("2d")
      const recorder = new MediaRecorder(canvas.captureStream(24), {mimeType:"video/webm;codecs=vp8"})
      const blob = new Promise(resolve => recorder.ondataavailable = e => resolve(e.data))
      recorder.start()
      for (let i=0;i<8;i++) {
        ctx.fillStyle = i<4 ? "red" : "blue"
        ctx.fillRect(0,0,64,64)
        await new Promise(resolve => setTimeout(resolve,75))
      }
      recorder.stop()
      return btoa(String.fromCharCode(...new Uint8Array(await (await blob).arrayBuffer())))
    })()`)
    const body = Buffer.from(data, "base64")
    const last = webmTiming(body)?.times.at(-1)
    if (!last) throw Error("Missing final timestamp")
    const url = "http://127.0.0.1/stream.webm"
    const context = browser.newContext.bind(browser)
    vi.spyOn(browser, "newContext").mockImplementation(async (options) => {
      const ctx = await context(options)
      // Short clips may already have a finite duration at loadeddata.
      await ctx.addInitScript(
        'Object.defineProperty(HTMLMediaElement.prototype,"duration",{get:()=>Infinity})',
      )
      await ctx.route(url, (route) => {
        const start = Number(/^bytes=(\d+)-/.exec(route.request().headers().range ?? "")?.[1] ?? 0)
        return route.fulfill({
          status: 206,
          contentType: "video/webm",
          body: body.subarray(start),
          headers: {
            "accept-ranges": "bytes",
            "content-range": `bytes ${start}-${body.length - 1}/${body.length}`,
          },
        })
      })
      return ctx
    })
    await Effect.runPromise(
      Effect.gen(function* () {
        const capture = yield* Capture
        const view = (ms: number) =>
          capture
            .screenshot({ url, width: 320, height: 240, full: true, media: "video", times: [ms] })
            .pipe(
              Effect.flatMap((png) =>
                Effect.promise(() => frameColor(decoder, Buffer.from(png).toString("base64"))),
              ),
            )
        expect(yield* view(0)).toBe("red")
        expect(yield* view(last + 80)).toBe("blue")
      }).pipe(Effect.provide(Capture.layer)),
    )
  } finally {
    launch.mockRestore()
    await browser.close()
  }
}, 30000)
