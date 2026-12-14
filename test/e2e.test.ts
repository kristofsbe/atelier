// End-to-end (PLAN "Testing"): run `atelier` on a fixture copied to a temp folder OUTSIDE the repo,
// call each MCP tool through the bridge, and check the "not running" error.
import { type ChildProcess, spawn } from "node:child_process"
import {
  cpSync,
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
import { chromium, type Page } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { instanceHeader } from "./client.ts"

const repo = path.resolve(import.meta.dirname, "..")
const cli = path.join(repo, "src", "cli.ts")
let project = ""
let server: ChildProcess | undefined

import { mcpSession, waitFor } from "./client.ts"

const checkReferenceReview = async (page: Page, base: string) => {
  // Seed the real capture cache before adding the shortcut. No public site is needed.
  const design = path.join(project, "design")
  const cache = path.join(design, ".atelier/captures")
  mkdirSync(cache, { recursive: true })
  await page.goto("about:blank")
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.setContent(
    '<body style="margin:0;height:5400px;background:linear-gradient(white,teal)">',
  )
  const png = await page.screenshot({ fullPage: true })
  await page.setContent('<body style="margin:0;height:5400px;background:#111">')
  const dark = await page.screenshot({ fullPage: true })
  for (const [file, slug] of [
    ["home.url", "/"],
    ["story.url", "/writing/story"],
  ] as const) {
    const url = `https://journal.test${slug}`
    writeFileSync(path.join(cache, `${file}.png`), png)
    writeFileSync(path.join(cache, `${file}.json`), JSON.stringify({ url, status: "ok" }))
    writeFileSync(path.join(cache, `${file}.dark.png`), slug === "/" ? png : dark)
    writeFileSync(path.join(cache, `${file}.dark.json`), JSON.stringify({ url, status: "ok" }))
    writeFileSync(path.join(design, "references", file), url)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(base)
  const site = page.locator("aside section").filter({ hasText: "journal.test" })
  const story = page.locator('[data-path="references/story.url"]')
  const image = story.locator("img")
  await image.waitFor()
  expect(await site.locator("b").allTextContents()).toEqual(["Home", "/writing/story"])
  const label = page.getByText("journal.test · /writing/story", { exact: true })
  await label.waitFor()
  await site.getByRole("button", { name: /writing/ }).click()
  const controls = site.getByRole("group", { name: /writing/ })
  const toggle = (name: string) => controls.getByRole("button", { name, exact: true }).click()
  const start = await image.boundingBox()
  if (!start) throw new Error("Missing screenshot")
  expect(start.width).toBeGreaterThan(800)
  expect(start.height / start.width).toBeCloseTo(5400 / 1440)
  const tools = await page.locator(".tools").boundingBox()
  if (!tools) throw new Error("Missing zoom controls")
  expect((await label.boundingBox())?.y).toBeGreaterThan(tools.y + tools.height)
  await page.getByRole("button", { name: "Zoom out" }).click()
  const zoomed = await image.boundingBox()
  if (!zoomed) throw new Error("Missing zoomed screenshot")
  expect(zoomed.width).toBeLessThan(start.width)
  await page.mouse.move(700, 400)
  await page.mouse.wheel(0, zoomed.y + zoomed.height - 600)
  await expect.poll(async () => (await image.boundingBox())?.y).toBeLessThan(-2000)
  await page.mouse.click(zoomed.x + zoomed.width / 2, 580)
  await page.getByRole("button", { name: "Like", exact: true }).click()
  await story.locator(".liked").waitFor()
  await page.keyboard.press("c")
  const draft = page.getByPlaceholder("Comment", { exact: true })
  await draft.fill("Keep the footer")
  await draft.press("Enter")
  await story.locator(".pin").waitFor()
  const saved = JSON.parse(readFileSync(path.join(design, "comments.json"), "utf8"))
  const anchor = saved.threads.at(-1).anchor
  expect(anchor.path).toBe("references/story.url")
  expect(anchor.theme).toBe("light")
  expect(anchor.point.x).toBe(160)
  expect(anchor.point.y).toBeCloseTo(1200 - (20 * 320) / zoomed.width, 0)

  const before = await image.boundingBox()
  await toggle("Dark")
  expect(await story.getAttribute("data-theme")).toBe("dark")
  expect(await image.boundingBox()).toEqual(before)
  expect(await story.locator(".pin, .liked, .item-selected").count()).toBe(0)
  await toggle("Light")
  expect(await image.boundingBox()).toEqual(before)
  // The bottom of the page can be above the centre of the viewport.
  await page.mouse.move(700, 400)
  await page.mouse.wheel(0, 300)
  await expect.poll(async () => (await image.boundingBox())?.y).toBeLessThan(-2300)
  const footer = await image.boundingBox()
  await toggle("Dark")
  expect(await image.boundingBox()).toEqual(footer)
  await toggle("Compare")
  const lightSide = page.locator('[data-path="references/story.url"][data-theme="light"]')
  const darkSide = page.locator('[data-path="references/story.url"][data-theme="dark"]')
  const left = await lightSide.boundingBox()
  const right = await darkSide.boundingBox()
  if (!left || !right) throw new Error("Missing side of comparison")
  expect(left.x + left.width).toBeLessThan(right.x)
  expect(right.x + right.width).toBeLessThan(1280)
  expect(left.y).toBeCloseTo(right.y)
  expect(await lightSide.locator(".pin").count()).toBe(1)
  expect(await darkSide.locator(".pin").count()).toBe(0)
  // Place the second note at the identical image-local point, in the dark half.
  await page.mouse.click(
    Math.round(right.x + right.width / 2),
    Math.round(right.y + (right.height * anchor.point.y) / 1200),
  )
  await page.getByRole("button", { name: "Dislike", exact: true }).click()
  await darkSide.locator(".rejected").waitFor()
  await page.keyboard.press("c")
  await draft.fill("Dark footer")
  await draft.press("Enter")
  await darkSide.locator(".pin").waitFor()
  expect(await lightSide.locator(".pin, .liked").count()).toBe(2)
  expect(await darkSide.locator(".pin, .rejected").count()).toBe(2)
  const updated = JSON.parse(readFileSync(path.join(design, "comments.json"), "utf8"))
  expect(updated.threads.at(-1).anchor).toEqual({ ...anchor, theme: "dark" })
  const { results } = await mcpSession(project, [
    { name: "view", arguments: { path: anchor.path } },
    { name: "view", arguments: { path: anchor.path, theme: "dark" } },
    { name: "comments", arguments: { path: anchor.path } },
    { name: "overview", arguments: {} },
  ])
  expect(results[0]?.content[1]?.data).toEqual(png.toString("base64"))
  expect(results[1]?.content[1]?.data).toEqual(dark.toString("base64"))
  expect(results[2]?.content[1]?.data).toEqual(dark.toString("base64"))
  for (const result of results.slice(2)) {
    expect(result?.content[0]?.text).toContain("story.url · light")
    expect(result?.content[0]?.text).toContain("story.url · dark")
  }
  const captions = site.locator(".note-link")
  expect(await captions.locator("span").allTextContents()).toEqual([
    "Dark footer",
    "Keep the footer",
  ])
  await toggle("Dark")
  expect((await image.boundingBox())?.width).toBeCloseTo(zoomed.width)
  expect(await captions.locator("span").allTextContents()).toEqual(["Dark footer"])
  await captions.click()
  await darkSide.locator(".msg-text").filter({ hasText: "Dark footer" }).waitFor()
  await toggle("Light")
  expect(await captions.locator("span").allTextContents()).toEqual(["Keep the footer"])
  await page.reload()
  await lightSide.locator(".pin").waitFor()
  await page.getByRole("button", { name: "Review" }).click()
  for (const [theme, entry] of [
    ["dark", page.locator(".choice .entry").filter({ hasText: "Dark" })],
    ["light", page.locator(".choice .entry").filter({ hasText: "Light" })],
    ["dark", page.locator(".entry").filter({ hasText: "Dark footer" })],
    ["light", page.locator(".entry").filter({ hasText: "Keep the footer" })],
  ] as const) {
    await page.keyboard.press("1")
    await entry.click()
    expect(await story.getAttribute("data-theme")).toBe(theme)
    const pin = await story.locator(".pin").boundingBox()
    const shot = await image.boundingBox()
    if (!pin || !shot) throw new Error("Missing footer pin")
    expect(shot.width).toBeCloseTo(start.width)
    expect(pin.y).toBeGreaterThan(100)
    expect(pin.y).toBeLessThan(690)
    expect(pin.y + pin.height + 2).toBeCloseTo(shot.y + (shot.height * anchor.point.y) / 1200, 0)
    expect(pin.x + pin.width + 2).toBeCloseTo(shot.x + shot.width / 2, 0)
  }
  await story.locator(".msg-text").filter({ hasText: "Keep the footer" }).waitFor()

  // The home captures are identical. Unthemed notes and verdicts still belong to Light only.
  const legacy = { kind: "item", path: "references/home.url", point: { x: 120, y: 120 } }
  const post = async (route: string, data: unknown) =>
    page.request.post(`${base}/_atelier/api/${route}`, {
      headers: { ...(await instanceHeader(base)), origin: base },
      data,
    })
  expect((await post("comments", { anchor: legacy, text: "Old note" })).ok()).toBe(true)
  expect(
    (
      await post("studio", {
        action: "feedback",
        feedback: { anchor: legacy, verdict: "like", picked: false },
      })
    ).ok(),
  ).toBe(true)
  await page.getByRole("button", { name: "Brief" }).click()
  await site.getByRole("button", { name: "Home" }).click()
  const home = page.locator('[data-path="references/home.url"]')
  await home.locator(".liked").waitFor()
  await site.getByRole("group", { name: /Home/ }).getByText("Compare").click()
  expect(await home.count()).toBe(2)
  expect(await home.first().locator(".pin, .liked").count()).toBe(2)
  expect(await home.last().locator(".pin, .liked").count()).toBe(0)
  await page.getByRole("button", { name: "Review" }).click()
  await page.locator(".entry").filter({ hasText: "Old note" }).click()
  await home.locator(".msg-text").filter({ hasText: "Old note" }).waitFor()
  expect(await home.getAttribute("data-theme")).toBe("light")
  expect(
    await page.getByRole("button", { name: "Like", exact: true }).getAttribute("aria-pressed"),
  ).toBe("true")
  // Sidebar focus must remain repeatable. A canvas pointer should scroll only the rail.
  await page.getByRole("button", { name: "Brief" }).click()
  const row = site.locator(".reference-entry").filter({ hasText: "writing" })
  await row.click()
  await page.getByRole("button", { name: "Zoom in" }).click()
  await row.click()
  expect((await image.boundingBox())?.width).toBeCloseTo(start.width)
  expect((await image.boundingBox())?.y).toBeCloseTo(start.y)
  expect(await row.getAttribute("aria-current")).toBe("true")
  const sidebarButton = await row.boundingBox()
  expect((await controls.boundingBox())?.y).toBeGreaterThanOrEqual(
    (sidebarButton?.y ?? 0) + (sidebarButton?.height ?? 0),
  )
  const rail = page.locator(".rail")
  const hideRow = () =>
    rail.evaluate((el) => {
      el.scrollTop = 0
    })
  await hideRow()
  await label.click()
  expect((await image.boundingBox())?.width).toBeCloseTo(start.width)
  expect((await image.boundingBox())?.y).toBeCloseTo(start.y)
  expect((await row.boundingBox())?.y).toBeLessThan(740)
  const headers = page.locator(".reference").filter({ has: story }).locator(".page-actions")
  await headers.getByText("Compare", { exact: true }).click()
  expect(await headers.count()).toBe(2)
  expect(await controls.getByText("Compare").getAttribute("aria-pressed")).toBe("true")
  for (const header of await headers.all()) {
    const btn = await header.getByText("Inspect live").boundingBox()
    expect(btn?.y).toBeGreaterThan(114)
    expect(btn?.height).toBeGreaterThan(20)
    expect(btn?.height).toBeLessThan(40)
  }
  await hideRow()
  await page.mouse.click(1000, 310)
  expect((await row.boundingBox())?.y).toBeLessThan(740)
  await page.keyboard.press("Enter")
  await draft.waitFor()
  await draft.press("Escape")
  await headers.last().getByRole("button", { name: "Dark", exact: true }).last().click()
  expect(await story.getAttribute("data-theme")).toBe("dark")
  await row.click()
  await page.keyboard.down("Space")
  await page.mouse.move(650, 330)
  await page.mouse.down()
  await page.mouse.move(700, 360)
  await page.mouse.up()
  await page.keyboard.up("Space")
  expect((await image.boundingBox())?.x).toBeCloseTo(start.x + 50)
  expect(await story.locator(".region").count()).toBe(0)
  await row.click()
  await page
    .locator(".viewport")
    .dispatchEvent("wheel", { ctrlKey: true, clientX: 800, clientY: 345, deltaY: -500 })
  const enlarged = await image.boundingBox()
  if (!enlarged) throw new Error("Missing zoomed screenshot")
  expect(enlarged.width / 320).toBeCloseTo(64)
  expect((800 - enlarged.x) / enlarged.width).toBeCloseTo((800 - start.x) / start.width, 5)
  expect((345 - enlarged.y) / enlarged.width).toBeCloseTo((345 - start.y) / start.width, 5)
  const drag = async (x: number) => {
    await page.mouse.move(x, 300)
    await page.mouse.down()
    await page.mouse.move(x + 110, 480, { steps: 5 })
    await page.mouse.up()
  }
  await drag(715)
  await page.locator(".crop img").waitFor()
  await page.keyboard.press("c")
  await draft.fill("Keep the tiny detail")
  await draft.press("Enter")
  await expect.poll(() => story.locator(".pin").count()).toBe(2)
  const savedDetail = JSON.parse(
    readFileSync(path.join(design, "comments.json"), "utf8"),
  ).threads.at(-1).anchor
  const { box, id } = savedDetail.detail
  expect(savedDetail.theme).toBe("dark")
  expect(box.x).toBe(Math.floor(((715 - enlarged.x) * 1440) / enlarged.width))
  expect(box.width).toBeLessThan(10)
  const like = page.getByRole("button", { name: "Like", exact: true })
  await like.click()
  await story.locator(".liked").waitFor()
  await drag(937)
  await like.click()
  await expect.poll(() => story.locator(".liked").count()).toBe(2)
  await page.reload()
  await page.getByRole("button", { name: "Review" }).click()
  await page.locator(".entry").filter({ hasText: "Keep the tiny detail" }).click()
  await story.locator(".msg-text").filter({ hasText: "Keep the tiny detail" }).waitFor()
  const outline = await story.locator(".region").boundingBox()
  expect(outline?.x).toBeGreaterThan(340)
  expect(outline?.width).toBeGreaterThan(100)
  expect(await story.getAttribute("data-theme")).toBe("dark")
  const detailViews = await mcpSession(project, [
    { name: "comments", arguments: {} },
    { name: "view", arguments: { path: anchor.path, detail: id } },
    { name: "view", arguments: { path: anchor.path, detail: id, theme: "light" } },
  ])
  for (const view of detailViews.results.slice(0, 2)) {
    expect(view?.content[0]?.text).toContain(id)
    const result = Buffer.from(view?.content[1]?.data ?? "", "base64")
    expect(result.readUInt32BE(16)).toBe(box.width)
    expect(result.readUInt32BE(20)).toBe(box.height)
  }
  expect(detailViews.results[2]?.isError).toBe(true)
  expect((await post("inspect", { path: "https://other.test/", theme: "light" })).status()).toBe(
    400,
  )
  expect(
    (
      await post("inspect", {
        path: anchor.path,
        theme: "dark",
        box: { x: -1, y: 0, width: 20, height: 30 },
      })
    ).status(),
  ).toBe(400)
  expect(
    (
      await page.request.post(`${base}/_atelier/api/inspect`, {
        data: { path: anchor.path, theme: "dark" },
      })
    ).status(),
  ).toBe(403)
}

const checkCanvasReview = async (base: string, file: string, html: string) => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 640 } })
    page.setDefaultTimeout(5000)
    // Start with an empty board in the disposable fixture, then add its first frame.
    rmSync(file)
    await page.goto(base)
    await page.getByRole("button", { name: "Plan first round" }).waitFor()
    await page.locator(".boards iframe").waitFor({ state: "detached" })
    writeFileSync(file, html)
    await page.getByText(/Press 3 for Boards/).waitFor()
    // Keep a draft open on a left-aligned heading while the agent saves.
    await page.keyboard.press("3")
    const frame = page.frameLocator(".boards iframe:not(.buffer)")
    await frame.locator("h1").dblclick()
    await page.keyboard.press("c")
    const draft = page.getByPlaceholder("Comment")
    await draft.fill("Keep the new heading")
    const card = await page.locator(".pop").boundingBox()
    expect(card?.x).toBeGreaterThanOrEqual(0)
    const refreshed = page.waitForResponse(
      (response) =>
        response.url().endsWith("/selection") &&
        !!response.request().postData()?.includes("Revised"),
    )
    writeFileSync(file, html.replace(">Fixture<", ">Revised<"))
    await refreshed
    expect(await draft.inputValue()).toBe("Keep the new heading")
    const selection = await page.locator(".outline.selected").boundingBox()
    expect(selection?.width).toBeGreaterThan(500)
    await draft.press("Enter")
    await page.locator(".pin").click()
    await page.getByText("Keep the new heading").waitFor()
    expect((await page.locator(".pop").boundingBox())?.x).toBeGreaterThanOrEqual(0)
    const saved = JSON.parse(readFileSync(path.join(project, "design", "comments.json"), "utf8"))
    expect(saved.threads.at(-1).anchor.html).toContain(">Revised<")
    await checkReferenceReview(page, base)
  } finally {
    await browser.close()
  }
}

