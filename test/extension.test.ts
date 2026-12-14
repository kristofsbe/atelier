import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { type CDPSession, chromium, type Page } from "playwright-core"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { collectorOrigin } from "../src/server/extension.ts"
import { startServer } from "../src/server/main.ts"
import { type Project, Routes } from "../src/shared/contract.ts"
import { instanceHeader, mcpSession, waitFor } from "./client.ts"

const project = async (
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-extension-"))),
) => {
  const info = path.join(root, "design/.atelier/server.json")
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  expect(await waitFor(() => existsSync(info), 12000)).toBe(true)
  const { port, token } = JSON.parse(readFileSync(info, "utf8"))
  const base = `http://127.0.0.1:${port}`
  const get = async () => (await (await fetch(base + Routes.project)).json()) as Project
  const refs = async () => (await get()).references.flatMap((g) => g.items)
  const stop = () => Effect.runPromise(Fiber.interrupt(server))
  const close = async () => {
    await stop()
    rmSync(root, { recursive: true, force: true })
  }
  return { root, base, port, token, get, refs, stop, close }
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
  const consent = async (approval: string, origin = a.base) =>
    fetch(a.base + Routes.pairing, {
      method: "POST",
      headers: {
        ...(await instanceHeader(a.base)),
        origin,
        "x-atelier-action": "approve",
        "x-atelier-approval": approval,
      },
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
    expect((await a.get()).chromeConnected).toBe(true)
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
    expect((await a.get()).chromeConnected).toBe(false)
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

it("keeps a legacy clip, corrected label and pending notes across restart without rewriting media or frozen choices", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-drafts-")))
  await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
  const design = path.join(root, "design")
  const dir = path.join(design, ".atelier", "details")
  mkdirSync(dir, { recursive: true })
  const url = "https://studio.test/legacy"
  const key = { path: "references/legacy.url", detail: "1".repeat(32) }
  writeFileSync(path.join(design, key.path), url)
  const base = path.join(dir, key.detail)
  const box = { x: 0, y: 0, width: 900, height: 600 }
  const detail = {
    id: key.detail,
    source: "still",
    tab: { width: 900, height: 600, dpr: 2 },
    box,
    motion: { box, ms: 2000, fromStart: false, microphone: true },
  }
  const manifest = { url, path: key.path, detail, created: 12345, theme: "dark" }
  writeFileSync(`${base}.json`, JSON.stringify(manifest))
  writeFileSync(`${base}.webm`, "original bytes")
  let p = await project(root)
  const update = async (route: string, data: object) =>
    fetch(p.base + route, {
      method: "POST",
      headers: {
        ...(await instanceHeader(p.base)),
        origin: p.base,
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
    })
  const note = { text: "Preserve this one", startMs: 1500 }
  const args = { ...key, agent: "test", notes: [note] }
  try {
    const anchor = { kind: "item", path: key.path, point: null, detail, theme: "dark" }
    expect(
      (
        await update(Routes.studio, {
          action: "feedback",
          feedback: { anchor, verdict: "like", picked: false },
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await update(Routes.studio, {
          action: "round",
          kind: "mockups",
          brief: "Example",
          directions: ["Try"],
          focus: "",
        })
      ).ok,
    ).toBe(true)
    const { results } = await mcpSession(root, [
      {
        name: "propose",
        arguments: { ...args, notes: [note, { text: "Outside", startMs: 2001 }] },
      },
      { name: "propose", arguments: args },
    ])
    expect(results[0]?.isError).toBe(true)
    expect(results[1]?.content[0]?.text).toContain("Added 1 draft.")
    expect((await update(Routes.recording, { ...key, action: "theme", theme: "light" })).ok).toBe(
      true,
    )
    await p.stop()
    p = await project(root)
    const state = await p.get()
    const saved = (await p.refs())[0]?.recordings?.[0]
    expect(saved).toMatchObject({
      ...manifest,
      theme: "light",
      originalTheme: "dark",
      drafts: [note],
    })
    expect(state.comments).toHaveLength(0)
    expect(state.studio?.feedback[0]?.anchor).toMatchObject({ theme: "light" })
    expect(state.studio?.rounds[0]?.feedback[0]?.anchor).toMatchObject({ theme: "dark" })
    const approve = { ...key, action: "approve", id: saved?.drafts?.[0]?.id, ...note }
    const approvals = await Promise.all([
      update(Routes.recording, approve),
      update(Routes.recording, approve),
    ])
    expect(approvals.filter((r) => r.ok)).toHaveLength(1)
    expect((await p.get()).comments).toHaveLength(1)
    expect(readFileSync(`${base}.webm`, "utf8")).toBe("original bytes")
  } finally {
    await p.close()
  }
}, 20000)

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
// Keep a small paint ticking. Headless tabCapture may receive no first frame
// when switching back to a previously captured, completely static surface.
const paint = `body::after{content:"";position:fixed;bottom:0;right:0;width:4px;height:4px;
animation:pulse 500ms linear infinite alternate}
@keyframes pulse{from{background:#aaa}to{background:#333}}`
const fixture = `<!doctype html><style>
${paint}
body{margin:0;height:3000px;background:#4231ae}
h1{position:absolute;top:800px;left:100px;margin:0;font:600 36px/51px Georgia;color:#fedcba;letter-spacing:1.5px}
g{transition:transform 300ms cubic-bezier(.15,.55,.3,1) 30ms;fill:url(#do-not-save)}
body.moving g{transform:translateX(10px)}
svg{position:absolute;top:900px;left:200px;pointer-events:none}
</style><h1>River bend</h1><svg width="100" height="100"><g data-bird="do-not-save"><rect width="50" height="50" fill="orange"/><path d="M1 1L8 9" stroke="white"/></g></svg>
<input type="password" value="never-copy-this">`

it.skipIf(!existsSync(chromium.executablePath()))(
  "collects in the built MV3 popup with a real activeTab grant and records across popup closure",
  async () => {
    const p = await project()
    const other = await project()
    const dir = path.resolve(process.env.ATELIER_TEST_DIST ?? "dist", "extension")
    const browser = await chromium.launchPersistentContext("", {
      channel: "chromium",
      viewport: { width: 1180, height: 840 },
      deviceScaleFactor: 2,
      colorScheme: "dark",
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
      // CDP input events only reach web content. Dispatch Chrome's registered
      // command event in the disposable worker after the real activeTab grant.
      const shortcut = async (command: string) =>
        worker.evaluate(`chrome.commands.onCommand.dispatch(${JSON.stringify(command)})`)
      expect(
        await ui.evaluate("Array.from(document.querySelectorAll('kbd'), k => k.textContent)"),
      ).toEqual(Array(5).fill(expect.stringMatching(/.+/)))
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
      expect(ref?.details?.every((d) => d.theme === "dark")).toBe(true)
      expect(ref?.details?.map((d) => d.detail.sample?.kind ?? d.detail.element ?? "area")).toEqual(
        ["palette", "font", "area", "g[data-bird]", "color"],
      )
      expect(ref?.details?.at(-1)?.detail.sample).toMatchObject({ hex: "#4231ae" })
      expect(ref?.details?.[2]?.detail.box).toEqual({ x: 350, y: 950, width: 110, height: 50 })
      expect(JSON.stringify(ref)).not.toMatch(/never-copy-this|do-not-save/)
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      expect(await ui.evaluate("document.querySelector('#mic').checked")).toBe(false)
      const setup = browser.waitForEvent("page")
      await ui.click("#setup")
      const mic = await setup
      mic.setDefaultTimeout(5000)
      await mic.locator("#allow").waitFor()
      await browser.grantPermissions(["microphone", "clipboard-read", "clipboard-write"])
      await mic.locator("#allow").click()
      await mic.locator("select").waitFor()
      await mic.locator("#choose").click()
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      const checked = (selector: string) =>
        ui.evaluate(`document.querySelector("${selector}").checked`)
      expect(await checked("#mic")).toBe(true)
      expect(await checked("#pointer")).toBe(false)
      expect(await worker.evaluate("chrome.offscreen.hasDocument()")).toBe(false)
      await ui.click("#pointer")
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      expect(await checked("#mic")).toBe(true)
      expect(await checked("#pointer")).toBe(true)
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 8000 }).toContain("Stop & save")
      expect(await ui.text()).toContain("Mic on")
      await expect.poll(() => worker.evaluate("chrome.action.getBadgeText({})")).toBe("REC")
      await ui.close()
      // Even if a different popup changes the preference, this clip stays with p.
      await worker.evaluate(`chrome.storage.session.set({selected:"${alternate.id}"})`)
      await tab.evaluate(`document.body.addEventListener("pointerdown",()=>{
        document.body.classList.add("moving")
        setTimeout(()=>document.querySelector("path")?.setAttribute("d","M2 3L8 9"),120)
      })`)
      await tab.mouse.click(220, 320)
      await tab.waitForTimeout(600)
      ui = await open()
      await expect.poll(ui.text).toContain("Mark moment")
      await shortcut("mark")
      await expect.poll(ui.text).toContain("1 mark")
      await ui.click("[data-action=pause]")
      await expect.poll(ui.text).toContain("Resume")
      await tab.waitForTimeout(500)
      await shortcut("pause")
      await expect.poll(() => worker.evaluate("chrome.action.getBadgeText({})")).toBe("REC")
      await ui.close()
      await tab.goto("https://studio.test/next?token=redacted")
      await tab.waitForTimeout(550)
      // Two simultaneous complete notifications can both try to install
      // the observer in the same isolated world. One click must stay one click.
      const source = stripTypeScriptTypes(
        readFileSync(path.resolve("extension/follow.ts"), "utf8"),
      ).replace("export function follow", "function follow")
      await worker.evaluate(`(async()=>{
        ${source}
        const {live}=await chrome.storage.session.get("live")
        await Promise.all([1,2].map(()=>chrome.scripting.executeScript({target:{tabId:live.tabId},func:follow,args:[live.id]})))
        const page=()=>chrome.runtime.sendMessage({to:"recorder",command:"page",data:{path:"/next",kind:"document"}})
        await Promise.all([page(),page()])
      })()`)
      await tab.mouse.click(100, 300)
      await tab.waitForTimeout(300)
      ui = await open()
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stop & save")
      await expect.poll(ui.text).toContain(String(p.port))
      await worker.evaluate(`chrome.storage.session.set({selected:"${instance.id}"})`)
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text, { timeout: 10000 }).toContain("Stopped. 1 part saved")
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
      expect(mark.video.width).toBeGreaterThan(0)
      expect(mark.video.height).toBeGreaterThan(0)
      expect(mark.video.bitrate).toBeGreaterThan(0)
      expect(mark.video.times.length).toBeGreaterThan(1)
      expect(mark.video.times).toEqual([...mark.video.times].sort((a, b) => a - b))
      expect(mark.pointer.length).toBeGreaterThan(0)
      expect(mark.samples[0]?.css).toHaveProperty("backgroundColor")
      expect(JSON.stringify(mark.samples)).toContain("cubic-bezier")
      expect(JSON.stringify(mark.samples)).toContain("300ms delay 30ms")
      expect(JSON.stringify(mark.samples)).toContain("M2 3L8 9")
      expect(JSON.stringify(mark.samples)).toContain("matrix(")
      expect(mark.pages.at(-1).path).toBe("/next")
      expect(
        mark.pages.filter(
          (e: { kind: string; path: string }) => e.path === "/next" && e.kind === "document",
        ),
      ).toHaveLength(2)
      expect(mark.pointer.filter((e: { buttons: number }) => e.buttons === 1)).toHaveLength(2)
      expect(JSON.stringify(mark)).not.toMatch(/redacted|token|never-copy-this|do-not-save/)
      expect(await other.refs()).toHaveLength(0)
      await ui.close()
      await owner.bringToFront()
      await owner.locator(".recording").click()
      const replay = owner.getByRole("button", { name: /Replay/ })
      const sound = owner.getByRole("button", { name: "Sound", exact: true })
      const paused = () => owner.evaluate<boolean>("document.querySelector('.film video').paused")
      // Headless Chromium mutes the system output. Measure the actual decoded
      // signal from the video before it reaches that output.
      const audible = () =>
        owner.evaluate<boolean>(`(() => {
          const samples = new Float32Array(window.meter.fftSize)
          window.meter.getFloatTimeDomainData(samples)
          return samples.some(value => Math.abs(value) > 0.001)
        })()`)
      await replay.waitFor()
      expect(await paused()).toBe(true)
      await replay.click()
      await owner.evaluate(`(async () => {
        const audio = new AudioContext()
        window.meter = audio.createAnalyser()
        audio.createMediaElementSource(document.querySelector(".film video"))
          .connect(window.meter).connect(audio.destination)
        await audio.resume()
      })()`)
      await expect.poll(audible).toBe(true)
      expect(await sound.getAttribute("aria-pressed")).toBe("true")
      await sound.click()
      await expect.poll(audible).toBe(false)
      expect(await owner.evaluate("document.querySelector('.film video').muted")).toBe(true)
      expect(await paused()).toBe(false)
      expect(await sound.getAttribute("aria-pressed")).toBe("false")
      await sound.press("Space")
      await expect.poll(audible).toBe(true)
      await owner.getByRole("button", { name: "Close", exact: true }).click()
      await expect.poll(paused).toBe(true)
      await expect.poll(audible).toBe(false)
      await replay.click()
      await owner.getByRole("button", { name: /Mark ·/ }).click()
      await expect.poll(paused).toBe(true)
      await owner.getByPlaceholder("Comment on this moment").fill("Keep this transition")
      await owner.getByText("Save note", { exact: true }).click()
      await owner.locator(".time-note").waitFor()
      await owner.getByRole("button", { name: "Play", exact: true }).click()
      await expect.poll(audible).toBe(true)
      await owner.locator(".time-note").click()
      await expect.poll(paused).toBe(true)
      await expect.poll(audible).toBe(false)
      await sound.click()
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
      const key = { path: clip.path, detail: clip.detail.id }
      const note = {
        text: "Save this exact easing",
        startMs: 150,
        endMs: 450,
        region: { x: 200, y: 300, width: 60, height: 50 },
      }
      const suggest = { ...key, agent: "astra", notes: [note] }
      const draftCalls = await mcpSession(p.root, [
        ...[
          { ...suggest, agent: "Owner" },
          { ...suggest, notes: [{ ...note, startMs: 500 }] },
          { ...suggest, notes: [{ ...note, endMs: 330000 }] },
          { ...suggest, notes: [{ ...note, region: { ...note.region, x: 1170 } }] },
          { ...suggest, detail: ref?.details?.[0]?.detail.id },
          { ...suggest, path: "../other.url" },
          suggest,
          suggest,
          { ...suggest, notes: [{ text: "dismiss this", startMs: 200 }] },
        ].map((args) => ({ name: "propose", arguments: args })),
        { name: "comments", arguments: {} },
        { name: "view", arguments: { ...key, startMs: 0, endMs: 550 } },
      ])
      for (const r of draftCalls.results.slice(0, 6)) expect(r?.isError).toBe(true)
      expect(draftCalls.results[6]?.content[0]?.text).toContain("Added 1 draft.")
      expect(draftCalls.results[7]?.content[0]?.text).toContain("Added 0 drafts.")
      expect(draftCalls.results[9]?.content[0]?.text).not.toContain(note.text)
      expect(draftCalls.results[10]?.content[0]?.text).toContain("cubic-bezier")
      expect(draftCalls.results[10]?.content[0]?.text).toContain("SVG geometry")
      expect(draftCalls.results[10]?.content[0]?.text).toContain("Active animation timings")
      expect((await p.get()).comments).toHaveLength(1)
      const pending = (await p.refs())[0]?.recordings?.[0]?.drafts
      expect(pending).toHaveLength(2)
      expect(
        readFileSync(path.join(p.root, "design/.atelier/log/events.ndjson"), "utf8"),
      ).not.toContain(note.text)
      expect(
        (
          await fetch(p.base + Routes.recording, {
            method: "POST",
            headers: { origin: "https://other.invalid", "content-type": "application/json" },
            body: JSON.stringify({ ...key, action: "dismiss", id: pending?.[0]?.id }),
          })
        ).status,
      ).toBe(403)
      await owner.reload()
      await owner.locator(".recording").click()
      await owner.getByLabel("Correct tab theme").selectOption("light")
      await expect.poll(async () => (await p.refs())[0]?.recordings?.[0]?.theme).toBe("light")
      expect((await p.refs())[0]?.recordings?.[0]?.originalTheme).toBe("dark")
      expect((await p.get()).comments[0]?.anchor).toMatchObject({
        theme: "light",
        detail: { id: key.detail },
      })
      await owner.getByRole("button", { name: /Replay/ }).click()
      await owner.getByRole("button", { name: "Generate annotations" }).click()
      await owner.getByRole("button", { name: "Copy listening request" }).click()
      await owner.getByText("Copied · paste in T3").waitFor()
      const prompt = await owner.evaluate<string>("navigator.clipboard.readText()")
      expect(prompt).toContain(`${key.detail}.webm`)
      expect(prompt).toContain("propose")
      await owner.getByLabel("Proposed notes").selectOption({ index: 1 })
      await owner.locator(".marked-area").waitFor()
      await owner.getByLabel("Proposed note text").fill("Keep this easing")
      await owner.getByText("Approve note", { exact: true }).click()
      await owner.locator(".time-note").filter({ hasText: "Keep this easing" }).waitFor()
      await owner.getByLabel("Proposed notes").selectOption({ index: 1 })
      await owner.getByText("Dismiss", { exact: true }).click()
      await owner.getByLabel("Proposed notes").waitFor({ state: "detached" })
      const approved = (await p.get()).comments.find((t) => t.proposal)
      expect(approved).toMatchObject({
        proposal: { agent: "astra" },
        anchor: {
          theme: "light",
          detail: { id: key.detail, moment: { startMs: 150, endMs: 450, region: note.region } },
        },
      })
      const after = await mcpSession(p.root, [
        { name: "propose", arguments: suggest },
        { name: "comments", arguments: {} },
      ])
      expect(after.results[0]?.content[0]?.text).toContain("0 pending")
      expect(after.results[1]?.content[0]?.text).toContain("owner approved draft by astra")
      expect(after.results[1]?.content[0]?.text).toContain("Keep this easing")
      expect(after.results[1]?.content[0]?.text).not.toContain("dismiss this")
      await owner.reload()
      await tab.goto("https://studio.test/work")
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      expect(await checked("#mic")).toBe(true)
      expect(await checked("#pointer")).toBe(true)
      await ui.click("#mic")
      await ui.click("#pointer")
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      expect(await checked("#mic")).toBe(false)
      expect(await checked("#pointer")).toBe(false)
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Mic off")
      await ui.click("[data-action=discard]")
      await ui.click("[data-action=discard]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Recording discarded")
      expect((await p.refs())[0]?.recordings).toHaveLength(1)
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Capture both themes")
      expect(await checked("#graphics")).toBe(false)
      await ui.click("#graphics")
      await ui.click("[data-action=fresh]")
      await expect.poll(ui.text).toContain("WebGL enabled")
      expect(await checked("#graphics")).toBe(false)
      await expect.poll(ui.text).toContain("separate Chrome window")
      const fresh = await live.promise
      await fresh.waitForURL("https://studio.test/work", { timeout: 5000 })
      await fresh.waitForTimeout(900)
      expect(
        await fresh.evaluate(
          "WebGL2RenderingContext.prototype.drawArrays.toString().includes('[native code]')",
        ),
      ).toBe(false)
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
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stop & save")
      await ui.close()
      await tab.waitForTimeout(1000)
      await tab.goto("https://other.test/away")
      await expect
        .poll(
          async () => {
            const reason = (await p.refs())[0]?.recordings?.[0]?.detail.motion?.endedBy
            return reason === "navigation"
              ? reason
              : worker.evaluate("chrome.storage.session.get('notice')")
          },
          {
            timeout: 10000,
          },
        )
        .toBe("navigation")
      expect(await p.refs()).toHaveLength(1)
      await tab.goto("https://studio.test/work")
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      // Clicking an unrelated tab must never redirect the original recording.
      await ui.click("#mic")
      await ui.click("#pointer")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Mic on")
      await ui.close()
      const tabIds = async () =>
        (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos.map(
          (t) => t.targetId,
        )
      const before = await tabIds()
      const next = await browser.newPage()
      await next.route("**/*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<style>${paint}body{margin:0;color:#171719}main{height:100vh;background:#fff9ed}</style><main>quiet</main>`,
        }),
      )
      await next.goto("https://private.test/never-in-original")
      await next.bringToFront()
      await next.waitForTimeout(300)
      await tab.bringToFront()
      await tab.waitForTimeout(300)
      await next.bringToFront()
      await next.goto("https://zebra.test/cream")
      const nextId = (await tabIds()).find((t) => !before.includes(t))
      if (!nextId) throw Error("Missing second tab")
      ui = await popup(cdp, nextId)
      await expect.poll(ui.text).toContain("Continue here")
      await expect.poll(() => worker.evaluate("chrome.action.getBadgeText({})")).toBe("REC↗")
      expect(await ui.text()).toContain("Mic on")
      expect(await ui.evaluate("document.querySelector('#next-theme').value")).toBe("light")
      expect(await ui.text()).toContain("Pointer on")
      expect(await ui.evaluate("document.querySelectorAll('#handoff input').length")).toBe(0)
      expect((await ui.text()).indexOf("Continue here")).toBeLessThan(
        (await ui.text()).indexOf("Stop & save"),
      )
      await worker.evaluate(`chrome.storage.session.set({selected:"${alternate.id}"})`)
      await ui.click("[data-action=continue]")
      await ui.close()
      ui = await popup(cdp, nextId)
      await expect.poll(ui.text, { timeout: 9000 }).toContain("zebra.test →")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Mic on")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stop & save")
      expect(await ui.text()).toContain("Pointer on")
      expect(await ui.text()).toContain("1 part saved")
      await ui.close()
      await next.mouse.click(120, 260)
      await next.waitForTimeout(600)
      // Continue back to the first tab, then stop from the second one.
      ui = await open()
      await expect.poll(ui.text).toContain("Continue here")
      await ui.click("[data-action=continue]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("2 parts saved")
      await expect.poll(ui.text, { timeout: 12000 }).toContain("Mic on")
      await ui.close()
      await tab.waitForTimeout(600)
      await next.bringToFront()
      ui = await popup(cdp, nextId)
      await expect.poll(ui.text).toContain("Recording · Part 3")
      expect(await ui.text()).toContain("studio.test →")
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stopped. 3 parts saved")
      await ui.close()
      expect(await worker.evaluate("chrome.offscreen.hasDocument()")).toBe(false)
      expect(await worker.evaluate("chrome.storage.session.get('live')")).toEqual({})
      await worker.evaluate(`chrome.storage.session.set({selected:"${instance.id}"})`)
      const [last, original] = (await p.refs()).find((r) => r.path === clip.path)?.recordings ?? []
      const linked = (await p.refs()).find((r) => r.host === "zebra.test")?.recordings?.[0]
      expect(original?.detail.motion?.microphone).toBe(true)
      expect(linked?.detail.previous).toBe(original?.detail.id)
      expect(linked?.theme).toBe("light")
      expect(linked?.detail.motion?.microphone).toBe(true)
      expect(last?.detail.previous).toBe(linked?.detail.id)
      expect(last?.detail.motion?.microphone).toBe(true)
      const second = path.join(p.root, "design/.atelier/details", linked?.detail.id ?? "")
      expect(readFileSync(`${second}.webm`).includes("A_OPUS")).toBe(true)
      expect(
        JSON.parse(readFileSync(`${second}.trace.json`, "utf8")).pointer.length,
      ).toBeGreaterThan(0)
      const trace = readFileSync(
        path.join(p.root, "design/.atelier/details", `${original?.detail.id}.trace.json`),
        "utf8",
      )
      expect(trace).not.toMatch(/private.test|never-in-original|zebra|cream/)
      expect(JSON.parse(trace).focus.map((e: { away: boolean }) => e.away)).toEqual([
        true,
        false,
        true,
      ])
      expect(await other.refs()).toHaveLength(0)
      if (!linked || !original) throw Error("Missing linked recordings")
      const chain = await mcpSession(
        p.root,
        [original, linked].map(({ path, detail }) => ({
          name: "view",
          arguments: { path, detail: detail.id, motion: true },
        })),
      )
      expect(chain.results[0]?.content[0]?.text).toContain("ms · away")
      expect(chain.results[0]?.content[0]?.text).toContain("ms · returned")
      expect(chain.results[0]?.content[0]?.text).toContain(linked.detail.id)
      expect(chain.results[1]?.content[0]?.text).toContain(original.detail.id)
      await owner.bringToFront()
      await owner.locator(".recording").filter({ hasText: "Continued · /cream" }).click()
      await owner.getByRole("button", { name: /Replay/ }).click()
      await owner.waitForFunction("document.querySelector('.film video')?.currentTime>0.1")
      expect(await sound.getAttribute("aria-pressed")).toBe("false")
      expect(await owner.evaluate("document.querySelector('.film video').muted")).toBe(true)
      await owner.getByRole("button", { name: "Generate annotations" }).click()
      expect(await paused()).toBe(true)
      const scope = owner.getByLabel("Recordings to analyse")
      expect(await scope.inputValue()).toBe("clip")
      await scope.selectOption("session")
      const confirm = owner.getByLabel("Generate spoken annotations")
      expect(await confirm.textContent()).toContain("studio.test → zebra.test → studio.test")
      await confirm.getByRole("button", { name: "Cancel" }).click()
      expect(await confirm.count()).toBe(0)
      await owner.getByText("← Previous · studio.test").click()
      await owner.getByText(/Returned ·/).click()
      expect(await paused()).toBe(true)
      await owner.getByText("Next → · zebra.test").click()
      await owner.getByText("← Previous · studio.test").waitFor()
      await owner.reload()
      await next.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stop & save")
      await ui.close()
      await tab.waitForTimeout(500)
      const prior = await tabIds()
      const retry = await browser.newPage()
      await retry.route("**/*", (route) =>
        route.fulfill({ contentType: "text/html", body: fixture }),
      )
      await retry.goto("https://retry.test/")
      await retry.bringToFront()
      const retryId = (await tabIds()).find((t) => !prior.includes(t))
      if (!retryId) throw Error("Missing retry tab")
      ui = await popup(cdp, retryId)
      await expect.poll(ui.text).toContain("Continue here")
      const details = path.join(p.root, "design/.atelier/details")
      renameSync(details, `${details}.offline`)
      writeFileSync(details, "temporarily unavailable")
      await ui.click("[data-action=continue]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Retry save")
      await ui.close()
      rmSync(details)
      renameSync(`${details}.offline`, details)
      ui = await popup(cdp, retryId)
      await expect.poll(ui.text).toContain("Download WebM")
      expect(await ui.text()).not.toContain("Stop & save")
      await ui.click("[data-action=retry]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stopped. 1 part saved")
      await ui.close()
      expect((await p.refs()).some((r) => r.host === "retry.test")).toBe(false)
      await retry.close()
      // A revoked permission must never silently select another input or capture a silent clip.
      await browser.clearPermissions()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      expect(await checked("#mic")).toBe(true)
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Microphone unavailable")
      expect(await checked("#mic")).toBe(false)
      expect(await checked("#pointer")).toBe(true)
      expect(await worker.evaluate("chrome.offscreen.hasDocument()")).toBe(false)
      await ui.close()
      await browser.grantPermissions(["microphone"])
      await worker.evaluate(
        "chrome.storage.session.set({microphone:{device:'missing-input',name:'Missing mic'},micEnabled:true})",
      )
      ui = await open()
      await expect.poll(ui.text).toContain("Missing mic")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Microphone unavailable")
      expect(await checked("#mic")).toBe(false)
      expect(await worker.evaluate("chrome.offscreen.hasDocument()")).toBe(false)
      await ui.close()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      // Revoking during capture cannot redirect it. Keep a recoverable local original.
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stop & save")
      await tab.waitForTimeout(600)
      const revoked = await fetch(p.base + Routes.pairing, {
        method: "POST",
        headers: {
          ...(await instanceHeader(p.base)),
          origin: p.base,
          "x-atelier-action": "revoke",
        },
      })
      expect(revoked.status).toBe(204)
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text).toContain("Download WebM")
      await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: p.root })
      await ui.click("[data-action=download]")
      const file = path.join(p.root, "atelier-recording.webm")
      // Chrome can reserve an empty download before writing the file.
      await expect
        .poll(() => existsSync(file) && readFileSync(file).subarray(0, 4).toString("hex"))
        .toBe("1a45dfa3")
      expect((await p.refs()).find((r) => r.path === clip.path)?.recordings).toHaveLength(6)
      expect(await other.refs()).toHaveLength(0)
      await ui.click("[data-action=discard]")
      await ui.click("[data-action=discard]")
      await expect.poll(ui.text).toContain("Connect")
      const round = await fetch(p.base + Routes.studio, {
        method: "POST",
        headers: {
          ...(await instanceHeader(p.base)),
          origin: p.base,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          action: "round",
          kind: "mockups",
          brief: "Use approved motion",
          focus: "",
          directions: ["Combine"],
          noteIds: [approved?.id],
        }),
      })
      expect(round.ok).toBe(true)
      expect((await p.get()).studio?.rounds.at(-1)?.notes).toMatchObject([
        {
          id: approved?.id,
          priority: true,
          text: "Keep this easing",
          anchor: { theme: "light", detail: { id: key.detail, moment: { startMs: 150 } } },
        },
      ])
    } finally {
      vi.restoreAllMocks()
      await other.close()
      await browser.close()
      await p.close()
    }
  },
  90000,
)

