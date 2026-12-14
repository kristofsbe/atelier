// Gestures and keys, plus forwarding them out of frame documents (events don't bubble out of
// iframes). Plain TS, outside React state.
import * as Camera from "./camera.ts"
import * as Drop from "./drop.ts"

export interface Actions {
  readonly fitAll: () => void
  /** 1 = references, 2 = design system, 3 = boards. */
  readonly zone: (n: 1 | 2 | 3) => void
  /** Esc: close the thread popover, else clear the selection. */
  readonly escape: () => void
  /** C or Enter: open the comment box for the selection. */
  readonly comment: () => void
  /** R: show or hide resolved threads. */
  readonly toggleResolved: () => void
  /** A click on empty canvas. */
  readonly clickBlank: () => void
}

/** Hooks for a frame document's own pointer events (in its own CSS px). */
export interface FrameHooks {
  readonly onDoubleClick: () => void
  readonly onHover?: (el: Element | null) => void
  readonly onClick?: (el: Element, x: number, y: number) => void
  /** Names the frame in the drop log. */
  readonly dropTarget: string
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
    Camera.gesture(e.ctrlKey ? "pinch" : "cmd-zoom")
    Camera.zoomAt(px, py, Math.exp(-e.deltaY * unit * k))
  } else {
    Camera.gesture("wheel-pan")
    Camera.panBy(-e.deltaX * unit, -e.deltaY * unit)
  }
}

const panStart = (px: number, py: number, kind: string) => {
  pan = { px, py, ...Camera.position() }
  Camera.gesture(kind)
  viewport?.classList.add("panning")
}

const panMove = (px: number, py: number) => {
  if (!pan) return false
  Camera.moveTo(pan.x + (px - pan.px), pan.y + (py - pan.py))
  return true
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

/** Typing in the comment or reply box never triggers canvas shortcuts. */
const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.localName === "textarea" || target.localName === "input")

const onKeyDown = (e: KeyboardEvent) => {
  if (
    isEditable(e.target) ||
    (e.target instanceof HTMLElement &&
      (e.target.localName === "select" ||
        (e.target.closest("button, summary") && ["Enter", " "].includes(e.key))))
  )
    return
  if (e.key === " ") {
    e.preventDefault()
    if (!spaceDown) setSpace(true)
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !actions) return
  const k = e.key.toLowerCase()
  if (k === "f") {
    Camera.gesture("key-F")
    actions.fitAll()
  } else if (k === "1" || k === "2" || k === "3") {
    Camera.gesture(`key-${k}`)
    actions.zone(Number(k) as 1 | 2 | 3)
  } else if (k === "escape") actions.escape()
  else if (k === "c" || k === "enter") actions.comment()
  else if (k === "r") actions.toggleResolved()
  else return
  e.preventDefault()
}

const onKeyUp = (e: KeyboardEvent) => {
  if (e.key === " ") setSpace(false)
}

export const startsPan = (e: PointerEvent) => spaceDown || e.button === 1
const panKind = (e: PointerEvent) => (e.button === 1 ? "middle-drag" : "space-drag")

/** Things on the canvas that handle their own clicks; anything else is empty canvas. */
const OWN_CLICKS = ".item, .ref, .pin, .pop, .label, .page-head"

