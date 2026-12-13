import type { Feedback, Project, RoundNote } from "../shared/contract.ts"
import { fileName, referenceLabel } from "../shared/paths.ts"
import { forTarget, labelOf } from "../shared/rounds.ts"
import { timecode } from "../shared/timeline.ts"
import { save, visit } from "./studio.ts"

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
        {compact && context === "Whole item" ? "" : ` · ${context}`}
      </small>
      <span>{note.text}</span>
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
}: {
  feedback: readonly Feedback[]
  notes: readonly RoundNote[]
  project: Project
  review?: boolean
}) => {
  const picks = feedback.filter((f) => f.picked)
  if (!picks.length) return null
  return (
    <section className="picks">
      <h3>
        {review ? "Picked" : "Keep"} · {picks.length}
      </h3>
      {picks.map((f) => {
        const { anchor } = f
        const matches = forTarget(notes, anchor)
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
              </button>
              {review ? (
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
            <NoteGroup notes={matches} project={project} />
          </div>
        )
      })}
    </section>
  )
}
