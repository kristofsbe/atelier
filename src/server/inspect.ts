import { randomBytes } from "node:crypto"
import { Schema } from "effect"
import { type Browser, chromium, type Page } from "playwright-core"
import {
  type Box,
  type Detail,
  type Inspect,
  PAGE_WIDTH,
  Region,
  StyleSample,
  Trace,
} from "../shared/contract.ts"
import { sampleActivity } from "./activity.ts"
import { recordingControls } from "./controls.ts"
import { graphicsProbe } from "./graphics.ts"
import { clock, Journey } from "./journey.ts"
import { record, still } from "./motion.ts"
import { pagePath, protectNavigation, publicSite } from "./navigation.ts"
import { GUARDS, PICKER, TRACKER } from "./picker.ts"
import { sampleStyle } from "./samples.ts"
import { collectSource, SOURCE, type SourceHistory } from "./source.ts"
import { VISUALS } from "./visuals.ts"

const Pick = Schema.NullOr(
  Schema.Struct({
    action: Schema.Literals(["still", "area", "view", "start", "style", "pixel"]),
    box: Region,
    viewport: Region,
    element: Schema.optional(Schema.String),
    sample: Schema.optional(StyleSample),
    selector: Schema.optional(Schema.String),
  }),
)
export interface Inspection<Source = SourceHistory> {
  detail: Detail
  png: Buffer
  clip?: { video: Buffer; sheet: Buffer; trace: Trace; source: Source }
}

