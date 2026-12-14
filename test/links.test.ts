import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { chromium, type Page } from "playwright-core"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { startServer } from "../src/server/main.ts"
import { type Project, Routes } from "../src/shared/contract.ts"
import { instanceHeader, mcpSession, press, scrub, waitFor } from "./client.ts"

const url = "https://studio.test/type"
const ref = "references/studio.test-type.url"
const page = `<!doctype html><style>
body{height:1700px;background:#ffeedd;margin:0}
@media(prefers-color-scheme:dark){body{background:#102030}}
h1{font:600 36px/51px "Missing Sans",Georgia,serif;color:#6677ff;letter-spacing:1.5px}
</style><a href="/news?token=private">News</a><h1>River bend</h1>`

it("saves a URL, styles and timed notes before capture, through failure, retry and restart", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-saved-links-")))
  const dir = path.join(root, "design/.atelier")
  const info = path.join(dir, "server.json")
  const launch = chromium.launch.bind(chromium)
  const browser = await launch({ channel: "chrome" })
  const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  let server: ReturnType<typeof start> | undefined
  let opened = Promise.withResolvers<Page>()
  const visits: string[] = []
  const releaseCapture = Promise.withResolvers<void>()
  let fail = true
  try {
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    // Only serve the fixture to the visit the owner requested. Keep the actual
    // picker, project state, HTTP, persistence, Review and MCP bridge in the loop.
    vi.spyOn(chromium, "launch").mockImplementation(async (options) => {
      const chrome = await launch({ ...options, headless: true })
      if (options?.headless === false) {
        const newPage = chrome.newPage.bind(chrome)
        vi.spyOn(chrome, "newPage").mockImplementation(async (settings) => {
          const live = await newPage(settings)
          live.setDefaultTimeout(7500)
          await live.route("**/*", (route) => {
            visits.push(`inspect ${new URL(route.request().url()).pathname}`)
            return route.fulfill({ contentType: "text/html", body: page })
          })
          opened.resolve(live)
          return live
        })
      } else {
        const context = chrome.newContext.bind(chrome)
        vi.spyOn(chrome, "newContext").mockImplementation(async (settings) => {
          const ctx = await context(settings)
          await ctx.route("https://**/*", async (route) => {
            visits.push(`capture ${settings?.colorScheme}`)
            await releaseCapture.promise
            return route.fulfill({ contentType: "text/html", status: fail ? 503 : 200, body: page })
          })
          return ctx
        })
      }
      return chrome
    })
    const owner = await browser.newPage({
      viewport: { width: 1180, height: 840 },
      permissions: ["clipboard-read", "clipboard-write"],
    })
    owner.setDefaultTimeout(10000)
    let base = ""
    const restart = async () => {
      await owner.goto("about:blank")
      if (server) await Effect.runPromise(Fiber.interrupt(server))
      server = start()
      expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
      base = `http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`
      await owner.goto(base, { waitUntil: "domcontentloaded" })
      await owner.getByLabel("Website URL").waitFor()
    }
    const project = async () =>
      (await (await owner.request.get(base + Routes.project)).json()) as Project
    const website = async () =>
      (await project()).references.flatMap((g) => g.items).find((r) => r.path === ref)
    const button = (name: string) => owner.getByRole("button", { name, exact: true })
    const card = owner.locator(`[data-path="${ref}"] .link-card`)
    const row = owner.locator(".reference-row").filter({ has: owner.locator(`[title="${url}"]`) })
    const open = async (load = false) => {
      opened = Promise.withResolvers<Page>()
      await card.getByText(load ? "Record page load" : "Inspect live", { exact: true }).click()
      const live = await opened.promise
      await live.waitForURL(url)
      if (!load)
        await live.waitForFunction("document.documentElement.lastElementChild?.tagName==='DIV'")
      expect(await live.evaluate("matchMedia('(prefers-color-scheme:dark)').matches")).toBe(false)
      return live
    }
    await restart()
    await owner.evaluate(`(()=>{
    const data=new DataTransfer()
    data.setData("text/plain","saved.test/hero?sort=top#tile")
    document.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data}))
    const drop=new DataTransfer()
    drop.setData("text/uri-list","saved.test/image.gif")
    document.dispatchEvent(new DragEvent("drop",{dataTransfer:drop}))
  })()`)
    await owner.getByText("References · 2").waitFor()
    expect((await project()).references.flatMap((g) => g.items.map((r) => r.url)).sort()).toEqual([
      "https://saved.test/hero?sort=top#tile",
      "https://saved.test/image.gif",
    ])
    await owner.getByLabel("Website URL").fill("example.test")
    await button("Add").click()
    await owner.locator('.reference-entry[title="https://example.test/"]').waitFor()
    await owner.getByLabel("Website URL").fill("studio.test/type")
    await owner.getByLabel("Website URL").press("Enter")
    await row.locator('.reference-entry[aria-current="true"]').waitFor()
    expect(await card.locator("button").allTextContents()).toEqual([
      "Capture",
      "Inspect live",
      "Record page load",
    ])
    expect(await owner.locator(".themes").count()).toBe(0)
    expect(await owner.locator(".link-card").count()).toBe(4)
    expect((await website())?.capture).toEqual({ status: "idle", dark: { status: "idle" } })
    expect(
      (await owner.request.post(base + Routes.capture, { data: { path: ref } })).status(),
    ).toBe(403)
    expect(
      (
        await owner.request.post(base + Routes.capture, {
          headers: { ...(await instanceHeader(base)), origin: base },
          data: { path: url },
        })
      ).status(),
    ).toBe(400)
    await restart()
    await row.locator(".reference-entry").click()
    expect(await owner.locator(".themes").count()).toBe(0)
    expect(visits).toEqual([])
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const font = await open()
    await font.getByText("News").click()
    await font.waitForURL("**/news?*")
    await font.waitForFunction("document.documentElement.lastElementChild?.tagName==='DIV'")
    await press(font, "Select")
    await font.locator("h1").click()
    await press(font, "Save font")
    await owner.locator(".sample-meta").filter({ hasText: "Missing Sans" }).waitFor()
    const sample = (await website())?.details?.[0]
    if (!sample) throw Error("Missing sample")
    expect(sample.theme).toBe("light")
    expect(sample.detail.pagePath).toBe("/news")
    expect(sample.detail.sample).toMatchObject({ kind: "font", hex: "#6677ff", tracking: "1.5px" })
    expect(JSON.stringify(sample)).not.toContain("private")
    await row.getByLabel("Copy CSS").click()
    expect(await owner.evaluate("navigator.clipboard.readText()")).toContain(
      "letter-spacing: 1.5px",
    )
    await button("Comment").click()
    const composer = owner.getByPlaceholder("Comment", { exact: true })
    await composer.fill("Keep the spacing")
    await composer.press("Enter")
    await row.locator(".sample-row .note-link").waitFor()
    const palette = await open()
    await press(palette, "Palette")
    await owner.locator(".swatches").waitFor()
    await owner.getByLabel("Copy #ffeedd").click()
    expect(await owner.evaluate("navigator.clipboard.readText()")).toBe("#ffeedd")
    const bar = await owner.locator(".review-bar").boundingBox()
    const toasts = await owner.locator(".toasts").boundingBox()
    if (!bar || !toasts) throw Error("Missing sample controls")
    expect(toasts.y + toasts.height).toBeLessThan(bar.y)
    const pixel = await open()
    await press(pixel, "Colour")
    await pixel.mouse.click(100, 300)
    await row.locator('[data-kind="color"]').waitFor()
    const still = await open()
    await press(still, "Select")
    await still.locator("h1").click()
    await press(still, "Use still")
    await row.locator('[data-kind="still"]').waitFor()
    const recording = await open(true)
    await recording.waitForTimeout(800)
    await recording.keyboard.press("Space")
    await row.locator(".recording").waitFor()
    await owner.getByRole("button", { name: /Replay/ }).click()
    await scrub(owner, 300)
    await owner.getByPlaceholder("Comment on this moment").fill("Intro")
    await button("Save note").click()
    await owner.locator(".time-note").waitFor()
    await button("Close").click()
    const clip = (await website())?.recordings?.[0]
    expect(clip?.detail.motion?.fromStart).toBe(true)
    expect(visits).toEqual([
      "inspect /type",
      "inspect /news",
      "inspect /type",
      "inspect /type",
      "inspect /type",
      "inspect /type",
    ])
    expect(readdirSync(path.join(dir, "captures"))).toEqual([])
    await restart()
    await row.locator(".reference-entry").click()
    expect((await website())?.details).toHaveLength(4)
    await row.locator('[data-kind="still"] .saved-detail').click()
    await owner.locator(".review-bar .crop img").waitFor()
    const fontView = {
      name: "view",
      arguments: { path: ref, detail: sample.detail.id, theme: "light" },
    }
    const clipView = {
      name: "view",
      arguments: { path: ref, detail: clip?.detail.id, startMs: 300 },
    }
    const { results } = await mcpSession(root, [
      { name: "overview", arguments: { detail: sample.detail.id } },
      { name: "view", arguments: { path: ref } },
      fontView,
      clipView,
      { name: "view", arguments: { ...fontView.arguments, theme: "dark" } },
    ])
    for (const result of results.slice(0, 3)) {
      expect(result?.content[0]?.text).toContain('"tracking":"1.5px"')
      expect(result?.content[0]?.text).toContain("/news")
    }
    expect(results[1]?.content).toHaveLength(1)
    expect(results[2]?.content[1]?.type).toBe("image")
    expect(results[3]?.content[1]?.type).toBe("image")
    expect(results[4]?.isError).toBe(true)
    expect(visits).toHaveLength(6)
    await card.getByText("Capture", { exact: true }).click()
    await row.getByText("Capturing…").waitFor()
    expect(await owner.locator(".themes").count()).toBe(0)
    expect(await card.getByText("Record page load").isEnabled()).toBe(true)
    releaseCapture.resolve()
    await expect
      .poll(async () => (await website())?.capture?.dark?.status, { timeout: 10000 })
      .toBe("failed")
    await restart()
    await row.locator(".reference-entry").click()
    await card.getByText(/Capture failed/).waitFor()
    expect(await owner.locator(".themes").count()).toBe(0)
    expect(visits.slice(6)).toEqual(["capture light", "capture dark"])
    await row.locator('[data-kind="font"] .saved-detail').click()
    await owner.locator(".sample-meta").waitFor()
    expect(await card.getByText("Inspect live").isEnabled()).toBe(true)
    fail = false
    await card.getByText("Capture", { exact: true }).click()
    await row.getByText("Compare", { exact: true }).waitFor()
    const thumb = row.locator(".reference-entry img")
    const old = await thumb.getAttribute("src")
    await row.getByRole("button", { name: "Recapture" }).click()
    await expect.poll(() => thumb.getAttribute("src"), { timeout: 10000 }).not.toBe(old)
    await expect
      .poll(async () => (await website())?.capture?.dark?.status, { timeout: 10000 })
      .toBe("ok")
    await owner.locator(".page-actions .themes").getByText("Dark").click()
    await row.locator('.themes button[aria-pressed="true"]').filter({ hasText: "Dark" }).waitFor()
    await restart()
    await button("Review").click()
    await owner.locator(".entry").filter({ hasText: "Keep the spacing" }).click()
    await owner.locator(".sample-meta").filter({ hasText: "/news" }).waitFor()
    await owner.locator(".entry").filter({ hasText: "Intro" }).click()
    await owner.waitForFunction(
      "Math.abs(document.querySelector('.film video')?.currentTime-.3)<.01",
    )
    await button("Close").click()
    await button("Brief").click()
    await owner.getByLabel("Project brief").fill("Use these type and motion details")
    await owner.getByRole("button", { name: /Plan first round/ }).click()
    await owner.locator(".priorities summary").click()
    await button("Use note #1 in round").click()
    await button("Queue round").click()
    await button("Copy job 1A").waitFor()
    const final = await mcpSession(root, [
      fontView,
      clipView,
      { name: "work", arguments: { action: "claim", round: 1, job: "1A", agent: "River" } },
    ])
    expect(final.results[0]?.content[1]?.data).toEqual(results[2]?.content[1]?.data)
    expect(final.results[1]?.content[1]?.data).toEqual(results[3]?.content[1]?.data)
    const brief = final.results[2]?.content[0]?.text?.split("## Background")[0]
    expect(brief).toContain("Keep the spacing")
    expect(brief).toContain(sample.detail.id)
    expect(brief).toContain('"tracking":"1.5px"')
    expect(visits.slice(6)).toEqual([
      "capture light",
      "capture dark",
      "capture light",
      "capture dark",
      "capture light",
      "capture dark",
    ])
  } finally {
    releaseCapture.resolve()
    vi.restoreAllMocks()
    await browser.close()
    if (server) await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 65000)
