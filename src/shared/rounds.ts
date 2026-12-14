import {
  type Anchor,
  CARD_WIDTH,
  PAGE_WIDTH,
  type Project,
  type Round,
  type RoundNote,
  type StyleSample,
  sameTarget,
  type Thread,
} from "./contract.ts"
import { momentLabel } from "./timeline.ts"

export const directions = [
  "Editorial — build a strong type hierarchy with generous space and an unexpected crop.",
  "Graphic — lead with an original illustration, bold colour and an asymmetric composition.",
  "Modular — use a compact grid, repeatable units and precise navigation.",
  "Immersive — let one full-width visual set the mood with minimal controls.",
]
export const motionDirections = [
  "Quick response — acknowledge the gesture immediately with a short, clean ease-out.",
  "Soft landing — use a longer deceleration and a subtle change of scale. Keep text stable.",
  "Staged reveal — bring in the supporting detail just after the main change.",
  "Quiet transition — use only opacity or colour to draw attention without moving the layout.",
]
export const refinements = [
  "Combine the picks in one draft. Keep the chosen details and refine what is still open.",
  "Try a second treatment of the open question. Keep the picks and surrounding content the same.",
  "Test a more understated answer to the same question. Preserve the picks and content.",
  "Try a more prominent treatment of the same detail. Preserve the picks and content.",
]

export const ownerNotes = (threads: readonly Thread[]): RoundNote[] =>
  threads.flatMap(({ id, number, anchor, messages }) => {
    const text = messages
      .filter((m) => m.author === "owner")
      .map((m) => m.text)
      .join("\n\n")
    return text.trim() ? [{ id, number, anchor, text, priority: false }] : []
  })

export const forTarget = (notes: readonly RoundNote[], anchor: Anchor) =>
  notes.filter((n) => sameTarget(n.anchor, anchor))

export const systemDirection =
  "Combine the picks into a coherent system. Include tokens, typography, spacing, components, states, usage, sources and a working specimen. Include named motion tokens, a playable example and a reduced-motion alternative. Explain each pick in DESIGN.md. Reuse a realistic example across revisions and address earlier feedback."
export const roundTitle = (r: Round) =>
  r.kind === "system"
    ? `System · Round ${r.number}`
    : r.motion
      ? `Motion · Round ${r.number}`
      : `Round ${r.number}`
export const outputs = (r: Round) => r.jobs.flatMap((j) => j.outputs)
export const previews = (r: Round) => outputs(r).filter((p) => !p.endsWith(".css"))
export const frames = (p: Project) => [...p.boards.flatMap((b) => b.frames), ...p.system]
export const targets = (p: Project) => [
  ...frames(p),
  ...p.references.flatMap((g) => g.items),
  ...p.systemDocs,
  ...(p.designMd ? [p.designMd] : []),
]
// A correction belongs to the saved capture. Resolve current notes and feedback
// without changing the owner’s original files or already dispatched rounds.
export function currentTheme(a: Anchor, references: Project["references"]): Anchor {
  if (a.kind !== "item" || !a.detail?.tab) return a
  const id = a.detail.id
  const ref = references.flatMap((g) => g.items).find((r) => r.path === a.path)
  const saved = (a.detail.motion ? ref?.recordings : ref?.details)?.find((r) => r.detail.id === id)
  return saved && saved.theme !== a.theme ? { ...a, theme: saved.theme } : a
}

/** Old website notes predate themes. Other files (including linked media) stay unthemed. */
export const anchorTheme = (a: Anchor, project: Project) => {
  if (a.kind !== "item") return
  if (a.theme) return a.theme
  if (project.references.some((g) => g.items.some((r) => r.path === a.path && r.capture?.dark)))
    return "light"
}

/** A whole-website pin in its full screenshot's pixels. The canvas stores it in the 320 px card. */
export const pinText = (a: Anchor, project: Project) => {
  if (a.kind !== "item" || a.detail || !a.point) return
  const ref = project.references.flatMap((g) => g.items).find((r) => r.path === a.path)
  const side = anchorTheme(a, project) === "dark" ? ref?.capture?.dark : ref?.capture
  const scale = ref?.kind === "link" && side?.png && !side.original ? PAGE_WIDTH / CARD_WIDTH : 1
  const at = `${Math.round(a.point.x * scale)},${Math.round(a.point.y * scale)}`
  return scale === 1 ? at : `${at} in ${PAGE_WIDTH} px-wide screenshot pixels`
}

export const sampleLabel = (sample: StyleSample) => {
  if (sample.kind === "color") return sample.hex
  if (sample.kind === "palette") return `Palette · ${sample.colors.length} colours`
  return `${sample.rendered?.join(", ") || `CSS · ${sample.family}`} · ${sample.size} · ${sample.weight}`
}

export const labelOf = (a: Anchor, project: Project) => {
  const theme = anchorTheme(a, project)
  if (theme) {
    const name = [theme === "light" ? "Light" : "Dark", a.kind === "item" && a.detail?.pagePath]
      .filter(Boolean)
      .join(" · ")
    if (a.kind !== "item" || !a.detail) return name
    if (a.detail.moment) return `${name} · ${momentLabel(a.detail.moment)}`
    if (a.detail.sample) return `${name} · ${sampleLabel(a.detail.sample)}`
    const { box, motion } = a.detail
    return `${name} · ${motion ? "Motion" : "Detail"} · ${box.x}, ${box.y} · ${box.width}×${box.height}`
  }
  return a.kind === "element"
    ? a.dataName || (a.html.match(/^<(\w+)[^>]*>([^<]{1,60})</)?.[2] ?? a.selector)
    : a.path.endsWith(".html")
      ? "Whole frame"
      : "Whole item"
}
