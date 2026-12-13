import type { Anchor, Project, Round } from "./contract.ts"
import { momentLabel } from "./timeline.ts"

export const directions = [
  "Editorial — build a strong type hierarchy with generous space and an unexpected crop.",
  "Graphic — lead with an original illustration, bold colour and an asymmetric composition.",
  "Modular — use a compact grid, repeatable units and precise navigation.",
  "Immersive — let one full-width visual set the mood with minimal controls.",
]
export const systemDirection =
  "Combine the picks into a coherent system. Include tokens, typography, spacing, components, states, usage, sources and a working specimen. Address earlier feedback."
export const roundTitle = (r: Round) =>
  r.kind === "mockups" ? `Round ${r.number}` : `System · Round ${r.number}`
export const outputs = (r: Round) => r.jobs.flatMap((j) => j.outputs)
export const previews = (r: Round) => outputs(r).filter((p) => !p.endsWith(".css"))
export const frames = (p: Project) => [...p.boards.flatMap((b) => b.frames), ...p.system]
export const targets = (p: Project) => [
  ...frames(p),
  ...p.references.flatMap((g) => g.items),
  ...p.systemDocs,
  ...(p.designMd ? [p.designMd] : []),
]
/** Old website notes predate themes. Other files (including linked media) stay unthemed. */
export const anchorTheme = (a: Anchor, project: Project) => {
  if (a.kind !== "item") return
  if (a.theme) return a.theme
  if (project.references.some((g) => g.items.some((r) => r.path === a.path && r.capture?.dark)))
    return "light"
}

export const labelOf = (a: Anchor, project: Project) => {
  const theme = anchorTheme(a, project)
  if (theme) {
    const name = theme === "light" ? "Light" : "Dark"
    if (a.kind !== "item" || !a.detail) return name
    if (a.detail.moment) return `${name} · ${momentLabel(a.detail.moment)}`
    const { box, motion } = a.detail
    return `${name} · ${motion ? "Motion" : "Detail"} · ${box.x}, ${box.y} · ${box.width}×${box.height}`
  }
  return a.kind === "element"
    ? a.dataName || (a.html.match(/^<(\w+)[^>]*>([^<]{1,60})</)?.[2] ?? a.selector)
    : a.path.endsWith(".html")
      ? "Whole frame"
      : "Whole item"
}
