// Screenshots for `view` (SPEC §5): one headless system Chrome (playwright-core, channel "chrome"), launched on first use.
import { Context, Effect, Layer, Schema } from "effect"
import { type Browser, chromium, type Response } from "playwright-core"
import { normalizeDesignPath } from "../project/paths.ts"
import {
  type Box,
  type ElementAnchor,
  type Inspect,
  type LinkFacts,
  PAGE_HEIGHT_LIMIT,
  PAGE_WIDTH,
  type Theme,
} from "../shared/contract.ts"
import { type ElementStatus, elementStatus } from "../shared/elementSnapshot.ts"
import { motionClock } from "../shared/motionClock.ts"
import { designUrl } from "../shared/paths.ts"
import { tabContent } from "../shared/timeline.ts"
import { GIF_PREVIEW } from "./gif.ts"
import { type Inspection, inspectLive } from "./inspect.ts"
import { LINK_FACTS_SCRIPT } from "./linkFacts.ts"
import { ServerConfig } from "./ServerConfig.ts"

export class CaptureError extends Schema.TaggedError<CaptureError>()("CaptureError", {
  message: Schema.String,
}) {}

export const MAX_DROP_BYTES = 300_000_000
export const MAX_WIDTH = PAGE_WIDTH
export const MAX_HEIGHT = 6000

export interface Shot {
  /** Page URL to open (served by this Atelier server). */
  readonly url: string
  readonly width: number
  readonly height: number
  /** CSS selector to crop to (first match). */
  readonly selector?: string | undefined
  /** Full page (capped at MAX_HEIGHT) instead of the first viewport. */
  readonly full: boolean
  readonly atMs?: number | undefined
  readonly reduced?: boolean | undefined
  readonly specimen?: boolean
  readonly crop?: { region: Box; box: Box; tab: boolean } | undefined
  readonly times?: readonly number[]
  /** Show `url` as media in a blank page and screenshot just that element (references). */
  readonly media?: "img" | "gif" | "video" | undefined
}

// Regions are in recording CSS coordinates. Round outward only after
// accounting for any tab padding and the recording's page offset.
const videoCrop = (width: number, height: number, request: Shot["crop"]): Box => {
  const full = { x: 0, y: 0, width, height }
  if (!request) return full
  const { region, box, tab } = request
  const frame = tab ? tabContent(box, width, height) : full
  const sx = frame.width / box.width,
    sy = frame.height / box.height
  const left = region.x - box.x,
    top = region.y - box.y
  const x = Math.floor(frame.x + left * sx),
    y = Math.floor(frame.y + top * sy)
  return {
    x,
    y,
    width: Math.min(width, Math.ceil(frame.x + (left + region.width) * sx)) - x,
    height: Math.min(height, Math.ceil(frame.y + (top + region.height) * sy)) - y,
  }
}

const message = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "unknown error"

export const imageFormats = ["gif", "png", "jpg", "webp", "avif"] as const
type ImageFormat = (typeof imageFormats)[number]

/** Use the actual navigation response, including extensionless image URLs and redirects. */
export const originalImage = async (response: Response) => {
  const mime = response.headers()["content-type"]?.split(";")[0]?.trim().toLowerCase()
  const format = imageFormats.find((ext) => mime === `image/${ext === "jpg" ? "jpeg" : ext}`)
  if (!format) return
  if (Number(response.headers()["content-length"]) > MAX_DROP_BYTES)
    throw new Error("Image exceeds 300 MB")
  const bytes = await response.body()
  if (bytes.length > MAX_DROP_BYTES) throw new Error("Image exceeds 300 MB")
  return { format, bytes }
}

