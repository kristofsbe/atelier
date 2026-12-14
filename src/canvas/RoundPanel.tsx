import { useEffect, useState } from "react"
import type { Assignment, Project, Round, Studio } from "../shared/contract.ts"
import {
  anchorTheme,
  directions,
  frames,
  implementationHandoff,
  motionDirections,
  ownerNotes,
  previews,
  referencePriorities,
  refinements,
  roundTitle,
  targets,
} from "../shared/rounds.ts"
import { MotionControls } from "./MotionControls.tsx"
import { NoteLink, Picks } from "./Notes.tsx"
import type { PlanDraft } from "./roundDrafts.ts"
import { toast } from "./state.ts"
import { dispatch, flipFrame, focusPaths, save, visit } from "./studio.ts"

import "./rounds.css"

const toggled = (items: readonly string[], id: string) =>
  items.includes(id) ? items.filter((item) => item !== id) : [...items, id]

export const Plan = ({
  project,
  draft,
  update,
  system,
  brief,
  created,
  studio,
}: {
  project: Project
  draft: PlanDraft
  update: (draft: PlanDraft) => void
  system: boolean
  brief: string
  created: () => void
  studio: Studio
}) => {
  const [busy, setBusy] = useState(false)
  const picks = studio.feedback.filter((f) => f.picked)
  const motion = !system && !!draft.motion
  const broad = !motion && (!picks.length || !!draft.broad)
  const ideas = motion
    ? (draft.studies ?? motionDirections)
    : broad
      ? (draft.explore ?? directions)
      : (draft.refine ?? refinements)
  const { focus = "", count = broad || motion ? 2 : 1, noteIds = [] } = draft
  const { collections = [], liked = false, excludeNoteIds = [] } = draft
  const refs = referencePriorities(project.references, studio, collections, liked)
  const unavailable = collections.filter((c) => !refs.available.includes(c))
  const notes = ownerNotes(project.comments).reverse()
  const selected = notes.filter((n) => noteIds.includes(n.id))
  const available = notes.filter((n) => !noteIds.includes(n.id))
  const remove = (id: string) => update({ ...draft, noteIds: noteIds.filter((n) => n !== id) })
  const create = async () => {
    setBusy(true)
    const ok = await save({
      action: "round",
      kind: system ? "system" : "mockups",
      ...(motion ? { motion: true } : {}),
      brief,
      focus,
      directions: ideas.slice(0, count),
      noteIds,
      excludeNoteIds,
      collections,
      liked,
      broad,
    })
    setBusy(false)
    if (ok) created()
  }
  return (
    <>
      <h2>{system ? "Design system" : `Round ${studio.rounds.length + 1}`}</h2>
      <p className="brief-copy">{brief}</p>
      {!system ? (
        <>
          <div className="choice round-kind">
            <button
              type="button"
              aria-pressed={!motion}
              onClick={() => update({ ...draft, motion: false })}
            >
              Design
            </button>
            <button
              type="button"
              aria-pressed={motion}
              onClick={() => update({ ...draft, motion: true })}
            >
              Motion
            </button>
          </div>
          {motion ? (
            <p>
              Keep the composition fixed. Compare timing and easing side by side, with a shared
              playhead.
            </p>
          ) : null}
        </>
      ) : null}
      {refs.paths.length || collections.length || liked ? (
        <details className="reference-priorities">
          <summary>Priority references · {refs.priorityReferences.length}</summary>
          <small>Highlight matches from any selection. All references remain available.</small>
          <label className="line">
            <input
              type="checkbox"
              checked={liked}
              onChange={() => update({ ...draft, liked: !liked })}
            />
            Liked references
          </label>
          {[...refs.available, ...unavailable].map((c) => (
            <label key={c} className="line">
              <input
                type="checkbox"
                checked={collections.includes(c)}
                onChange={() => update({ ...draft, collections: toggled(collections, c) })}
              />
              {c}
              {unavailable.includes(c) ? " · Unavailable" : ""}
            </label>
          ))}
          {refs.priorityReferences.map((path) => (
            <button type="button" className="path" key={path} onClick={() => focusPaths([path])}>
              {path}
            </button>
          ))}
        </details>
      ) : null}
      {unavailable.length ? <p>Uncheck unavailable collections before queuing.</p> : null}
      <Picks
        feedback={studio.feedback}
        notes={notes}
        project={project}
        plan={{
          excluded: excludeNoteIds,
          toggle: (id) =>
            update({
              ...draft,
              excludeNoteIds: toggled(excludeNoteIds, id),
              noteIds: noteIds.filter((n) => n !== id),
            }),
        }}
      />
      {notes.length || noteIds.length ? (
        <section className="priorities">
          {noteIds.length ? <h3>Priority notes · {noteIds.length}</h3> : null}
          {selected.map((n) => (
            <div className="line" key={n.id}>
              <NoteLink note={n} project={project} />
              <button
                type="button"
                aria-label={`Remove note #${n.number}`}
                onClick={() => remove(n.id)}
              >
                ×
              </button>
            </div>
          ))}
          {noteIds
            .filter((id) => !notes.some((n) => n.id === id))
            .map((id) => (
              <button type="button" key={id} onClick={() => remove(id)}>
                Remove unavailable note · {id}
              </button>
            ))}
          {available.length ? (
            <details>
              <summary>Use a note in this round · {available.length}</summary>
              {available.map((n) => (
                <div className="line" key={n.id}>
                  <NoteLink note={n} project={project} />
                  <button
                    type="button"
                    className="soft"
                    aria-label={`Use note #${n.number} in round`}
                    onClick={() =>
                      update({
                        ...draft,
                        noteIds: [...noteIds, n.id],
                        excludeNoteIds: excludeNoteIds.filter((id) => id !== n.id),
                      })
                    }
                  >
                    Use
                  </button>
                </div>
              ))}
            </details>
          ) : null}
        </section>
      ) : null}
      <label>
        {motion ? "Which interaction should move?" : "What should change?"}
        <textarea
          rows={3}
          value={focus}
          onChange={(e) => update({ ...draft, focus: e.target.value })}
          placeholder={
            system
              ? "Priorities for this edition…"
              : motion
                ? "How should the navigation open? Try the timing in the selected clip."
                : !broad && count > 1
                  ? "Which one difference should the drafts test?"
                  : "Optional constraints or ideas to explore…"
          }
        />
      </label>
      {system ? (
        <p>
          One agent will turn {picks.length} picks into tokens, type, spacing, reusable components,
          states, motion and reduced motion, with a working specimen and usage notes. Each edition
          has its own files.
        </p>
      ) : (
        <>
          <h3>Agents</h3>
          {picks.length && !motion ? (
            <label className="line">
              <input
                type="checkbox"
                checked={broad}
                onChange={(e) => update({ ...draft, broad: e.target.checked })}
              />
              Explore broadly around the picks
            </label>
          ) : null}
          {!motion && !broad && count > 1 ? (
            <p>
              Keep the picks and content the same. Describe the one difference to test in each
              direction.
            </p>
          ) : null}
          <div className="numbers">
            {[1, 2, 3, 4].map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={count === n}
                onClick={() => update({ ...draft, count: n })}
              >
                {n}
              </button>
            ))}
          </div>
          {ideas.slice(0, count).map((idea, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed slots A through D
            <label key={i}>
              Direction {String.fromCharCode(65 + i)}
              <textarea
                rows={3}
                value={idea}
                onChange={(e) =>
                  update({
                    ...draft,
                    [motion ? "studies" : broad ? "explore" : "refine"]: ideas.map((v, k) =>
                      k === i ? e.target.value : v,
                    ),
                  })
                }
              />
            </label>
          ))}
        </>
      )}
      <p>
        Every agent gets the brief, references, earlier work and feedback, including resolved notes.
      </p>
      <div className="queue-button">
        <button
          className="primary full"
          type="button"
          disabled={
            busy ||
            unavailable.length > 0 ||
            selected.length !== noteIds.length ||
            (system && !picks.length)
          }
          onClick={() => void create()}
        >
          {system ? "Queue system" : "Queue round"}
        </button>
        <p>Next, copy a ready-to-send instruction for T3.</p>
      </div>
    </>
  )
}

