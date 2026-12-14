// Hover outlines and the selection: an element in a frame, or a whole item (a reference or
// DESIGN.md). Plain TS: outlines are DOM nodes in the frame's container (world space), and the
// selection is mirrored into `selectionAtom` for the comment UI.
import {
  type Anchor,
  type Box,
  type Detail,
  type ElementAnchor,
  Routes,
  sameTarget,
  type Theme,
} from "../shared/contract.ts"
import { type ElementStatus, elementStatus } from "../shared/elementSnapshot.ts"
import { canvasFetch } from "./instance.ts"
import { log } from "./log.ts"
import { composingAtom, openThreadAtom, projectAtom, registry, selectionAtom } from "./state.ts"

const MAX_HTML_BYTES = 4096

/** The hover label: data-name, then #id, then the tag. */
export const nameOf = (el: Element) => {
  const name = el.getAttribute("data-name")
  if (name) return name
  if (el.id) return `#${el.id}`
  return el.localName
}

const quote = (s: string) => `"${s.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\a ")}"`

const nthOfType = (el: Element) => {
  let n = 1
  for (let s = el.previousElementSibling; s; s = s.previousElementSibling)
    if (s.localName === el.localName) n++
  return `${el.localName}:nth-of-type(${n})`
}

/** `[data-name="x"]` or `#id` for an element, if that names exactly one element in the page. */
const uniqueName = (el: Element): string | null => {
  const name = el.getAttribute("data-name")
  const candidates = [
    name !== null ? `[data-name=${quote(name)}]` : null,
    el.id ? `#${CSS.escape(el.id)}` : null,
  ]
  for (const sel of candidates) {
    if (sel && el.ownerDocument.querySelectorAll(sel).length === 1) return sel
  }
  return null
}

/**
 * The nearest ancestor-or-self with a data-name or id, then `> tag:nth-of-type(n)` steps down to
 * the element; `body` if nothing is named. A name used more than once in the page can't anchor,
 * so the walk continues past it.
 */
export const selectorOf = (el: Element): string => {
  const steps: Array<string> = []
  let node: Element | null = el
  while (node) {
    const named = uniqueName(node)
    if (named) {
      steps.unshift(named)
      break
    }
    if (node.localName === "body" || node.localName === "html" || !node.parentElement) {
      steps.unshift(node.localName)
      break
    }
    steps.unshift(nthOfType(node))
    node = node.parentElement
  }
  return steps.join(" > ")
}

/** outerHTML, cut to at most 4 KB (UTF-8) with "…". */
export const snapshot = (el: Element) => {
  const html = el.outerHTML
  const encoder = new TextEncoder()
  if (encoder.encode(html).length <= MAX_HTML_BYTES) return html
  let bytes = 3 // "…"
  let out = ""
  for (const ch of html) {
    bytes += encoder.encode(ch).length
    if (bytes > MAX_HTML_BYTES) break
    out += ch
  }
  return `${out}…`
}

/** The element's box relative to its document, in CSS px. */
export const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect()
  const win = el.ownerDocument.defaultView
  const sx = win?.scrollX ?? 0
  const sy = win?.scrollY ?? 0
  return { x: r.left + sx, y: r.top + sy, width: r.width, height: r.height }
}

/** A selector can still resolve after a different sibling takes its place. */
export const resolve = (doc: Document | null, anchor: ElementAnchor) => {
  const status = doc ? elementStatus(anchor, doc) : "missing"
  return { status, el: status === "ok" ? doc?.querySelector(anchor.selector) : null }
}

export const warning = (status: ElementStatus, picked = false) =>
  status === "ok"
    ? ""
    : status === "missing"
      ? "Element missing"
      : picked
        ? "Changed since picked"
        : "Element changed"

const elementAnchor = (path: string, el: Element): ElementAnchor => ({
  kind: "element",
  path,
  selector: selectorOf(el),
  dataName: el.getAttribute("data-name"),
  box: boxOf(el),
  html: snapshot(el),
})

// ---------- Outlines ----------

const makeOutline = (className: string) => {
  const box = document.createElement("div")
  box.className = className
  box.append(document.createElement("span"))
  return box
}

const hoverBox = makeOutline("outline")
const selectBox = makeOutline("outline selected")

const place = (outline: HTMLElement, container: HTMLElement, box: Box, name: string) => {
  outline.style.left = `${box.x}px`
  outline.style.top = `${box.y}px`
  outline.style.width = `${box.width}px`
  outline.style.height = `${box.height}px`
  const label = outline.firstChild as HTMLElement
  label.textContent = name
  if (outline.parentElement !== container) container.append(outline)
}

let hovered: Element | null = null

/** Outlines the element under the pointer in a frame (null clears it). */
export const hover = (container: HTMLElement | null, el: Element | null) => {
  if (el === hovered && (el === null || hoverBox.parentElement === container)) return
  hovered = el
  if (!container || !el || el === el.ownerDocument.documentElement) {
    hovered = null
    hoverBox.remove()
    return
  }
  place(hoverBox, container, boxOf(el), nameOf(el))
}

