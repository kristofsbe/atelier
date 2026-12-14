import { createHash } from "node:crypto"
import path from "node:path"
import { Effect, FileSystem, Schema } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import {
  containsRegion,
  detailAnchor,
  MAX_STUDIES,
  motionPath,
  type ProposalBatch,
  type ProposedNote,
  Recording,
  type RecordingAction,
} from "../shared/contract.ts"
import type { Comments } from "./Comments.ts"

export type Edit = RecordingAction | (ProposalBatch & { action: "propose" })
export class EditError extends Schema.TaggedError<EditError>()("EditError", {
  message: Schema.String,
}) {}
const error = (message: string) => new EditError({ message })
const valid = (
  note: ProposalBatch["notes"][number],
  motion: NonNullable<Recording["detail"]["motion"]>,
) =>
  !!note.text.trim() &&
  (note.endMs ?? note.startMs) <= motion.ms &&
  (note.endMs === undefined || note.endMs > note.startMs) &&
  (!note.region || containsRegion(motion.box, note.region))

// Run under the project lock. Only the server can supply the media and reference identity.
export const editRecording = Effect.fn("editRecording")(function* (
  design: string,
  current: Recording,
  input: Edit,
  comments: typeof Comments.Service,
) {
  const fs = yield* FileSystem.FileSystem
  const { detail } = current
  const manifest = path.join(design, ".atelier", "details", `${detail.id}.json`)
  if ((yield* fs.realPath(manifest)) !== manifest) return yield* error("Invalid recording path.")
  const source = yield* fs.readFileString(manifest)
  const raw = yield* Effect.try(() => JSON.parse(source))
  const stored = yield* Schema.decodeUnknownEffect(Recording)(raw)
  if (
    stored.path !== current.path ||
    stored.url !== current.url ||
    stored.detail.id !== detail.id ||
    stored.created !== current.created
  )
    return yield* error("The recording changed. Reopen Atelier.")
  let next: Recording = stored
  let message = "Saved."
  if (input.action === "theme") {
    if (!detail.tab)
      return yield* error("Only Chrome tab samples and recordings can be relabelled.")
    next = { ...stored, theme: input.theme, originalTheme: stored.originalTheme ?? stored.theme }
  } else {
    const motion = detail.motion
    const media = path.join(design, motionPath(detail))
    if (!motion || (yield* fs.realPath(media)) !== media || (yield* fs.stat(media)).type !== "File")
      return yield* error("Choose an existing recording.")
    const drafts = [...(stored.drafts ?? [])]
    const reviewed = stored.reviewed ?? []
    if (input.action === "study") {
      const { study } = input
      const clip = stored.detail.motion
      if (
        !clip ||
        !containsRegion(clip.box, study.region) ||
        study.samples.some(
          ({ ms, point }) =>
            ms > clip.ms ||
            (point &&
              (point.x < clip.box.x ||
                point.y < clip.box.y ||
                point.x >= clip.box.x + clip.box.width ||
                point.y >= clip.box.y + clip.box.height)),
        )
      )
        return yield* error("Keep study times and positions inside the recorded clip.")
      const studies = [...(stored.studies ?? [])]
      const key = JSON.stringify(study)
      const index = studies.findIndex((s) => JSON.stringify(s) === key)
      if (input.remove) {
        if (index >= 0) studies.splice(index, 1)
      } else if (index < 0) {
        if (studies.length >= MAX_STUDIES)
          return yield* error(`This clip holds ${MAX_STUDIES} studies. Remove one to save another.`)
        studies.push(study)
      }
      next = { ...stored, studies }
    } else if (input.action === "propose") {
      if (input.agent.trim().toLowerCase() === "owner")
        return yield* error("Use your own agent label. The owner label is reserved.")
      let count = 0
      for (const note of input.notes) {
        if (!valid(note, motion))
          return yield* error(
            "Provide text and a time or ordered range inside the clip. Keep regions inside the recording box.",
          )
        const text = note.text.trim()
        const id = createHash("sha256")
          .update(JSON.stringify([detail.id, note.startMs, note.endMs, note.region, text]))
          .digest("hex")
          .slice(0, 32)
        if (reviewed.includes(id) || drafts.some((d) => d.id === id)) continue
        drafts.push({ ...note, agent: input.agent, id, text })
        count++
      }
      if (drafts.length > 48)
        return yield* error("Review pending suggestions first. Each clip holds up to 48 drafts.")
      message = `Added ${count} ${count === 1 ? "draft" : "drafts"}. ${drafts.length} pending in Replay. No comments were posted.`
      next = { ...stored, drafts }
    } else {
      const draft: ProposedNote | undefined = drafts.find((d) => d.id === input.id)
      if (!draft) return yield* error("This suggestion has already been reviewed.")
      if (input.action === "approve") {
        if (!valid(input, motion)) return yield* error("Check the text, recording time and region.")
        const { startMs, endMs, region, text } = input
        const anchor = detailAnchor({
          ...stored,
          detail: { ...detail, moment: { startMs, endMs, region } },
        })
        // Approval is idempotent even if the manifest write fails after the thread is saved.
        yield* comments
          .create(anchor, text, "owner", { id: draft.id, agent: draft.agent })
          .pipe(Effect.mapError((e) => error(e.message)))
      }
      next = {
        ...stored,
        drafts: drafts.filter((d) => d.id !== input.id),
        reviewed: [...reviewed, input.id].slice(-256),
      }
    }
  }
  yield* writeAtomic(
    manifest,
    JSON.stringify({
      ...raw,
      theme: next.theme,
      originalTheme: next.originalTheme,
      drafts: next.drafts,
      reviewed: next.reviewed,
      studies: next.studies,
    }),
  )
  return { next, message }
})
