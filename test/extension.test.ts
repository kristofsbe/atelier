import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { type CDPSession, chromium, type Page } from "playwright-core"
import { expect, it, vi } from "vitest"
import { collectorOrigin } from "../src/server/extension.ts"
import { startServer } from "../src/server/main.ts"
import { type Project, Routes } from "../src/shared/contract.ts"
import { mcpSession, waitFor } from "./client.ts"

const project = async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-extension-")))
  const info = path.join(root, "design/.atelier/server.json")
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  expect(await waitFor(() => existsSync(info), 12000)).toBe(true)
  const { port, token } = JSON.parse(readFileSync(info, "utf8"))
  const base = `http://127.0.0.1:${port}`
  const get = async () => (await (await fetch(base + Routes.project)).json()) as Project
  const refs = async () => (await get()).references.flatMap((g) => g.items)
  const close = async () => {
    await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
  return { root, base, port, token, get, refs, close }
}
const directory = async () =>
  (await (
    await fetch("http://127.0.0.1:4718/_atelier/projects", {
      method: "POST",
      headers: { origin: collectorOrigin },
    })
  ).json()) as { id: string; port: number }[]

const packet = (data: unknown) => {
  const json = Buffer.from(JSON.stringify(data))
  const header = Buffer.alloc(12)
  header.writeUInt32BE(json.length)
  return Buffer.concat([header, json])
}
it("discovers only live projects, requires project approval and retires grants on disconnect or port reuse", async () => {
  const a = await project(),
    b = await project()
  const key = "8".repeat(64)
  const publicWeb = "https://studio.test"
  const ref = { action: "save", url: `${publicWeb}/`, theme: "light" }
  const list = () => directory().catch(() => [])
  const find = async (port: number) => (await list()).find((d) => d.port === port)?.id
  const send = (
    base: string,
    id: string,
    action: string,
    origin = collectorOrigin,
    body?: Buffer,
  ) =>
    fetch(base + Routes.collect, {
      method: "POST",
      headers: {
        origin,
        authorization: `Bearer ${key}`,
        "x-atelier-action": action,
        "x-atelier-instance": id,
      },
      body: body ? new Uint8Array(body) : null,
    })
  const consent = (approval: string, origin = a.base) =>
    fetch(a.base + Routes.pairing, {
      method: "POST",
      headers: { origin, "x-atelier-action": "approve", "x-atelier-approval": approval },
    })
  let c: Awaited<ReturnType<typeof project>> | undefined
  try {
    await expect.poll(() => find(a.port)).toBeTruthy()
    await expect.poll(() => find(b.port)).toBeTruthy()
    const first = await find(a.port),
      second = await find(b.port)
    if (!first || !second) throw Error("Missing registrations")
    expect(first).not.toBe(second)
    const web = await fetch("http://127.0.0.1:4718/_atelier/projects", {
      method: "POST",
      headers: { origin: publicWeb },
    })
    expect(web.status).toBe(403)
    expect(web.headers.has("access-control-allow-origin")).toBe(false)
    expect((await send(a.base, first, "discover", publicWeb)).status).toBe(403)
    const discovered = await (await send(a.base, first, "discover")).json()
    expect(discovered).toEqual({ project: (await a.get()).name, connected: false })
    expect((await send(a.base, first, "collect", collectorOrigin, packet(ref))).status).toBe(403)
    const connect = async () =>
      (await (await send(a.base, first, "connect")).json()) as { approval: string }
    const { approval } = await connect()
    expect((await consent(approval, publicWeb)).status).toBe(403)
    expect((await consent(approval)).status).toBe(204)
    expect((await consent(approval)).status).toBe(403)
    expect((await send(a.base, first, "status", publicWeb)).status).toBe(403)
    expect((await send(b.base, second, "status")).status).toBe(403)
    expect(
      (await fetch(a.base + Routes.health, { headers: { authorization: `Bearer ${key}` } })).status,
    ).toBe(401)
    expect(
      (
        await fetch(a.base + Routes.studio, {
          method: "POST",
          headers: { origin: collectorOrigin, authorization: `Bearer ${key}` },
        })
      ).status,
    ).toBe(403)
    for (const invalid of [
      { ...ref, path: "../other" },
      { ...ref, url: "https://127.1/" },
      { ...ref, url: "http://studio.test/" },
      { ...ref, url: "https://user:password@studio.test/" },
      { ...ref, action: "still" },
      { ...ref, url: `${publicWeb}/?%74oken=private` },
    ])
      expect((await send(a.base, first, "collect", collectorOrigin, packet(invalid))).status).toBe(
        400,
      )
    expect(await a.refs()).toHaveLength(0)
    await Promise.all(
      [1, 2].map(async () =>
        expect((await send(a.base, first, "collect", collectorOrigin, packet(ref))).status).toBe(
          200,
        ),
      ),
    )
    expect(await a.refs()).toHaveLength(1)
    expect(await b.refs()).toHaveLength(0)
    expect((await send(a.base, first, "disconnect")).status).toBe(200)
    expect((await send(a.base, first, "status")).status).toBe(403)
    expect((await consent((await connect()).approval)).status).toBe(204)
    const events = readFileSync(path.join(a.root, "design/.atelier/log/events.ndjson"), "utf8")
    expect(events).not.toContain(key)
    expect(events).not.toContain(approval)
    await a.close()
    await expect.poll(() => find(b.port), { timeout: 5000 }).toBe(second)
    c = await project()
    await expect.poll(() => find(c?.port)).toBeTruthy()
    expect(c.port).toBe(a.port)
    const next = await find(c.port)
    expect(next).not.toBe(first)
    expect((await send(c.base, first, "collect", collectorOrigin, packet(ref))).status).toBe(403)
    expect((await send(c.base, next ?? "", "status")).status).toBe(403)
    expect(await c.refs()).toHaveLength(0)
  } finally {
    await a.close()
    await b.close()
    await c?.close()
  }
}, 30000)

