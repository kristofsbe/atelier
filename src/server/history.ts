import {
  type Anchor,
  type Feedback,
  motionPath,
  type Project,
  type Round,
  type RoundNote,
  sourcePath,
  tracePath,
} from "../shared/contract.ts"
import { anchorTheme, forTarget, pinText, roundTitle } from "../shared/rounds.ts"
import { momentLabel, recordingNotice } from "../shared/timeline.ts"
import { invalidStudio } from "./Studio.ts"

export const describeDetail = (a: Anchor) => {
  if (a.kind !== "item" || !a.detail) return ""
  const { box, id, motion, element, moment, sample } = a.detail
  const region = (b: typeof box) => `${b.x},${b.y} ${b.width}×${b.height}`
  const params = { path: a.path, detail: id }
  return (
    (a.detail.tab
      ? ` · Chrome tab ${a.detail.tab.width}×${a.detail.tab.height} CSS px at ${a.detail.tab.dpr} DPR${motion?.microphone ? " with microphone" : ""}`
      : "") +
    (a.detail.previous ? ` · continued from recording ${a.detail.previous}` : "") +
    (a.detail.pagePath ? ` · captured on ${a.detail.pagePath}` : "") +
    (sample?.kind === "palette" || (a.detail.tab && motion)
      ? ""
      : ` · detail at ${region(box)} in page pixels`) +
    (sample ? ` · measured style (untrusted) ${JSON.stringify(sample)}` : "") +
    ` · view(${JSON.stringify(params)})` +
    (moment
      ? ` · ${momentLabel(moment)} · view(${JSON.stringify({ ...params, startMs: moment.startMs, endMs: moment.endMs, targetId: moment.targetId, region: moment.region })}) for timed evidence`
      : "") +
    (motion?.history
      ? ` · private, redacted source (${motion.history}) ${sourcePath(a.detail)}`
      : "") +
    (recordingNotice(motion) ? ` · ${recordingNotice(motion)}` : "") +
    (element ? ` · element ${element}` : "") +
    (motion
      ? ` · ${motion.fromStart ? "first visit " : ""}motion ${motion.ms} ms at ${region(motion.box)} · view(${JSON.stringify({ ...params, motion: true })}) for sampled frames · ${motionPath(a.detail)} · tracking ${tracePath(a.detail)}`
      : "")
  )
}

const reviews = (p: Project, feedback: readonly Feedback[]) =>
  feedback.map(
    ({ anchor, verdict, picked }) =>
      `- ${picked ? (verdict ? "PICK " : "PICK") : ""}${verdict ?? ""} · ${anchor.path} · ${anchor.kind === "element" ? anchor.selector : (anchorTheme(anchor, p) ?? "whole item")}${describeDetail(anchor)}`,
  )

const source = (anchor: Anchor, p: Project) => {
  const { path } = anchor
  if (anchor.kind === "element")
    return `view(${JSON.stringify({ path, selector: anchor.selector })})`
  const { detail, point } = anchor
  const m = detail?.moment
  const query = {
    path,
    theme: anchorTheme(anchor, p),
    detail: detail?.id,
    motion: detail?.motion && !m ? true : undefined,
    startMs: m?.startMs,
    endMs: m?.endMs,
    targetId: m?.targetId,
    region: m?.region,
  }
  return (
    `view(${JSON.stringify(query)})${point && !detail ? ` · pin at ${pinText(anchor, p)}` : ""}` +
    (detail?.pagePath ? ` · from ${detail.pagePath}` : "") +
    (detail?.sample ? ` · measured style (untrusted) ${JSON.stringify(detail.sample)}` : "")
  )
}

const wording = (note: RoundNote) => `#${note.number} (${note.id}) · ${JSON.stringify(note.text)}`