// ---------- Selection ----------

interface Current {
  readonly anchor: Anchor
  readonly name: string
  /** For elements: the frame's container and the live element (gone after a reload). */
  readonly container?: HTMLElement
  el?: Element | null
}

let current: Current | null = null

const post = (anchor: Anchor | null) => {
  canvasFetch(Routes.selection, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ selection: anchor }),
  }).catch((error: unknown) => console.warn("[atelier] selection POST failed", error))
}

const set = (next: Current | null) => {
  current = next
  selectBox.remove()
  if (next?.container && next.anchor.kind === "element")
    place(selectBox, next.container, next.el ? boxOf(next.el) : next.anchor.box, next.name)
  registry.set(selectionAtom, next ? { anchor: next.anchor, name: next.name } : null)
  registry.set(composingAtom, false)
  registry.set(openThreadAtom, null)
  post(next?.anchor ?? null)
  if (next) {
    window.dispatchEvent(new Event("atelier:gesture"))
    const a = next.anchor
    log("select", {
      kind: a.kind,
      path: a.path,
      ...(a.kind === "element"
        ? { selector: a.selector }
        : { point: a.point, theme: a.theme, detail: a.detail }),
    })
  }
}

export const selectElement = (path: string, container: HTMLElement, el: Element) => {
  if (el === el.ownerDocument.documentElement) return
  set({ anchor: elementAnchor(path, el), name: nameOf(el), container, el })
}

// A click on a letter, icon or SVG path can land several levels inside the intended pick.
export const selectionParent = () => {
  const parent = current?.el?.parentElement
  return parent && parent.localName !== "body" && parent.localName !== "html" ? parent : null
}

/** Clicking a replacement should not show the old pick as applied to it. */
export const selectedTarget = (saved: Anchor, selection: Anchor) =>
  sameTarget(saved, selection) &&
  (saved.kind === "item" || !current?.el || elementStatus(saved, current.el.ownerDocument) === "ok")

export const selectParent = () => {
  const parent = selectionParent()
  if (current?.container && parent) selectElement(current.anchor.path, current.container, parent)
}

export const selectItem = (
  path: string,
  point: { x: number; y: number } | null,
  theme?: Theme,
  detail?: Detail,
) => {
  const name = path.slice(path.lastIndexOf("/") + 1)
  set({
    anchor: {
      kind: "item",
      path,
      point,
      ...(detail ? { detail } : {}),
      ...(theme ? { theme } : {}),
    },
    name,
  })
}

export const clear = () => {
  if (!current) return
  const path = current.anchor.path
  set(null)
  log("select.clear", { path })
}

/**
 * The selection's anchor as of now: for an element still in the page, a fresh box and outerHTML
 * (the snapshot is taken at comment time).
 */
export const anchorNow = (): Anchor | null => {
  if (!current) return null
  const { anchor, el } = current
  if (anchor.kind === "element" && el?.isConnected) return elementAnchor(anchor.path, el)
  return anchor
}

/**
 * A frame (re)loaded or changed height: drop the hover outline and find the selected element
 * again by its selector (its outline stays at the stored box if it's gone).
 */
export const refresh = (path: string, container: HTMLElement, doc: Document | null) => {
  if (hoverBox.parentElement === container) hover(null, null)
  if (current?.anchor.kind !== "element" || current.anchor.path !== path) return
  const previous = current.anchor
  // Elements in a removed iframe can still be connected to its old document.
  // Refresh only the live selection. Saved comments keep their original snapshot.
  if (current.el?.ownerDocument !== doc || !current.el?.isConnected) {
    const { el: match, status } = resolve(doc, previous)
    const project = registry.get(projectAtom)
    const saved = (entry: { anchor: Anchor }) => sameTarget(entry.anchor, previous)
    // Keep an unsaved draft live through copy edits. Never silently replace a
    // saved pick or pin, or send a different element to the comments tool.
    const liveDraft =
      registry.get(composingAtom) &&
      !project?.studio?.feedback.some(saved) &&
      !project?.comments.some(saved)
    const el =
      match ?? (liveDraft && status === "changed" ? doc?.querySelector(previous.selector) : null)
    if (!el && current.el) post(null)
    current.el = el ?? null
    if (el) {
      const anchor = elementAnchor(path, el)
      const name = nameOf(el)
      current = { anchor, name, container, el }
      registry.set(selectionAtom, { anchor, name })
      post(anchor)
    } else {
      const name = `${current.name} (${warning(status)})`
      registry.set(selectionAtom, { anchor: previous, name })
      place(selectBox, container, previous.box, name)
      return
    }
  }
  place(selectBox, container, current.el ? boxOf(current.el) : previous.box, current.name)
}
