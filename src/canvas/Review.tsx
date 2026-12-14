import { useAtom, useAtomValue } from "@effect/atom-react"
import type { Project, Studio } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { labelOf, ownerNotes } from "../shared/rounds.ts"
import { DetailPreview } from "./Detail.tsx"
import { AnchorWarning, Picks } from "./Notes.tsx"
import {
  anchorNow,
  clear,
  selectedTarget,
  selectItem,
  selectionParent,
  selectParent,
} from "./selection.ts"
import {
  composingAtom,
  openThreadAtom,
  registry,
  selectionAtom,
  showResolvedAtom,
} from "./state.ts"
import { save, visit } from "./studio.ts"

export const ReviewBar = ({ studio, project }: { studio: Studio; project: Project }) => {
  const selected = useAtomValue(selectionAtom)
  if (!selected) return null
  const { anchor } = selected
  const ref = project.references.flatMap((g) => g.items).find((r) => r.path === anchor.path)
  const capture =
    anchor.kind === "item" && anchor.theme === "dark" ? ref?.capture?.dark : ref?.capture
  const f = studio.feedback.find((f) => selectedTarget(f.anchor, anchor))
  const change = (verdict: "like" | "dislike" | "pick") => {
    const current = anchorNow()
    if (!current) return
    const picked = verdict === "pick" ? !f?.picked : verdict === "like" && !!f?.picked
    const value =
      verdict === "pick"
        ? f?.verdict === "dislike"
          ? null
          : (f?.verdict ?? null)
        : f?.verdict === verdict
          ? null
          : verdict
    void save({ action: "feedback", feedback: { anchor: current, picked, verdict: value } })
  }
  return (
    <div className="review-bar ui">
      {anchor.kind === "item" && anchor.detail ? (
        <DetailPreview
          anchor={anchor}
          src={
            capture?.png && ref
              ? designUrl(capture.png, capture.capturedAt ?? ref.version)
              : undefined
          }
        />
      ) : (
        <strong title={anchor.path}>
          {anchor.kind === "item" ? labelOf(anchor, project) : selected.name}
        </strong>
      )}
      {anchor.kind === "element" && selectionParent() ? (
        <button type="button" onClick={selectParent} title="Select the enclosing group or section">
          ↑ Parent
        </button>
      ) : null}
      {anchor.kind === "element" ? (
        <button type="button" onClick={() => selectItem(anchor.path, null)}>
          Whole frame
        </button>
      ) : null}
      <button type="button" aria-pressed={f?.verdict === "like"} onClick={() => change("like")}>
        Like
      </button>
      <button
        type="button"
        className="dislike"
        aria-pressed={f?.verdict === "dislike"}
        onClick={() => change("dislike")}
      >
        Dislike
      </button>
      {!anchor.path.startsWith("references/") && anchor.path.endsWith(".html") ? (
        <button
          type="button"
          className="pick"
          aria-pressed={!!f?.picked}
          onClick={() => change("pick")}
        >
          {f?.picked ? "★ Picked" : "☆ Pick"}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          registry.set(openThreadAtom, null)
          registry.set(composingAtom, true)
        }}
      >
        Comment
      </button>
      <button type="button" aria-label="Clear selection" onClick={clear}>
        ×
      </button>
    </div>
  )
}

export const Review = ({ project, studio }: { project: Project; studio: Studio }) => {
  const reactions = studio.feedback.filter((f) => !f.picked)
  const [resolved, setResolved] = useAtom(showResolvedAtom)
  return (
    <>
      <h2>Review</h2>
      <p>
        Select any element or click a frame label. Pick the parts to combine, then add notes with C.
      </p>
      <Picks
        feedback={studio.feedback}
        notes={ownerNotes(project.comments).reverse()}
        project={project}
        review
      />
      {reactions.length ? <h3>Likes and dislikes · {reactions.length}</h3> : null}
      {!studio.feedback.length ? <p>No choices yet.</p> : null}
      {reactions.map((f) => (
        <div className="choice" key={JSON.stringify(f.anchor)}>
          <button type="button" className="entry" onClick={() => visit(f.anchor)}>
            <span>{f.verdict === "like" ? "Like" : "Dislike"}</span>
            <b>{labelOf(f.anchor, project)}</b>
            <small>{f.anchor.path}</small>
            <AnchorWarning anchor={f.anchor} />
          </button>
          <button
            type="button"
            aria-label="Remove choice"
            onClick={() =>
              void save({ action: "feedback", feedback: { ...f, picked: false, verdict: null } })
            }
          >
            ×
          </button>
        </div>
      ))}
      <h3>Threads · {project.comments.length}</h3>
      <label className="line">
        <input type="checkbox" checked={resolved} onChange={() => setResolved(!resolved)} /> Show
        resolved pins
      </label>
      {[...project.comments].reverse().map((t) => (
        <button type="button" className="entry" key={t.id} onClick={() => visit(t.anchor, t)}>
          <span>
            #{t.number} · {t.status} · {labelOf(t.anchor, project)}
          </span>
          <b>{t.messages[0]?.text}</b>
          <small>{t.anchor.path}</small>
          <AnchorWarning anchor={t.anchor} />
        </button>
      ))}
    </>
  )
}
