import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { chromium, type Page } from "playwright-core"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { cleanAnchor } from "../src/server/Comments.ts"
import { inspectPage } from "../src/server/inspect.ts"
import { startServer } from "../src/server/main.ts"
import { stopReason } from "../src/server/motion.ts"
import { SOURCE } from "../src/server/source.ts"
import { RECORD_BYTES, RECORD_MS, sameTarget } from "../src/shared/contract.ts"
import { momentLabel, timelines, visibleAt } from "../src/shared/timeline.ts"
import { frameColor, mcpSession, press, scrub, waitFor } from "./client.ts"

const url = "https://motion.test/page"
const fixture = async (page: Page) => {
  await page.route(url, (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<style>body{margin:0}a{position:absolute;left:300px;top:200px;width:40px;height:50px;background:orange}
  @media(prefers-color-scheme:dark){body{background:#111}}a:hover{background:#f00}
  i {position:absolute;left:880px;top:90px;width:19px;height:28px;background:#0f0;pointer-events:none;animation:arrive 300ms both}
  @keyframes arrive{from{transform:translateX(100px)}to{transform:none}}</style>
  <a href="/elsewhere"></a>
  <div id="marker" style="position:absolute;left:680px;top:410px;width:80px;height:80px;background:red"></div>
  <svg style="position:absolute;left:1090px;top:370px;pointer-events:none" width="10" height="10"><g data-visit><path d="M0 0H5V3H0Z"/><g transform="translate(2 1)"><path d="M0 0H1V1H0Z"/></g></g></svg>
  <input value="never-log-this"><svg class="st-man-art" width="600" height="300" style="position:absolute;left:200px;top:300px;pointer-events:none">
  <g data-man="never-log-this" transform="translate(30,40)" style="opacity:.8;transition:opacity 160ms;translate:3px 0"><path d="M0 0H30V24H0Z"/></g></svg>
  <script>
    window.fresh=!localStorage.getItem('visited')
    localStorage.setItem('visited','1')
    const man=document.querySelector('[data-man]')
    window.addEventListener('pointermove',e=>{if(e.buttons===1)man.style.translate='140px 0'})
    const link=document.querySelector('a')
    link.onpointerenter=()=>man.style.opacity='.2'
    link.onpointerleave=()=>man.style.opacity='.8'
    document.addEventListener('click',e=>{
      document.querySelector('#marker').style.background='blue'
      man.setAttribute('transform','translate(80,60)')
      man.querySelector('path').setAttribute('d','M0 0H38V24H0Z')
    })
  </script><i></i><script>window.clicks=0;window.addEventListener('click',()=>window.clicks++,true)</script>`,
    }),
  )
}
const ready = async (page: Page) => {
  await page.waitForURL(url)
  await page.waitForFunction("document.documentElement.lastElementChild?.tagName==='DIV'")
}

it("browses intentional SPA links and keeps picker clicks and form input out of the site", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage()
    const requests: string[] = []
    await page.route("**/*", (route) => {
      requests.push(route.request().url())
      return route.fulfill({
        contentType: "text/html",
        body: `
        <style>body{height:2400px}a,button,input{display:block;padding:10px;width:120px}</style>
        <a id="spa" href="/story" onclick="event.preventDefault();history.pushState({},'',this.href)">Story</a>
        <a id="outside" href="https://elsewhere.test/">Other site</a>
        <a id="popup" target="_blank" href="/extra">New tab</a>
        <a id="download" download href="/file">Download</a>
        <form><input><button>Submit</button></form>
        <script>window.clicks=0;addEventListener('click',()=>window.clicks++,true)</script>`,
      })
    })
    const pending = inspectPage(page, await browser.newPage(), url)
    await ready(page)
    for (const selector of ["#outside", "#popup", "#download", "input", "form button"])
      await page.locator(selector).click()
    await page.keyboard.type("never enter this")
    await page.evaluate("document.getElementById('spa').click()")
    expect(await page.locator("input").inputValue()).toBe("")
    expect(await page.evaluate("window.clicks")).toBe(0)
    expect(await page.evaluate("typeof window.permit")).toBe("undefined")
    await press(page, "Select")
    await page.locator("#spa").click()
    await press(page, "Parent")
    await press(page, "Reselect")
    expect(page.url()).toBe(url)
    await press(page, "Browse")
    await page.locator("#spa").click()
    expect(new URL(page.url()).pathname).toBe("/story")
    expect(await page.evaluate("window.clicks")).toBe(1)
    await page.mouse.wheel(0, 350)
    await page.waitForFunction("scrollY>250")
    await press(page, "Cancel")
    expect(await pending).toBeNull()
    expect(requests).toEqual([url])
  } finally {
    await browser.close()
  }
}, 15000)

it("isolates live element selection, manual rectangles, and viewport motion", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const open = () =>
      browser.newPage({ colorScheme: "dark", viewport: { width: 1440, height: 900 } })
    const page = await open()
    const encoder = await browser.newPage()
    await fixture(page)
    const pending = inspectPage(page, encoder, url)
    await ready(page)
    await press(page, "Select")
    await page.mouse.click(310, 220)
    expect(await page.evaluate("window.clicks")).toBe(0)
    expect(page.url()).toBe(url)
    await page.keyboard.press("Enter")
    const still = await pending
    expect(still?.detail.box).toEqual({ x: 300, y: 200, width: 40, height: 50 })
    expect(still?.png.readUInt32BE(16)).toBe(40)
    const live = await open()
    await fixture(live)
    const motion = inspectPage(live, encoder, url)
    await ready(live)
    await live.waitForTimeout(500)
    await press(live, "Area")
    await live.mouse.move(870, 80)
    await live.mouse.down()
    await live.mouse.move(910, 130)
    await live.mouse.up()
    await press(live, "Record view")
    await live.waitForTimeout(500)
    await live.mouse.move(315, 210)
    await live.waitForTimeout(500)
    await live.keyboard.press("Space")
    const recording = await motion
    expect(recording?.clip?.source.html).toBeUndefined()
    expect(recording?.clip?.source.events.some((e) => e.ms === 0 && e.tag === "g")).toBe(true)
    expect(JSON.stringify(recording?.clip?.source)).not.toContain("never-log-this")
    expect(recording?.detail.box).toEqual({ x: 870, y: 80, width: 40, height: 50 })
    expect(recording?.detail.motion?.box).toEqual({ x: 0, y: 0, width: 1440, height: 900 })
    expect(recording?.clip?.video.subarray(0, 4).toString("hex")).toBe("1a45dfa3")
    expect(recording?.clip?.sheet.readUInt32BE(16)).toBe(1440)
  } finally {
    await browser.close()
  }
}, 20000)

it("tracks real SVG geometry through a first visit, clicks and drags, without collecting form data", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const open = async () => {
      const page = await browser.newPage({
        colorScheme: "dark",
        viewport: { width: 1440, height: 900 },
      })
      await fixture(page)
      return page
    }
    const first = await open()
    const encoder = await browser.newPage()
    const fresh = Promise.withResolvers<Page>()
    const pending = inspectPage(first, encoder, url, undefined, async () => {
      const page = await open()
      fresh.resolve(page)
      return page
    })
    await ready(first)
    await press(first, "Select")
    await first.mouse.click(245, 350)
    expect(await first.evaluate("window.clicks")).toBe(0)
    expect(await encoder.evaluate("typeof window.appendFrame")).toBe("undefined")
    await press(first, "Record from start")
    const live = await fresh.promise
    await live.waitForURL(url)
    await live.waitForFunction("window.fresh===true")
    await live.waitForTimeout(400)
    await live.mouse.move(315, 220)
    await live.waitForTimeout(300)
    await live.mouse.click(610, 420)
    await live.waitForTimeout(300)
    await live.mouse.move(620, 520)
    await live.mouse.down()
    await live.mouse.move(815, 520, { steps: 5 })
    await live.mouse.up()
    await live.waitForTimeout(400)
    await live.keyboard.press("Space")
    const result = await pending
    expect(result?.detail.element).toBe("g[data-man]")
    expect(result?.detail.motion?.fromStart).toBe(true)
    expect(result?.detail.box).toEqual({ x: 233, y: 340, width: 30, height: 24 })
    expect(await live.evaluate("window.clicks")).toBeGreaterThan(0)
    const trace = result?.clip?.trace.samples ?? []
    expect(trace.length).toBeGreaterThan(3)
    expect(result?.clip?.trace.pointer.some((p) => p.buttons === 1)).toBe(true)
    expect(result?.clip?.trace.frames.length).toBeGreaterThan(5)
    expect(trace.some((s) => s.css["animation 1"]?.includes('"duration":160'))).toBe(true)
    expect(trace[0]?.box.x).toBe(233)
    expect(trace.at(-1)?.box.x).toBe(420)
    expect(trace.at(-1)?.css.translate).toBe("140px")
    expect(trace.at(-1)?.css.opacity).toBe("0.8")
    expect(trace.at(-1)?.css.transition).toContain("opacity")
    expect(trace.at(-1)?.svg[0]?.transform).toBe("translate(80,60)")
    expect(trace.at(-1)?.svg[1]?.d).toBe("M0 0H38V24H0Z")
    expect(JSON.stringify(trace)).not.toContain("never-log-this")
  } finally {
    await browser.close()
  }
}, 20000)

it("saves a recording before feedback and reopens it after server restart via Brief, Review and MCP", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-record-")))
  const dir = path.join(root, "design/.atelier/captures")
  const info = path.join(root, "design/.atelier/server.json")
  const ref = "references/figure.url"
  const browser = await chromium.launch({ channel: "chrome" })
  const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  const base = async () => {
    expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
    return `http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`
  }
  let server: ReturnType<typeof start> | undefined
  try {
    const owner = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    owner.setDefaultTimeout(7500)
    const cached = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const png = await cached.screenshot()
    await cached.close()
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    mkdirSync(dir, { recursive: true })
    for (const name of ["figure.url", "figure.url.dark"]) {
      writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ url, status: "ok" }))
      writeFileSync(path.join(dir, `${name}.png`), png)
    }
    writeFileSync(path.join(root, "design", ref), url)
    // Run the extra Chrome in headless mode for CI. Only the network response is a fixture.
    const launch = chromium.launch.bind(chromium)
    let opened = Promise.withResolvers<Page>()
    vi.spyOn(chromium, "launch").mockImplementation(async (options) => {
      const chrome = await launch({ ...options, headless: true })
      if (options?.headless === false) {
        const newPage = chrome.newPage.bind(chrome)
        vi.spyOn(chrome, "newPage").mockImplementation(async (settings) => {
          const live = await newPage(settings)
          await fixture(live)
          opened.resolve(live)
          return live
        })
      }
      return chrome
    })
    server = start()
    await owner.goto(await base(), { waitUntil: "domcontentloaded" })
    await owner.locator(".reference-entry").click()
    await owner.locator(".page-actions").getByText("Dark", { exact: true }).click()
    await owner.locator(".page-actions").getByText("Inspect live").click()
    const live = await opened.promise
    await ready(live)
    expect(await live.evaluate("matchMedia('(prefers-color-scheme:dark)').matches")).toBe(true)
    await press(live, "Select")
    await live.mouse.click(245, 350)
    await press(live, "Record view")
    await live.mouse.move(640, 400)
    await live.waitForTimeout(500)
    await live.mouse.click(520, 510)
    await live.waitForTimeout(500)
    await live.keyboard.press("Space")
    const entry = owner.locator(".recording")
    await entry.waitFor()
    expect(await entry.textContent()).toContain("g[data-man]")
    expect(await owner.locator(".pin").count()).toBe(0)
    await owner.goto("about:blank")
    await Effect.runPromise(Fiber.interrupt(server))
    server = start()
    await owner.goto(await base(), { waitUntil: "domcontentloaded" })
    await entry.click()
    const replay = owner.getByRole("button", { name: /Replay/ })
    await replay.click()
    await owner.waitForFunction("document.querySelector('.film video')?.currentTime>0.15")
    expect(await owner.evaluate("document.querySelector('.film video').muted")).toBe(true)
    expect(await owner.getByRole("button", { name: "Sound", exact: true }).count()).toBe(0)
    await owner.locator(".track").waitFor()
    await owner.locator(".film .cursor").waitFor()
    expect(await owner.locator(".replay details[open] pre").textContent()).toContain("translate")
    await owner.getByRole("button", { name: "Close", exact: true }).click()
    await owner.getByRole("button", { name: "Comment", exact: true }).click()
    const composer = owner.getByPlaceholder("Comment", { exact: true })
    await composer.fill("Follow this motion")
    await composer.press("Enter")
    await owner.locator(".pin").waitFor()
    await owner.reload()
    await owner.getByRole("button", { name: "Review" }).click()
    await owner.locator(".entry").filter({ hasText: "Follow this motion" }).click()
    await replay.waitFor()
    expect(await owner.locator(".ref[data-path]").getAttribute("data-theme")).toBe("dark")
    const thread = JSON.parse(readFileSync(path.join(root, "design/comments.json"), "utf8"))
      .threads[0]
    const detail = thread.anchor.detail.id
    writeFileSync(
      path.join(root, "design/references/import.webm"),
      readFileSync(path.join(root, `design/.atelier/details/${detail}.webm`)),
    )
    await owner.locator(".ref video[controls]").waitFor({ state: "attached" })
    const { results } = await mcpSession(root, [
      { name: "overview", arguments: { detail } },
      { name: "comments", arguments: {} },
      { name: "view", arguments: { path: ref, detail, motion: true } },
      { name: "view", arguments: { path: "references/import.webm" } },
    ])
    expect(results[3]?.content[0]?.text).toContain("four frames")
    expect(Buffer.from(results[3]?.content[1]?.data ?? "", "base64").readUInt32BE(16)).toBe(1440)
    for (const result of results.slice(0, 3)) {
      expect(result?.content[0]?.text).toContain(detail)
      expect(result?.content[0]?.text).toContain("g[data-man]")
    }
    expect(results[2]?.content[0]?.text).toContain("translate(80,60)")
    expect(results[2]?.content[1]?.data).toBeTruthy()
    const archive = `.atelier/source/${detail}.json`
    const privateFile = path.join(root, "design", archive)
    expect(statSync(privateFile).mode & 0o777).toBe(0o600)
    symlinkSync(privateFile, path.join(root, "design/alias.json"))
    expect((await owner.request.get(`${await base()}/d/alias.json`)).status()).toBe(404)
    expect((await owner.request.get(`${await base()}/d/${archive}`)).status()).toBe(404)
    await owner.getByRole("button", { name: "Brief", exact: true }).click()
    await owner.locator(`.reference-entry[title="${url}"]`).click()
    opened = Promise.withResolvers<Page>()
    await owner.locator(".page-actions").getByText("Record page load").click()
    const direct = await opened.promise
    await direct.waitForURL(url)
    expect(await direct.evaluate("matchMedia('(prefers-color-scheme:dark)').matches")).toBe(true)
    await direct.waitForTimeout(600)
    await direct.mouse.click(520, 510)
    await direct.waitForTimeout(600)
    await direct.keyboard.press("Space")
    await owner.waitForFunction("document.querySelectorAll('.recording').length===2")
    await owner.waitForFunction(
      "document.querySelector('.replay b')?.textContent.includes('First visit')",
    )
    await replay.click()
    const slider = owner.getByRole("slider", { name: "Replay time" })
    await owner
      .locator(".replay option")
      .filter({ hasText: "g[data-man]" })
      .waitFor({ state: "attached" })
    await scrub(owner, 400)
    expect(await frameColor(owner)).toBe("red")
    expect(await slider.inputValue()).toBe("400")
    const film = owner.locator(".pick-frame")
    const rect = await film.boundingBox()
    if (!rect) throw new Error("Missing frame")
    const tiny = {
      x: rect.x + (1092.5 * rect.width) / 1440,
      y: rect.y + (371.5 * rect.height) / 900,
    }
    const hover = owner.locator(".track-name:not(.locked)")
    await owner.mouse.move(tiny.x, tiny.y)
    await hover.waitFor()
    expect(await hover.textContent()).toContain("g[data-visit]")
    await owner.mouse.wheel(0, -360)
    await owner.waitForFunction("document.querySelector('.film-tools span').textContent!=='100%'")
    expect(await hover.textContent()).toContain("g[data-visit]")
    await owner.mouse.down()
    await owner.mouse.move(tiny.x - 70, tiny.y - 30, { steps: 5 })
    await owner.mouse.up()
    expect(await owner.locator(".track").count()).toBe(0)
    await owner.mouse.move(tiny.x - 70, tiny.y - 30)
    await hover.waitFor()
    await owner.mouse.click(tiny.x - 70, tiny.y - 30)
    const locked = owner.locator(".track-name.locked")
    await locked.waitFor()
    expect(await locked.textContent()).toContain("g[data-visit]")
    await owner.getByRole("button", { name: "Focus target" }).click()
    expect(await owner.locator(".film-tools span").textContent()).toBe("3200%")
    expect((await locked.boundingBox())?.height).toBe(20)
    const zoomed = await film.boundingBox()
    const outline = await owner.locator(".track").boundingBox()
    if (!zoomed || !outline) throw new Error("Missing zoomed outline")
    expect(Math.abs(outline.x + outline.width / 2 - zoomed.x - zoomed.width / 2)).toBeLessThan(2)
    expect(outline.width).toBeGreaterThan(55)
    await owner.getByRole("dialog").getByRole("button", { name: "Fit", exact: true }).click()
    await film.click({ position: { x: 50, y: 50 } })
    await owner.getByText(/No match/).waitFor()
    expect(await owner.locator(".track").count()).toBe(0)
    await film.click({ position: { x: (245 * rect.width) / 1440, y: (350 * rect.height) / 900 } })
    await owner.locator(".track").waitFor()
    const selected = owner.getByRole("combobox", { name: "Tracked element" })
    const targetId = Number(await selected.inputValue())
    expect(targetId).toBeGreaterThan(0)
    await owner.getByText("Mark start", { exact: true }).click()
    await scrub(owner, 900)
    expect(await frameColor(owner)).toBe("blue")
    await owner.getByText("Mark end", { exact: true }).click()
    const note = owner.getByPlaceholder("Comment on this moment")
    await note.fill("Walk across")
    await owner.getByText("Save note", { exact: true }).click()
    await owner.locator(".time-note").filter({ hasText: "Walk across" }).waitFor()
    await owner.getByText("Clear range").click()
    await owner.getByText("Clear target").click()
    await scrub(owner, 550)
    await note.fill("Before the turn")
    await owner.getByText("Save note", { exact: true }).click()
    await owner.locator(".time-note").filter({ hasText: "Before the turn" }).waitFor()
    await owner.reload()
    const clips = owner.locator(".clip-row")
    await clips.nth(1).waitFor()
    const firstClip = clips.filter({ hasText: "Follow this motion" })
    expect(await firstClip.locator(".note-link").count()).toBe(1)
    const secondClip = clips.filter({ hasText: "Before the turn" })
    expect(await secondClip.locator(".note-link span").allTextContents()).toEqual([
      "Before the turn",
      "Walk across",
    ])
    await secondClip.locator("summary").click()
    await secondClip.locator(".note-link").filter({ hasText: "Walk across" }).click()
    await owner.waitForFunction("document.querySelector('.film video')?.currentTime===.4")
    await owner.getByRole("button", { name: "Close", exact: true }).click()
    await owner.getByRole("button", { name: "Review" }).click()
    const range = owner.locator(".entry").filter({ hasText: "Walk across" })
    expect(await range.textContent()).toContain("0:00.400–0:00.900")
    await range.click()
    await owner.locator(".track").waitFor()
    expect(await selected.inputValue()).toBe(String(targetId))
    expect(await slider.inputValue()).toBe("400")
    await owner.waitForFunction(
      "document.querySelector('.film video')?.readyState>=2 && Math.abs(document.querySelector('.film video').currentTime-.4)<.01",
    )
    expect(await frameColor(owner)).toBe("red")
    await owner.locator(".time-note").filter({ hasText: "Before the turn" }).click()
    expect(await slider.inputValue()).toBe("550")
    expect(await selected.inputValue()).toBe("")
    const threads = JSON.parse(
      readFileSync(path.join(root, "design/comments.json"), "utf8"),
    ).threads
    const saved = threads[1].anchor.detail
    expect(saved.moment).toEqual({ startMs: 400, endMs: 900, targetId, name: "g[data-man]" })
    expect(threads[2].anchor.detail.moment).toEqual({ startMs: 550 })
    const timed = await mcpSession(root, [
      { name: "comments", arguments: {} },
      {
        name: "view",
        arguments: { path: ref, detail: saved.id, startMs: 400, endMs: 900, targetId },
      },
      { name: "view", arguments: { path: ref, detail: saved.id, startMs: 550 } },
      { name: "view", arguments: { path: ref, detail: saved.id, startMs: 900 } },
    ])
    expect(await frameColor(owner, timed.results[2]?.content[1]?.data ?? "")).toBe("red")
    expect(await frameColor(owner, timed.results[3]?.content[1]?.data ?? "")).toBe("blue")
    expect(timed.results[0]?.content[0]?.text).toContain("0:00.400–0:00.900")
    expect(timed.results[1]?.content[0]?.text).toContain("translate(80,60)")
    expect(timed.results[1]?.content[0]?.text).toContain("source node")
    expect(timed.results[2]?.content[0]?.text).toContain("g[data-man]")
    expect(Buffer.from(timed.results[2]?.content[1]?.data ?? "", "base64").readUInt32BE(16)).toBe(
      1440,
    )
  } finally {
    vi.restoreAllMocks()
    await browser.close()
    if (server) await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 60000)

it("arms before a single page load and keeps transient visual and private source evidence", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const live = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const encoder = await browser.newPage()
    let visits = 0
    const slow = Promise.withResolvers<void>()
    await live.route("https://motion.test/slow", async (r) => {
      await slow.promise
      await r.abort()
    })
    await live.route("https://motion.test/style.css", (r) =>
      r.fulfill({ contentType: "text/css", body: ".wave { filter: blur(1px) }" }),
    )
    await live.route(url, async (r) => {
      visits++
      expect(await encoder.evaluate("typeof window.appendFrame")).toBe("function")
      await r.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><head><link rel="stylesheet" href="/style.css">
      <style>@keyframes wave{from{clip-path:inset(5%)}to{clip-path:inset(15%)}}
      .wave{position:absolute;left:0;top:0;width:180px;height:120px;background:red;animation:wave 500ms linear}
      </style></head><body class="home"><div class="wave">Intro</div>
      <input value="never-log-this"><textarea>never-log-this</textarea>
      <div style="width:0;height:0"><svg aria-hidden="true" style="position:absolute;top:200px;left:200px;pointer-events:none" width="600" height="250">
      <g data-man="never-log-this"><path d="M0 0H20V30H0Z"/></g><g data-word transform="translate(60,0)"><path d="M0 0H12V18H0Z"/></g>
      <g data-invisible style="display:none"><path d="M0 0H10V10Z"/></g></svg></div>
      <script>
      const intro=document.querySelector('.wave')
      intro.classList.add('ready');intro.classList.add('shown')
      setTimeout(()=>{
        intro.firstChild.data='Hi'
        document.styleSheets[0].insertRule('.late{opacity:.7}',0)
        document.querySelector('[data-man]').setAttribute('transform','translate(40,20)')
        document.querySelector('[data-word] path').setAttribute('d','M0 0H16V18H0Z')
        document.querySelector('style').append('.ready{color:navy}')
      },250)
      setTimeout(()=>intro.remove(),520)
      </script><img src="/slow"></body></html>`,
      })
    })
    const pending = inspectPage(live, encoder, url, undefined, undefined, {})
    await live.waitForFunction("document.querySelector('.shown')")
    await live.waitForFunction("!document.querySelector('.shown')")
    expect(await live.evaluate("document.readyState")).not.toBe("complete")
    await live.waitForTimeout(200)
    slow.resolve()
    await live.keyboard.press("Space")
    const result = await pending
    expect(visits).toBe(1)
    const clip = result?.clip
    if (!clip || !result) throw new Error("Missing first visit")
    const { source, trace } = clip
    expect(trace.frames[0]).toBe(0)
    expect(trace.documentMs).toBeGreaterThanOrEqual(trace.navigationMs ?? 0)
    const tracks = timelines(trace, result.detail)
    const wave = tracks.find((t) => t.name.includes("wave"))
    expect(
      wave?.states.some(
        (s) =>
          s.sample?.css.clipPath?.includes("inset") &&
          s.sample.css.filter?.includes("blur") &&
          s.sample.css["animation 1"]?.includes('"duration":500'),
      ),
    ).toBe(true)
    expect(wave?.states.at(-1)?.sample).toBeNull()
    const mid = wave?.states[1]?.ms ?? 0
    const pixel = await encoder.evaluate<number[]>(`(async()=>{
      const v=document.createElement("video")
      v.src="data:video/webm;base64,${clip.video.toString("base64")}"
      await new Promise(resolve=>v.onloadeddata=resolve)
      v.currentTime=${((trace.documentMs ?? 0) + 300) / 1000}
      await new Promise(resolve=>v.onseeked=resolve)
      const ctx=document.createElement("canvas").getContext("2d")
      ctx.drawImage(v,0,0)
      return Array.from(ctx.getImageData(85,65,1,1).data)
    })()`)
    expect(pixel[0]).toBeGreaterThan(200)
    expect(pixel[1]).toBeLessThan(50)
    expect(trace.frames.some((ms) => ms > 0 && ms < mid + 100)).toBe(true)
    expect(tracks.find((t) => t.name === "g[data-man]")?.states.at(-1)?.sample?.box.x).toBe(240)
    expect(tracks.find((t) => t.name === "g[data-word]")?.states.at(-1)?.sample?.svg[1]?.d).toBe(
      "M0 0H16V18H0Z",
    )
    expect(JSON.stringify(trace)).not.toContain("invisible")
    expect(source.html).toContain('class="home"')
    expect(source.html).toContain('class="wave"')
    expect(source.styles.some((s) => s.text.includes("blur(1px)"))).toBe(true)
    expect(source.styles.some((s) => s.text.includes("@keyframes wave"))).toBe(true)
    expect(source.events.some((e) => e.op === "rule" && e.value?.includes(".late"))).toBe(true)
    expect(source.events.some((e) => e.op === "text" && e.value === "Hi")).toBe(true)
    const events = source.events.filter((e) => e.id === wave?.nodeId)
    expect(events.filter((e) => e.op === "insert")).toHaveLength(1)
    expect(events.filter((e) => e.key === "class").map((e) => e.value)).toEqual([
      "wave ready",
      "wave ready shown",
    ])
    expect(events.at(-1)?.op).toBe("remove")
    expect(JSON.stringify({ trace, source })).not.toContain("never-log-this")
  } finally {
    await browser.close()
  }
}, 20000)