beforeAll(() => {
  project = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-e2e-")))
  cpSync(path.join(repo, "test", "fixtures", "basic"), project, { recursive: true })
  const refs = path.join(project, "design", "references")
  cpSync(path.join(refs, "idea.md"), path.join(refs, "Brief #1?.md"))
})

afterAll(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = new Promise((resolve) => server?.once("exit", resolve))
    server.kill("SIGINT")
    await stopped
  }
  if (project) rmSync(project, { recursive: true, force: true })
})

describe("atelier end to end", () => {
  it("the bridge says when Atelier isn't running", async () => {
    const { results, junk } = await mcpSession(project, [{ name: "overview", arguments: {} }])
    expect(results[0]?.isError).toBe(true)
    expect(results[0]?.content[0]?.text).toContain(`Atelier isn't running for ${project}`)
    expect(junk).toEqual([])
  })

  it("starts, serves the tools, and cleans up on Ctrl+C", async () => {
    server = spawn(process.execPath, [cli], { cwd: project, stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    server.stdout?.on("data", (d) => (out += d))
    const serverJson = path.join(project, "design", ".atelier", "server.json")
    expect(
      await waitFor(() => existsSync(serverJson) && out.includes("http://127.0.0.1:"), 15000),
    ).toBe(true)
    const info = JSON.parse(readFileSync(serverJson, "utf8"))
    expect(out).toContain(`http://127.0.0.1:${info.port}`)

    // The compiled CSS was built outside the repo (no node_modules): Basecoat + custom theme utility.
    const css = readFileSync(path.join(project, "design", ".atelier", "styles.css"), "utf8")
    expect(css).toContain(".btn")
    expect(css).toContain(".text-brand")

    // Design files carry the CSP and the injected stylesheet.
    const res = await fetch(`http://127.0.0.1:${info.port}/d/boards/01-home/opus.html`)
    expect(res.headers.get("content-security-policy")).toContain("script-src 'none'")
    expect(await res.text()).toMatch(
      /<head><link rel="stylesheet" href="\/d\/\.atelier\/styles\.css\?v=\d+">/,
    )

    const { instructions, results, junk } = await mcpSession(
      path.join(project, "design", "boards"),
      [
        { name: "guide", arguments: {} },
        { name: "overview", arguments: {} },
        { name: "view", arguments: { path: "boards/01-home/opus.html" } },
        {
          name: "view",
          arguments: { path: "design/boards/01-home/opus.html", selector: "[data-name=hero]" },
        },
        { name: "view", arguments: { path: "references/moodboard/dot.svg" } },
        { name: "view", arguments: { path: "references/idea.md" } },
        { name: "view", arguments: { path: "boards/missing.html" } },
        { name: "view", arguments: { path: "references/Brief #1?.md" } },
      ],
    )
    expect(junk).toEqual([])
    expect(instructions.length).toBeGreaterThan(100)
    const [guide, overview, view, section, svg, note, missing, copy] = results
    expect(guide?.content[0]?.text).toContain("guide")
    expect(overview?.content[0]?.text).toContain(
      'boards/01-home/opus.html · agent opus · 800x600 · "Fixture home"',
    )
    expect(overview?.content[0]?.text).toContain("references/moodboard/dot.svg · image")
    for (const r of [view, section, svg, note]) {
      if (r?.isError) console.log("TOOL ERROR:", r.content[0]?.text)
      expect(r?.isError ?? false).toBe(false)
      const png = Buffer.from(r?.content.find((c) => c.type === "image")?.data ?? "", "base64")
      expect(png.subarray(1, 4).toString()).toBe("PNG")
      expect(png.length).toBeGreaterThan(500)
    }
    // A fragment or query in a filename used to produce a PNG of a 404 page.
    expect(copy?.content).toContainEqual(note?.content.find((c) => c.type === "image"))
    expect(missing?.isError).toBe(true)
    expect(missing?.content[0]?.text).toContain("Call overview")

    // ---------- M2: selection, comments, drops, link capture, session log ----------
    const base = `http://127.0.0.1:${info.port}`
    const post = async (route: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}${route}`, {
        method: "POST",
        headers: {
          ...(await instanceHeader(base)),
          origin: base,
          "content-type": "application/json",
          ...headers,
        },
        body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
      })
    const home = path.join(project, "design", "boards", "01-home")
    const anchor = {
      kind: "element",
      path: "boards/01-home/opus.html",
      selector: '[data-name="hero"]',
      dataName: "hero",
      box: { x: 0, y: 0, width: 800, height: 600 },
      html: readFileSync(path.join(home, "opus.html"), "utf8").match(/<section.*<\/section>/)?.[0],
    }
    expect(
      (
        await fetch(`${base}/_atelier/api/selection`, {
          method: "POST",
          body: JSON.stringify({ selection: anchor }),
        })
      ).status,
    ).toBe(403)
    expect((await post("/_atelier/api/selection", { selection: anchor })).status).toBe(204)
    const created = await post("/_atelier/api/comments", { anchor, text: "Bigger heading" })
    expect(created.status).toBe(200)
    const thread = (await created.json()) as { id: string; number: number }
    expect(thread.number).toBe(1)

    const m2 = await mcpSession(project, [
      { name: "comments", arguments: {} },
      {
        name: "reply",
        arguments: { agent: "opus", id: "1", text: "Done: 6xl → 7xl.", resolve: true },
      },
      { name: "comments", arguments: { status: "all" } },
      { name: "reply", arguments: { agent: "opus", id: "c-nope", text: "x" } },
    ])
    const [listed, replied, all, badReply] = m2.results
    expect(listed?.content[0]?.text).toContain("## Current selection")
    expect(listed?.content[0]?.text).toContain('[data-name="hero"]')
    expect(listed?.content[0]?.text).toContain("Bigger heading")
    expect(listed?.content.some((c) => c.type === "image")).toBe(true)
    const changed = { ...anchor, html: '<section data-name="hero">Previous heading</section>' }
    expect((await post("/_atelier/api/selection", { selection: changed })).status).toBe(204)
    const stale = await mcpSession(project, [{ name: "comments", arguments: {} }])
    expect(stale.results[0]?.content[0]?.text).toContain("Changed since selection")
    expect(stale.results[0]?.content.some((part) => part.type === "image")).toBe(false)
    expect(replied?.content[0]?.text).toContain("resolved")
    expect(all?.content[0]?.text).toContain("**opus**")
    expect(badReply?.isError).toBe(true)
    const commentsFile = JSON.parse(
      readFileSync(path.join(project, "design", "comments.json"), "utf8"),
    )
    expect(commentsFile.threads[0].status).toBe("resolved")
    expect(commentsFile.threads[0].messages).toHaveLength(2)

    // Drops: a hostile name is made safe, a second copy gets -2, links become <host>-<slug>.url.
    const png = new Uint8Array(readFileSync(path.join(repo, "spikes", "s1-mcp", "canary.png")))
    const d1 = (await (
      await post("/_atelier/api/drop/file", png, {
        "x-file-name": encodeURIComponent("../.evil name.png"),
      })
    ).json()) as { path: string }
    const d2 = (await (
      await post("/_atelier/api/drop/file", png, {
        "x-file-name": encodeURIComponent("evil name.png"),
      })
    ).json()) as { path: string }
    expect(d1.path).toBe("references/evil name.png")
    expect(d2.path).toBe("references/evil name-2.png")
    const link = (await (
      await post("/_atelier/api/drop/link", { url: "http://example.com/Some Page/" })
    ).json()) as { path: string }
    expect(link.path).toBe("references/example.com-some-20page.url")
    expect((await post("/_atelier/api/drop/link", { url: "javascript:alert(1)" })).status).toBe(400)
    // Legacy HTTP shortcuts remain readable. The server refuses to queue a visit.
    expect((await post("/_atelier/api/capture", link)).status).toBe(400)
    expect(
      existsSync(path.join(project, "design/.atelier/captures/example.com-some-20page.url.json")),
    ).toBe(false)

    // Canvas log batch.
    expect(
      (
        await post("/_atelier/api/log", {
          events: [{ type: "test", at: Date.now(), data: { ok: 1 } }],
        })
      ).status,
    ).toBe(204)

    const opusHtml = readFileSync(path.join(home, "opus.html"), "utf8")
    await checkCanvasReview(base, path.join(home, "opus.html"), opusHtml)

    // Renaming the project and adding variants updates a running server.
    writeFileSync(path.join(home, "opus-v2.html"), opusHtml)
    writeFileSync(path.join(home, "opus-mobile.html"), opusHtml)
    writeFileSync(path.join(project, "design", "atelier.json"), '{ "name": "renamed" }\n')
    let live: { name: string; boards: Array<{ frames: Array<{ path: string }> }> } | undefined
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      live = (await (await fetch(`${base}/_atelier/api/project`)).json()) as typeof live
      if (live?.name === "renamed" && live.boards[0]?.frames.length === 3) break
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(live?.name).toBe("renamed")
    expect(live?.boards[0]?.frames.map((f) => path.basename(f.path))).toEqual([
      "opus.html",
      "opus-mobile.html",
      "opus-v2.html",
    ])

    server.kill("SIGINT")
    expect(await waitFor(() => !existsSync(serverJson), 10000)).toBe(true)
    server = undefined

    // Session log: tool calls with caller details, file changes with snapshots, comments, drops, canvas events.
    const log = readFileSync(
      path.join(project, "design", ".atelier", "log", "events.ndjson"),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { type: string; src: string; [k: string]: unknown })
    const types = new Set(log.map((e) => e.type))
    for (const t of [
      "server.start",
      "styles.build",
      "tool.call",
      "comment.create",
      "comment.reply",
      "selection",
      "drop.file",
      "drop.link",
      "canvas.test",
      "http",
      "server.stop",
    ]) {
      expect(types.has(t), t).toBe(true)
    }
    expect(types.has("capture.link")).toBe(false)
    const viewCall = log.find(
      (e) => e.type === "tool.call" && (e.params as { tool: string }).tool === "view",
    ) as unknown as { meta: { client: { name: string } }; png: { file: string } }
    expect(viewCall.meta.client.name).toBe("e2e")
    expect(existsSync(path.join(project, "design", viewCall.png.file))).toBe(true)
  }, 90000)

  it("the bridge logs calls it can't forward", () => {
    const log = readFileSync(
      path.join(project, "design", ".atelier", "log", "events.ndjson"),
      "utf8",
    )
    expect(log).toContain('"type":"tool.notRunning"')
  })
})
