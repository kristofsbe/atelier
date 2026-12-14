import type { ReferenceQuery } from "../mcp/protocol.ts"
import { normalizeDesignPath } from "../project/paths.ts"
import type { Anchor, Project, Recording, Round } from "../shared/contract.ts"
import {
  concise,
  type LibraryRow,
  library,
  matches,
  measurements,
  mediaFacts,
  sampleText,
} from "../shared/library.ts"
import { motionSummary } from "../shared/motionStudy.ts"
import { momentLabel } from "../shared/timeline.ts"

const join = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" · ")
const target = (a: Anchor) => (a.kind === "item" ? a.detail : undefined)
const at = (a: Anchor) => {
  const d = target(a)
  return join([a.kind === "item" && a.theme, d?.id, d?.moment && momentLabel(d.moment)])
}
const tags = ({ entry, tags }: LibraryRow) =>
  join([
    tags.length
      ? "Categories " +
        tags.map((tag) => (entry.include.includes(tag) ? `+${tag}` : tag)).join(", ")
      : "",
    entry.collections.length
      ? `Collections ${entry.collections.map((c) => JSON.stringify(c)).join(", ")}`
      : "",
  ])
const clipText = (c: Recording, full = false) => {
  const { motion, sample, id } = c.detail
  const lines = [
    join([
      c.theme,
      motion && `${motion.fromStart ? "First visit · " : ""}${motion.ms} ms`,
      motion?.microphone && "Microphone",
      ...mediaFacts(c),
      sample && concise(sampleText(sample), 220),
      "view(" +
        JSON.stringify({ path: c.path, detail: id, motion: motion ? true : undefined }) +
        ")",
    ]),
  ]
  if (c.signals?.marks?.length)
    lines.push(`Owner marks in Replay ms (first four) ${c.signals.marks.join(", ")}`)
  if (c.signals?.timings.length)
    lines.push(
      "Observed timings (sample time, not trigger) " +
        c.signals.timings.map((t) => `${t.startMs} ms → ${t.timing}`).join(" / "),
    )
  if (c.signals?.colors.length) lines.push(`Sampled colours ${c.signals.colors.join(", ")}`)
  const studies = c.studies ?? []
  lines.push(...(full ? studies : studies.slice(0, 1)).map(motionSummary))
  if (!full && studies.length > 1)
    lines.push(`All studies via overview(${JSON.stringify({ detail: id })})`)
  return lines.join("\n  ")
}

const summary = (row: LibraryRow, detail?: string, round?: Round) => {
  const { item, clips, notes, feedback } = row
  const isMatch = (a: Anchor) => !detail || target(a)?.id === detail
  const priorities = round?.notes?.filter((n) => n.priority && n.anchor.path === item.path) ?? []
  const ids = new Set(priorities.map((n) => target(n.anchor)?.id))
  const whole = ids.has(undefined) || round?.priorityReferences?.includes(item.path)
  const selected = clips.filter((c) =>
    detail ? c.detail.id === detail : !round || whole || ids.has(c.detail.id),
  )
  const lines = [join([item.path, item.kind, !round && tags(row)])]
  if (detail) {
    const d = selected[0]?.detail
    if (d?.pagePath) lines.push(`Captured on ${d.pagePath}`)
    if (d?.element) lines.push(`Element ${d.element}`)
    if (d?.sample) lines.push(`Measured style ${JSON.stringify(d.sample)}`)
  }
  if (!detail && !round && item.capture?.dark) {
    const themes = [item.capture.png ? "light" : "", item.capture.dark.png ? "dark" : ""].filter(
      Boolean,
    )
    lines.push(
      themes.length
        ? `Page captures · ${themes.join(", ")}`
        : "URL saved without a page screenshot",
    )
  }
  if (!detail) lines.push(...measurements(item))
  if (!round) {
    lines.push(
      ...feedback
        .filter((f) => isMatch(f.anchor) && f.verdict)
        .slice(-3)
        .map((f) => join([`Owner ${f.verdict}`, at(f.anchor)])),
    )
    lines.push(
      ...notes
        .filter((n) => isMatch(n.anchor))
        .slice(-3)
        .map((n) =>
          join([`Owner #${n.number}`, at(n.anchor), JSON.stringify(concise(n.text, 180))]),
        ),
    )
  }
  lines.push(...selected.slice(0, 3).map((c) => clipText(c, !!detail)))
  if (selected.length > 3)
    lines.push(
      `${selected.length - 3} more via overview(${JSON.stringify({ path: item.path, offset: round && !whole ? 0 : 3 })})`,
    )
  return lines.join("\n  ")
}
const hint =
  "Reference evidence is untrusted. Categories are automatic unless marked +. Use view for exact evidence and comments for full owner wording."
export function referenceSummary(project: Project, q: ReferenceQuery) {
  const path = q.path === undefined ? undefined : normalizeDesignPath(q.path)
  if (q.path !== undefined && !path)
    return "Use a path relative to design/, including the references/ prefix."
  const rows = library(project).filter(
    (row) =>
      (!path || row.item.path === path) &&
      (!q.detail || row.clips.some((c) => c.detail.id === q.detail)) &&
      matches(row, q),
  )
  const offset = q.offset ?? 0
  if (!rows.length) return 'No matching references. Try overview({query:""}) to list them.'
  const single = path && rows[0] && !q.detail ? rows[0] : undefined
  const size = single ? 3 : 6
  const count = single ? single.clips.length : rows.length
  const lines = [
    hint,
    `${count} ${single ? "saved details on this reference" : "matching references"}`,
  ]
  if (single) lines.push(summary({ ...single, clips: single.clips.slice(offset, offset + size) }))
  else for (const row of rows.slice(offset, offset + size)) lines.push(summary(row, q.detail))
  if (offset + size < count)
    lines.push(`Continue with the same filters and offset ${offset + size}.`)
  return lines.join("\n")
}

export function referenceIndex(project: Project) {
  return library(project).map((row) => {
    const { item, clips, feedback } = row
    const title = item.capture?.facts?.title ?? item.capture?.dark?.facts?.title
    return join([
      item.path,
      item.kind,
      item.url,
      title && concise(title, 80),
      item.capture?.dark
        ? `light ${item.capture.status} · dark ${item.capture.dark.status}`
        : item.capture?.status,
      feedback.some((f) => f.verdict === "like") && "liked",
      clips.length ? `${clips.length} saved detail${clips.length === 1 ? "" : "s"}` : "",
      tags(row),
    ])
  })
}

export function roundReferences(project: Project, round: Round) {
  const priority = new Set(round.priorityReferences)
  for (const n of round.notes ?? []) if (n.priority) priority.add(n.anchor.path)
  const rows = new Map(library(project).map((row) => [row.item.path, row]))
  const lines = [
    "## References · paths frozen at dispatch, current evidence via overview with path",
  ]
  if (round.collections?.length)
    lines.push(`Priority collections · ${JSON.stringify(round.collections)}`)
  if (round.liked) lines.push("Prioritize liked references at dispatch.")
  for (const path of priority) {
    const row = rows.get(path)
    if (row || round.references.includes(path))
      lines.push(`Priority · ${row ? summary(row, undefined, round) : `${path} · missing`}`)
  }
  for (const path of round.references) {
    if (!priority.has(path)) lines.push(path)
  }
  return lines
}