// A full-page screenshot still uses the original viewport for CSS rendering.
// Trigger lazy graphics once, then keep deferred sections painted offscreen.
const revealDeferredSections = `(async () => {
  if (!["text/html", "application/xhtml+xml"].includes(document.contentType)) return
  const auto = el => getComputedStyle(el).contentVisibility === "auto"
  const root = document.scrollingElement ?? document.documentElement
  // IntersectionObserver can drive lazy sections even with no content-visibility CSS.
  // Leave short, ordinary documents alone when scrolling could change the page.
  if (root.scrollHeight <= innerHeight * 3 && !document.querySelector('[loading="lazy"],[class*="lazy"],[data-src]') &&
      !Array.from(document.querySelectorAll("*")).some(auto)) return
  const origin = { left: scrollX, top: scrollY, behavior: "instant" }
  try {
    for (let top = 720; top < ${PAGE_HEIGHT_LIMIT}; top += 720) {
      const bottom = Math.min(${PAGE_HEIGHT_LIMIT}, root.scrollHeight) - innerHeight
      if (bottom <= 0) break
      scrollTo({ top: Math.min(top, bottom), behavior: "instant" })
      await new Promise(resolve => setTimeout(resolve, 220))
      if (top >= bottom && root.scrollHeight <= bottom + innerHeight) break
    }
  } finally {
    scrollTo(origin)
  }
  const deferred = Array.from(document.querySelectorAll("*")).filter(auto)
  for (const el of deferred) el.style.setProperty("content-visibility", "visible", "important")
})()`

export interface LinkShot {
  readonly clipped?: boolean | undefined
  readonly original?: { format: ImageFormat; bytes: Uint8Array } | undefined
  readonly png: Uint8Array
  readonly facts: LinkFacts
}

type PickStatus = ElementStatus | "unknown"

// Only parse local frame markup. No navigation, author scripts, stylesheets or
// external resources are needed for selector and snapshot comparisons.
async function checkElements(
  browser: Browser,
  port: number,
  anchors: readonly ElementAnchor[],
  signal: AbortSignal,
) {
  const results: PickStatus[] = anchors.map(() => "unknown")
  const groups = new Map<string, number[]>()
  for (const [i, a] of anchors.slice(0, 128).entries()) {
    if (
      a.path.length > 4096 ||
      !/^(boards|system)\/.+\.html$/i.test(a.path) ||
      normalizeDesignPath(a.path) !== a.path ||
      a.selector.length > 4096 ||
      !a.html ||
      a.html.length > 4096 ||
      (a.dataName?.length ?? 0) > 4096
    )
      continue
    const group = groups.get(a.path)
    if (group) group.push(i)
    else if (groups.size < 12) groups.set(a.path, [i])
  }
  if (!groups.size) return results
  const page = await browser.newPage({ javaScriptEnabled: false, offline: true })
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(5000)])
  const close = () => void page.close().catch(() => {})
  timeout.addEventListener("abort", close, { once: true })
  try {
    for (const [path, indices] of groups) {
      if (timeout.aborted) break
      const response = await fetch(`http://127.0.0.1:${port}${designUrl(path, 1)}`, {
        redirect: "error",
        signal: timeout,
      })
      if (response.status === 404) {
        for (const i of indices) results[i] = "missing"
      }
      if (!response.ok || Number(response.headers.get("content-length")) > 2_000_000) {
        await response.body?.cancel()
        continue
      }
      const html = await response.text()
      if (html.length > 2_000_000) continue
      const checks = indices.map((i) => anchors[i])
      const statuses = await page.evaluate<ElementStatus[]>(`(({html, checks}) => {
        const doc = new DOMParser().parseFromString(html, "text/html")
        const check = ${elementStatus.toString()}
        return checks.map(anchor => check(anchor, doc))
      })(${JSON.stringify({ html, checks })})`)
      indices.forEach((i, j) => {
        results[i] = statuses[j] ?? "unknown"
      })
    }
  } catch (e) {
    if (!browser.isConnected()) throw e
    // A slow or unreadable frame must never prevent an assignment.
  } finally {
    timeout.removeEventListener("abort", close)
    await page.close().catch(() => {})
  }
  return results
}

