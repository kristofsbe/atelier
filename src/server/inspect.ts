import { randomBytes } from "node:crypto"
import { Schema } from "effect"
import { type Browser, chromium, type Page } from "playwright-core"
import {
  type Box,
  type Detail,
  type Inspect,
  PAGE_WIDTH,
  Region,
  Trace,
} from "../shared/contract.ts"
import { record } from "./motion.ts"
import { GUARDS, PICKER, TRACKER } from "./picker.ts"

const Pick = Schema.NullOr(
  Schema.Struct({
    action: Schema.Literals(["still", "area", "view", "start"]),
    box: Region,
    viewport: Region,
    element: Schema.optional(Schema.String),
    selector: Schema.optional(Schema.String),
  }),
)
export interface Inspection {
  detail: Detail
  png: Buffer
  clip?: { video: Buffer; sheet: Buffer; trace: Trace }
}

export const inspectPage = async (
  page: Page,
  encoder: Page,
  url: string,
  initial?: Box,
  restart?: () => Promise<Page>,
  firstVisit?: { selector?: string | undefined; element?: string | undefined },
): Promise<Inspection | null> => {
  const saved = new URL(url)
  if (saved.protocol !== "https:" || saved.username || saved.password)
    throw new Error("Choose a saved HTTPS website without credentials.")
  const context = page.context()
  const cdp = await context.newCDPSession(page)
  let first = true
  context.on("page", (other) => {
    if (other !== page) void other.close().catch(() => {})
  })
  const exact = (value: string) => {
    const u = new URL(value)
    return u.origin === saved.origin && u.pathname === saved.pathname && u.search === saved.search
  }
  await context.route("**/*", async (route) => {
    const req = route.request()
    if (!req.url().startsWith("https:") || !["GET", "HEAD"].includes(req.method()))
      return route.abort()
    if (!req.isNavigationRequest()) return route.fallback()
    if (!first || !exact(req.url()) || req.frame() !== page.mainFrame()) return route.abort()
    first = false
    const response = await route.fetch({ maxRedirects: 0, timeout: 20000 }).catch(() => null)
    if (!response?.ok()) return route.abort()
    return route.fulfill({ response })
  })
  await context.routeWebSocket("**/*", (socket) => socket.close())
  // Install guards before site scripts can register click handlers. No page-to-host binding.
  const worldName = "AtelierPicker"
  await cdp.send("Page.enable")
  await cdp.send("Runtime.enable")
  const worlds = new Map<string, number>()
  cdp.on("Runtime.executionContextCreated", ({ context }) => {
    if (context.name === worldName) worlds.set(String(context.auxData?.frameId), context.id)
  })
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    worldName,
    source:
      GUARDS +
      TRACKER +
      (firstVisit
        ? `window.begin();window.track(null,${JSON.stringify(firstVisit.selector ?? "")})`
        : ""),
  })
  const response = await page.goto(url, {
    waitUntil: firstVisit ? "commit" : "domcontentloaded",
    timeout: 25000,
  })
  const matches = () => exact(page.url())
  if (!response?.ok() || !matches())
    throw new Error("Cannot inspect this saved page. Check its address and redirects.")
  const { frameTree } = await cdp.send("Page.getFrameTree")
  const contextId = worlds.get(frameTree.frame.id)
  if (!contextId) throw new Error("Cannot start the isolated picker.")
  const run = async (expression: string) => {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression,
      contextId,
      returnByValue: true,
      awaitPromise: true,
    })
    if (exceptionDetails) throw new Error("The inspector was interrupted. Try again.")
    return result.value
  }
  const full = { x: 0, y: 0, width: PAGE_WIDTH, height: 900 }
  const picked = firstVisit
    ? { ...firstVisit, box: full, viewport: full, action: "view" as const }
    : Schema.decodeUnknownSync(Pick)(await run(`(${PICKER})(${JSON.stringify(initial ?? null)})`))
  if (!picked) return null
  const { viewport, box, action, element } = picked
  const local = (b: Box) => {
    if (
      !matches() ||
      b.x < viewport.x ||
      b.y < viewport.y ||
      b.x + b.width > viewport.x + viewport.width ||
      b.y + b.height > viewport.y + viewport.height
    )
      throw new Error("Select an area within the visible page.")
    return { x: b.x - viewport.x, y: b.y - viewport.y, width: b.width, height: b.height }
  }
  const detail: Detail = { id: randomBytes(16).toString("hex"), source: "still", box, element }
  const clip = local(box)
  if (action === "start") {
    if (!restart) throw new Error("Cannot start a fresh session.")
    // Keep the locked pixels even if that element is absent on the very first frame.
    const selected = box.width !== viewport.width || box.height !== viewport.height || !!element
    const png = selected ? await page.screenshot({ clip, timeout: 5000 }) : null
    const next = await restart()
    await page.close()
    const result = await inspectPage(next, encoder, url, undefined, undefined, picked)
    return result && png ? { ...result, png, detail: { ...result.detail, box } } : result
  }
  if (action === "still") return { detail, png: await page.screenshot({ clip, timeout: 5000 }) }
  const area = action === "view" ? viewport : box
  const { ms, png, video, sheet, frames } = await record(
    cdp,
    encoder,
    area,
    box,
    !!firstVisit,
    async () => {
      const state = await run("({ms:window.elapsed(),stopped:window.stopped,x:scrollX,y:scrollY})")
      if (!matches() || state.y !== viewport.y || state.x !== viewport.x)
        throw new Error("The selected page moved during recording.")
      return state
    },
  )
  const trace = Schema.decodeUnknownSync(Trace)({
    ...(await run("({samples:window.samples,pointer:window.pointer})")),
    frames,
  })
  return {
    detail: { ...detail, motion: { box: area, ms, fromStart: !!firstVisit } },
    png,
    clip: { video, sheet, trace },
  }
}

export const inspectLive = async (
  browser: Browser,
  url: string,
  input: Inspect,
  signal: AbortSignal,
) => {
  const chrome = await chromium.launch({ channel: "chrome", headless: false })
  const close = () => void chrome.close().catch(() => {})
  const timeout = setTimeout(close, 300_000)
  signal.addEventListener("abort", close, { once: true })
  let encoder: Page | undefined
  try {
    if (signal.aborted) return null
    const fresh = () =>
      chrome.newPage({
        viewport: { width: PAGE_WIDTH, height: 900 },
        colorScheme: input.theme,
        acceptDownloads: false,
        serviceWorkers: "block",
      })
    const page = await fresh()
    encoder = await browser.newPage()
    return await inspectPage(page, encoder, url, input.box, fresh)
  } finally {
    signal.removeEventListener("abort", close)
    clearTimeout(timeout)
    await Promise.allSettled([chrome.close(), encoder?.close()])
  }
}