const Flip = ({ project, round }: { project: Project; round: Round }) => {
  const [active, setActive] = useState<string>()
  useEffect(() => {
    const reset = () => setActive(undefined)
    window.addEventListener("atelier:show", reset)
    return () => window.removeEventListener("atelier:show", reset)
  }, [])
  const system = round.kind === "system"
  const present = new Set(frames(project).map((f) => f.path))
  const previous = project.studio?.rounds.findLast(
    (r) => r.kind === "mockups" && !!r.motion === !!round.motion && r.number < round.number,
  )
  const drafts =
    round.jobs.length === 1 && previous ? [...previous.jobs, ...round.jobs] : round.jobs
  const options = system
    ? (project.studio?.rounds ?? [])
        .filter((r) => r.kind === "system" && r.number <= round.number)
        .map((r) => ({
          name: `Round ${r.number}`,
          path: previews(r).find((p) => p.endsWith("/specimen.html")),
        }))
    : drafts.map((j) => ({ name: j.id, path: j.outputs[0] }))
  const ready = options.flatMap(({ name, path }) =>
    path && present.has(path) ? [{ name, path }] : [],
  )
  if (ready.length < 2 || !ready.some((o) => previews(round).includes(o.path))) return null
  return (
    <div className="flip">
      <small>{system ? "Flip specimens" : "Flip drafts"} · same zoom and position</small>
      <div className="numbers">
        {(system ? ready.slice(-2) : ready).map(({ name, path }) => (
          <button
            key={path}
            type="button"
            aria-pressed={active === path}
            onClick={() => {
              flipFrame(active, path)
              setActive(path)
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

const ReturnToQueue = ({ job }: { job: Assignment }) => {
  const [confirm, setConfirm] = useState(false)
  const { agent, finished, claimedAt } = job
  if (!agent) return null
  if (!confirm)
    return (
      <button type="button" className="soft" onClick={() => setConfirm(true)}>
        {finished !== null ? "Reopen job" : "Release claim"}
      </button>
    )
  return (
    <div className="return-job">
      <p>
        Stop the worker in T3 first. Return {job.id} to the queue? Existing files stay in place and
        the next worker can edit them.
      </p>
      <div className="line">
        <button type="button" className="soft" onClick={() => setConfirm(false)}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            setConfirm(false)
            void save(
              finished !== null
                ? { action: "reopen", job: job.id, agent, finished }
                : { action: "release", job: job.id, agent, claimedAt },
            )
          }}
        >
          {finished !== null ? "Reopen" : "Release"}
        </button>
      </div>
    </div>
  )
}

const time = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  })

export const Jobs = ({ project, round }: { project: Project; round: Round }) => {
  const [fallback, setFallback] = useState("")
  const copy = async (text: string) => {
    setFallback("")
    try {
      await navigator.clipboard.writeText(text)
      toast("Copied. Paste into T3 in this project.")
    } catch {
      setFallback(text)
    }
  }
  const available = round.jobs.filter((j) => !j.agent).length
  const files = targets(project).map((f) => f.path)
  const saves = new Map(targets(project).map((f) => [f.path, f.changedAt]))
  const rules = previews(round).find((path) => path.endsWith("/DESIGN.md"))
  const notes = round.notes?.toReversed() ?? []
  return (
    <>
      <div className="line spread">
        <h2>{roundTitle(round)}</h2>
        <button
          type="button"
          className="soft"
          onClick={() => focusPaths(previews(round), true) || toast("Waiting for files.")}
        >
          Compare
        </button>
      </div>
      <p className="brief-copy">{round.focus || round.brief}</p>
      {round.motion || round.kind === "system" ? (
        <MotionControls
          key={round.number}
          paths={previews(round).filter(
            (p) => files.includes(p) && (round.motion || p.endsWith("/specimen.html")),
          )}
          specimen={round.kind === "system"}
        />
      ) : null}
      <Flip project={project} round={round} />
      {round.kind === "system" && round.jobs.every((j) => j.finished !== null) ? (
        <button
          type="button"
          className="primary full"
          onClick={() => void copy(implementationHandoff(project.root, round))}
        >
          Copy implementation handoff
        </button>
      ) : null}
      {rules && files.includes(rules) ? (
        <button type="button" className="path" onClick={() => focusPaths([rules])}>
          ↗ How picks shaped this system · DESIGN.md
        </button>
      ) : null}
      <details>
        <summary>Brief &amp; sources</summary>
        <p>{round.brief}</p>
        {round.broad ? <p>Explore broadly around the picks.</p> : null}
        <Picks feedback={round.feedback} project={project} notes={notes} />
        {notes.some((n) => n.priority) ? <h3>Priority notes</h3> : null}
        {notes
          .filter((n) => n.priority)
          .map((n) => (
            <NoteLink project={project} key={n.id} note={n} />
          ))}
        {round.priorityReferences ? (
          <>
            <h3>Priority references · {round.priorityReferences.length}</h3>
            <small>
              {[...(round.collections ?? []), ...(round.liked ? ["Liked references"] : [])].join(
                " · ",
              )}
            </small>
            {round.priorityReferences.map((p) => (
              <button className="path" type="button" key={p} onClick={() => focusPaths([p])}>
                {p}
              </button>
            ))}
            <h3>Other references</h3>
          </>
        ) : null}
        {round.references
          .filter((p) => !round.priorityReferences?.includes(p))
          .map((p) => (
            <button className="path" type="button" key={p} onClick={() => focusPaths([p])}>
              {p}
            </button>
          ))}
        {round.feedback
          .filter((f) => !f.picked)
          .map((f) => (
            <button
              className="path"
              type="button"
              key={JSON.stringify(f.anchor)}
              onClick={() => visit(f.anchor)}
            >
              {f.verdict} {f.anchor.path}{" "}
              {f.anchor.kind === "element" ? f.anchor.selector : anchorTheme(f.anchor, project)}
            </button>
          ))}
      </details>
      {available ? (
        <div className="handoff">
          <b>Send to T3 Code</b>
          <p>
            Paste into a thread in this project with Atelier MCP enabled. Only queued jobs are
            included.
          </p>
          <button
            className="primary full"
            type="button"
            onClick={() => void copy(dispatch(project.root, round))}
          >
            {available > 1 ? "Copy coordinator instruction" : "Copy agent instruction"}
          </button>
          <details className="setup">
            <summary>Connect Atelier MCP</summary>
            <p>
              In T3 Settings → Tools, add a stdio server named <code>atelier</code>. Use the
              absolute path to Atelier’s built <code>dist/cli.js</code> as the command and{" "}
              <code>mcp</code> as the only argument. Keep this project’s server running.
            </p>
            <p>
              To choose providers yourself, paste each job into a separate thread in this checkout.
            </p>
          </details>
        </div>
      ) : null}
      {fallback ? (
        <textarea
          aria-label="Instruction"
          value={fallback}
          readOnly
          onFocus={(e) => e.target.select()}
        />
      ) : null}
      <h3>Assignments · {round.jobs.length}</h3>
      {round.jobs.map((j) => {
        const lastSave = Math.max(0, ...j.outputs.map((p) => saves.get(p) ?? 0))
        return (
          <div className="job" key={j.id}>
            <div className="line spread">
              <b>
                {j.id} {j.agent ? `· ${j.agent}` : ""}
              </b>
              <span className={j.finished ? "status done" : "status"}>
                {j.finished ? "Finished" : j.agent ? "Claimed" : "Queued"}
              </span>
            </div>
            {j.claimedAt ? <small>Claimed · {time(j.claimedAt)}</small> : null}
            {lastSave ? (
              <small>Last save · {time(lastSave)}</small>
            ) : j.agent ? (
              <small>No files saved yet</small>
            ) : null}
            <p>{j.direction}</p>
            {j.outputs.map((p) =>
              p.endsWith(".css") ? (
                <small key={p}>{p}</small>
              ) : (
                <button
                  type="button"
                  className="path"
                  key={p}
                  disabled={!files.includes(p)}
                  onClick={() => focusPaths([p])}
                >
                  {files.includes(p) ? "↗ " : ""}
                  {p}
                </button>
              ),
            )}
            {!j.agent ? (
              <button
                type="button"
                className="soft"
                onClick={() => void copy(dispatch(project.root, round, j.id))}
              >
                Copy job {j.id}
              </button>
            ) : (
              <ReturnToQueue key={JSON.stringify([j.agent, j.claimedAt, j.finished])} job={j} />
            )}
          </div>
        )
      })}
    </>
  )
}
