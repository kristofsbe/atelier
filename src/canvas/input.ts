// Gestures and keys, plus forwarding them out of frame documents (events don't bubble out of
// iframes). Plain TS, outside React state.
import * as Camera from "./camera.ts"

export interface Actions {
  readonly fitAll: () => void
  /** 1 = references, 2 = design system, 3 = boards. */
  readonly zone: (n: 1 | 2 | 3) => void
}

let actions: Actions | null = null
let viewport: HTMLElement | null = null
let spaceDown = false
let pan: { px: number; py: number; x: number; y: number } | null = null

// Two-finger scroll pans; pinch (ctrlKey) or ⌘ + scroll zooms around the pointer.
const onWheel = (e: WheelEvent, px: number, py: number) => {
  e.preventDefault()
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
  if (e.ctrlKey || e.metaKey) {
    const k = e.ctrlKey ? 0.01 : 0.004
    Camera.zoomAt(px, py, Math.exp(-e.deltaY * unit * k))
  } else {
    Camera.panBy(-e.deltaX * unit, -e.deltaY * unit)
  }
}

const panStart = (px: number, py: number) => {
  pan = { px, py, ...Camera.position() }
  viewport?.classList.add("panning")
}

const panMove = (px: number, py: number) => {
  if (!pan) return
  Camera.moveTo(pan.x + (px - pan.px), pan.y + (py - pan.py))
}

const panEnd = () => {
  pan = null
  viewport?.classList.remove("panning")
}

const setSpace = (down: boolean) => {
  spaceDown = down
  viewport?.classList.toggle("space", down)
  if (!down) panEnd()
}

const onKeyDown = (e: KeyboardEvent) => {
  if (e.key === " ") {
    e.preventDefault()
    if (!spaceDown) setSpace(true)
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !actions) return
  const k = e.key.toLowerCase()
  if (k === "f") actions.fitAll()
  else if (k === "1" || k === "2" || k === "3") actions.zone(Number(k) as 1 | 2 | 3)
  else return
  e.preventDefault()
}

const onKeyUp = (e: KeyboardEvent) => {
  if (e.key === " ") setSpace(false)
}

const startsPan = (e: PointerEvent) => spaceDown || e.button === 1

/** Installs the canvas-level listeners. Returns a cleanup function. */
export const install = (viewportEl: HTMLElement, a: Actions) => {
  viewport = viewportEl
  actions = a
  const wheel = (e: WheelEvent) => onWheel(e, e.clientX, e.clientY)
  const down = (e: PointerEvent) => {
    if (!startsPan(e)) return
    e.preventDefault()
    viewportEl.setPointerCapture(e.pointerId)
    panStart(e.clientX, e.clientY)
  }
  const move = (e: PointerEvent) => panMove(e.clientX, e.clientY)
  const blur = () => setSpace(false)
  const gesture = (e: Event) => e.preventDefault()
  viewportEl.addEventListener("wheel", wheel, { passive: false })
  viewportEl.addEventListener("pointerdown", down)
  viewportEl.addEventListener("pointermove", move)
  viewportEl.addEventListener("pointerup", panEnd)
  viewportEl.addEventListener("pointercancel", panEnd)
  window.addEventListener("keydown", onKeyDown)
  window.addEventListener("keyup", onKeyUp)
  window.addEventListener("blur", blur)
  // Stop Safari-style gesture zoom of the whole page where supported.
  document.addEventListener("gesturestart", gesture)
  document.addEventListener("gesturechange", gesture)
  return () => {
    viewportEl.removeEventListener("wheel", wheel)
    viewportEl.removeEventListener("pointerdown", down)
    viewportEl.removeEventListener("pointermove", move)
    viewportEl.removeEventListener("pointerup", panEnd)
    viewportEl.removeEventListener("pointercancel", panEnd)
    window.removeEventListener("keydown", onKeyDown)
    window.removeEventListener("keyup", onKeyUp)
    window.removeEventListener("blur", blur)
    document.removeEventListener("gesturestart", gesture)
    document.removeEventListener("gesturechange", gesture)
    actions = null
    viewport = null
  }
}

const block = (e: Event) => e.preventDefault()

/**
 * Forwards wheel, keys, space-drag and double-click from a loaded frame document to the canvas,
 * and blocks focus, text selection and navigation inside it. Call after every load or swap:
 * the listeners live on that document and go away with it.
 */
export const forwardFrame = (iframe: HTMLIFrameElement, onDoubleClick: () => void) => {
  const doc = iframe.contentDocument
  if (!doc) return
  // Frame coordinates → viewport coordinates: the iframe is scaled by the camera zoom.
  const toViewport = (e: MouseEvent): [number, number] => {
    const r = iframe.getBoundingClientRect()
    const z = Camera.zoom()
    return [r.left + e.clientX * z, r.top + e.clientY * z]
  }
  const opts = { capture: true, passive: false } as const
  doc.addEventListener("wheel", (e) => onWheel(e, ...toViewport(e)), opts)
  doc.addEventListener("keydown", onKeyDown, opts)
  doc.addEventListener("keyup", onKeyUp, opts)
  doc.addEventListener(
    "pointerdown",
    (e) => {
      if (!startsPan(e)) return
      e.preventDefault()
      panStart(...toViewport(e))
    },
    opts,
  )
  doc.addEventListener("pointermove", (e) => panMove(...toViewport(e)), opts)
  doc.addEventListener("pointerup", panEnd, opts)
  doc.addEventListener(
    "dblclick",
    (e) => {
      e.preventDefault()
      onDoubleClick()
    },
    opts,
  )
  // No focus or text selection in frames (focus stays on the canvas, so keys keep working),
  // and no navigation.
  doc.addEventListener("mousedown", block, opts)
  for (const type of ["click", "auxclick", "submit"]) {
    doc.addEventListener(
      type,
      (e) => {
        e.preventDefault()
        e.stopPropagation()
      },
      opts,
    )
  }
}
