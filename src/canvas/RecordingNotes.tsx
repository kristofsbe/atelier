import { useState } from "react"
import {
  detailAnchor,
  type ItemAnchor,
  type Moment,
  type Recording,
  type RecordingAction,
  Routes,
} from "../shared/contract.ts"
import { momentLabel } from "../shared/timeline.ts"
import { canvasFetch } from "./instance.ts"
import { toast } from "./state.ts"
import { visit } from "./studio.ts"

async function update(change: RecordingAction) {
  const res = await canvasFetch(Routes.recording, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  })
  if (!res.ok) throw Error((await res.json()).error ?? "Recording update failed.")
}

export function TabTheme({ anchor }: { anchor: ItemAnchor }) {
  const detail = anchor.detail
  if (!detail?.tab) return null
  return (
    <select
      aria-label="Correct tab theme"
      title="Correct this saved tab’s theme"
      value={anchor.theme}
      onChange={async (event) => {
        const theme = event.target.value === "dark" ? "dark" : "light"
        try {
          await update({ action: "theme", path: anchor.path, detail: detail.id, theme })
          visit({ ...anchor, theme })
        } catch {
          toast("Could not correct this theme.")
        }
      }}
    >
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  )
}

export function RecordingNotes({
  clip,
  show,
  moment,
  ready,
}: {
  clip: Recording
  show: (m: Moment) => void
  moment: Moment
  ready: boolean
}) {
  const [selected, select] = useState("")
  const [text, edit] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const notes = clip.drafts ?? []
  const draft = notes.find((n) => n.id === selected)
  const decide = async (approve: boolean) => {
    if (!draft || busy) return
    setBusy(true)
    const key = { path: clip.path, detail: clip.detail.id, id: draft.id }
    try {
      const { startMs, endMs, region } = moment
      await update(
        approve
          ? { ...key, action: "approve", startMs, endMs, region, text }
          : { ...key, action: "dismiss" },
      )
      select("")
      setError("")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not review this note.")
    } finally {
      setBusy(false)
    }
  }
  if (!notes.length) return null
  return (
    <section className="spoken">
      <div className="line">
        <select
          aria-label="Proposed notes"
          value={draft?.id ?? ""}
          onChange={(e) => {
            const note = notes.find((n) => n.id === e.target.value)
            select(e.target.value)
            if (note) {
              show(note)
              edit(note.text)
              setError("")
            }
          }}
        >
          <option value="">{notes.length} proposed · select to review</option>
          {notes.map((n) => (
            <option key={n.id} value={n.id}>
              {momentLabel(n)} · {n.text.slice(0, 65)}
            </option>
          ))}
        </select>
      </div>
      {draft ? (
        <>
          <small>Proposed by {draft.agent} · Approval uses the time and area shown above.</small>
          <textarea
            rows={2}
            maxLength={2000}
            aria-label="Proposed note text"
            value={text}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="line">
            <button
              type="button"
              className="primary"
              disabled={!ready || busy || !text.trim()}
              onClick={() => decide(true)}
            >
              Approve note
            </button>
            <button type="button" disabled={busy} onClick={() => show(draft)}>
              Restore time &amp; area
            </button>
            <button type="button" disabled={busy} onClick={() => decide(false)}>
              Dismiss
            </button>
          </div>
          {error ? <small>{error}</small> : null}
        </>
      ) : null}
    </section>
  )
}

export const linkedMoment = (clip: Recording) =>
  visit({ ...detailAnchor(clip), detail: { ...clip.detail, moment: { startMs: 0 } } })