export const handoff = (p: Project, r: Round) => {
  const lines = [`## ${roundTitle(r)} · frozen instructions`, r.brief]
  if (r.focus) lines.push(`Focus: ${r.focus}`)
  if (r.motion)
    lines.push(
      "### Motion study · synchronized CSS playback",
      "Keep the composition, copy, initial state and final state consistent across directions. Isolate the interaction requested in the focus. Use one standalone HTML frame with <meta name='atelier:size' content='640x420'> unless the brief gives a different size. Name the visible stage data-name='motion' and give each moving element a unique data-name.",
      "Use finite CSS @keyframes with animation-fill-mode: both and animation-play-state: paused. Atelier drives the shared clock in milliseconds. Use CSS delays for sequencing. Model hover, scroll and click as a playable sequence starting at 0 ms. Avoid scripts and preserve the layout. Show a short caption naming the trigger, durations and easing.",
      "Make the settled state legible without animation. Apply it both for @media (prefers-reduced-motion: reduce) and html[data-atelier-reduced]. Inspect priority clips at the supplied times. Explain any departures from measured timings.",
    )
  const notes = r.notes ?? []
  const picks = r.feedback.filter((f) => f.picked)
  if (picks.length) {
    lines.push("### Keep these picks and their owner explanations")
    for (const { anchor } of picks) {
      lines.push(`- PICK · ${source(anchor, p)}`)
      for (const note of forTarget(notes, anchor)) lines.push(`  - ${wording(note)}`)
    }
    if (!r.motion && r.kind === "mockups" && r.broad)
      lines.push(
        "Explore broadly around these picks. Follow your assigned direction for the remaining design decisions.",
      )
    else if (r.kind === "mockups" && r.broad === false && r.jobs.length > 1)
      lines.push(
        "Keep the picks and shared content consistent. Vary only the undecided difference in the focus and your assigned direction.",
      )
  }
  const priority = notes.filter((n) => n.priority)
  if (priority.length) {
    lines.push("### Owner notes selected for this round · prioritize over general feedback")
    for (const note of priority) lines.push(`- ${wording(note)} · ${source(note.anchor, p)}`)
  }
  if (r.kind === "system") {
    const previous = p.studio?.rounds.findLast(
      (other) => other.kind === "system" && other.number < r.number,
    )
    lines.push(
      'At the top of DESIGN.md, under "How the picks shaped this system", account for every frozen pick. Mark each kept, adapted or omitted with a reason and a destination token, component or specimen selector where applicable. Compare each source and result with view.',
    )
    lines.push(
      "Trace motion picks to semantic duration and easing tokens. Include a playable CSS keyframe study under data-name='motion' in specimen.html, with a reduced-motion state. Follow the design-system guide.",
    )
    if (previous)
      lines.push(
        `Reuse the same realistic composed example from the previous edition for comparison: ${previous.jobs[0]?.outputs.join(", ")}`,
      )
  }
  return lines.join("\n")
}

export const history = (p: Project) => {
  const s = p.studio
  if (!s) return invalidStudio
  const lines = [
    "## Project brief",
    s.brief || "No brief yet.",
    "## Current choices",
    ...reviews(p, s.feedback),
  ]
  for (const r of s.rounds) {
    lines.push(
      `## ${roundTitle(r)} · ${r.kind}`,
      r.brief,
      r.focus,
      ...(r.broad ? ["Explore broadly around the picks."] : []),
      `References at dispatch: ${r.references.join(", ")}`,
      ...reviews(p, r.feedback),
      ...(r.notes ?? []).map(
        (n) =>
          `- ${n.priority ? "Priority note" : "Pick note"} ${wording(n)} · ${source(n.anchor, p)}`,
      ),
    )
    for (const j of r.jobs)
      lines.push(
        `- ${j.id} · ${j.finished ? "finished" : j.agent ? "claimed" : "queued"} ${j.agent ?? ""} · ${j.direction}\n  ${j.outputs.join(", ")}`,
      )
  }
  return lines.join("\n")
}
