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
import { type Browser, chromium, type Page } from "playwright-core"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { saveDetail } from "../src/server/details.ts"
import { inspectPage } from "../src/server/inspect.ts"
import { startServer } from "../src/server/main.ts"
import { pagePath, publicSite } from "../src/server/navigation.ts"
import { frameColor, mcpSession, press, scrub, waitFor } from "./client.ts"

const url = "https://walk.test/start"
// Run the real request guard first, then fulfill every allowed request locally.
// A page route would bypass the context guard and only exercise response checks.
vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => [
    { address: host === "walk.test" ? "93.184.216.34" : "127.0.0.1" },
  ],
}))
const viewport = { width: 1440, height: 900 }
const fixture = async (browser: Browser) => {
  const live = await browser.newPage({ viewport })
  live.setDefaultTimeout(5000)
  const visits: string[] = []
  await live.context().route("**/*", (route) => {
    const routePath = new URL(route.request().url()).pathname
    visits.push(routePath)
    if (routePath === "/redirect")
      return route.fulfill({ status: 302, headers: { location: "https://other.test/" } })
    const next = routePath === "/article"
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><style>
      body{margin:0;height:3000px;background:${next ? "blue" : "red"}}
      nav{position:fixed;top:10px;display:flex;gap:40px;padding:12px;background:white}
      canvas{position:absolute;left:610px;top:${next ? 1350 : 350}px;background:${next ? "blue" : "red"};pointer-events:none}
      svg{position:absolute;top:200px;left:80px}
      .${next ? "chapter" : "cover"}{color:white}
      </style><nav>
      <a href="/article?secret=never-log-this">Next</a>
      <a href="/story" onclick="event.preventDefault();history.pushState({},'',this.href)">Story</a>
      <a href="/redirect">Redirect</a>
      <a href="https://other.test/">External</a>
      </nav><canvas class="${next ? "chapter" : "cover"}" width="220" height="200"></canvas>
      <svg width="100" height="60"><g data-bird><rect width="90" height="45" fill="orange"/></g></svg>
      <main>${next ? "Second article" : "First article"}</main>
      <script>function ${next ? "paintChapter" : "paintCover"}(){const end=performance.now()+6;while(performance.now()<end){};requestAnimationFrame(${next ? "paintChapter" : "paintCover"})}
      ${next ? "paintChapter" : "paintCover"}()</script>`,
    })
  })
  return { live, visits, encoder: await browser.newPage() }
}
const panel = async (browser: Browser) => {
  let surface: Page | undefined
  await expect
    .poll(
      async () => {
        for (const p of browser.contexts().flatMap((c) => c.pages())) {
          if ((await p.title()) === "Atelier recording") surface = p
        }
        return !!surface
      },
      { timeout: 5000 },
    )
    .toBe(true)
  if (!surface) throw Error("Missing controls")
  surface.setDefaultTimeout(5000)
  return surface
}
const picker = (p: Page) =>
  p.waitForFunction("document.documentElement.lastElementChild?.tagName==='DIV'")
const article = async (live: Page) => {
  await live.getByText("Next").click()
  await live.waitForURL("**/article?*")
}
it("rejects unsafe inspection sites and redacts path identifiers", () => {
  for (const s of [
    "http://walk.test",
    "https://u:p@walk.test",
    "https://127.1",
    "https://192.168.1.1",
    "https://[::1]",
    "https://[::ffff:127.0.0.1]",
    "https://app.localhost/",
    "https://169.254.169.254/",
  ])
    expect(publicSite(new URL(s))).toBe(false)
  expect(pagePath("https://walk.test/article/123?a=secret#other")).toBe("/article/…")
})

it("browses before a still or recording and preserves subpage context", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    for (const still of [true, false]) {
      const { live, encoder, visits } = await fixture(browser)
      const pending = inspectPage(live, encoder, url)
      await live.waitForURL(url)
      await picker(live)
      for (const request of [
        "fetch('https://private.test/local')",
        "fetch('/post',{method:'POST'})",
      ])
        expect(await live.evaluate(`${request}.then(()=>true,()=>false)`)).toBe(false)
      expect(visits).toEqual(["/start"])
      await live.getByText("External").click()
      if (still) {
        await live.getByText("Redirect").click()
        await expect.poll(() => visits.includes("/redirect")).toBe(true)
        await live.waitForTimeout(150)
        expect(live.url()).toBe(url)
        expect(visits).not.toContain("/")
      }
      await article(live)
      await picker(live)
      if (still) {
        await press(live, "Select")
        await live.mouse.click(100, 220)
        await press(live, "Use still")
      } else {
        await press(live, "Record view")
        const controls = await panel(browser)
        await live.waitForTimeout(450)
        await controls.getByText("Pause", { exact: true }).click()
        await live.waitForFunction("document.title.startsWith('Paused')")
        await controls.getByText("Stop & save").click()
      }
      const result = await pending
      expect(result?.detail.pagePath).toBe("/article")
      expect(JSON.stringify(result?.detail)).not.toContain("never-log-this")
      if (still) expect(result?.detail.element).toBe("g[data-bird]")
      else {
        expect(result?.clip?.trace.pages?.[0]?.path).toBe("/article")
        expect(result?.clip?.source.events.some((e) => e.value === "Second article")).toBe(true)
        expect(result?.detail.motion?.endedBy).toBe("manual")
      }
      await live.close()
      await encoder.close()
    }
  } finally {
    await browser.close()
  }
}, 25000)

it("records full links, SPA routes, a pause and scrolling in one clip, then reopens and measures a timed crop", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-journey-")))
  const design = path.join(root, "design")
  const browser = await chromium.launch({ channel: "chrome" })
  const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  let server: ReturnType<typeof start> | undefined
  try {
    const { live, encoder, visits } = await fixture(browser)
    const pending = inspectPage(live, encoder, url, undefined, undefined, {})
    const controls = await panel(browser)
    await live.waitForURL(url)
    await live.waitForTimeout(400)
    expect(await live.locator("button").count()).toBe(0)
    const png = await live.screenshot()
    await live.getByText("Story").click()
    await live.waitForURL("**/story")
    await live.waitForTimeout(200)
    await controls.getByText("Pause", { exact: true }).click()
    await live.waitForFunction("document.title.startsWith('Paused')")
    await live.evaluate(
      "document.querySelector('main').textContent='paused-only';document.body.style.background='yellow'",
    )
    await live.waitForTimeout(1200)
    await live.evaluate(
      "document.querySelector('main').textContent='reading';document.body.removeAttribute('style')",
    )
    await controls.getByText("Resume", { exact: true }).click()
    await live.waitForFunction("document.title.startsWith('🔴')")
    await live.waitForTimeout(270)
    await article(live)
    await live.waitForTimeout(250)
    await live.mouse.move(700, 400)
    await live.mouse.wheel(0, 1000)
    await live.waitForFunction("scrollY===1000")
    await live.mouse.click(720, 450)
    await live.waitForTimeout(620)
    await controls.getByText("Stop & save").click()
    const result = await pending
    if (!result?.clip || !result.detail.motion) throw Error("Missing recording")
    const { trace, source } = result.clip
    expect(visits).toEqual(["/start", "/article"])
    expect(trace.pages?.map((p) => [p.document, p.kind, p.path])).toEqual([
      [1, "document", "/start"],
      [1, "route", "/story"],
      [1, "resume", "/story"],
      [2, "document", "/article"],
    ])
    expect(trace.scroll?.at(-1)?.y).toBe(1000)
    const time = (trace.scroll?.at(-1)?.ms ?? 0) + 300
    expect(time).toBeLessThan(result.detail.motion.ms)
    expect(source.html).toContain("First article")
    expect(source.documents?.[0]?.html).toContain("Second article")
    expect(source.styles.some((s) => s.document === 2 && s.text.includes(".chapter"))).toBe(true)
    expect(JSON.stringify({ trace, source })).not.toMatch(
      /paused-only|never-log-this|Stop &amp; save|Stop & save/,
    )
    for (const [doc, name] of [
      [1, "paintCover"],
      [2, "paintChapter"],
    ] as const)
      expect(
        trace.activity?.some((w) => w.document === doc && w.calls.some((c) => c.name === name)),
      ).toBe(true)
    const target = trace.tracks?.find((t) => t.name === "canvas.chapter")
    expect(target?.nodeId).toBeGreaterThan(1000000)
    expect(target?.changes[0]?.box).toEqual({ x: 610, y: 350, width: 220, height: 200 })
    expect(trace.pointer.some((p) => p.x === 720 && p.y === 450 && p.buttons === 1)).toBe(true)
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    const cache = path.join(design, ".atelier/captures")
    mkdirSync(cache, { recursive: true })
    for (const name of ["walk.url", "walk.url.dark"]) {
      writeFileSync(path.join(cache, `${name}.png`), png)
      writeFileSync(path.join(cache, `${name}.json`), JSON.stringify({ url, status: "ok" }))
    }
    const ref = "references/walk.url"
    writeFileSync(path.join(design, ref), url)
    await Effect.runPromise(
      saveDetail(
        design,
        { path: ref, url, theme: "light", created: Date.now(), detail: result.detail },
        result,
      ).pipe(Effect.provide(NodeServices.layer)),
    )
    const info = path.join(design, ".atelier/server.json")
    server = start()
    expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
    const owner = await browser.newPage({ viewport: { width: 1180, height: 840 } })
    owner.setDefaultTimeout(6500)
    await owner.goto(`http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`)
    await owner.locator(".recording").click()
    await owner.getByRole("button", { name: /Replay/ }).click()
    await owner.locator(".page-markers button").filter({ hasText: "/article" }).click()
    await owner.locator(".page-position").filter({ hasText: "Document 2" }).waitFor()
    await owner.waitForFunction(
      '!document.querySelector(".film video").seeking && document.querySelector(".film video").readyState>=2',
    )
    expect(await frameColor(owner)).toBe("blue")
    await scrub(owner, 300)
    expect(await frameColor(owner)).toBe("red")
    await scrub(owner, time)
    expect(await frameColor(owner)).toBe("blue")
    // The full lower edge remains the page colour. No toolbar pixels in the video.
    expect(
      await owner.evaluate(`(()=>{
      const ctx=document.createElement('canvas').getContext('2d')
      ctx.drawImage(document.querySelector(".film video"),0,0,300,150)
      const pixels=ctx.getImageData(5,133,290,15).data
      return pixels.every((value,i)=>i%4!==2||value>220)
    })()`),
    ).toBe(true)
    await owner.locator(".pick-frame").click()
    await owner.locator(".track-name.locked").filter({ hasText: "canvas.chapter" }).waitFor()
    await owner.getByText("Mark area", { exact: true }).click()
    const film = await owner.locator(".pick-frame").boundingBox()
    if (!film) throw Error("Missing Replay")
    await owner.mouse.move(film.x + film.width * 0.47, film.y + film.height * 0.46)
    await owner.mouse.down()
    await owner.mouse.move(film.x + film.width * 0.53, film.y + film.height * 0.54)
    await owner.mouse.up()
    await owner.getByPlaceholder("Comment on this moment").fill("Blue after scrolling")
    await owner.getByText("Save note", { exact: true }).click()
    await owner.locator(".time-note").waitFor()
    await owner.reload()
    await owner.getByRole("button", { name: "Review" }).click()
    await owner.locator(".entry").filter({ hasText: "Blue after scrolling" }).click()
    await owner.locator(".marked-area").waitFor()
    await owner.locator(".page-position").filter({ hasText: "Document 2" }).waitFor()
    await owner.waitForFunction(
      `Math.abs(document.querySelector(".film video").currentTime*1000-${time})<5`,
    )
    const { anchor } = JSON.parse(readFileSync(path.join(design, "comments.json"), "utf8"))
      .threads[0]
    const { targetId, region, startMs } = anchor.detail.moment
    expect(targetId).toBe(target?.id)
    const { results } = await mcpSession(root, [
      {
        name: "view",
        arguments: { path: ref, detail: result.detail.id, region, startMs, targetId },
      },
    ])
    const text = results[0]?.content[0]?.text
    expect(text).toContain("document 2 · /article")
    expect(text).toContain(`crop origin ${region.x},${region.y + 1000}`)
    expect(text).toContain("paintChapter")
    expect(text).not.toContain("paintCover")
    expect(await frameColor(owner, results[0]?.content[1]?.data)).toBe("blue")
  } finally {
    await browser.close()
    if (server) await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 35000)

it("resumes a fixed area on a different scrolled page without saving paused source", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const { live, encoder } = await fixture(browser)
    const pending = inspectPage(live, encoder, url)
    await live.waitForURL(url)
    await picker(live)
    await live.evaluate("scrollTo(0,200)")
    await live.waitForFunction("scrollY===200")
    await press(live, "Area")
    await live.mouse.move(600, 300)
    await live.mouse.down()
    await live.mouse.move(850, 580)
    await live.mouse.up()
    await press(live, "Record area")
    const controls = await panel(browser)
    await controls.getByText("Pause", { exact: true }).click()
    await live.waitForFunction("document.title.startsWith('Paused')")
    await article(live)
    await live.waitForFunction("document.title.startsWith('Paused')")
    await live.evaluate(
      "document.querySelector('main').textContent='paused-only'; scrollTo(0,1000)",
    )
    await live.waitForFunction("scrollY===1000")
    await live.waitForTimeout(300)
    await live.evaluate("document.querySelector('main').textContent='resumed'")
    await controls.getByText("Resume", { exact: true }).click()
    await live.waitForFunction("document.title.startsWith('🔴')")
    await live.waitForTimeout(450)
    await live.keyboard.press("Space")
    const result = await pending
    if (!result?.clip) throw Error("Missing recording")
    const { trace, source } = result.clip
    expect(result.detail.motion?.box).toEqual({ x: 600, y: 500, width: 250, height: 280 })
    expect(trace.pages?.map((p) => [p.kind, p.document])).toEqual([
      ["document", 1],
      ["resume", 2],
    ])
    expect(trace.scroll?.at(-1)).toMatchObject({ x: 600, y: 1300 })
    expect(trace.tracks?.find((t) => t.name === "canvas.chapter")?.changes[0]?.box).toMatchObject({
      x: 610,
      y: 550,
    })
    expect(source.documents?.[0]).toMatchObject({ document: 2, paused: true })
    expect(source.events.some((e) => e.document === 2 && e.value === "resumed")).toBe(true)
    expect(JSON.stringify(source)).not.toMatch(/paused-only|Second article/)
    expect(result.clip.video.byteLength).toBeGreaterThan(500)
  } finally {
    await browser.close()
  }
}, 15000)