/** Installs the canvas-level listeners. Returns a cleanup function. */
export const install = (viewportEl: HTMLElement, a: Actions) => {
  viewport = viewportEl
  actions = a
  const wheel = (e: WheelEvent) => {
    // A long thread card scrolls itself (plain scroll only; pinch and ⌘ still zoom).
    const pop = e.target instanceof Element ? e.target.closest(".pop") : null
    if (pop && !e.ctrlKey && !e.metaKey && pop.scrollHeight > pop.clientHeight) return
    onWheel(e, e.clientX, e.clientY)
  }
  const down = (e: PointerEvent) => {
    if (!startsPan(e)) return
    e.preventDefault()
    viewportEl.setPointerCapture(e.pointerId)
    panStart(e.clientX, e.clientY, panKind(e))
  }
  const move = (e: PointerEvent) => panMove(e.clientX, e.clientY)
  const click = (e: MouseEvent) => {
    if (spaceDown || e.button !== 0) return
    if (e.target instanceof Element && e.target.closest(OWN_CLICKS)) return
    actions?.clickBlank()
  }
  // A focused text box near the edge must never scroll the canvas: the camera owns the view.
  const unscroll = () => {
    viewportEl.scrollLeft = 0
    viewportEl.scrollTop = 0
  }
  const blur = () => setSpace(false)
  const gesture = (e: Event) => e.preventDefault()
  const stopDrop = Drop.install(viewportEl)
  viewportEl.addEventListener("wheel", wheel, { passive: false })
  viewportEl.addEventListener("pointerdown", down)
  viewportEl.addEventListener("pointermove", move)
  viewportEl.addEventListener("pointerup", panEnd)
  viewportEl.addEventListener("pointercancel", panEnd)
  viewportEl.addEventListener("click", click)
  viewportEl.addEventListener("scroll", unscroll)
  window.addEventListener("keydown", onKeyDown)
  window.addEventListener("keyup", onKeyUp)
  window.addEventListener("blur", blur)
  // Stop Safari-style gesture zoom of the whole page where supported.
  document.addEventListener("gesturestart", gesture)
  document.addEventListener("gesturechange", gesture)
  return () => {
    stopDrop()
    viewportEl.removeEventListener("wheel", wheel)
    viewportEl.removeEventListener("pointerdown", down)
    viewportEl.removeEventListener("pointermove", move)
    viewportEl.removeEventListener("pointerup", panEnd)
    viewportEl.removeEventListener("pointercancel", panEnd)
    viewportEl.removeEventListener("click", click)
    viewportEl.removeEventListener("scroll", unscroll)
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

/** Frame documents are another realm, so `instanceof Element` is false there: check the node type. */
const asElement = (target: EventTarget | null): Element | null =>
  target && (target as Node).nodeType === Node.ELEMENT_NODE ? (target as Element) : null

/**
 * Forwards wheel, keys, space-drag, double-click and drops from a loaded frame document to the
 * canvas, reports hover and click to `hooks`, and blocks focus, text selection and navigation
 * inside it. Call after every load or swap: the listeners live on that document and go away with it.
 */
export const forwardFrame = (iframe: HTMLIFrameElement, hooks: FrameHooks) => {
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
      panStart(...toViewport(e), panKind(e))
    },
    opts,
  )
  doc.addEventListener(
    "pointermove",
    (e) => {
      if (panMove(...toViewport(e))) return
      hooks.onHover?.(asElement(e.target))
    },
    opts,
  )
  doc.addEventListener(
    "mouseout",
    (e) => {
      if (e.relatedTarget === null) hooks.onHover?.(null)
    },
    opts,
  )
  doc.addEventListener("pointerup", panEnd, opts)
  doc.addEventListener(
    "dblclick",
    (e) => {
      e.preventDefault()
      Camera.gesture("dblclick")
      hooks.onDoubleClick()
    },
    opts,
  )
  // No focus or text selection in frames (focus stays on the canvas, so keys keep working),
  // and no navigation.
  doc.addEventListener("mousedown", block, opts)
  doc.addEventListener(
    "click",
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (spaceDown || e.button !== 0 || e.detail > 1) return
      const win = doc.defaultView
      const el = asElement(e.target)
      if (el) hooks.onClick?.(el, e.clientX + (win?.scrollX ?? 0), e.clientY + (win?.scrollY ?? 0))
    },
    opts,
  )
  for (const type of ["auxclick", "submit"]) {
    doc.addEventListener(
      type,
      (e) => {
        e.preventDefault()
        e.stopPropagation()
      },
      opts,
    )
  }
  Drop.listen(doc, hooks.dropTarget, true)
}
