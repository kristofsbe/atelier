import {
  type Anchor,
  type Feedback,
  motionPath,
  type Project,
  sourcePath,
  tracePath,
} from "../shared/contract.ts"
import { anchorTheme, roundTitle } from "../shared/rounds.ts"
import { momentLabel, recordingNotice } from "../shared/timeline.ts"
import { invalidStudio } from "./Studio.ts"

export const describeDetail = (a: Anchor) => {
  if (a.kind !== "item" || !a.detail) return ""
  const { box, id, motion, element, moment } = a.detail
  const region = (b: typeof box) => `${b.x},${b.y} ${b.width}×${b.height}`
  const params = { path: a.path, detail: id }
  return (
    ` · detail at ${region(box)} in page pixels · view(${JSON.stringify(params)})` +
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
      `References at dispatch: ${r.references.join(", ")}`,
      ...reviews(p, r.feedback),
    )
    for (const j of r.jobs)
      lines.push(
        `- ${j.id} · ${j.finished ? "finished" : j.agent ? "claimed" : "queued"} ${j.agent ?? ""} · ${j.direction}\n  ${j.outputs.join(", ")}`,
      )
  }
  return lines.join("\n")
}
