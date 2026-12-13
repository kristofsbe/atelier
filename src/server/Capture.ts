// Screenshots for `view` (SPEC §5): one headless system Chrome (playwright-core, channel "chrome"), launched on first use.
import { Context, Effect, Layer, Schema } from "effect"
import { type Browser, chromium, type Response } from "playwright-core"
import type { LinkFacts, Theme } from "../shared/contract.ts"
import { GIF_PREVIEW } from "./gif.ts"
import { LINK_FACTS_SCRIPT } from "./linkFacts.ts"

export class CaptureError extends Schema.TaggedError<CaptureError>()("CaptureError", {
  message: Schema.String,
}) {}

export const MAX_DROP_BYTES = 300_000_000
export const MAX_WIDTH = 1440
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
  /** Show `url` as media in a blank page and screenshot just that element (references). */
  readonly media?: "img" | "gif" | "video" | undefined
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

export interface LinkShot {
  readonly original?: { format: ImageFormat; bytes: Uint8Array } | undefined
  readonly png: Uint8Array
  readonly facts: LinkFacts
}

export class Capture extends Context.Service<
  Capture,
  {
    readonly screenshot: (shot: Shot) => Effect.Effect<Uint8Array, CaptureError>
    /** A web page for a link reference: https only, JS on, a fresh isolated context, full page (max 1440×6000) + measured facts. */
    readonly link: (url: string, theme: Theme) => Effect.Effect<LinkShot, CaptureError>
  }
>()("atelier/server/Capture") {
  static readonly layer = Layer.effect(
    Capture,
    Effect.gen(function* () {
      let browser: Promise<Browser> | undefined
      const getBrowser = () => {
        browser ??= chromium.launch({ channel: "chrome", headless: true }).catch((e: unknown) => {
          browser = undefined
          throw e
        })
        return browser
      }
      yield* Effect.addFinalizer(() => {
        const open = browser
        return open
          ? Effect.promise(() => open.then((b) => b.close()).catch(() => undefined))
          : Effect.void
      })

      const screenshot = (shot: Shot) =>
        Effect.tryPromise({
          try: async () => {
            const b = await getBrowser()
            const width = Math.min(Math.max(shot.width, 200), MAX_WIDTH)
            const context = await b.newContext({
              viewport: { width, height: Math.max(shot.height, 200) },
              javaScriptEnabled: false,
            })
            try {
              const page = await context.newPage()
              if (shot.media === "gif") {
                const response = await page.goto(shot.url, { waitUntil: "load", timeout: 20_000 })
                if (!response?.ok()) throw new Error("Cannot open local GIF")
                return Buffer.from(await page.evaluate<string>(GIF_PREVIEW), "base64")
              }
              if (shot.media) {
                const tag =
                  shot.media === "img"
                    ? `<img src="${shot.url}" style="display:block;max-width:${MAX_WIDTH}px;max-height:${MAX_HEIGHT}px">`
                    : `<video src="${shot.url}" muted preload="auto" style="display:block;max-width:${MAX_WIDTH}px"></video>`
                await page.setContent(`<body style="margin:0;background:#fff">${tag}</body>`, {
                  waitUntil: "load",
                  timeout: 20_000,
                })
                if (shot.media === "video") {
                  await page.waitForFunction(
                    "document.querySelector('video').readyState >= 2",
                    undefined,
                    { timeout: 10_000 },
                  )
                }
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
          },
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
          try: async () => {
            if (new URL(url).protocol !== "https:") throw new Error("only https links are captured")
            const b = await getBrowser()
            const context = await b.newContext({
              viewport: { width: MAX_WIDTH, height: 900 },
              colorScheme: theme,
              javaScriptEnabled: true,
            })
            try {
              const page = await context.newPage()
              const response = await page.goto(url, { waitUntil: "load", timeout: 30_000 })
              if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? "error"}`)
              const original = await originalImage(response)
              await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined)
              await page.evaluate("document.fonts.ready.then(() => true)").catch(() => undefined)
              await page.waitForTimeout(500)
              const facts = (await page.evaluate(LINK_FACTS_SCRIPT)) as LinkFacts
              const height = (await page.evaluate(
                "document.documentElement.scrollHeight",
              )) as number
              const png = await page.screenshot({
                fullPage: true,
                clip: {
                  x: 0,
                  y: 0,
                  width: MAX_WIDTH,
                  height: Math.max(200, Math.min(height, MAX_HEIGHT)),
                },
              })
              return { png: new Uint8Array(png), facts, original }
            } finally {
              await context.close()
            }
          },
          catch: (e) => new CaptureError({ message: `Couldn't capture ${url}: ${message(e)}` }),
        })

      return Capture.of({ screenshot, link })
    }),
  )
}