async function popup(cdp: CDPSession, targetId: string) {
  await cdp.send("Extensions.triggerAction", {
    id: collectorOrigin.slice("chrome-extension://".length),
    targetId,
  })
  const get = async () =>
    (await cdp.send("Target.getTargets")).targetInfos.find(
      (t) => t.url === `${collectorOrigin}/popup.html`,
    )
  await expect.poll(get).toBeDefined()
  const t = await get()
  if (!t) throw Error("Popup closed")
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId: t.targetId,
    flatten: false,
  })
  let id = 0
  const evaluate = (expression: string) =>
    new Promise<string>((resolve, reject) => {
      const seq = ++id
      const timeout = setTimeout(() => reject(Error(`No popup response: ${expression}`)), 3000)
      const receive = (e: { sessionId: string; message: string }) => {
        if (e.sessionId !== sessionId) return
        const msg = JSON.parse(e.message)
        if (msg.id !== seq) return
        clearTimeout(timeout)
        cdp.off("Target.receivedMessageFromTarget", receive)
        if (msg.result?.exceptionDetails) reject(Error(JSON.stringify(msg.result.exceptionDetails)))
        else resolve(msg.result?.result.value)
      }
      cdp.on("Target.receivedMessageFromTarget", receive)
      void cdp
        .send("Target.sendMessageToTarget", {
          sessionId,
          message: JSON.stringify({
            id: seq,
            method: "Runtime.evaluate",
            params: { expression, returnByValue: true, awaitPromise: true },
          }),
        })
        .catch(reject)
    })
  const click = (selector: string) => evaluate(`document.querySelector('${selector}').click()`)
  const text = () => evaluate("document.body.innerText")
  const close = async () => {
    if (await get()) await cdp.send("Target.closeTarget", { targetId: t.targetId })
    await expect.poll(get).toBeUndefined()
  }
  return { evaluate, click, text, close }
}
const fixture = `<!doctype html><style>
body{margin:0;height:3000px;background:#4231ae}
h1{position:absolute;top:800px;left:100px;margin:0;font:600 36px/51px Georgia;color:#fedcba;letter-spacing:1.5px}
svg{position:absolute;top:900px;left:200px;pointer-events:none}
</style><h1>River bend</h1><svg width="100" height="100"><g data-bird="do-not-save"><rect width="50" height="50" fill="orange"/></g></svg>
<input type="password" value="never-copy-this">`