it("keeps older traces usable and distinguishes times, ranges and targets on the same recording", () => {
  const box = { x: 10, y: 15, width: 30, height: 40 }
  const detail = {
    id: "a".repeat(32),
    box,
    source: "still" as const,
    motion: { box, ms: 60000, fromStart: false },
  }
  const item = { kind: "item" as const, path: "references/a.url", point: null, detail }
  const range = {
    ...item,
    detail: { ...detail, moment: { startMs: 44000, endMs: 51000, targetId: 1 } },
  }
  expect(momentLabel(range.detail.moment)).toBe("0:44.000–0:51.000")
  expect(sameTarget(item, range)).toBe(false)
  for (const change of [{ startMs: 45000 }, { endMs: 52000 }, { targetId: 2 }]) {
    expect(
      sameTarget(range, {
        ...item,
        detail: { ...detail, moment: { ...range.detail.moment, ...change } },
      }),
    ).toBe(false)
  }
  expect(
    cleanAnchor({ ...item, detail: { ...detail, moment: { startMs: 60001 } } }),
  ).toBeUndefined()
  const old = {
    samples: [{ ms: 100, box, css: { opacity: "1" }, svg: [] }],
    frames: [70, 100],
    pointer: [],
  }
  const tracks = timelines(old, detail)
  expect(visibleAt(tracks, 29)).toHaveLength(0)
  expect(visibleAt(tracks, 30)[0]?.sample.box).toEqual(box)
  expect(visibleAt(tracks, 431)).toHaveLength(0)
  expect(timelines({ ...old, samples: [] }, detail)).toEqual([])
})

