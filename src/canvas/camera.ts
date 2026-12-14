// The camera: a translate + scale on the world element. Plain TS, outside React state.
import { log } from "./log.ts"

export interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const MIN_ZOOM = 0.02
const MAX_ZOOM = 64
/** Labels keep a constant screen size, down to this zoom. */
const LABEL_MIN_ZOOM = 0.1

let viewport: HTMLElement | null = null
let world: HTMLElement | null = null
let storageKey = ""
let saveTimer: number | undefined
let moved = false
let settleTimer: number | undefined
const gestures = new Set<string>()
const cam = { x: 80, y: 120, z: 0.25 }

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

const save = () => {
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(cam))
    } catch {
      // Storage can be full or disabled; the camera just isn't remembered.
    }
  }, 150)
}

const readSaved = (): typeof cam | null => {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "null") as unknown
    if (typeof raw !== "object" || raw === null) return null
    const { x, y, z } = raw as Record<string, unknown>
    if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") return null
    if (![x, y, z].every(Number.isFinite)) return null
    return { x, y, z: clampZoom(z) }
  } catch {
    return null
  }
}

/** Names the gesture moving the camera, for the "camera settled" log event. */
export const gesture = (kind: string) => {
  gestures.add(kind)
  // Cancel pending fits even inside a frame. Keep the active Flip draft.
  window.dispatchEvent(new Event("atelier:gesture"))
}

const SETTLE_MS = 1000

const settled = () => {
  log("camera", {
    gestures: gestures.size > 0 ? [...gestures] : ["auto"],
    zoom: Math.round(cam.z * 1000) / 1000,
    x: Math.round(cam.x),
    y: Math.round(cam.y),
  })
  gestures.clear()
}