it.skipIf(!existsSync(chromium.executablePath()))(
  "collects in the built MV3 popup with a real activeTab grant and records across popup closure",
  async () => {
    const p = await project()
    const other = await project()
    const dir = path.resolve("dist/extension")
    const browser = await chromium.launchPersistentContext("", {
      channel: "chromium",
      viewport: { width: 1180, height: 840 },
      deviceScaleFactor: 2,
      args: [
        "--enable-unsafe-extension-debugging",
        "--use-fake-device-for-media-stream",
        `--load-extension=${dir}`,
        `--disable-extensions-except=${dir}`,
      ],
    })
    try {
      const cdp = await browser.browser()?.newBrowserCDPSession()
      const tab = browser.pages()[0]
      if (!tab || !cdp) throw Error("No browser")
      await tab.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: fixture }))
      await tab.goto("https://studio.test/work")
      const worker = browser.serviceWorkers()[0] ?? (await browser.waitForEvent("serviceworker"))
      const site = (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] }))
        .targetInfos[0]
      if (!site) throw Error("No tab")
      const open = async () => {
        await tab.bringToFront()
        return popup(cdp, site.targetId)
      }
      let ui = await open()
      await expect.poll(ui.text).toContain(String(p.port))
      await expect.poll(ui.text).toContain(String(other.port))
      const alternate = (await directory()).find((d) => d.port === other.port)
      if (!alternate) throw Error("Missing second registration")
      const instance = (await directory()).find((d) => d.port === p.port)
      if (!instance) throw Error("No registration")
      await ui.evaluate(
        `document.querySelector("#project").value="${instance.id}";document.querySelector("#project").dispatchEvent(new Event("change"))`,
      )
      const approval = browser.waitForEvent("page", { timeout: 5000 })
      await ui.click("[data-action=connect]")
      const owner = await approval
      owner.setDefaultTimeout(7500)
      await owner.getByText("Allow Chrome", { exact: true }).click()
      await owner.getByText("Connected. Reopen Atelier in Chrome.").waitFor()
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Save link")
      expect(await ui.evaluate("document.body.scrollWidth")).toBeLessThanOrEqual(350)
      expect(await ui.evaluate("document.body.scrollHeight")).toBeLessThanOrEqual(600)
      await ui.click("[data-action=save]")
      await expect.poll(ui.text).toContain("Link saved")
      await ui.click("[data-action=save]")
      await expect.poll(async () => (await p.refs()).length).toBe(1)
      await ui.click("[data-pick=area]")
      await tab.waitForFunction(
        "document.documentElement.lastElementChild?.tagName==='DIV'",
        undefined,
        { timeout: 4000 },
      )
      await tab.keyboard.press("Escape")
      await expect
        .poll(() => worker.evaluate("chrome.storage.session.get('notice')"))
        .toEqual({ notice: "Selection cancelled." })
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Save link")
      await tab.evaluate("scrollTo(0,600)")
      await tab.waitForFunction("scrollY===600")
      for (const mode of ["colour", "element", "area", "font", "palette"]) {
        if (mode !== "colour") {
          await tab.waitForTimeout(500)
          ui = await open()
          await expect.poll(ui.text).toContain("Save link")
        }
        const count = (await p.refs())[0]?.details?.length ?? 0
        await ui.click(`[data-pick=${mode}]`)
        if (mode !== "palette") {
          await tab.waitForFunction(
            "document.documentElement.lastElementChild?.tagName==='DIV'",
            undefined,
            { timeout: 4000 },
          )
          if (mode === "area") {
            await tab.mouse.move(350, 350)
            await tab.mouse.down()
            await tab.mouse.move(460, 400)
            await tab.mouse.up()
          } else
            await tab.mouse.click(
              mode === "element" ? 220 : 130,
              mode === "colour" ? 450 : mode === "element" ? 320 : 220,
            )
        }
        await expect
          .poll(
            async () =>
              (await p.refs())[0]?.details?.length ??
              (await worker.evaluate("chrome.storage.session.get('notice')")),
            { timeout: 5000 },
          )
          .toBe(count + 1)
        await ui.close()
      }
      const ref = (await p.refs())[0]
      expect(ref?.capture?.status).toBe("idle")
      expect(ref?.details?.map((d) => d.detail.sample?.kind ?? d.detail.element ?? "area")).toEqual(
        ["palette", "font", "area", "g[data-bird]", "color"],
      )
      expect(ref?.details?.at(-1)?.detail.sample).toMatchObject({ hex: "#4231ae" })
      expect(ref?.details?.[2]?.detail.box).toEqual({ x: 350, y: 950, width: 110, height: 50 })
      expect(JSON.stringify(ref)).not.toMatch(/never-copy-this|do-not-save/)
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      await browser.grantPermissions(["microphone"])
      const setup = browser.waitForEvent("page")
      await ui.click("#setup")
      const mic = await setup
      mic.setDefaultTimeout(5000)
      await mic.locator("#allow").click()
      await mic.locator("#choose").click()
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      expect(await ui.evaluate("document.querySelector('#mic').checked")).toBe(false)
      await ui.click("#mic")
      await ui.click("#pointer")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 8000 }).toContain("Stop & save")
      await ui.close()
      // Even if a different popup changes the preference, this clip stays with p.
      await worker.evaluate(`chrome.storage.session.set({selected:"${alternate.id}"})`)
      await tab.mouse.click(230, 350)
      await tab.waitForTimeout(600)
      ui = await open()
      await expect.poll(ui.text).toContain("Mark moment")
      await ui.click("[data-action=mark]")
      await expect.poll(ui.text).toContain("1 mark")
      await ui.click("[data-action=pause]")
      await expect.poll(ui.text).toContain("Resume")
      await tab.waitForTimeout(500)
      await ui.click("[data-action=resume]")
      await expect.poll(ui.text).toContain("Pause")
      await ui.close()
      await tab.goto("https://studio.test/next?token=redacted")
      await tab.waitForTimeout(550)
      await tab.mouse.move(100, 300)
      await tab.waitForTimeout(300)
      ui = await open()
      await expect.poll(ui.text).toContain("Stop & save")
      await expect.poll(ui.text).toContain(String(p.port))
      await worker.evaluate(`chrome.storage.session.set({selected:"${instance.id}"})`)
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text, { timeout: 10000 }).toContain("Recording saved")
      const clip = (await p.refs())[0]?.recordings?.[0]
      if (!clip) throw Error("No clip")
      const mark = JSON.parse(
        readFileSync(
          path.join(p.root, "design/.atelier/details", `${clip.detail.id}.trace.json`),
          "utf8",
        ),
      )
      expect(clip.detail.motion?.microphone).toBe(true)
      expect(
        readFileSync(
          path.join(p.root, "design/.atelier/details", `${clip.detail.id}.webm`),
        ).includes("A_OPUS"),
      ).toBe(true)
      expect(mark.marks).toHaveLength(1)
      expect(mark.pointer.length).toBeGreaterThan(0)
      expect(mark.samples[0]?.css).toHaveProperty("backgroundColor")
      expect(mark.pages.at(-1).path).toBe("/next")
      expect(JSON.stringify(mark)).not.toMatch(/redacted|token|never-copy-this|do-not-save/)
      expect(await other.refs()).toHaveLength(0)
      await ui.close()
      await owner.bringToFront()
      await owner.locator(".recording").click()
      await owner.getByRole("button", { name: /Replay/ }).click()
      await owner.getByRole("button", { name: /Mark ·/ }).click()
      await owner.getByText("Unmute", { exact: true }).click()
      expect(await owner.evaluate("document.querySelector('.film video').muted")).toBe(false)
      await owner.getByPlaceholder("Comment on this moment").fill("Keep this transition")
      await owner.getByText("Save note", { exact: true }).click()
      await owner.locator(".time-note").waitFor()
      await owner.reload()
      await owner.getByText("Keep this transition", { exact: false }).first().waitFor()
      // The server engine must run in another browser. Intercept every site request.
      const launch = chromium.launch.bind(chromium)
      const live = Promise.withResolvers<Page>()
      const visits: string[] = []
      vi.spyOn(chromium, "launch").mockImplementation(async (options) => {
        const isolated = await launch({ ...options, headless: true })
        const route = async (page: Page) => {
          await page.route("**/*", (route) => {
            visits.push(route.request().url())
            return route.fulfill({ contentType: "text/html", body: fixture })
          })
        }
        if (options?.headless === false) {
          const newPage = isolated.newPage.bind(isolated)
          vi.spyOn(isolated, "newPage").mockImplementation(async (settings) => {
            const opened = await newPage(settings)
            await route(opened)
            live.resolve(opened)
            return opened
          })
        }
        const context = isolated.newContext.bind(isolated)
        vi.spyOn(isolated, "newContext").mockImplementation(async (settings) => {
          const ctx = await context(settings)
          await ctx.route("https://**/*", (r) => {
            visits.push(r.request().url())
            return r.fulfill({ contentType: "text/html", body: fixture })
          })
          return ctx
        })
        return isolated
      })
      const { results } = await mcpSession(p.root, [
        {
          name: "view",
          arguments: { path: clip.path, detail: clip.detail.id, startMs: mark.marks[0] },
        },
        { name: "comments", arguments: {} },
        { name: "view", arguments: { path: clip.path, detail: ref?.details?.[1]?.detail.id } },
      ])
      expect(results[1]?.content[0]?.text).toContain("Keep this transition")
      expect(results[1]?.content[0]?.text).toContain(`"startMs":${mark.marks[0]}`)
      expect(results[2]?.content[0]?.text).toContain('"tracking":"1.5px"')
      expect(results[0]?.content[0]?.text).toContain("Owner marks")
      expect(results[0]?.content[1]?.type).toBe("image")
      await tab.goto("https://studio.test/work")
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text).toContain("Mic off")
      await ui.click("[data-action=discard]")
      await ui.click("[data-action=discard]")
      await expect.poll(ui.text).toContain("Recording discarded")
      expect((await p.refs())[0]?.recordings).toHaveLength(1)
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Capture both themes")
      await ui.click("[data-action=fresh]")
      await expect.poll(ui.text).toContain("separate Chrome window")
      const fresh = await live.promise
      await fresh.waitForURL("https://studio.test/work", { timeout: 5000 })
      await fresh.waitForTimeout(900)
      await fresh.keyboard.press("Space")
      await expect
        .poll(async () => (await p.refs())[0]?.recordings?.[0]?.detail.motion?.fromStart, {
          timeout: 10000,
        })
        .toBe(true)
      await ui.click("[data-action=capture]")
      await expect.poll(ui.text).toContain("Capture requested")
      await expect
        .poll(async () => (await p.refs())[0]?.capture?.dark?.status, { timeout: 12000 })
        .toBe("ok")
      expect(visits).toEqual(Array(3).fill("https://studio.test/work"))
      expect((await p.refs())[0]?.details).toHaveLength(5)
      // A new origin is a new reference. Close the recording on the old page.
      await ui.click("[data-action=start]")
      await expect.poll(ui.text).toContain("Stop & save")
      await ui.close()
      await tab.waitForTimeout(500)
      await tab.goto("https://other.test/away")
      await expect
        .poll(async () => (await p.refs())[0]?.recordings?.[0]?.detail.motion?.endedBy, {
          timeout: 8000,
        })
        .toBe("navigation")
      expect(await p.refs()).toHaveLength(1)
      await tab.goto("https://studio.test/work")
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      // Revoking during capture cannot redirect it. Keep a recoverable local original.
      await ui.click("[data-action=start]")
      await expect.poll(ui.text).toContain("Stop & save")
      await tab.waitForTimeout(600)
      const revoked = await fetch(p.base + Routes.pairing, {
        method: "POST",
        headers: { origin: p.base, "x-atelier-action": "revoke" },
      })
      expect(revoked.status).toBe(204)
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text).toContain("Download WebM")
      await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: p.root })
      await ui.click("[data-action=download]")
      const file = path.join(p.root, "atelier-recording.webm")
      await expect.poll(() => existsSync(file)).toBe(true)
      expect(readFileSync(file).readUInt32BE(0)).toBe(0x1a45dfa3)
      expect((await p.refs())[0]?.recordings).toHaveLength(3)
      expect(await other.refs()).toHaveLength(0)
      await ui.click("[data-action=discard]")
      await ui.click("[data-action=discard]")
      await expect.poll(ui.text).toContain("Connect")
    } finally {
      vi.restoreAllMocks()
      await other.close()
      await browser.close()
      await p.close()
    }
  },
  60000,
)
