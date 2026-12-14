import { useSyncExternalStore } from "react"
import type { Anchor, Feedback, Project, RoundNote } from "../shared/contract.ts"
import { sameTarget } from "../shared/contract.ts"
import { elementStatus } from "../shared/elementSnapshot.ts"
import { fileName, referenceLabel } from "../shared/paths.ts"
import { forTarget, labelOf } from "../shared/rounds.ts"
import { timecode } from "../shared/timeline.ts"
import { warning } from "./selection.ts"
import { save, visit } from "./studio.ts"

const subscribe = (update: () => void) => {
  window.addEventListener("atelier:frame-ready", update)
  return () => window.removeEventListener("atelier:frame-ready", update)
}

// The project update arrives before the replacement document is visible.
export const AnchorWarning = ({ anchor, picked }: { anchor: Anchor; picked?: boolean }) => {
  const status = useSyncExternalStore(subscribe, () => {
    if (anchor.kind !== "element") return "ok"
    const doc = document.querySelector<HTMLIFrameElement>(
      `.item[data-path="${CSS.escape(anchor.path)}"] .sheet iframe:not(.buffer)`,
    )?.contentDocument
    return doc ? elementStatus(anchor, doc) : "missing"
  })
  return status === "ok" ? null : <strong>{warning(status, picked)}</strong>
}

const sourceName = (note: RoundNote, project: Project) => {
  const { anchor } = note
  const ref = project.references.flatMap((g) => g.items).find((r) => r.path === anchor.path)
  const name = ref ? referenceLabel(ref) : anchor.path.replace(/^(boards|system)\//, "")
  return [name, labelOf(anchor, project)].join(" · ")
}

export const NoteLink = ({
  note,
  project,
  compact = false,
}: {
  note: RoundNote
  project: Project
  compact?: boolean
}) => {
  const thread = project.comments.find((t) => t.id === note.id)
  const m = note.anchor.kind === "item" && note.anchor.detail?.moment
  const context = !compact
    ? sourceName(note, project)
    : m
      ? timecode(m.startMs) + (m.endMs === undefined ? "" : `–${timecode(m.endMs)}`)
      : labelOf(note.anchor, project)
  return (
    <button
      className="note-link"
      type="button"
      title={note.text}
      onClick={() => visit(note.anchor, thread)}
    >
      <small>
        #{note.number}
        {note.status === "resolved" ? " · Resolved" : ""}
        {compact && context === "Whole item" ? "" : ` · ${context}`}
      </small>
      <span>{note.text}</span>
      <AnchorWarning anchor={note.anchor} />
    </button>
  )
}

export const NoteGroup = ({
  notes,
  project,
}: {
  notes: readonly RoundNote[]
  project: Project
}) => {
  const [first, ...rest] = notes
  if (!first) return null
  return (
    <div className="note-group">
      <NoteLink note={first} project={project} compact />
      {rest.length ? (
        <details>
          <summary>
            {rest.length} more {rest.length === 1 ? "note" : "notes"}
          </summary>
          {rest.map((n) => (
            <NoteLink key={n.id} note={n} project={project} compact />
          ))}
        </details>
      ) : null}
    </div>
  )
}

export const Picks = ({
  feedback,
  notes,
  project,
  review = false,
  plan,
}: {
  feedback: readonly Feedback[]
  notes: readonly RoundNote[]
  project: Project
  review?: boolean
  plan?: {
    excluded: readonly string[]
    toggle: (id: string) => void
  }
}) => {
  const picks = feedback.filter((f) => f.picked)
  if (!picks.length) return null
  return (
    <section className="picks">
      <h3>
        {review ? "Picked" : "Keep"} · {picks.length}
      </h3>
      {plan && notes.some((n) => picks.some((f) => sameTarget(f.anchor, n.anchor))) ? (
        <small>Uncheck a note to leave it out of this round’s instructions.</small>
      ) : null}
      {picks.map((f) => {
        const { anchor } = f
        const matches = forTarget(notes, anchor)
        const used =
          (review || plan) &&
          project.studio?.rounds.findLast((r) =>
            r.feedback.some((choice) => choice.picked && sameTarget(choice.anchor, anchor)),
          )
        return (
          <div className="pick-source" key={JSON.stringify(anchor)}>
            <div className="choice">
              <button
                type="button"
                className="entry"
                title={anchor.path}
                onClick={() => visit(anchor)}
              >
                <b>
                  <span className="chosen">★ {fileName(anchor.path).replace(/\.html$/, "")}</span> ·{" "}
                  {labelOf(anchor, project)}
                </b>
                <small>
                  {anchor.path}
                  {f.verdict === "like" ? " · Liked" : ""}
                </small>
                {used ? <small>Used in Round {used.number}</small> : null}
                <AnchorWarning anchor={anchor} picked />
              </button>
              {review || plan ? (
                <button
                  type="button"
                  aria-label="Remove pick"
                  onClick={() =>
                    void save({ action: "feedback", feedback: { ...f, picked: false } })
                  }
                >
                  ×
                </button>
              ) : null}
            </div>
            {plan ? (
              matches.map((note) => (
                <div className="pick-explanation" key={note.id}>
                  <input
                    type="checkbox"
                    aria-label={`Include note #${note.number} with pick`}
                    checked={!plan.excluded.includes(note.id)}
                    onChange={() => plan.toggle(note.id)}
                  />
                  <NoteLink note={note} project={project} compact />
                </div>
              ))
            ) : (
              <NoteGroup notes={matches} project={project} />
            )}
          </div>
        )
      })}
    </section>
  )
}
