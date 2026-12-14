import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { chromium } from "playwright-core"
import { afterEach, expect, it, vi } from "vitest"

const injected = (file: string) =>
  stripTypeScriptTypes(readFileSync(`extension/${file}.ts`, "utf8")).replaceAll("export ", "")

it("follows the smallest visible SVG group through a pointer-transparent background", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage()
    await page.setContent(`<style>svg {position:fixed;inset:0;pointer-events:none}</style>
      <svg width="100%" height="100%"><rect width="100%" height="100%"/></svg>
      <svg width="200" height="200">
        <g><rect width="160" height="160"/>
          <g data-name="private"><g fill="red"><path d="M20 20H60V50H20Z"/></g></g>
          <g opacity="0"><rect x="30" y="30" width="10" height="10"/></g>
        </g>
      </svg>`)
    await page.evaluate(`(() => {
      window.points = []
      const chrome = {runtime:{
        sendMessage:async m=>{points.push(m.data); return true},
        onMessage:{addListener(){},removeListener(){}}
      }}
      ${injected("follow")}
      follow("test")
      follow("test")
    })()`)
    await page.mouse.click(35, 35)
    const points = await page.evaluate<{ hover: unknown }[]>("points.filter(p=>p.hover)")
    expect(points).toHaveLength(1)
    expect(points[0]?.hover).toMatchObject({
      box: { x: 20, y: 20, width: 40, height: 30 },
      css: { tag: "g", fill: "rgb(255, 0, 0)" },
    })
    expect(JSON.stringify(points)).not.toContain("private")
  } finally {
    await browser.close()
  }
}, 15000)

it("picks a bounded font specimen from transparent gradient text", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage()
    await page.setContent(`<h1 style="margin:0;font:700 72px Georgia;color:transparent;
      background:linear-gradient(red,blue);background-clip:text">Studio</h1>`)
    await page.evaluate(`(() => {
      ${injected("pick")}
      window.selectionResult = pick("font")
    })()`)
    await page.mouse.click(60, 50)
    expect(await page.evaluate("selectionResult")).toMatchObject({
      box: { width: 640 },
      sample: { kind: "font", hex: "#000000", family: "Georgia", size: "72px", weight: "700" },
    })
  } finally {
    await browser.close()
  }
}, 15000)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

// Simulate the event combinations that are hard to force with a real navigation.
async function worker() {
  const origin = "https://studio.test"
  const live = { tabId: 7, origin, pointer: true, paused: false, id: "recording" }
  const onUpdated = vi.fn()
  const onCommand = vi.fn()
  const set = vi.fn()
  const sendMessage = vi.fn(async () => true)
  const executeScript = vi.fn(async () => [{ result: { pinch: 1, left: 3, top: 4 } }])
  const ignore = { addListener: vi.fn() }
  vi.stubGlobal("chrome", {
    runtime: { onMessage: ignore, sendMessage },
    tabs: {
      onUpdated: { addListener: onUpdated },
      onRemoved: ignore,
      onActivated: ignore,
      get: async () => ({ id: live.tabId, url: origin }),
    },
    commands: { onCommand: { addListener: onCommand } },
    windows: { onFocusChanged: ignore },
    offscreen: { hasDocument: async () => false },
    storage: { session: { get: async () => ({ live, selected: "project", project: {} }), set } },
    scripting: { executeScript },
    action: { setBadgeBackgroundColor: vi.fn(), setBadgeText: vi.fn(), setTitle: vi.fn() },
  })
  // Chrome and DOM types belong to the extension's separate TypeScript project.
  const entry = "../extension/worker.ts"
  await import(entry)
  const update = (status: string, url = `${origin}/gallery`) =>
    onUpdated.mock.calls[0]?.[0](live.tabId, { status, url }, { url })
  const shortcut = () => onCommand.mock.calls[0]?.[0]("pick", { id: live.tabId })
  return { live, update, shortcut, set, sendMessage, executeScript }
}

it("reinstalls tracking during loading and on combined URL and completion events", async () => {
  const { update, sendMessage, executeScript, live } = await worker()
  update("loading")
  await expect.poll(() => executeScript.mock.calls.length).toBe(1)
  expect(executeScript).toHaveBeenCalledWith(
    expect.objectContaining({ args: [live.id], injectImmediately: true }),
  )
  update("complete")
  await expect.poll(() => sendMessage.mock.calls.length).toBe(3)
  expect(sendMessage).toHaveBeenCalledWith({
    to: "recorder",
    command: "page",
    data: { path: "/gallery", kind: "route" },
  })
  expect(sendMessage).toHaveBeenCalledWith({
    to: "recorder",
    command: "point",
    data: { left: 3, top: 4 },
  })
  expect(executeScript).toHaveBeenNthCalledWith(2, expect.objectContaining({ args: [live.id] }))
  live.paused = true
  update("complete")
  update("complete", "https://other.test/")
  await expect.poll(() => sendMessage.mock.calls.length).toBe(4)
  expect(sendMessage).toHaveBeenLastCalledWith({ to: "recorder", command: "navigation" })
  expect(executeScript).toHaveBeenCalledTimes(3)
})

it.each(["detection", "fallback"])(
  "shows a safe shortcut error if Chrome blocks theme %s",
  async (step) => {
    const { shortcut, executeScript, set } = await worker()
    if (step === "fallback") executeScript.mockResolvedValueOnce([])
    executeScript.mockRejectedValueOnce(Error("Cannot access https://private.test/"))
    shortcut()
    await expect.poll(() => set.mock.calls.length).toBe(1)
    expect(set).toHaveBeenCalledWith({
      notice: "Chrome blocked access to this page. Try another public HTTPS tab.",
    })
  },
)
