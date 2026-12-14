// A live, script-less iframe that grows to fit its page and reloads through a hidden buffer.
// Used for frames (board and system pages) and for rendered documents (DESIGN.md, notes).
// Plain TS, outside React state.
import { type FrameHooks, forwardFrame } from "./input.ts"
import { syncStylesheet } from "./stylesheet.ts"

export interface LoadSpec {
  readonly src: string
  readonly width: number
  /** Viewport height the page is laid out at before it grows to fit. */
  readonly height: number
}

export interface Measured {
  readonly height: number
  readonly usesVh: boolean
}

export interface Loaded extends Measured {
  /** The first version shown (not a swap). */
  readonly first: boolean
  /** ms from load() to shown, including fonts. */
  readonly ms: number
  /** ms from `since` (the project event) to shown. */
  readonly sinceMs: number
}

export interface LiveFrameOptions {
  readonly container: HTMLElement
  /** Check once whether the page grows after it's shown at full height ("uses vh?"). */
  readonly checkVh: boolean
  readonly maxHeight?: number
  readonly hooks: FrameHooks
  readonly onMeasured?: (m: Measured) => void
  /** A new version was swapped in (not called for the first load). */
  readonly onSwapped?: () => void
  /** A version was shown and measured (first load or swap). */
  readonly onLoaded?: (info: Loaded) => void
  /** The stylesheet was swapped in place: elements may have moved. */
  readonly onRestyled?: () => void
  readonly onError?: (message: string) => void
}

let stylesVersion = 0
const live = new Set<LiveFrame>()

/**
 * Sets the current stylesheet version and swaps the link in every open frame that's behind.
 * Resolves with the number of frames that swapped.
 */
export const setStylesVersion = async (version: number) => {
  if (version === stylesVersion) return 0
  stylesVersion = version
  const changed = await Promise.all([...live].map((frame) => frame.restyle()))
  return changed.filter(Boolean).length
}

/** Resolves when every current frame has shown its first version. */
export const allShown = () => Promise.all([...live].map((f) => f.shown))

/** The HTTP status of a frame's document, from resource timing (Chrome reports iframes there). */
const statusOf = (src: string) => {
  const url = new URL(src, location.href).href
  const entry = performance.getEntriesByName(url).at(-1) as
    | (PerformanceEntry & { responseStatus?: number })
    | undefined
  if (performance.getEntriesByType("resource").length > 200) performance.clearResourceTimings()
  return entry?.responseStatus ?? 0
}

const twoFrames = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

// Chrome can hold fonts.ready until window.load even with no pending fonts.
// Force layout to start the fonts this page uses, then wait for those faces.
const waitForFonts = async (doc: Document) => {
  if (doc.readyState === "complete") return doc.fonts.ready
  void doc.documentElement.offsetHeight
  await Promise.allSettled(
    [...doc.fonts].filter((f) => f.status === "loading").map((f) => f.loaded),
  )
}

export class LiveFrame {
  readonly shown: Promise<void>
  private markShown: () => void = () => {}
  private current: HTMLIFrameElement | null = null
  private buffer: HTMLIFrameElement | null = null
  private spec: LoadSpec | null = null
  private token = 0
  private height = 0
  private usesVh = false
  private disposed = false
  private first = true
  private readonly options: LiveFrameOptions

  constructor(options: LiveFrameOptions) {
    this.options = options
    this.shown = new Promise((resolve) => {
      this.markShown = resolve
    })
    live.add(this)
  }

  /** The document shown now, if any. */
  document(): Document | null {
    return this.current?.contentDocument ?? null
  }

  /**
   * Loads a version. The first load shows directly; later ones swap in from a hidden buffer.
   * `since` (epoch ms) is when the change was announced, for the log.
   */
  load(spec: LoadSpec, since = Date.now()) {
    this.spec = spec
    const token = ++this.token
    this.buffer?.remove()
    this.buffer = null
    const iframe = document.createElement("iframe")
    iframe.setAttribute("sandbox", "allow-same-origin")
    iframe.tabIndex = -1
    // Keep the frame inert until its own document has navigation guards.
    iframe.style.visibility = "hidden"
    iframe.style.width = `${spec.width}px`
    iframe.style.height = `${spec.height}px`
    if (this.current) {
      iframe.className = "buffer"
      this.buffer = iframe
    } else {
      this.current = iframe
    }
    const startedAt = performance.now()
    // DOMContentLoaded doesn't bubble out of an iframe, and load can wait
    // indefinitely for an image. Observe the new document from the parent.
    let started = false
    const show = () => {
      if (started || this.disposed || token !== this.token) return
      started = true
      this.onLoad(iframe, spec, token, startedAt, since).catch((error: unknown) => {
        this.options.onError?.(error instanceof Error ? error.message : String(error))
        if (token === this.token) this.markShown()
      })
    }
    const check = () => {
      if (started || this.disposed || token !== this.token) return
      const doc = iframe.contentDocument
      if (doc && doc.URL !== "about:blank" && doc.readyState !== "loading") show()
      else requestAnimationFrame(check)
    }
    iframe.addEventListener("load", show, { once: true })
    iframe.src = spec.src
    this.options.container.append(iframe)
    requestAnimationFrame(check)
  }