const apply = (persist: boolean) => {
  if (!world) return
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`
  world.style.setProperty("--z", String(cam.z))
  world.style.setProperty("--s", String(1 / Math.max(cam.z, LABEL_MIN_ZOOM)))
  if (persist) {
    moved = true
    save()
    window.clearTimeout(settleTimer)
    settleTimer = window.setTimeout(settled, SETTLE_MS)
  }
}

/** Binds the camera to the DOM and restores the saved position for this project. */
export const attach = (viewportEl: HTMLElement, worldEl: HTMLElement, key: string) => {
  viewport = viewportEl
  world = worldEl
  storageKey = key
  moved = false
  const saved = readSaved()
  if (saved) Object.assign(cam, saved)
  apply(false)
}

/** True if a camera was stored for this project (a previous visit), or the user moved it. */
export const hasSaved = () => moved || readSaved() !== null

export const zoom = () => cam.z

export const panBy = (dx: number, dy: number) => {
  cam.x += dx
  cam.y += dy
  apply(true)
}

export const moveTo = (x: number, y: number) => {
  cam.x = x
  cam.y = y
  apply(true)
}

export const position = () => ({ x: cam.x, y: cam.y })

/** Zooms by `factor` keeping the point under (px, py) in viewport coordinates still. */
export const zoomAt = (px: number, py: number, factor: number) => {
  const z = clampZoom(cam.z * factor)
  const origin = viewport?.getBoundingClientRect()
  px -= origin?.left ?? 0
  py -= origin?.top ?? 0
  const wx = (px - cam.x) / cam.z
  const wy = (py - cam.y) / cam.z
  cam.x = px - wx * z
  cam.y = py - wy * z
  cam.z = z
  apply(true)
}

/**
 * Centers a world rect in the viewport, never zooming in past 100%. `pad` is screen space around
 * it; `top` is extra screen space above it for labels (they keep their screen size).
 */
export const fit = (r: Rect, pad = 60, top = 0) => {
  if (!viewport || r.w <= 0 || r.h <= 0) return
  const vw = viewport.clientWidth
  const vh = viewport.clientHeight - top
  cam.z = clampZoom(Math.min(1, (vw - pad * 2) / r.w, (vh - pad * 2) / r.h))
  cam.x = (vw - r.w * cam.z) / 2 - r.x * cam.z
  cam.y = top + (vh - r.h * cam.z) / 2 - r.y * cam.z
  apply(true)
}

/**
 * Fit the width for reading. A screenshot is scaled down to a card, so allow magnification.
 * For a tall page, show the top or bring the saved point into view.
 */
export const focus = (
  r: Rect,
  pad = 40,
  top = 0,
  options: { magnify?: boolean; point?: { y: number } | null } = {},
) => {
  if (!viewport || r.w <= 0 || r.h <= 0) return
  const vw = viewport.clientWidth
  const vh = viewport.clientHeight - top
  cam.z = clampZoom(Math.min(options.magnify ? MAX_ZOOM : 1, (vw - pad * 2) / r.w))
  cam.x = (vw - r.w * cam.z) / 2 - r.x * cam.z
  const space = vh - r.h * cam.z
  let offset = Math.max(pad, space / 2)
  // Keep the target above the review bar, even for a point on the very last line.
  if (options.point) offset = Math.min(offset, vh / 2 - options.point.y * cam.z)
  cam.y = top + offset - r.y * cam.z
  apply(true)
}

/** Leave space for the comment and preview beside a focused detail. */
export const focusDetail = (r: Rect) => {
  if (!viewport) return
  const w = viewport.clientWidth
  const h = viewport.clientHeight
  const reserve = Math.min(330, w * 0.4)
  cam.z = clampZoom(Math.min((w - reserve - 64) / r.w, (h - 240) / r.h))
  cam.x = (w + reserve) / 2 - (r.x + r.w / 2) * cam.z
  cam.y = (h - 72) / 2 - (r.y + r.h / 2) * cam.z
  apply(true)
}

/** Reflow a page around the same reading position. Only Compare changes the reading width. */
export const switchPage = (before: Rect, after: Rect, restoreZoom?: number) => {
  if (!viewport) return
  const vw = viewport.clientWidth
  const vh = viewport.clientHeight
  const left = cam.x + before.x * cam.z
  const top = cam.y + before.y * cam.z
  if (
    left > vw ||
    left + before.w * cam.z < 0 ||
    top > vh ||
    top + before.h * cam.z < 0 ||
    (after.w > before.w + 1 && top >= 0)
  ) {
    focus(after, 32, 56, { magnify: true })
    return
  }
  if (Math.abs(before.w - after.w) < 1) {
    // Keep even a partially visible footer still. Only adjust if the new page ends offscreen.
    const bottom = top + after.h * cam.z
    cam.x = left - after.x * cam.z
    cam.y = top - after.y * cam.z + (bottom < 0 ? vh / 2 - bottom : 0)
    apply(true)
    return
  }
  const center = (vh / 2 - top) / cam.z
  cam.z = clampZoom(restoreZoom ?? (vw - 64) / after.w)
  cam.x = (vw - after.w * cam.z) / 2 - after.x * cam.z
  const y = top >= 0 ? top : vh / 2 - Math.min(center, after.h) * cam.z
  cam.y = y - after.y * cam.z
  apply(true)
}

/** An element's box in world coordinates (the viewport sits at the page origin). */
export const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect()
  const origin = viewport?.getBoundingClientRect()
  return {
    x: (r.left - (origin?.left ?? 0) - cam.x) / cam.z,
    y: (r.top - (origin?.top ?? 0) - cam.y) / cam.z,
    w: r.width / cam.z,
    h: r.height / cam.z,
  }
}

export const union = (rects: ReadonlyArray<Rect>): Rect | null => {
  const real = rects.filter((r) => r.w > 0 && r.h > 0)
  if (real.length === 0) return null
  const x = Math.min(...real.map((r) => r.x))
  const y = Math.min(...real.map((r) => r.y))
  const x2 = Math.max(...real.map((r) => r.x + r.w))
  const y2 = Math.max(...real.map((r) => r.y + r.h))
  return { x, y, w: x2 - x, h: y2 - y }
}

export const flip = (from: Rect, to: Rect) => {
  if (!viewport) return
  const x = cam.x + from.x * cam.z
  const y = cam.y + from.y * cam.z
  // Pan back into the destination if the previous frame was much longer or wider.
  if (
    x >= viewport.clientWidth ||
    y >= viewport.clientHeight ||
    x + from.w * cam.z <= 0 ||
    y + from.h * cam.z <= 0
  ) {
    focus(to, 32, 56)
    return
  }
  moveTo(
    (x + to.w * cam.z <= 0 ? Math.min(0, viewport.clientWidth - to.w * cam.z) : x) - to.x * cam.z,
    (y + to.h * cam.z <= 0 ? Math.min(0, viewport.clientHeight - to.h * cam.z) : y) - to.y * cam.z,
  )
}
