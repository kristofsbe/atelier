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
import { sampleActivity } from "./activity.ts"
import { record, still } from "./motion.ts"
import { GUARDS, PICKER, TRACKER } from "./picker.ts"
import { collectSource, SOURCE, type SourceHistory } from "./source.ts"
import { VISUALS } from "./visuals.ts"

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
  clip?: { video: Buffer; sheet: Buffer; trace: Trace; source: SourceHistory }
}

export const inspectPage = async (
  page: Page,
  encoder: Page,
  url: string,
  initial?: Box,
  restart?: () => Promise<Page>,
  firstVisit?: { selector?: string | undefined; element?: string | undefined },
  onStart?: () => void,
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
    return route.fallback()
  })
  await context.routeWebSocket("**/*", (socket) => socket.close())
  // Install guards before site scripts can register click handlers. No page-to-host binding.
  const worldName = "AtelierPicker"
  await cdp.send("Page.enable")
  await cdp.send("Runtime.enable")
  const documentReady = Promise.withResolvers<void>()
  const worlds = new Map<string, number>()
  cdp.on("Runtime.executionContextCreated", ({ context }) => {
    if (context.name === worldName) {
      worlds.set(String(context.auxData?.frameId), context.id)
      documentReady.resolve()
    }
  })
  // Check document response headers before following redirects without buffering the body.
  await cdp.send("Fetch.enable", {
    patterns: [{ resourceType: "Document", requestStage: "Response" }],
  })
  cdp.on("Fetch.requestPaused", (evt) => {
    const status = evt.responseStatusCode ?? 0
    const params = { requestId: evt.requestId }
    const result =
      exact(evt.request.url) && status >= 200 && status < 300
        ? cdp.send("Fetch.continueRequest", params)
        : cdp.send("Fetch.failRequest", { ...params, errorReason: "BlockedByClient" })
    void result.catch(() => {})
  })
  const { frameTree } = await cdp.send("Page.getFrameTree")
  const matches = () => exact(page.url())
  const clock = () => performance.timeOrigin + performance.now()
  let epoch = 0,
    navigationMs: number | undefined
  const source = () =>
    collectSource(cdp, encoder, !!firstVisit, () =>
      epoch ? Math.max(0, Math.round(clock() - epoch)) : 0,
    )
  let finishSource = firstVisit ? await source() : undefined
  let failure: unknown
  let navigation: Promise<void> | undefined
  const navigate = async () => {
    epoch = clock()
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      worldName,
      source:
        "if (window === window.top) {" +
        GUARDS +
        SOURCE +
        VISUALS +
        TRACKER +
        (firstVisit
          ? `window.begin(undefined,${epoch});window.track(null,${JSON.stringify(firstVisit.selector ?? "")})`
          : "") +
        "}",
    })
    navigationMs = Math.round(clock() - epoch)
    navigation = page
      .goto(url, { waitUntil: firstVisit ? "commit" : "domcontentloaded", timeout: 25000 })
      .then((response) => {
        if (!response?.ok() || !matches())
          throw new Error("Cannot inspect this saved page. Check its address and redirects.")
      })
      .catch((error) => {
        failure = error
      })
    if (firstVisit) await Promise.race([documentReady.promise, navigation])
    if (!firstVisit) {
      await navigation
      if (failure) throw failure
    }
  }
  if (!firstVisit) await navigate()
  const run = async (expression: string) => {
    const contextId = worlds.get(frameTree.frame.id)
    if (!contextId) throw new Error("Cannot start the isolated picker.")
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
  const checkBounds = (b: Box) => {
    if (
      (!firstVisit && !matches()) ||
      b.x < viewport.x ||
      b.y < viewport.y ||
      b.x + b.width > viewport.x + viewport.width ||
      b.y + b.height > viewport.y + viewport.height
    )
      throw new Error("Select an area within the visible page.")
  }
  const detail: Detail = { id: randomBytes(16).toString("hex"), source: "still", box, element }
  checkBounds(box)
  if (action !== "still") onStart?.()
  if (action === "start") {
    if (!restart) throw new Error("Cannot start a fresh session.")
    // Keep the locked pixels even if that element is absent on the very first frame.
    const selected = box.width !== viewport.width || box.height !== viewport.height || !!element
    const png = selected ? await still(cdp, encoder, box) : null
    const next = await restart()
    await page.close()
    const result = await inspectPage(next, encoder, url, undefined, undefined, picked)
    return result && png ? { ...result, png, detail: { ...result.detail, box } } : result
  }
  if (action === "still") return { detail, png: await still(cdp, encoder, box) }
  const endActivity = await sampleActivity(cdp, clock)
  let activity: ReturnType<typeof endActivity> | undefined
  if (!finishSource) {
    epoch = clock() - (await run("window.elapsed()"))
    finishSource = await source()
  }
  const area = action === "view" ? viewport : box
  const { ms, png, video, sheet, frames, endedBy } = await record(
    cdp,
    encoder,
    area,
    box,
    firstVisit ? navigate : undefined,
    async (bytes) => {
      if (failure) throw failure
      if (firstVisit && (!worlds.has(frameTree.frame.id) || !matches())) {
        if (clock() - epoch > 26000) throw new Error("Cannot start the isolated page recorder.")
        return { ms: Math.round(clock() - epoch), stopped: false }
      }
      const state = await run(
        `window.updateTitle(${bytes});({ms:window.elapsed(),stopped:window.stopped,x:scrollX,y:scrollY})`,
      )
      if (!matches() || state.y !== viewport.y || state.x !== viewport.x)
        throw new Error("The selected page moved during recording.")
      return state
    },
    (duration, offset) => {
      activity = endActivity(epoch, duration, offset)
      return run("window.stopped=true;window.updateTitle(0)")
    },
  )
  await navigation
  if (failure) throw failure
  if (!matches()) throw new Error("The selected page moved during recording.")
  const trace = Schema.decodeUnknownSync(Trace)({
    activity: await activity,
    navigationMs: firstVisit ? navigationMs : undefined,
    ...(await run(
      "({documentMs:window.documentMs,pickedNode:window.pickedNode,samples:window.samples,pointer:window.pointer,tracks:window.tracks,limited:window.limited})",
    )),
    frames,
  })
  const raw = await run(
    "({events:window.sourceEvents,limited:window.sourceLimited||window.rulesLimited||window.sourceThinned})",
  )
  const history = await finishSource(raw.events, !!raw.limited, ms, frames[0] ?? 0)
  return {
    detail: {
      ...detail,
      motion: {
        box: area,
        ms,
        fromStart: !!firstVisit,
        endedBy,
        history: history.limited ? "partial" : "saved",
      },
    },
    png,
    clip: { video, sheet, trace, source: history },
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
    return await inspectPage(
      page,
      encoder,
      url,
      input.box,
      fresh,
      input.recordLoad ? {} : undefined,
      () => clearTimeout(timeout),
    )
  } finally {
    signal.removeEventListener("abort", close)
    clearTimeout(timeout)
    await Promise.allSettled([chrome.close(), encoder?.close()])
  }
}