// Chrome's screenshot scale can differ from the page's devicePixelRatio.
// Check actual decoded media pixels in page, recording and scaled sheet coordinates.
it.each([1, 2])(
  "maps %ix native rasters to CSS pixels for stills, area and viewport recordings",
  async (scale) => {
    const browser = await chromium.launch({
      channel: "chrome",
      args: [`--force-device-scale-factor=${scale}`],
    })
    const encoding = await chromium.launch({ channel: "chrome" })
    try {
      const encoder = await encoding.newPage()
      const red = async (bytes: Buffer, video: boolean, x: number, y: number, width: number) => {
        const pixels = await encoder.evaluate<number[]>(`(async()=>{
        const img=document.createElement("${video ? "video" : "img"}")
        const ready=new Promise((ok,fail)=>{img.${video ? "onloadeddata" : "onload"}=ok;img.onerror=fail})
        img.src="data:${video ? "video/webm" : "image/png"};base64,${bytes.toString("base64")}"
        await ready
        if(img.videoWidth){
          img.currentTime=.3
          await new Promise(resolve=>img.onseeked=resolve)
        }
        const ctx=document.createElement("canvas").getContext("2d")
        ctx.drawImage(img,-${Math.round(x)},-${Math.round(y)})
        return [img.videoWidth||img.naturalWidth,...ctx.getImageData(0,0,1,1).data]
      })()`)
        expect(pixels[0]).toBe(width)
        expect(pixels[1]).toBeGreaterThan(210)
        expect(pixels[2]).toBeLessThan(45)
        expect(pixels[3]).toBeLessThan(45)
      }
      for (const action of ["Use still", "Record view", "Record area"]) {
        const live = await browser.newPage({ viewport: { width: 1440, height: 900 } })
        await live.route(url, (r) =>
          r.fulfill({
            contentType: "text/html",
            body: `<style>body{height:2500px;margin:0}svg{position:absolute;left:1300px;top:1450px;pointer-events:none}</style><svg width="48" height="40"><g data-art><rect width="48" height="40" fill="red"/></g></svg>`,
          }),
        )
        const pending = inspectPage(live, encoder, url)
        await ready(live)
        await live.evaluate("scrollTo(0,800)")
        const cdp = await live.context().newCDPSession(live)
        const raster = await cdp.send("Page.captureScreenshot", {
          format: "png",
          clip: { x: 1300, y: 1450, width: 48, height: 40, scale: 1 },
        })
        expect(Buffer.from(raster.data, "base64").readUInt32BE(16)).toBe(48 * scale)
        const area = action === "Record area"
        await press(live, area ? "Area" : "Select")
        if (area) {
          await live.mouse.move(1180, 520)
          await live.mouse.down()
          await live.mouse.move(1380, 720)
          await live.mouse.up()
        } else await live.mouse.click(1324, 670)
        await press(live, action)
        if (action !== "Use still") {
          await live.waitForFunction("document.title.includes('Space saves')")
          await live.waitForTimeout(100)
          await live.mouse.click(1324, 670)
          await live.waitForTimeout(500)
          await live.keyboard.press("Space")
        }
        const result = await pending
        if (!result) throw new Error("Missing capture")
        expect(result.detail.box).toEqual(
          area
            ? { x: 1180, y: 1320, width: 200, height: 200 }
            : { x: 1300, y: 1450, width: 48, height: 40 },
        )
        await red(result.png, false, area ? 144 : 24, area ? 150 : 20, area ? 200 : 48)
        if (action !== "Use still") {
          const clip = result.clip
          if (!clip) throw new Error("Missing video")
          expect(result.detail.motion?.endedBy).toBe("manual")
          expect(
            clip.trace.pointer.some((p) => p.x === 1324 && p.y === 1470 && p.buttons === 1),
          ).toBe(true)
          if (!area) expect(clip.trace.samples[0]?.box).toEqual(result.detail.box)
          await red(clip.video, true, area ? 144 : 1324, area ? 150 : 670, area ? 200 : 1440)
          await red(
            clip.sheet,
            false,
            area ? 144 * 1.6 : 1324 / 3,
            area ? 150 * 1.6 : 670 / 3,
            area ? 960 : 1440,
          )
        }
        await live.close()
      }
    } finally {
      await Promise.all([browser.close(), encoding.close()])
    }
  },
  30000,
)

