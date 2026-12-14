import { spawn } from "node:child_process"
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
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import type { ElementAnchor, Studio } from "../src/shared/contract.ts"
import { elementStatus } from "../src/shared/elementSnapshot.ts"
import { waitFor } from "./client.ts"

it("compares the tag, name and normalized opening text in the browser without loading saved markup", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage()
    await page.setContent('<article data-name="card"><b>First &amp; second</b> card</article>')
    const anchor: ElementAnchor = {
      kind: "element",
      path: "boards/a.html",
      selector: "article",
      dataName: "card",
      box: { x: 0, y: 0, width: 0, height: 0 },
      html: '<article data-name="card"> First &amp;   second card </article>',
    }
    const check = (args: Partial<ElementAnchor>) =>
      page.evaluate(elementStatus, { ...anchor, ...args })
    expect(await check({})).toBe("ok")
    expect(await check({ html: '<article data-name="card">First &amp; se…' })).toBe("ok")
    expect(
      await check({ html: '<section data-name="card">First &amp; second card</section>' }),
    ).toBe("changed")
    expect(await check({ dataName: null })).toBe("changed")
    expect(await check({ selector: "[" })).toBe("missing")
    await page.setContent("<article>One</article><article>Two</article>")
    expect(await check({ dataName: null, html: "<article>One</article>" })).toBe("changed")
  } finally {
    await browser.close()
  }
})

const pageHtml = (content: string) => `<!doctype html><meta name="atelier:size" content="720x400">
<style>body{margin:0}article,a{display:block;padding:28px}</style>${content}`
const list = (items: string[]) =>
  pageHtml(`<a href="away.html">Open</a>
<main data-name="list">${items.map((text) => `<article>${text}</article>`).join("")}</main>
<div style="height:600px"></div><img src="/d/assets/slow.svg">`)

