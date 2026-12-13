import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber, Schema } from "effect"
import { chromium, type Page } from "playwright-core"
import { expect, it } from "vitest"
import { initProject } from "../src/project/init.ts"
import { sampleActivity, summarize } from "../src/server/activity.ts"
import { cleanAnchor } from "../src/server/Comments.ts"
import { saveDetail } from "../src/server/details.ts"
import { evidence } from "../src/server/evidence.ts"
import { inspectPage } from "../src/server/inspect.ts"
import { startServer } from "../src/server/main.ts"
import { Detail, sameTarget } from "../src/shared/contract.ts"
import { activitySummary } from "../src/shared/timeline.ts"
import { mcpSession, press, scrub, waitFor } from "./client.ts"

const url = "https://wave.test/demo"
const ref = "references/wave.url"
const viewport = { width: 1440, height: 900 }
// The canvas never changes DOM attributes. Only the fixture itself opens a rendering context.
const fixture = `<!doctype html><style>
 body{margin:0;background:#101330;color:white;font:18px system-ui}
 canvas{position:absolute;left:140px;top:70px;width:1040px;height:660px;pointer-events:none}
 h1{position:absolute;left:400px;top:220px;z-index:2;font:700 86px system-ui;letter-spacing:-4px}
</style><body><h1>Night currents</h1>
<script>
  function prepareWave(){
    const t=performance.now()
    while(performance.now()-t<80){}
  }
  prepareWave()
  const wave=document.createElement('canvas')
  wave.className='single-wave__canvas'
  wave.setAttribute('aria-hidden','true')
  wave.dataset.engine='three.js r178'
  wave.dataset.key='never-log-this'
  wave.width=2080;wave.height=1320
  const ctx=wave.getContext("2d")
  ctx.scale(2,2)
  function drawBands(t){
    const gradient=ctx.createLinearGradient(0,0,1040,660)
    gradient.addColorStop(0,'#52d9ff')
    gradient.addColorStop(.5,'#7148fc')
    gradient.addColorStop(1,'#ff7381')
    ctx.fillStyle='#101330'
    ctx.fillRect(0,0,1040,660)
    ctx.strokeStyle=gradient
    ctx.lineWidth=2
    for(let i=0;i<80;i++){
      ctx.beginPath()
      for(let x=0;x<=1040;x+=8) ctx.lineTo(x,290+i*2+125*Math.sin(t/500+x/210+i/50))
      ctx.stroke()
    }
    const start=performance.now()
    // Span several 4 ms profiler samples even under concurrent Chrome load.
    while(performance.now()-start<12){}
  }
  function renderWave(t){drawBands(t);requestAnimationFrame(renderWave)}
  requestAnimationFrame(renderWave)
  setTimeout(()=>document.body.append(wave),450)
</script></body>`

const mount = async (page: Page, busy = false) => {
  // Named groups consume every ordinary tracking slot before the canvas arrives.
  const groups = Array.from(
    { length: 100 },
    (_, i) => `<g data-dot transform="translate(${i} 0)"><rect width="1" height="1"/></g>`,
  ).join("")
  await page.route(url, (r) =>
    r.fulfill({
      contentType: "text/html",
      body: busy
        ? fixture.replace("<body>", `<body><svg width="100" height="1">${groups}</svg>`)
        : fixture,
    }),
  )
}

it("reserves late canvas tracks and records named page activity before first paint", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const live = await browser.newPage({ viewport })
    await mount(live, true)
    const pending = inspectPage(live, await browser.newPage(), url, undefined, undefined, {})
    await live.waitForURL(url)
    await live.locator("canvas").waitFor()
    await live.waitForTimeout(1000)
    await live.keyboard.press("Space")
    const result = await pending
    if (!result?.clip) throw Error("No motion")
    const { trace, source } = result.clip
    const canvas = trace.tracks?.find((t) => t.name.startsWith("canvas.single-wave__canvas"))
    expect(canvas?.id).toBeGreaterThan(88)
    expect(source.events.some((e) => e.id === canvas?.nodeId && e.tag === "canvas")).toBe(true)
    const css = canvas?.changes[0]?.css
    expect(css).toMatchObject({
      backingSize: "2080×1320",
      displaySize: "1040×660 CSS px",
      devicePixelRatio: "1",
      pointerEvents: "none",
      declaredEngine: "three.js r178",
    })
    expect(JSON.stringify({ trace, source })).not.toContain("never-log-this")
    expect(JSON.stringify(trace.activity)).not.toContain("wave.test")
    const early = activitySummary(trace.activity, 0, 350).join(" ")
    expect(early).toContain("prepareWave")
    const later = evidence(trace, {
      ...result.detail,
      moment: { startMs: 750, endMs: 1100, region: { x: 400, y: 220, width: 100, height: 100 } },
    })
    expect(later).toContain("canvas.single-wave__canvas")
    expect(later).toContain("renderWave → drawBands")
    expect(later).not.toContain("prepareWave")
  } finally {
    await browser.close()
  }
}, 20000)