export class Capture extends Context.Service<
  Capture,
  {
    readonly elementStatuses: (
      anchors: readonly ElementAnchor[],
    ) => Effect.Effect<readonly PickStatus[], never, ServerConfig>
    readonly inspect: (
      url: string,
      input: Inspect,
    ) => Effect.Effect<Inspection | null, CaptureError>
    readonly crop: (png: Uint8Array, box: Box) => Effect.Effect<Uint8Array, CaptureError>
    readonly screenshot: (shot: Shot) => Effect.Effect<Uint8Array, CaptureError>
    /** A web page for a link reference: https only, JS on, a fresh isolated context, full page (max 1440×16000) + measured facts. */
    readonly link: (url: string, theme: Theme) => Effect.Effect<LinkShot, CaptureError>
  }
>()("atelier/server/Capture") {
  static readonly layer = Layer.effect(
    Capture,
    Effect.gen(function* () {
      let browser: Promise<Browser> | undefined
      let closed = false
      const getBrowser = () => {
        if (closed) throw new Error("Capture service closed")
        if (browser) return browser
        const forget = () => {
          if (browser === launching) browser = undefined
        }
        const launching = chromium.launch({ channel: "chrome", headless: true }).then(
          (b) => {
            b.once("disconnected", forget)
            return b
          },
          (error: unknown) => {
            forget()
            throw error
          },
        )
        browser = launching
        return launching
      }
      // Only replay local, repeatable work. Never restart a live inspection or
      // repeat an external visit. Concurrent callers share the replacement.
      const withBrowser =
        <A>(run: (b: Browser, signal: AbortSignal) => Promise<A>) =>
        async (signal: AbortSignal) => {
          const open = getBrowser()
          const b = await open
          try {
            return await run(b, signal)
          } catch (error) {
            if (closed || signal.aborted || b.isConnected()) throw error
            if (browser === open) browser = undefined
            return run(await getBrowser(), signal)
          }
        }
      yield* Effect.addFinalizer(() => {
        closed = true
        const open = browser
        return open
          ? Effect.promise(() => open.then((b) => b.close()).catch(() => undefined))
          : Effect.void
      })

      const elementStatuses = Effect.fn("Capture.elementStatuses")(function* (
        anchors: readonly ElementAnchor[],
      ) {
        if (!anchors.length) return []
        const { port } = yield* ServerConfig
        return yield* Effect.tryPromise(
          withBrowser((b, signal) => checkElements(b, port, anchors, signal)),
        ).pipe(Effect.orElseSucceed(() => anchors.map(() => "unknown" as const)))
      })

      const screenshot = (shot: Shot) =>
        Effect.tryPromise({
          try: withBrowser(async (b) => {
            const width = Math.min(Math.max(shot.width, 200), MAX_WIDTH)
            const context = await b.newContext({
              viewport: { width, height: Math.max(shot.height, 200) },
              javaScriptEnabled: shot.media === "video",
              ...(shot.reduced === undefined && shot.atMs === undefined
                ? {}
                : { reducedMotion: shot.reduced ? "reduce" : "no-preference" }),
            })
            try {
              const page = await context.newPage()
              if (shot.media === "gif") {
                const response = await page.goto(shot.url, { waitUntil: "load", timeout: 20_000 })
                if (!response?.ok()) throw new Error("Cannot open local GIF")
                return Buffer.from(await page.evaluate<string>(GIF_PREVIEW), "base64")
              }
              if (shot.media === "video") {
                // A local, same-origin document lets Chrome sample decoded frames without sending the file over CDP.
                const viewer = new URL("/_atelier/video-preview", shot.url).href
                await page.route(viewer, (r) =>
                  r.fulfill({
                    contentType: "text/html",
                    body: `<video muted preload="auto" src="${shot.url}"></video>`,
                  }),
                )
                await page.goto(viewer, { waitUntil: "load", timeout: 20000 })
                const raster = await page.waitForFunction<[number, number]>(
                  `(() => {
                    const v = document.querySelector("video")
                    return v.readyState >= 2 && [v.videoWidth, v.videoHeight]
                  })()`,
                  undefined,
                  { timeout: 10000, polling: 50 },
                )
                const [videoWidth, videoHeight] = await raster.jsonValue()
                const crop = videoCrop(videoWidth, videoHeight, shot.crop)
                const data = await page.evaluate<string>(`(async()=>{
                  const video=document.querySelector('video')
                  video.pause()
                  const seek=(time,probe=false)=>new Promise((resolve,reject)=>{
                    const fail=()=>reject(Error("Could not seek to the requested video frame."))
                    const timer=setTimeout(fail,10000)
                    video.onerror=fail
                    video.onseeked=()=>{
                      clearTimeout(timer)
                      const expected=Number.isFinite(video.duration)?Math.min(time,video.duration):time
                      if(video.readyState<2 || (!probe && Math.abs(video.currentTime-expected)>.01)) fail()
                      else resolve()
                    }
                    video.currentTime=time
                  })
                  const times=${JSON.stringify(shot.times ?? [])}
                  // The recorder clock can outlive the encoded frames. Discover EOF
                  // before seeking past buffered data, then verify the clamped seek.
                  let end=video.duration
                  const buffered=video.buffered
                  if(!Number.isFinite(end) && (!times.length || !buffered.length ||
                    Math.max(...times)/1000 >= buffered.end(buffered.length-1))){
                    await seek(1e8,true)
                    end=Number.isFinite(video.duration)?video.duration:video.currentTime
                    if(!(end>0 && end<1e8)) throw Error("Could not locate the end of the video.")
                  }
                  const count=times.length || 4
                  const crop=${JSON.stringify(crop)}
                  const scale=count===1?Math.min(1,${MAX_WIDTH}/crop.width,${MAX_HEIGHT}/crop.height):Math.min(1,720/crop.width,720/crop.height)
                  const w=Math.max(1,Math.round(crop.width*scale)),h=Math.max(1,Math.round(crop.height*scale))
                  const canvas=document.createElement('canvas')
                  canvas.width=w*Math.min(count,2)
                  canvas.height=h*Math.min(count,2)
                  for(let i=0;i<count;i++){
                    const time=times.length?times[i]/1000:i*end/count
                    await seek(Math.min(time,Math.max(0,end-.001)))
                    canvas.getContext("2d").drawImage(video,crop.x,crop.y,crop.width,crop.height,(i%2)*w,Math.floor(i/2)*h,w,h)
                  }
                  return canvas.toDataURL().split(",")[1]
                })()`)
                return Buffer.from(data, "base64")
              }
              if (shot.media) {
                const tag = `<img src="${shot.url}" style="display:block;max-width:${MAX_WIDTH}px;max-height:${MAX_HEIGHT}px">`
                await page.setContent(`<body style="margin:0;background:#fff">${tag}</body>`, {
                  waitUntil: "load",
                  timeout: 20_000,
                })
                return new Uint8Array(
                  await page.locator(shot.media).screenshot({ timeout: 10_000 }),
                )
              }
              const response = await page.goto(shot.url, { waitUntil: "load", timeout: 20_000 })
              if (!response?.ok())
                throw new Error(
                  `HTTP ${response?.status() ?? "error"} loading the design. Call overview to check the path.`,
                )
              await page.evaluate("document.fonts.ready.then(() => true)").catch(() => undefined)
              if (shot.atMs !== undefined || shot.reduced !== undefined) {
                const duration = await page.evaluate<number | undefined>(`(() => {
                  const clock = (${motionClock.toString()})(document, ${!!shot.specimen}, ${!!shot.reduced})
                  clock?.seek(${shot.atMs ?? 0})
                  return clock?.duration
                })()`)
                if (duration === undefined)
                  throw Error('Name the specimen motion section data-name="motion".')
                if (!duration && !shot.reduced)
                  throw Error("No CSS keyframes found. Use paused animations with fill mode both.")
              }
              if (shot.selector) {
                const target = page.locator(shot.selector).first()
                if ((await target.count()) === 0) throw new Error(`NO_MATCH`)
                return new Uint8Array(await target.screenshot({ timeout: 10_000 }))
              }
              if (!shot.full) return new Uint8Array(await page.screenshot())
              const height = (await page.evaluate(
                "document.documentElement.scrollHeight",
              )) as number
              return new Uint8Array(
                await page.screenshot({
                  fullPage: true,
                  clip: { x: 0, y: 0, width, height: Math.min(height, MAX_HEIGHT) },
                }),
              )
            } finally {
              await context.close()
            }
          }),
          catch: (e) =>
            new CaptureError({
              message:
                message(e) === "NO_MATCH"
                  ? `No element matches the selector ${shot.selector}. Check the data-name (e.g. [data-name=hero]) or omit selector to see the whole page.`
                  : message(e).includes("Executable doesn't exist") || message(e).includes("chrome")
                    ? `Couldn't start Google Chrome for screenshots (${message(e)}). Atelier needs Google Chrome installed in /Applications.`
                    : `Screenshot failed: ${message(e)}`,
            }),
        })

      const link = (url: string, theme: Theme) =>
        Effect.tryPromise({
          try: async (signal) => {
            if (new URL(url).protocol !== "https:") throw new Error("only https links are captured")
            const context = await withBrowser((b) =>
              b.newContext({
                viewport: { width: MAX_WIDTH, height: 900 },
                colorScheme: theme,
                javaScriptEnabled: true,
              }),
            )(signal)
            try {
              const page = await context.newPage()
              const response = await page.goto(url, { waitUntil: "load", timeout: 30_000 })
              if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? "error"}`)
              const original = await originalImage(response)
              await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined)
              if (!original) await page.evaluate(revealDeferredSections)
              await page.evaluate("document.fonts.ready.then(() => true)").catch(() => undefined)
              await page.waitForTimeout(500)
              const facts = (await page.evaluate(LINK_FACTS_SCRIPT)) as LinkFacts
              const height = (await page.evaluate(
                "document.documentElement.scrollHeight",
              )) as number
              const limit = original ? MAX_HEIGHT : PAGE_HEIGHT_LIMIT
              const png = await page.screenshot({
                fullPage: true,
                clip: {
                  x: 0,
                  y: 0,
                  width: MAX_WIDTH,
                  height: Math.max(200, Math.min(height, limit)),
                },
              })
              return {
                png: new Uint8Array(png),
                facts,
                original,
                clipped: !original && height > limit,
              }
            } finally {
              await context.close()
            }
          },
          catch: (e) => new CaptureError({ message: `Couldn't capture ${url}: ${message(e)}` }),
        })

      const inspect = (url: string, input: Inspect) =>
        Effect.tryPromise({
          try: async (signal) => inspectLive(await getBrowser(), url, input, signal),
          catch: (e) => new CaptureError({ message: `Live inspection ended. ${message(e)}` }),
        })
      const crop = (png: Uint8Array, box: Box) =>
        Effect.tryPromise({
          try: withBrowser(async (b) => {
            const page = await b.newPage()
            try {
              const data = await page.evaluate<string>(`(async()=>{
              const img=new Image()
              img.src="data:image/png;base64,${Buffer.from(png).toString("base64")}"
              await img.decode()
              const {x,y,width,height}=${JSON.stringify(box)}
              const canvas=document.createElement("canvas")
              canvas.width=width
              canvas.height=height
              canvas.getContext("2d").drawImage(img,-x,-y)
              return canvas.toDataURL().split(",")[1]
            })()`)
              return Buffer.from(data, "base64")
            } finally {
              await page.close()
            }
          }),
          catch: () => new CaptureError({ message: "Unable to crop this website screenshot." }),
        })
      return Capture.of({ screenshot, link, inspect, crop, elementStatuses })
    }),
  )
}
