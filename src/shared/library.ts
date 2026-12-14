import type { Project, Recording, Reference, StyleSample } from "./contract.ts"
import { type Category, categories, type Organization } from "./librarySchema.ts"
import { siteName } from "./paths.ts"
import { ownerNotes } from "./rounds.ts"

const keywords: Record<Category, RegExp> = {
  Typography: /\b(fonts?|typography|typeface|kerning|letter spacing|tracking|line height)\b/i,
  Colour: /\b(colou?rs?|palette|gradients?|swatches)\b|#[\da-f]{6}\b/i,
  Layout: /\b(layout|grids?|spacing|margins?|columns?|alignment|whitespace)\b/i,
  Navigation: /\b(nav|navigation|menu|sidebar|breadcrumbs?|tabs?)\b/i,
  Motion: /\b(animation|animate|animated|movement|motion|hover|transition|easing|loop|gif)\b/i,
  Illustration: /\b(logos?|icons?|illustrations?|svg|drawing|character)\b/i,
  Canvas: /\bcanvas\b/i,
  "3D & WebGL": /\b(3d|webgl2?|three\.?js|shaders?)\b/i,
}

export const concise = (s: string, max = 90) => {
  const clean = s.replace(/\s+/g, " ").trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

export function sampleText(sample: StyleSample) {
  switch (sample.kind) {
    case "color":
      return sample.hex
    case "palette":
      return `Palette · ${sample.colors.join(" ")}`
    case "font":
      return [
        sample.rendered?.join(", ") || `CSS ${sample.family}`,
        sample.size,
        sample.weight,
        `tracking ${sample.tracking}`,
        `line height ${sample.lineHeight}`,
        sample.hex,
      ].join(" · ")
  }
}

export function measurements(item: Reference) {
  return [item.capture?.facts, item.capture?.dark?.facts].flatMap((f, i) => {
    if (!f) return []
    const fonts = f.fonts
      .slice(0, 2)
      .map((font) =>
        [
          concise(font.family, 50),
          font.sizes.slice(0, 3).join("/"),
          font.weights.slice(0, 3).join("/"),
        ]
          .filter(Boolean)
          .join(" "),
      )
    return [
      [
        i ? "Dark" : "Light",
        f.background && `Background ${f.background}`,
        ...fonts,
        f.colors
          .slice(0, 4)
          .map((c) => c.color)
          .join(" "),
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 300),
    ]
  })
}

export function mediaFacts(clip: Recording) {
  const s = clip.signals
  if (!s) return []
  return [
    s.video?.width && s.video.height
      ? `${s.video.width}×${s.video.height} · ${s.video.frames} frames`
      : "",
    s.canvas ? "Canvas" : "",
    s.webgl ? `WebGL ${s.webgl}` : "",
    s.engine ? `Declared ${s.engine}` : "",
    s.svg ? "SVG" : "",
    s.limited ? "Partial tracking" : "",
  ].filter(Boolean)
}

const fold = (text: string) => text.normalize("NFC").toLowerCase()
export function organized(existing: readonly Organization[], entry: Organization) {
  const groups = new Map(existing.flatMap((e) => e.collections.map((c) => [fold(c), c] as const)))
  const collections = new Map<string, string>()
  for (const name of entry.collections) {
    const value = name.trim()
    if (!value) return
    const key = fold(value)
    if (!collections.has(key)) collections.set(key, groups.get(key) ?? value)
  }
  if (entry.include.some((tag) => entry.exclude.includes(tag))) return
  const rest = existing.filter((e) => e.path !== entry.path)
  if (collections.size || entry.include.length || entry.exclude.length)
    rest.push({
      ...entry,
      collections: [...collections.values()],
      include: [...new Set(entry.include)],
      exclude: [...new Set(entry.exclude)],
    })
  return rest
}

export function library(project: Project) {
  const notes = ownerNotes(project.comments)
  const metadata = new Map(project.studio?.organization?.map((e) => [e.path, e]))
  return project.references
    .flatMap((g) => g.items)
    .map((item) => {
      const rowNotes = notes.filter((n) => n.anchor.path === item.path)
      const feedback = project.studio?.feedback.filter((f) => f.anchor.path === item.path) ?? []
      const entry: Organization = metadata.get(item.path) ?? {
        path: item.path,
        collections: [],
        include: [],
        exclude: [],
      }
      const clips = [...(item.recordings ?? []), ...(item.details ?? [])].sort(
        (a, b) => b.created - a.created,
      )
      const words = [
        item.path.split("/").at(-1)?.replaceAll("_", " "),
        item.name.replaceAll("_", " "),
        ...rowNotes.map((n) => n.text),
      ].join(" ")
      const automatic = new Set(categories.filter((tag) => keywords[tag].test(words)))
      if (item.kind === "video" || item.recordings?.length) automatic.add("Motion")
      const search = [item.path, item.host, item.kind, words, ...entry.collections]
      for (const facts of [item.capture?.facts, item.capture?.dark?.facts]) {
        if (facts)
          search.push(
            facts.title,
            facts.background,
            ...facts.fonts.map((f) => f.family),
            ...facts.colors.map((c) => c.color),
          )
      }
      for (const c of clips) {
        const { sample, pagePath, element } = c.detail
        if (sample) {
          automatic.add(sample.kind === "font" ? "Typography" : "Colour")
          search.push(sampleText(sample), sample.kind === "font" ? sample.family : "")
        }
        if (c.signals?.canvas) automatic.add("Canvas")
        if (c.signals?.webgl || c.signals?.engine) automatic.add("3D & WebGL")
        if (c.signals?.svg) automatic.add("Illustration")
        search.push(
          c.theme,
          pagePath,
          element,
          ...mediaFacts(c),
          c.detail.motion?.microphone ? "microphone audio" : "",
          c.detail.motion?.fromStart ? "first visit page load" : "",
          c.studies?.length ? "pixel study" : "",
          c.signals?.marks?.length ? "owner marks" : "",

          ...(c.signals?.colors ?? []),
          ...(c.signals?.timings.map((t) => t.timing) ?? []),
        )
      }
      const tags = categories.filter(
        (tag) =>
          (automatic.has(tag) || entry.include.includes(tag)) && !entry.exclude.includes(tag),
      )
      return {
        item,
        notes: rowNotes,
        feedback,
        entry,
        clips,
        automatic,
        tags,
        search: fold(
          [...search, ...tags, tags.includes("Colour") ? "color colors colours" : ""].join(" "),
        ),
      }
    })
}

export type LibraryRow = ReturnType<typeof library>[number]
export function matches(
  row: LibraryRow,
  q: {
    query?: string | undefined
    category?: string | undefined
    collection?: string | undefined
    site?: string | undefined
    liked?: boolean | undefined
  },
) {
  return (
    (!q.site || fold(siteName(row.item.host ?? "")) === fold(siteName(q.site.trim()))) &&
    (!q.category || row.tags.some((t) => fold(t) === fold(q.category ?? ""))) &&
    (!q.collection || row.entry.collections.some((c) => fold(c) === fold(q.collection ?? ""))) &&
    (q.liked === undefined || row.feedback.some((f) => f.verdict === "like") === q.liked) &&
    fold(q.query ?? "")
      .trim()
      .split(/\s+/)
      .every((word) => row.search.includes(word))
  )
}
