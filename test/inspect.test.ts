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
import { Effect, Fiber } from "effect"
import { chromium, type Page } from "playwright-core"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { inspectPage } from "../src/server/inspect.ts"
import { startServer } from "../src/server/main.ts"
import { mcpSession, waitFor } from "./client.ts"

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

const press = async (live: Page, name: string) => {
  // The shadow root is closed to the page. Find the real button via Chrome's accessibility tree.
  const cdp = await live.context().newCDPSession(live)
  const { nodes } = await cdp.send("Accessibility.getFullAXTree")
  const id = nodes.find(
    (n) => n.name?.value === name && n.role?.value === "button",
  )?.backendDOMNodeId
  if (!id) throw new Error("Missing Record view")
  const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: id })
  await live.mouse.click((model.content[0] ?? 0) + 2, (model.content[1] ?? 0) + 2)
}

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
    const opened = Promise.withResolvers<Page>()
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
    await owner.goto(await base())
    await owner.locator(".reference-entry").click()
    await owner.locator(".page-actions").getByText("Dark", { exact: true }).click()
    await owner.locator(".page-actions").getByText("Inspect live").click()
    const live = await opened.promise
    await ready(live)
    expect(await live.evaluate("matchMedia('(prefers-color-scheme:dark)').matches")).toBe(true)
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
    await owner.goto(await base())
    await entry.click()
    const replay = owner.getByRole("button", { name: /Replay/ })
    await replay.click()
    await owner.waitForFunction("document.querySelector('.film video')?.currentTime>0.15")
    await owner.locator(".track").waitFor()
    await owner.locator(".film .cursor").waitFor()
    expect(await owner.locator(".replay pre").textContent()).toContain("translate")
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
      { name: "overview", arguments: {} },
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
  } finally {
    vi.restoreAllMocks()
    await browser.close()
    if (server) await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 40000)