it("keeps a fixed region on a zoomed and panned area recording through Review and MCP", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-wave-")))
  const design = path.join(root, "design")
  const cache = path.join(design, ".atelier/captures")
  const info = path.join(design, ".atelier/server.json")
  const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  let server: ReturnType<typeof start> | undefined
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    const live = await browser.newPage({ viewport })
    const encoder = await browser.newPage()
    await mount(live)
    const pending = inspectPage(live, encoder, url)
    await live.waitForURL(url)
    await live.locator("canvas").waitFor()
    await press(live, "Area")
    await live.mouse.move(200, 120)
    await live.mouse.down()
    await live.mouse.move(1000, 620)
    await live.mouse.up()
    await press(live, "Record area")
    await live.waitForFunction("document.title.includes('Space saves')")
    // The title changes on the gesture. Wait for encoder setup before
    // timing a clip long enough to seek to 1.5 s under concurrent Chrome load.
    await encoder.waitForFunction("typeof window.appendFrame === 'function'")
    await live.waitForTimeout(2200)
    await live.keyboard.press("Space")
    const result = await pending
    if (!result?.clip) throw Error("No motion")
    const { detail } = result
    expect(detail.motion?.box).toEqual({ x: 200, y: 120, width: 800, height: 500 })
    expect(
      result.clip.trace.activity?.some((w) => w.calls.some((c) => c.caller === "renderWave")),
    ).toBe(true)
    const png = await live.screenshot()
    mkdirSync(cache, { recursive: true })
    for (const name of ["wave.url", "wave.url.dark"]) {
      writeFileSync(path.join(cache, `${name}.png`), png)
      writeFileSync(path.join(cache, `${name}.json`), JSON.stringify({ url, status: "ok" }))
    }
    writeFileSync(path.join(design, ref), url)
    await Effect.runPromise(
      saveDetail(
        design,
        { path: ref, url, theme: "light", created: Date.now(), detail },
        result,
      ).pipe(Effect.provide(NodeServices.layer)),
    )
    server = start()
    expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
    const owner = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    owner.setDefaultTimeout(7500)
    await owner.goto(`http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`)
    await owner.locator(".recording").click()
    await owner.getByRole("button", { name: /Replay/ }).click()
    await scrub(owner, 500)
    await owner
      .locator(".replay option")
      .filter({ hasText: "canvas.single-wave__canvas" })
      .waitFor({ state: "attached" })
    const film = owner.locator(".pick-frame")
    await film.click()
    await owner.locator(".track-name.locked").waitFor()
    expect(await owner.locator(".activity").textContent()).toContain("drawBands")
    const tools = owner.locator(".film-tools")
    await tools.getByRole("button", { name: "Zoom in" }).click()
    const drag = async (from: number, to: number) => {
      const rect = await film.boundingBox()
      if (!rect) throw Error("Missing frame")
      await owner.mouse.move(rect.x + rect.width * from, rect.y + rect.height * from)
      await owner.mouse.down()
      await owner.mouse.move(rect.x + rect.width * to, rect.y + rect.height * to, { steps: 5 })
      await owner.mouse.up()
    }
    await drag(0.6, 0.4)
    await tools.getByText("Mark area").click()
    await drag(0.6, 0.3)
    const outline = owner.locator(".marked-area")
    await outline.waitFor()
    await owner.getByText("Mark start", { exact: true }).click()
    await scrub(owner, 1500)
    await owner.getByText("Mark end", { exact: true }).click()
    await owner.getByPlaceholder("Comment on this moment").fill("Follow the bands")
    await owner.getByText("Save note", { exact: true }).click()
    await owner.locator(".time-note").waitFor()
    const anchor = JSON.parse(readFileSync(path.join(design, "comments.json"), "utf8")).threads[0]
      .anchor
    const { region, targetId } = anchor.detail.moment
    expect(targetId).toBeGreaterThan(0)
    for (const [key, n] of Object.entries({ x: 600, y: 370, width: 120, height: 75 }))
      expect(Math.abs(region[key] - n)).toBeLessThan(3)
    await owner.getByText("Clear area").click()
    expect(await outline.count()).toBe(0)
    await owner.reload()
    await owner.getByRole("button", { name: "Review" }).click()
    await owner.locator(".entry").filter({ hasText: "Follow the bands" }).click()
    await outline.waitFor()
    await owner.locator(".track-name.locked").waitFor()
    await owner.waitForFunction(
      "document.querySelector('.film video')?.currentTime===.5 && document.querySelector('.film video').readyState>=2",
    )
    expect(await owner.locator(".activity").textContent()).toContain("renderWave")
    const frameBox = await film.boundingBox()
    if (!frameBox) throw Error("Missing frame")
    expect((await outline.boundingBox())?.width).toBeCloseTo(
      (frameBox.width * region.width) / 800,
      0,
    )
    const args = { path: ref, detail: detail.id, region, startMs: 500, targetId }
    const { results } = await mcpSession(root, [
      { name: "comments", arguments: {} },
      { name: "view", arguments: args },
      { name: "view", arguments: { ...args, endMs: 1500 } },
    ])
    expect(results[0]?.content[0]?.text).toContain(JSON.stringify(region))
    for (const index of [1, 2]) {
      const res = results[index]
      const text = res?.content[0]?.text
      expect(text).toContain("renderWave")
      expect(text).toContain("2080×1320")
      expect(text).toContain("Fixed crop")
      const frame = Buffer.from(res?.content[1]?.data ?? "", "base64")
      expect(frame.readUInt32BE(16)).toBe(region.width * index)
      expect(frame.readUInt32BE(20)).toBe(region.height * index)
    }
    const close = () => owner.getByRole("button", { name: "Close", exact: true }).click()
    await close()
    await owner.getByRole("button", { name: "Brief", exact: true }).click()
    const caption = owner.locator(".clip-row .note-link")
    expect(await caption.textContent()).toContain("Follow the bands")
    await caption.click()
    await outline.waitFor()
    await owner.waitForFunction("document.querySelector('.film video')?.currentTime===.5")
    await close()
    await owner.getByLabel("Project brief").fill("A quiet reading list")
    await owner.getByRole("button", { name: /Plan first round/ }).click()
    const addPriority = async () => {
      await owner.locator(".priorities summary").click()
      await owner.getByRole("button", { name: "Use note #1 in round" }).click()
    }
    await addPriority()
    await owner.getByRole("button", { name: "Remove note #1" }).click()
    await addPriority()
    const focus = owner.getByLabel("What should change?")
    await focus.fill("Explore a wave")
    await owner.locator(".priorities .note-link").click()
    await outline.waitFor()
    await close()
    expect(await focus.inputValue()).toBe("Explore a wave")
    await owner.getByRole("button", { name: "Queue round" }).click()
    await owner.getByRole("button", { name: "Copy job 1A" }).waitFor()
    const { rounds } = JSON.parse(readFileSync(path.join(design, "rounds.json"), "utf8"))
    expect(rounds[0].notes).toMatchObject([{ anchor, priority: true, text: "Follow the bands" }])
    const claim = await mcpSession(root, [
      { name: "work", arguments: { action: "claim", round: 1, job: "1A", agent: "Wave" } },
    ])
    const instructions = claim.results[0]?.content[0]?.text?.split("## Background")[0]
    expect(instructions).toContain("Follow the bands")
    expect(instructions).toContain("prioritize over general feedback")
    expect(instructions).toContain(
      `view(${JSON.stringify({ path: ref, theme: "light", detail: detail.id, startMs: 500, endMs: 1500, targetId, region })})`,
    )
    await owner.reload()
    await owner.getByText("Brief & sources").click()
    await owner.locator(".rail .note-link").click()
    await outline.waitFor()
    await owner.waitForFunction("document.querySelector('.film video')?.currentTime===.5")
  } finally {
    await browser.close()
    if (server) await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 40000)