it.skipIf(!existsSync(chromium.executablePath()))(
  "keeps the tab, mic and evidence across background saves, then retries both unsaved parts",
  async () => {
    const p = await project()
    const dir = path.join(p.root, "test-extension")
    cpSync(path.resolve(process.env.ATELIER_TEST_DIST ?? "dist", "extension"), dir, {
      recursive: true,
    })
    // Accelerate the two boundaries only inside this disposable Chrome profile.
    // Hold the second save open so Stop must drain it before the tail.
    const script = path.join(dir, "recorder.js")
    const code = readFileSync(script, "utf8")
    const fast = code
      .replace(
        /function segmentLimit\(ms, bytes\) \{[^}]*\}/,
        `
      let splits = 0
      function segmentLimit(ms, bytes) {
        if (ms >= 2400 && bytes && splits < 2) return ++splits === 1 ? "size" : "time"
      }
    `,
      )
      .replace(
        "async function save(part) {",
        `async function save(part) {
      if (part.endedBy === "time") await new Promise(resolve => setTimeout(resolve, 2000))
      if (part.endedBy === "size") await new Promise(resolve => setTimeout(resolve, 600))
    `,
      )
    expect(fast).toContain("let splits")
    expect(fast).toContain("setTimeout(resolve, 2000)")
    writeFileSync(script, fast)
    const browser = await chromium.launchPersistentContext("", {
      channel: "chromium",
      viewport: { width: 900, height: 600 },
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
      await browser.route("https://*.test/**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `${fixture}<a href="https://elsewhere.test/" target="_blank">Open link</a>
            <canvas style="position:fixed;top:50px;left:100px"></canvas>
            <script>let n = 0; setInterval(() => document.body.style.background = ++n % 2 ? "red" : "blue", 100)</script>`,
        }),
      )
      await tab.goto("https://studio.test/work")
      const site = (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] }))
        .targetInfos[0]
      if (!site) throw Error("No tab")
      const open = async () => {
        await tab.bringToFront()
        return popup(cdp, site.targetId)
      }
      let ui = await open()
      await expect.poll(ui.text).toContain(String(p.port))
      const instance = (await directory()).find((d) => d.port === p.port)
      if (!instance) throw Error("No registration")
      await ui.evaluate(
        `document.querySelector("#project").value="${instance.id}";document.querySelector("#project").dispatchEvent(new Event("change"))`,
      )
      const approval = browser.waitForEvent("page")
      await ui.click("[data-action=connect]")
      const owner = await approval
      owner.setDefaultTimeout(7500)
      await owner.getByText("Allow Chrome", { exact: true }).click()
      await owner.getByText("Connected. Reopen Atelier in Chrome.").waitFor()
      await ui.close()
      await browser.grantPermissions(["microphone"])
      const worker = browser.serviceWorkers()[0]
      if (!worker) throw Error("No worker")
      await worker.evaluate(
        'chrome.storage.session.set({microphone:{device:"default",name:"Test"},micEnabled:true,pointerEnabled:true})',
      )
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Mic on")
      await ui.click("[data-action=mark]")
      await ui.close()
      const opened = tab.waitForEvent("popup")
      await tab.getByText("Open link").click()
      await (await opened).close()
      await tab.evaluate('history.pushState(null,"","/new");scrollTo(0,200)')
      ui = await open()
      await expect.poll(ui.text, { timeout: 8500 }).toContain("1 part saved")
      expect(await ui.text()).toContain("Stop & save")
      await ui.click("[data-action=pause]")
      await expect.poll(ui.text).toContain("Resume")
      await ui.click("[data-action=resume]")
      await expect.poll(ui.text).toContain("Mic on")
      await expect.poll(ui.text, { timeout: 7500 }).toContain("Part 3")
      expect(await ui.text()).toContain("Saving in the background")
      expect(await ui.evaluate("document.querySelector('#timer').innerText")).toMatch(
        /Part 3 · 0:0[4-9]/,
      )
      expect(await ui.text()).toContain("1 mark")
      await ui.click("[data-action=mark]")
      await expect.poll(ui.text).toContain("2 marks")
      await tab.mouse.click(180, 260)
      await tab.waitForTimeout(300)
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text, { timeout: 12000 }).toContain("Stopped. 3 parts saved")
      await ui.close()
      const clips = async () => (await p.refs())[0]?.recordings ?? []
      await expect.poll(async () => (await clips()).length).toBe(3)
      const parts = [...(await clips())].reverse()
      expect(parts.map((c) => c.detail.motion?.endedBy)).toEqual(["size", "time", "manual"])
      const details = path.join(p.root, "design/.atelier/details")
      const traces = parts.map((c, i) => {
        expect(c.detail.previous).toBe(parts[i - 1]?.detail.id)
        expect(c.detail.motion?.microphone).toBe(true)
        const file = path.join(details, c.detail.id)
        expect(readFileSync(`${file}.webm`).includes("A_OPUS")).toBe(true)
        const trace = JSON.parse(readFileSync(`${file}.trace.json`, "utf8"))
        expect(trace.video.times.length).toBeGreaterThan(1)
        return trace
      })
      expect(traces.map((t) => t.marks.length)).toEqual([1, 0, 1])
      expect(traces[2].pages[0]).toMatchObject({ ms: 0, path: "/new" })
      expect(traces[2].scroll[0]).toMatchObject({ ms: 0, y: 200 })
      expect(traces[2].samples.some((s: { css: { canvasId?: string } }) => s.css.canvasId)).toBe(
        true,
      )
      expect(traces[2].pointer.some((v: { buttons: number }) => v.buttons === 1)).toBe(true)
      const second = parts[1]
      if (!second) throw Error("Missing continuation")
      const { results } = await mcpSession(p.root, [
        {
          name: "view",
          arguments: { path: second.path, detail: second.detail.id, motion: true },
        },
      ])
      const evidence = results[0]?.content[0]?.text
      expect(evidence).toContain(`Automatic save 2/3 · starts at ${parts[0]?.detail.motion?.ms} ms`)
      expect(evidence).toContain(parts[2]?.detail.id)
      await owner.bringToFront()
      await owner.reload()
      await owner.locator(".recording").click()
      await owner.getByRole("button", { name: /Replay/ }).click()
      const chapter = owner.getByLabel("Session chapters")
      await expect.poll(() => chapter.inputValue(), { timeout: 6500 }).toBe("1")
      await owner.getByRole("button", { name: "Pause", exact: true }).click()
      expect(await owner.locator(".switch-gap").count()).toBe(0)
      expect(await owner.evaluate("document.querySelector('.film video').muted")).toBe(false)
      await owner.getByPlaceholder("Comment on this moment").fill("After the automatic save")
      await owner.getByText("Save note", { exact: true }).click()
      await owner.locator(".time-note").waitFor()
      const note = (await p.get()).comments[0]
      expect(note?.anchor).toMatchObject({ detail: { id: parts[1]?.detail.id } })
      const marks = owner.getByLabel("Owner marks").getByRole("button")
      await marks.last().click()
      await expect.poll(() => chapter.inputValue()).toBe("2")
      await owner.locator(".time-note").click()
      await expect.poll(() => chapter.inputValue()).toBe("1")
      expect(await owner.evaluate("document.querySelector('.film video').paused")).toBe(true)
      await owner.reload()
      await owner.getByText("After the automatic save", { exact: false }).first().waitFor()
      ui = await open()
      await expect.poll(ui.text).toContain("Record tab")
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Mic on")
      renameSync(details, `${details}.offline`)
      writeFileSync(details, "temporarily unavailable")
      await expect.poll(ui.text, { timeout: 12000 }).toContain("Download second WebM")
      expect(await ui.text()).toContain("Download first WebM")
      rmSync(details)
      renameSync(`${details}.offline`, details)
      await ui.click("[data-action=retry]")
      await expect.poll(ui.text, { timeout: 12000 }).toContain("Stopped. 2 parts saved")
      const retried = async () =>
        (await p.refs()).find((r) => r.url === "https://studio.test/new")?.recordings ?? []
      await expect.poll(async () => (await retried()).length).toBe(2)
      const recovered = await retried()
      expect(recovered[0]?.detail.previous).toBe(recovered[1]?.detail.id)
      expect(recovered[1]?.detail.previous).toBeUndefined()
      // Continue here must start after the last automatic part, even though
      // the worker started the original tab at part one.
      await ui.click("[data-action=start]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Mic on")
      await expect.poll(ui.text, { timeout: 8000 }).toContain("1 part saved")
      await ui.close()
      const tabIds = async () =>
        (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos.map(
          (t) => t.targetId,
        )
      const before = await tabIds()
      const next = await browser.newPage()
      await next.goto("https://elsewhere.test/")
      await next.bringToFront()
      const nextId = (await tabIds()).find((t) => !before.includes(t))
      if (!nextId) throw Error("No next tab")
      ui = await popup(cdp, nextId)
      await expect.poll(ui.text).toContain("Continue here")
      await ui.click("[data-action=continue]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Recording · Part 3")
      expect(await ui.text()).toContain("2 parts saved")
      await next.waitForTimeout(600)
      await ui.click("[data-action=stop]")
      await expect.poll(ui.text, { timeout: 11000 }).toContain("Stopped. 3 parts saved")
      const switched = (await p.refs()).find((r) => r.host === "elsewhere.test")?.recordings?.[0]
      expect(switched?.detail.previous).toBe((await retried())[0]?.detail.id)
      expect(switched?.detail.motion?.microphone).toBe(true)
    } finally {
      await browser.close()
      await p.close()
    }
  },
  60000,
)