export const inspectPage = async (
  page: Page,
  encoder: Page,
  url: string,
  initial?: Box,
  restart?: () => Promise<Page>,
  firstVisit?: {
    graphics?: boolean | undefined
    selector?: string | undefined
    element?: string | undefined
    pagePath?: string | undefined
  },
  onStart?: () => void,
): Promise<Inspection | null> => {
  const saved = new URL(url)
  if (!publicSite(saved)) throw Error("Choose a saved public HTTPS website without credentials.")
  const cdp = await page.context().newCDPSession(page)
  const worldName = "AtelierPicker"
  await cdp.send("Page.enable")
  await cdp.send("Runtime.enable")
  const frame = (await cdp.send("Page.getFrameTree")).frameTree.frame.id
  let world: number | undefined
  cdp.on("Runtime.executionContextCreated", ({ context }) => {
    if (context.name === worldName && context.auxData?.frameId === frame) world = context.id
  })
  cdp.on("Runtime.executionContextDestroyed", ({ executionContextId }) => {
    if (world === executionContextId) world = undefined
  })
  const run = async (expression: string) => {
    if (world === undefined) throw new Error("Cannot start the isolated picker.")
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression,
      contextId: world,
      returnByValue: true,
      awaitPromise: true,
    })
    if (exceptionDetails) throw new Error("The inspector was interrupted. Try again.")
    return result.value
  }
  // Install guards before author scripts. The extra recording script can be
  // replaced between documents without ever granting the site a host binding.
  const install = (source: string) =>
    cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      worldName,
      source: `if(window===window.top){${source}\n}`,
    })
  await install(`${GUARDS}${SOURCE}${VISUALS}${TRACKER}\nwindow.picker=${PICKER}`)
  const { allow, failure } = await protectNavigation(page, cdp, saved)
  const depart = async (value: string, onCommit?: () => void) => {
    allow(value, onCommit)
    const changed = page
      .waitForEvent("framenavigated", { predicate: (f) => f === page.mainFrame(), timeout: 1500 })
      .catch(() => {})
    await run(`window.depart(${JSON.stringify(value)})`).catch(() => {})
    await changed
  }
  const navigate = async () => {
    const response = await page
      .goto(url, {
        waitUntil: firstVisit ? "commit" : "domcontentloaded",
        timeout: 25000,
      })
      .catch(() => null)
    if (!response?.ok() || new URL(page.url()).origin !== saved.origin)
      throw Error(
        failure() ?? "Chrome could not open this page. Check the HTTPS address and try again.",
      )
  }
  const choose = async () => {
    await navigate()
    let selection = initial
    while (!page.isClosed()) {
      try {
        const state = await run(`(()=>{
          if(!window.picking && document.documentElement && document.readyState!=='loading'){
            window.picking=true;
            window.picker(${JSON.stringify(selection ?? null)}).then(value=>{window.choice=value})
          }
          return {choice:window.choice,link:window.pendingLink}
        })()`)
        if (state.choice !== undefined) return Schema.decodeUnknownSync(Pick)(state.choice)
        if (state.link) {
          selection = undefined
          await depart(state.link)
        }
        await page.waitForTimeout(35)
      } catch (error) {
        if (page.isClosed()) return null
        // A real link replaces the picker promise with a new isolated world.
        if (!/context|destroyed|navigated|isolated picker/i.test(String(error))) throw error
        selection = undefined
        await page.waitForTimeout(30)
      }
    }
    return null
  }
  const full = { x: 0, y: 0, ...(page.viewportSize() ?? { width: PAGE_WIDTH, height: 900 }) }
  const picked = firstVisit
    ? { ...firstVisit, box: full, viewport: full, action: "view" as const }
    : await choose()
  if (!picked) return null
  const { viewport, box, action, element } = picked
  const startUrl = firstVisit ? url : page.url()
  const subpage = firstVisit?.pagePath ?? (startUrl === url ? undefined : pagePath(startUrl))
  if (
    new URL(startUrl).origin !== saved.origin ||
    box.x < viewport.x ||
    box.y < viewport.y ||
    box.x + box.width > viewport.x + viewport.width ||
    box.y + box.height > viewport.y + viewport.height
  )
    throw Error("Select an area within the visible page.")
  const detail: Detail = {
    id: randomBytes(16).toString("hex"),
    source: "still",
    box,
    element,
    pagePath: subpage,
  }
  if (action === "still") return { detail, png: await still(cdp, encoder, box) }
  if (action === "style" || action === "pixel") {
    const { png, sample } = await sampleStyle(cdp, encoder, box, world, picked.sample)
    return { detail: { ...detail, sample }, png }
  }
  onStart?.()
  if (action === "start") {
    if (!restart) throw Error("Cannot start a fresh session.")
    const selected = box.width !== viewport.width || box.height !== viewport.height || !!element
    const png = selected ? await still(cdp, encoder, box) : null
    const next = await restart()
    await page.close()
    const result = await inspectPage(next, encoder, startUrl, undefined, undefined, {
      ...picked,
      pagePath: subpage,
    })
    return result && png ? { ...result, png, detail: { ...result.detail, box } } : result
  }

  const area = action === "view" ? viewport : box
  const trip = new Journey(viewport, area)
  const graphics = firstVisit?.graphics ? graphicsProbe() : undefined
  if (graphics) {
    // This is the sole script in the page world. Keep all recording state,
    // input guards and project communication in the isolated world.
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: graphics.main })
  }
  if (!firstVisit) trip.start(clock() - (await run("window.elapsed()")), startUrl)
  const controls = await recordingControls(page)
  try {
    const [endActivity, finishSource] = await Promise.all([
      sampleActivity(cdp, clock),
      collectSource(
        cdp,
        encoder,
        !!firstVisit,
        trip.now,
        () => trip.document,
        () => trip.paused,
      ),
    ])
    const snapshot = async (leaving: boolean) => {
      const raw = await run(`(()=>{
        if(!window.recording)return null
        ${graphics ? "window.flushGraphics()" : ""}
        if(!${leaving}){window.stopped=true;window.updateTitle(0)}
        return {${graphics ? "graphics:window.graphics," : ""}documentMs:window.documentMs,pickedNode:window.pickedNode,samples:window.samples,
          pointer:window.pointer,tracks:window.tracks,limited:window.limited,events:window.sourceEvents,
          partial:window.sourceLimited||window.rulesLimited||window.sourceThinned}
      })()`).catch(() => null)
      return () => {
        graphics?.append(raw?.graphics)
        if (raw) trip.append(raw, leaving)
        else trip.limited = trip.partial = true
      }
    }
    let script: string | undefined
    const arm = async (doc = trip.document) => {
      if (script) await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script })
      const selector = doc === 1 ? firstVisit?.selector : ""
      const result = await install(`
        window.docIndex=${doc}
        window.baseX=${viewport.x}
        window.baseY=${viewport.y}
        window.paused=${trip.paused}
        window.begin(${JSON.stringify(area)},${trip.epoch})
        window.track(null,${JSON.stringify(selector ?? "")});
        ${graphics?.isolated ?? ""}
      `)
      script = result.identifier
    }
    let finished = false
    const follow = async (link: string) => {
      const [append] = await Promise.all([
        snapshot(true),
        endActivity.checkpoint(),
        arm(trip.document + 1),
      ])
      await depart(link, () => {
        append()
        trip.advance()
      })
    }
    cdp.on("Page.navigatedWithinDocument", (e) => {
      if (e.frameId === frame && !finished) trip.mark("route", e.url)
    })
    cdp.on("Page.frameNavigated", ({ frame: f }) => {
      if (f.id === frame && trip.document > 1 && !finished && !trip.paused) {
        const now = trip.now()
        trip.mark("document", f.url, now)
        trip.position(now, 0, 0)
      }
    })
    let navigationMs: number | undefined
    const start = async () => {
      trip.start(clock(), url)
      await arm()
      navigationMs = trip.now()
      await navigate()
    }
    let activity: ReturnType<typeof endActivity> | undefined
    let blocked = false
    const { ms, png, video, sheet, frames, endedBy } = await record(
      cdp,
      encoder,
      area,
      box,
      viewport,
      full,
      firstVisit ? start : undefined,
      async (bytes, ready) => {
        if (page.isClosed()) throw Error("The recording window closed.")
        if (!ready) return { ms: trip.now(), stopped: false, paused: false }
        const buttons = await controls.read(trip.now(), bytes, blocked)
        blocked = false
        let stopped = buttons.stopped
        if (world !== undefined) {
          const state = await run(`(()=>{
            if(!window.recording || (window.docIndex||1)!==${trip.document})return null
            window.updateTitle(${bytes})
            const blocked=window.blockedLink
            window.blockedLink=false
            return {stopped:window.stopped,blocked,x:scrollX,y:scrollY,link:window.pendingLink}
          })()`).catch(() => null)
          if (state) {
            stopped ||= state.stopped
            blocked = state.blocked
            if (!stopped && buttons.paused !== trip.paused) {
              if (buttons.paused) {
                trip.pause()
                await Promise.all([
                  encoder.evaluate("window.pauseVideo(true)"),
                  run(
                    graphics ? "window.flushGraphics(1);window.paused=true" : "window.paused=true",
                  ),
                  endActivity.pause(),
                ])
              } else {
                await endActivity.resume()
                trip.resume(page.url())
                await Promise.all([
                  encoder.evaluate("window.pauseVideo(false)"),
                  run(
                    `window.began=${trip.epoch}-performance.timeOrigin;${graphics ? "window.flushGraphics(2);" : ""}window.paused=false;window.resumeSource()`,
                  ),
                ])
                finishSource.resume()
              }
            }
            if (!trip.paused) trip.position(trip.now(), state.x, state.y)
            if (state.link && !stopped) await follow(state.link)
          }
        }
        return { ms: trip.now(), paused: trip.paused, stopped }
      },
      async (duration, offset) => {
        finished = true
        activity = endActivity(trip.epoch, duration, offset, trip.map)
        const append = await snapshot(false)
        append()
      },
    )
    const history = await finishSource(
      trip.events,
      trip.partial,
      ms + (frames[0] ?? 0),
      frames[0] ?? 0,
    )
    const trace = Schema.decodeUnknownSync(Trace)({
      graphics: graphics?.finish(),
      activity: await activity,
      navigationMs,
      documentMs: trip.documentMs,
      pickedNode: trip.pickedNode,
      samples: trip.samples,
      tracks: trip.tracks,
      pointer: trip.pointer,
      limited: trip.limited,
      pages: trip.pages,
      scroll: trip.scroll,
      frames,
    })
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
  } finally {
    await controls.close()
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
      input.recordLoad ? { graphics: input.graphics } : undefined,
      () => clearTimeout(timeout),
    )
  } finally {
    signal.removeEventListener("abort", close)
    clearTimeout(timeout)
    await Promise.allSettled([chrome.close(), encoder?.close()])
  }
}