it("profiles Record view only after the gesture and tolerates missing profiling support", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const live = await browser.newPage({ viewport })
    await mount(live)
    const pending = inspectPage(live, await browser.newPage(), url)
    await live.waitForURL(url)
    await live.locator("canvas").waitFor()
    await live.evaluate(
      "document.querySelector('canvas').dataset.engine='three.js r178 never-log-this'",
    )
    await press(live, "Record view")
    await live.waitForFunction("document.title.includes('Space saves')")
    await live.waitForTimeout(800)
    await live.keyboard.press("Space")
    const result = await pending
    if (!result?.clip) throw Error("No motion")
    const { trace } = result.clip
    expect(JSON.stringify(trace.activity)).toContain("drawBands")
    expect(JSON.stringify(trace.activity)).not.toContain("prepareWave")
    expect(trace.tracks?.some((t) => t.name.startsWith("canvas."))).toBe(true)
    expect(JSON.stringify(trace)).not.toMatch(/never-log-this|declaredEngine/)
    const disconnected = await live.context().newCDPSession(live)
    await disconnected.detach()
    const finish = await sampleActivity(disconnected, Date.now)
    expect(await finish(0, 800, 0)).toBeUndefined()
  } finally {
    await browser.close()
  }
}, 15000)

it("filters script paths, inspector frames and unsafe labels, then bounds sampled stacks", () => {
  const node = (id: number, functionName: string, script = url, children: number[] = []) => ({
    id,
    children,
    callFrame: { functionName, url: script, scriptId: String(id), lineNumber: 2, columnNumber: 7 },
  })
  const profile = {
    startTime: 1000,
    endTime: 400000,
    nodes: [
      node(1, "phase", url, [2]),
      node(2, "", "", [3]),
      node(3, "draw"),
      node(4, "inspector", ""),
      node(5, "apiKey123"),
      node(6, "draw(arg)"),
      node(7, "internal", "chrome://internal"),
      ...Array.from({ length: 10 }, (_, i) => node(10 + i, `other${i}`)),
    ],
    samples: [3, 3, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 3],
    timeDeltas: [1000, 10000, 5000, 10000, 12000, 5000, 5000, ...Array(10).fill(1000), 300000],
  }
  const activity = summarize(profile, 5000, 370)
  expect(activity.map((w) => w.ms)).toEqual([0, 250])
  expect(activity[0]?.calls.length).toBe(6)
  expect(activity[0]?.calls[0]).toEqual({
    name: "draw",
    caller: "phase",
    line: 3,
    column: 8,
    count: 2,
  })
  expect(JSON.stringify(activity)).not.toMatch(/https|internal|inspector|apiKey|arg/)
  expect(summarize({ ...profile, samples: [] }, 0, 300)).toEqual([])
})

it("validates fixed areas against the recording, separately from the original pick", () => {
  const box = { x: 200, y: 120, width: 800, height: 500 }
  const item = (x: number) => ({
    kind: "item" as const,
    path: ref,
    point: null,
    detail: {
      id: "a".repeat(32),
      box: { ...box, width: 20, height: 30 },
      source: "still" as const,
      motion: { box, ms: 2000, fromStart: false },
      moment: { startMs: 1000, region: { x, y: 400, width: 100, height: 100 } },
    },
  })
  expect(Schema.is(Detail)(item(901).detail)).toBe(false)
  expect(Schema.is(Detail)(item(900).detail)).toBe(true)
  expect(cleanAnchor(item(900))).toBeDefined()
  expect(cleanAnchor(item(901))).toBeUndefined()
  expect(cleanAnchor(item(199))).toBeUndefined()
  expect(sameTarget(item(300), item(300))).toBe(true)
  expect(sameTarget(item(300), item(301))).toBe(false)
})