it("continues past two minutes, preserves manual stop and reports each auto-save limit", () => {
  expect(stopReason(120009, 40000000, false)).toBeUndefined()
  expect(stopReason(RECORD_MS - 1, RECORD_BYTES - 1, false)).toBeUndefined()
  expect(stopReason(RECORD_MS, 0, false)).toBe("time")
  expect(stopReason(210000, RECORD_BYTES, false)).toBe("size")
  expect(stopReason(RECORD_MS, RECORD_BYTES, true)).toBe("manual")
})

it("retains early and late SVG changes when source history fills", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage()
    await page.setContent('<svg><path d="M0 0H30V24H0Z"/></svg>')
    const result = await page.evaluate(`(async()=>{
      ${SOURCE}
      let ms=0
      window.elapsed=()=>ms
      window.watchSource()
      const path=document.querySelector("path")
      const update=i=>path.setAttribute('d','M0 0H'+i+'V10Z'+'M0 0H5V5Z'.repeat(140))
      for(let i=0;i<10000;i++){
        ms=i*35
        update(i)
        update(i)
        if(i%100===0)await Promise.resolve()
      }
      path.remove()
      await Promise.resolve()
      window.stopped=true
      const changes=window.sourceEvents.filter(e=>e.key==='d')
      return [window.sourceThinned,window.sourceLimited,changes[0].ms,changes.at(-1).ms,window.sourceEvents.at(-1).op]
    })()`)
    expect(result).toEqual([true, false, 0, 349965, "remove"])
  } finally {
    await browser.close()
  }
})
