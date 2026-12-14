import path from "node:path"
import { Context, Effect, FileSystem, Layer, Schema, Semaphore } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR, isInside, normalizeDesignPath } from "../project/paths.ts"
import {
  type Assignment,
  type Project,
  type Round,
  Studio,
  type StudioAction,
  sameTarget,
  type WorkAction,
} from "../shared/contract.ts"
import { organized } from "../shared/library.ts"
import {
  currentTheme,
  ownerNotes,
  referencePriorities,
  systemDirection,
  targets,
} from "../shared/rounds.ts"
import { cleanAnchor } from "./Comments.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { SessionLog } from "./SessionLog.ts"

export class StudioError extends Schema.TaggedError<StudioError>()("StudioError", {
  message: Schema.String,
}) {}
const error = (message: string) => new StudioError({ message })
const empty: Studio = { version: 1, brief: "", rounds: [], feedback: [] }
const assignedFiles = (kind: Round["kind"], number: number, i: number, folder: string) => {
  const id = `${number}${String.fromCharCode(65 + i)}`
  const names =
    kind === "system"
      ? ["specimen.html", "components.html", "theme.css", "DESIGN.md"]
      : [`${id}.html`]
  return { id, outputs: names.map((n) => `${folder}/${n}`) }
}
// Do not dispatch arbitrary paths even if rounds.json was edited outside Atelier.
const validDestinations = (studio: Studio) =>
  studio.feedback.every((f) => normalizeDesignPath(f.anchor.path) === f.anchor.path) &&
  studio.rounds.every((round, index) => {
    if (
      round.number !== index + 1 ||
      round.feedback.some((f) => normalizeDesignPath(f.anchor.path) !== f.anchor.path) ||
      round.notes?.some((n) => normalizeDesignPath(n.anchor.path) !== n.anchor.path) ||
      round.references.some((p) => normalizeDesignPath(p) !== p || !p.startsWith("references/")) ||
      round.priorityReferences?.some((p) => !round.references.includes(p)) ||
      round.jobs.length < 1 ||
      round.jobs.length > (round.kind === "system" ? 1 : 4)
    )
      return false
    return round.jobs.every((job, i) => {
      const base = round.kind === "system" ? "system" : "boards"
      const folder = job.outputs[0]?.split("/")[1]
      if (
        !folder ||
        !new RegExp(`^round-${String(round.number).padStart(2, "0")}(-new)*$`).test(folder)
      )
        return false
      const expected = assignedFiles(round.kind, round.number, i, `${base}/${folder}`)
      return (
        job.id === expected.id &&
        job.outputs.length === expected.outputs.length &&
        expected.outputs.every((name, k) => job.outputs[k] === name)
      )
    })
  })
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Studio))
export const invalidStudio =
  "Cannot read design/rounds.json. Check the file format and permissions before continuing."
type Change = StudioAction | WorkAction

export class StudioStore extends Context.Service<
  StudioStore,
  {
    readonly current: Effect.Effect<Studio | null>
    readonly change: (
      action: Change,
      project: Project,
    ) => Effect.Effect<Assignment | Round | Studio, StudioError>
  }
