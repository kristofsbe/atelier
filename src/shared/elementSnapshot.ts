import type { ElementAnchor } from "./contract.ts"

// Keep DOM types out of the Node build. This function also runs in Chrome via page.evaluate.
interface SnapshotDocument {
  querySelectorAll(selector: string): ArrayLike<{
    localName: string
    textContent: string | null
    getAttribute(name: string): string | null
  }>
  createElement(tag: "template"): { innerHTML: string; content: { textContent: string | null } }
}
declare const document: SnapshotDocument

export type ElementStatus = "ok" | "changed" | "missing"

/** Self-contained so the canvas and agent screenshots check the same evidence. */
export function elementStatus(
  anchor: ElementAnchor,
  doc: SnapshotDocument = document,
): ElementStatus {
  let matches: ReturnType<SnapshotDocument["querySelectorAll"]>
  try {
    matches = doc.querySelectorAll(anchor.selector)
  } catch {
    return "missing"
  }
  const el = matches[0]
  if (!el) return "missing"
  const tag = /^<([^\s/>]+)/.exec(anchor.html)?.[1]
  if (
    matches.length !== 1 ||
    tag !== el.localName ||
    anchor.dataName !== el.getAttribute("data-name")
  )
    return "changed"

  // Template contents are inert, including images and nested markup. A cut-off
  // snapshot may end midway through a tag or entity. Only compare its known prefix.
  const template = doc.createElement("template")
  const cut = anchor.html.endsWith("…")
  template.innerHTML = cut ? anchor.html.slice(0, -1).replace(/&[#\w]*$/, "") : anchor.html
  const start = (value: string | null) => (value ?? "").trim().replace(/\s+/g, " ").slice(0, 80)
  const before = start(template.content.textContent)
  const now = start(el.textContent)
  return (cut ? now.startsWith(before) : now === before) ? "ok" : "changed"
}