  /** Caps at maxHeight; a cut-off document gets the "clipped" class (a fade shows there is more). */
  private cap(h: number) {
    const max = this.options.maxHeight ?? Number.POSITIVE_INFINITY
    this.options.container.classList.toggle("clipped", h > max + 1)
    return Math.ceil(Math.min(h, max))
  }

  private report() {
    this.options.onMeasured?.({ height: this.height, usesVh: this.usesVh })
  }

  private async onLoad(
    iframe: HTMLIFrameElement,
    spec: LoadSpec,
    token: number,
    startedAt: number,
    since: number,
  ) {
    const stale = () => token !== this.token || this.disposed
    if (stale()) return
    const status = statusOf(spec.src)
    if (status >= 400) this.options.onError?.(`HTTP ${status} for ${spec.src}`)
    const doc = iframe.contentDocument
    if (!doc) this.options.onError?.(`no document for ${spec.src}`)
    if (doc) {
      forwardFrame(iframe, this.options.hooks)
      // No scrollbars: the frame is shown at full height and the canvas owns the wheel.
      doc.documentElement.style.overflow = "hidden"
      await syncStylesheet(doc, stylesVersion)
      await waitForFonts(doc)
      if (stale()) return
    }
    // Grow to fit: laid out at the viewport size, shown at the full page height.
    const h1 = this.cap(doc ? Math.max(spec.height, doc.documentElement.scrollHeight) : spec.height)
    iframe.style.height = `${h1}px`
    iframe.style.visibility = ""
    const ms = Math.round(performance.now() - startedAt)
    const sinceMs = Date.now() - since
    const swapped = this.current !== iframe
    if (swapped) {
      this.current?.remove()
      iframe.className = ""
      this.current = iframe
      this.buffer = null
    }
    this.height = h1
    this.usesVh = false
    // Intrinsic image dimensions and styles can arrive after the first measurement.
    let layoutChanged = false
    const remeasure = () => {
      if (!doc || stale() || this.usesVh) return
      layoutChanged = true
      const before = this.height
      this.remeasure(iframe, doc, spec)
      if (!swapped && this.height !== before)
        window.dispatchEvent(new Event("atelier:frame-resize"))
    }
    if (doc && doc.readyState !== "complete") {
      doc.addEventListener("load", remeasure, true)
      doc.addEventListener("error", remeasure, true)
    }
    this.markShown()
    if (swapped) this.options.onSwapped?.()
    if (doc && this.options.checkVh) {
      // "uses vh?": did the page grow because the frame got taller? Measure once more, never
      // loop. The frame's own layout updates a frame later: force layout, then wait two frames.
      void iframe.offsetHeight
      await twoFrames()
      if (stale()) return
      this.usesVh = !layoutChanged && doc.documentElement.scrollHeight > h1 + 1
    }
    this.report()
    const first = this.first
    this.first = false
    this.options.onLoaded?.({ height: this.height, usesVh: this.usesVh, first, ms, sinceMs })
  }

  /**
   * Swaps in the current stylesheet without reloading, then re-measures the height.
   * Resolves `true` if this frame's stylesheet changed.
   */
  async restyle(): Promise<boolean> {
    const iframe = this.current
    const doc = iframe?.contentDocument
    // A load in flight syncs the stylesheet itself before it's shown.
    if (!iframe || !doc || this.buffer || !this.spec) return false
    const token = this.token
    const changed = await syncStylesheet(doc, stylesVersion)
    if (!changed || token !== this.token || this.disposed) return changed
    await waitForFonts(doc)
    // A vh page grows with its frame; keep its height rather than feed the loop.
    if (token !== this.token || this.disposed || this.usesVh) return true
    this.remeasure(iframe, doc, this.spec)
    return true
  }

  private remeasure(iframe: HTMLIFrameElement, doc: Document, spec: LoadSpec) {
    const scroll = doc.documentElement.scrollHeight
    // scrollHeight can't shrink below the frame's height, so a shorter page is measured by its box.
    const content = Math.ceil(doc.documentElement.getBoundingClientRect().height)
    const h = this.cap(scroll > this.height + 1 ? scroll : Math.max(spec.height, content))
    if (Math.abs(h - this.height) >= 1) {
      iframe.style.height = `${h}px`
      this.height = h
      this.report()
    }
    this.options.onRestyled?.()
  }

  dispose() {
    this.disposed = true
    live.delete(this)
    this.current?.remove()
    this.buffer?.remove()
    this.current = null
    this.buffer = null
    this.markShown()
  }
}