>()("atelier/server/StudioStore") {
  static readonly layer = Layer.effect(
    StudioStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const log = yield* SessionLog
      const root = yield* fs.realPath(path.join(yield* ProjectRoot, DESIGN_DIR))
      const file = path.join(root, "rounds.json")
      const lock = yield* Semaphore.make(1)
      // These timestamps also guard against stale confirmations after a rapid reclaim.
      let lastTransition = 0
      const timestamp = () => {
        lastTransition = Math.max(Date.now(), lastTransition + 1)
        return lastTransition
      }
      const current = Effect.gen(function* () {
        if (!(yield* fs.exists(file))) return empty
        if ((yield* fs.realPath(file)) !== file) return null
        const studio = yield* decode(yield* fs.readFileString(file))
        return validDestinations(studio) ? studio : null
      }).pipe(Effect.orElseSucceed(() => null))

      const change = (a: Change, project: Project) =>
        lock.withPermit(
          Effect.gen(function* () {
            const fileState = yield* current
            if (!fileState) return yield* error(invalidStudio)
            const previous = {
              ...fileState,
              feedback: fileState.feedback.map((f) => ({
                ...f,
                anchor: currentTheme(f.anchor, project.references),
              })),
            }
            let next: Studio = previous
            let result: Round | Assignment | undefined
            switch (a.action) {
              case "brief":
                next = { ...previous, brief: a.brief.trim() }
                break
              case "organize": {
                if (!project.references.some((g) => g.items.some((r) => r.path === a.entry.path)))
                  return yield* error("This reference is missing. Refresh and try again.")
                const organization = organized(previous.organization ?? [], a.entry)
                if (!organization)
                  return yield* error("Check your categories and collection names.")
                next = { ...previous, organization }
                break
              }
              case "feedback": {
                const anchor = cleanAnchor(a.feedback.anchor)
                if (!anchor) return yield* error("Invalid review target.")
                const feedback = previous.feedback.filter((f) => !sameTarget(f.anchor, anchor))
                if (a.feedback.picked || a.feedback.verdict) {
                  if (!targets(project).some((t) => t.path === anchor.path))
                    return yield* error("This file is missing. Check the canvas and try again.")
                  if (
                    a.feedback.picked &&
                    (!anchor.path.endsWith(".html") ||
                      anchor.path.startsWith("references/") ||
                      a.feedback.verdict === "dislike")
                  )
                    return yield* error("Pick a frame or element you want to keep.")
                  feedback.push({ ...a.feedback, anchor })
                }
                next = { ...previous, feedback }
                break
              }
              case "round": {
                const brief = a.brief.trim()
                if (!brief) return yield* error("Add a project brief first.")
                const system = a.kind === "system"
                const picks = previous.feedback.filter((f) => f.picked)
                if (system && !picks.length)
                  return yield* error("Pick at least one frame or element for the system.")
                if (picks.some((f) => !targets(project).some((t) => t.path === f.anchor.path)))
                  return yield* error("Restore missing picks or remove them from Review first.")
                const ids = new Set(a.noteIds)
                const excluded = new Set(a.excludeNoteIds)
                const notes = ownerNotes(project.comments).flatMap((note) => {
                  const priority = ids.delete(note.id)
                  const pick = picks.find((f) => sameTarget(f.anchor, note.anchor))
                  if (!priority && (!pick || excluded.has(note.id))) return []
                  return [{ ...note, priority }]
                })
                if (ids.size || notes.some((n) => cleanAnchor(n.anchor)?.path !== n.anchor.path))
                  return yield* error(
                    "A note is no longer available. Check the notes in your plan.",
                  )
                const collections = [...new Set(a.collections)]
                const liked = a.liked ?? false
                const { paths, available, priorityReferences } = referencePriorities(
                  project.references,
                  previous,
                  collections,
                  liked,
                )
                if (collections.some((c) => !available.includes(c)))
                  return yield* error(
                    "A collection is no longer available. Check the reference priorities.",
                  )
                const directions = system ? [systemDirection] : a.directions.map((d) => d.trim())
                if (
                  !directions.length ||
                  directions.length > 4 ||
                  directions.some((d) => !d) ||
                  new Set(directions.map((d) => d.toLowerCase())).size !== directions.length
                )
                  return yield* error("Give each of 1–4 agents a distinct direction.")
                const number = previous.rounds.length + 1
                const base = system ? "system" : "boards"
                const parent = path.join(root, base)
                if ((yield* fs.exists(parent)) && (yield* fs.realPath(parent)) !== parent)
                  return yield* error(`Use a local design/${base} folder.`)
                let folder = `${base}/round-${String(number).padStart(2, "0")}`
                while (yield* fs.exists(path.join(root, folder))) folder += "-new"
                const jobs = directions.map((direction, i) => ({
                  ...assignedFiles(a.kind, number, i, folder),
                  direction,
                  agent: null,
                  finished: null,
                }))
                const round: Round = {
                  number,
                  kind: a.kind,
                  ...(!system && a.motion ? { motion: true } : {}),
                  created: Date.now(),
                  brief,
                  focus: a.focus.trim(),
                  references: paths,
                  ...(collections.length || liked
                    ? { priorityReferences, collections, liked }
                    : {}),
                  // Preserve pick snapshots for drift checks. Reactions only need their target.
                  feedback: previous.feedback.map((f) =>
                    !f.picked && f.anchor.kind === "element"
                      ? { ...f, anchor: { ...f.anchor, html: "" } }
                      : f,
                  ),
                  notes,
                  ...(!system && picks.length ? { broad: a.broad ?? false } : {}),
                  jobs,
                }
                next = { ...previous, brief, rounds: [...previous.rounds, round] }
                result = round
                break
              }
              default: {
                const round = previous.rounds.find((r) =>
                  a.action === "release" || a.action === "reopen"
                    ? r.jobs.some((j) => j.id === a.job)
                    : r.number === a.round,
                )
                if (!round) return yield* error("Unknown round. Call overview for assignments.")
                const agent = a.agent.trim()
                const label = agent.normalize("NFC").toLowerCase()
                if (
                  (a.action === "claim" || a.action === "finish") &&
                  (!agent || label === "owner" || /\p{Cc}/u.test(agent))
                )
                  return yield* error(
                    "Provide a distinct agent label. Owner is reserved for the canvas.",
                  )
                const job = round.jobs.find((j) =>
                  a.job !== undefined
                    ? j.id === a.job
                    : a.action === "claim" && !j.agent && j.finished === null,
                )
                if (!job || (a.action !== "reopen" && job.finished !== null))
                  return yield* error(
                    "No matching unfinished assignment. Call overview to check the queue.",
                  )
                if (a.action === "claim") {
                  if (a.job === job.id && job.agent === agent) return job
                  if (
                    job.agent ||
                    round.jobs.some((j) => j.agent?.trim().normalize("NFC").toLowerCase() === label)
                  )
                    return yield* error(
                      "Assignment or agent label already taken. Check overview and use a unique label.",
                    )
                  result = { ...job, agent, claimedAt: timestamp() }
                } else {
                  if (job.agent !== agent)
                    return yield* error(
                      "The agent label does not match the current assignment. Check overview.",
                    )
                  if (a.action === "release" || a.action === "reopen") {
                    if (
                      a.action === "reopen"
                        ? job.finished !== a.finished
                        : a.claimedAt !== undefined && job.claimedAt !== a.claimedAt
                    )
                      return yield* error("This assignment has changed. Check its current status.")
                    const { claimedAt: _, ...queued } = job
                    result = { ...queued, agent: null, finished: null }
                  } else {
                    for (const p of job.outputs) {
                      const output = path.resolve(root, p)
                      const valid = yield* Effect.gen(function* () {
                        if (!isInside(root, output) || (yield* fs.realPath(output)) !== output)
                          return false
                        const stat = yield* fs.stat(output)
                        return stat.type === "File" && stat.size > 0
                      }).pipe(Effect.orElseSucceed(() => false))
                      if (!valid)
                        return yield* error(
                          `Missing, empty or unsafe output: design/${p}. Save all assigned files before finishing.`,
                        )
                    }
                    result = { ...job, finished: timestamp() }
                  }
                }
                const updated = result
                next = {
                  ...previous,
                  rounds: previous.rounds.map((r) =>
                    r === round ? { ...r, jobs: r.jobs.map((j) => (j === job ? updated : j)) } : r,
                  ),
                }
              }
            }
            yield* writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`)
            yield* log.event(`studio.${a.action}`, { action: a, result })
            return result ?? next
          }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.mapError((e) =>
              e instanceof StudioError
                ? e
                : error("Could not save design/rounds.json. Check the project permissions."),
            ),
          ),
        )
      return StudioStore.of({ current, change })
    }),
  )
}