it("fits the latest round after earlier frames grow, forwards input before load and flags retargeted picks and pins", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-frame-review-")))
  const design = path.join(root, "design")
  const rounds = [1, 2].map((number) => {
    const id = `${number}A`
    const dir = `boards/round-0${number}`
    mkdirSync(path.join(design, dir), { recursive: true })
    return {
      number,
      kind: "mockups" as const,
      created: 1,
      brief: "Cards",
      focus: "",
      references: [],
      feedback: [],
      jobs: [{ id, outputs: [`${dir}/${id}.html`], direction: "Cards", agent: "A", finished: 1 }],
    }
  })
  const studio: Studio = { version: 1, brief: "Cards", feedback: [], rounds }
  const stateFile = path.join(design, "rounds.json")
  writeFileSync(stateFile, JSON.stringify(studio))
  writeFileSync(path.join(design, "atelier.json"), JSON.stringify({ name: "Cards" }))
  writeFileSync(
    path.join(design, "boards/round-01/1A.html"),
    pageHtml('<div style="height:3200px">Earlier draft</div><img src="/d/assets/earlier.svg">'),
  )
  const file = path.join(design, "boards/round-02/2A.html")
  const cards = ["First: the serif card", "Second: the route card"]
  writeFileSync(file, list(cards))
  const serverFile = path.join(design, ".atelier/server.json")
  const server = spawn(process.execPath, [path.resolve(import.meta.dirname, "../src/cli.ts")], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit"],
  })
  const browser = await chromium.launch({ channel: "chrome" })
  const image = Promise.withResolvers<void>()
  const earlier = Promise.withResolvers<void>()
  try {
    expect(await waitFor(() => existsSync(serverFile) || server.exitCode !== null, 15000)).toBe(
      true,
    )
    const page = await browser.newPage({ viewport: { width: 1360, height: 840 } })
    page.setDefaultTimeout(5000)
    await page.route("**/1A.html*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      await route.continue()
    })
    await page.route("**/assets/*.svg", async (route) => {
      await (route.request().url().endsWith("/earlier.svg") ? earlier : image).promise
      await route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="500"/>',
      })
    })
    await page.goto(`http://127.0.0.1:${JSON.parse(readFileSync(serverFile, "utf8")).port}`, {
      waitUntil: "domcontentloaded",
    })
    const latest = page.locator('[data-path="boards/round-02/2A.html"] iframe:not(.buffer)')
    const frame = latest.contentFrame()
    await page.getByRole("heading", { name: "Round 2", exact: true }).waitFor()
    const first = page.locator('[data-path="boards/round-01/1A.html"] iframe')
    await expect
      .poll(() => first.evaluate((el) => el.clientHeight), { timeout: 5000 })
      .toBeGreaterThanOrEqual(3200)
    await expect.poll(async () => (await latest.boundingBox())?.y).toBeGreaterThan(60)
    await expect
      .poll(async () => (await latest.boundingBox())?.y, { timeout: 3000 })
      .toBeLessThan(320)
    expect(await frame.locator("body").evaluate((el) => el.ownerDocument.readyState)).toBe(
      "interactive",
    )
    earlier.resolve()
    await expect.poll(() => first.evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(3700)
    await expect.poll(async () => (await latest.boundingBox())?.y).toBeLessThan(320)
    const active = page.locator(".flip").getByRole("button", { name: "2A" })
    await active.click()
    await frame.locator("a").click()
    await page.locator(".review-bar").waitFor()
    expect(await frame.locator("a").textContent()).toBe("Open")
    const summary = page.locator("summary").filter({ hasText: "Brief & sources" })
    await summary.press("Enter")
    expect(await summary.evaluate((el) => el.parentElement?.hasAttribute("open"))).toBe(true)
    expect(await page.getByPlaceholder("Comment").count()).toBe(0)
    await summary.press("Space")
    await expect
      .poll(() => summary.evaluate((el) => el.parentElement?.hasAttribute("open")))
      .toBe(false)
    const before = await latest.evaluate((el) => el.clientHeight)
    await frame.locator("a").hover()
    const top = async () => (await latest.boundingBox())?.y ?? 0
    const aligned = await top()
    await page.mouse.wheel(0, 60)
    await expect.poll(top).toBeCloseTo(aligned - 60)
    expect(await active.getAttribute("aria-pressed")).toBe("true")
    const panned = await top()
    image.resolve()
    await expect.poll(() => latest.evaluate((el) => el.clientHeight)).toBeGreaterThan(before + 450)
    expect(await top()).toBeCloseTo(panned)
    await frame.locator("article").nth(1).click()
    await page.locator("button.pick").click()
    await page.locator(".mark.picked").waitFor()
    await page.getByRole("button", { name: "Comment", exact: true }).click()
    const draft = page.getByPlaceholder("Comment")
    await draft.fill("Keep the route")
    await draft.press("Enter")
    await page.locator(".pin").waitFor()
    const cleared = page.waitForRequest(
      (r) => r.url().endsWith("/selection") && r.postDataJSON()?.selection === null,
    )
    writeFileSync(file, list(["Inserted", ...cards]))
    await cleared
    await page.locator(".pin-moved").filter({ hasText: "Changed since picked" }).waitFor()
    expect(await page.locator(".mark.picked").count()).toBe(0)
    expect(await page.locator(".pin").getAttribute("title")).toBe("Element changed")
    await frame.locator("article").nth(1).click()
    expect(await page.locator("button.pick").getAttribute("aria-pressed")).toBe("false")
    await page.getByRole("button", { name: /^Review/ }).click()
    const pick = page.locator(".pick-source .entry")
    expect(await pick.textContent()).toContain("Second: the route card")
    expect(await pick.textContent()).toContain("Changed since picked")
    await pick.click()
    expect(await page.locator(".outline.selected").count()).toBe(0)
    await page.locator(".entry").filter({ hasText: "Keep the route" }).click()
    await page.locator(".pop-title .moved").filter({ hasText: "Element changed" }).waitFor()
    expect(await page.locator(".outline.selected").count()).toBe(0)
    writeFileSync(file, list([]))
    await pick.getByText("Element missing").waitFor()
    expect(await page.locator(".pin").getAttribute("title")).toBe("Element missing")
    writeFileSync(file, list(cards))
    await page.locator(".mark.picked").waitFor()
    await expect.poll(() => pick.textContent()).not.toContain("missing")
    expect(JSON.parse(readFileSync(stateFile, "utf8")).feedback[0].anchor.html).toContain(cards[1])
  } finally {
    image.resolve()
    earlier.resolve()
    await browser.close()
    if (server.kill("SIGINT"))
      await waitFor(() => server.exitCode !== null || server.signalCode !== null, 3000)
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
