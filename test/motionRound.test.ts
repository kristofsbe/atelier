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
import type { Studio } from "../src/shared/contract.ts"
import { connect, waitFor } from "./client.ts"

const study = (duration: number) => `<!doctype html><meta name="atelier:size" content="640x420">
<style>
@keyframes slide { from { transform: translateX(0) } to { transform: translateX(100px) } }
main{height:320px;padding:24px}
button{animation: slide ${duration}ms linear both paused}
html[data-atelier-reduced] button{animation: none; transform: translateX(100px)}
</style>
<main data-name="motion"><button data-name="action">Subscribe</button></main>`

it("synchronizes live motion drafts in milliseconds and carries a chosen element into the system", async () => {
  const project = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-motion-")))
  const design = path.join(project, "design")
  const serverFile = path.join(design, ".atelier/server.json")
  const state = (): Studio => JSON.parse(readFileSync(path.join(design, "rounds.json"), "utf8"))
  const server = spawn(process.execPath, [path.resolve(import.meta.dirname, "../src/cli.ts")], {
    cwd: project,
    stdio: "ignore",
  })
  const browser = await chromium.launch({ channel: "chrome" })
  let client: Awaited<ReturnType<typeof connect>> | undefined
  try {
    expect(await waitFor(() => existsSync(serverFile), 15000)).toBe(true)
    const page = await browser.newPage({
      viewport: { width: 1440, height: 940 },
      reducedMotion: "no-preference",
    })
    page.setDefaultTimeout(7500)
    const click = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: typeof name === "string" }).click()
    const slider = page.getByRole("slider", { name: "Motion time" })
    const scrub = async (ms: number) =>
      slider.evaluate((input, ms) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(
          input,
          String(ms),
        )
        input.dispatchEvent(new Event("input", { bubbles: true }))
      }, ms)
    await page.goto(`http://127.0.0.1:${JSON.parse(readFileSync(serverFile, "utf8")).port}`)
    await click("System")
    expect(await slider.getAttribute("max")).toBe("320")
    await click("Focus")
    const row = page
      .frameLocator('[data-path="system/specimen.html"] iframe:not(.buffer)')
      .locator('[data-name="motion-entry"]')
    await scrub(320)
    expect(
      await row.evaluate((el) => el.ownerDocument.defaultView?.getComputedStyle(el).opacity),
    ).toBe("1")
    await click("Brief")
    await page.getByLabel("Project brief").fill("Newsletter sign-up")
    await click(/Plan first round/)
    await click("Motion")
    await page.getByLabel("Which interaction should move?").fill("Slide the button")
    await click("Queue round")
    await page.getByText("Copy coordinator instruction").waitFor()
    expect(state().rounds[0]).toMatchObject({ motion: true, focus: "Slide the button" })
    client = await connect(project)
    const claim = async (round: number, job: string) =>
      (await client?.call("work", { action: "claim", round, job, agent: "Willow" }))?.content[0]
        ?.text
    expect(await claim(1, "1A")).toContain("animation-play-state: paused")
    const dir = path.join(design, "boards/round-01")
    mkdirSync(dir, { recursive: true })
    const write = (id: string, duration: number) =>
      writeFileSync(path.join(dir, `${id}.html`), study(duration))
    write("1A", 1000)
    write("1B", 2000)
    const button = (id: string) =>
      page
        .frameLocator(`[data-path="boards/round-01/${id}.html"] iframe:not(.buffer)`)
        .locator("button")
    const position = (id: string) =>
      button(id).evaluate((el) => {
        const win = el.ownerDocument.defaultView
        if (!win) throw Error("Detached study")
        return new win.DOMMatrix(win.getComputedStyle(el).transform).m41
      })
    await page.getByText("Shared timeline").waitFor()
    await expect.poll(() => slider.getAttribute("max")).toBe("2000")
    await scrub(500)
    await expect.poll(() => position("1A")).toBeCloseTo(50)
    expect(await position("1B")).toBeCloseTo(25)
    await page.getByLabel("Motion speed").selectOption("0.25")
    await click("Play")
    await expect.poll(() => position("1A")).toBeGreaterThan(50)
    await click("Pause")
    expect(await position("1A")).toBeCloseTo(2 * (await position("1B")))
    await click("Restart")
    await click("Pause")
    expect(await position("1A")).toBeLessThan(50)
    const loop = page.getByLabel("Loop", { exact: true })
    await loop.check()
    await scrub(1999)
    await click("Play")
    await expect.poll(() => position("1B")).toBeLessThan(25)
    await click("Pause")
    await loop.uncheck()
    const reduced = page.getByLabel("Reduced motion")
    await reduced.check()
    await expect.poll(() => position("1B")).toBeCloseTo(100)
    await reduced.uncheck()
    await expect.poll(() => position("1B")).toBeCloseTo(0)
    write("1B", 2500)
    await expect.poll(() => slider.getAttribute("max")).toBe("2500")
    await scrub(1500)
    await page.evaluate(
      'window.dispatchEvent(new CustomEvent("atelier:frame-ready", { detail: "boards/round-01/1B.html" }))',
    )
    expect(await slider.inputValue()).toBe("1500")
    expect(await position("1A")).toBeCloseTo(100)
    expect(await position("1B")).toBeCloseTo(60)
    await click("Focus")
    await button("1A").click()
    await click("☆ Pick")
    await page.getByRole("button", { name: "★ Picked" }).waitFor()
    await click("System")
    await click(/Create system/)
    await click("Queue system")
    await page.getByText("Copy agent instruction").waitFor()
    const handoff = await claim(2, "2A")
    expect(handoff).toContain("duration and easing tokens")
    expect(handoff).toContain("action")
    expect(state().rounds[1]?.feedback[0]?.anchor).toMatchObject({
      kind: "element",
      path: "boards/round-01/1A.html",
      dataName: "action",
    })
  } finally {
    await browser.close()
    await client?.close()
    server.kill("SIGINT")
    await waitFor(() => !existsSync(serverFile), 5000)
    rmSync(project, { recursive: true, force: true })
  }
}, 60000)
