import { useMemo, useState } from "react"
import type { Recording } from "../shared/contract.ts"
import { type ListeningRequest, listenRoute, type Receipt } from "../shared/listen.ts"
import { type Session, siteOf } from "../shared/sessions.ts"

export function GenerateNotes({
  clip,
  session,
  pause,
}: {
  clip: Recording
  session: Session
  pause: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [receipt, setReceipt] = useState<Receipt>()
  const parts = useMemo(
    () => session.chapters.map((c) => c.clip).filter((c) => c.detail.motion?.microphone),
    [session],
  )
  const canGroup = parts.length > 1 && parts.length <= 24
  const grouped = canGroup && all
  const selected = grouped ? parts : [clip]
  const start = async () => {
    if (busy) return
    setBusy(true)
    setError("")
    const request: ListeningRequest = {
      detail: clip.detail.id,
      scope: grouped ? "session" : "clip",
      parts: selected.map((c) => c.detail.id),
    }
    try {
      const response = await fetch(listenRoute, {
        method: "POST",
        headers: { "content-type": "application/json", "x-atelier-confirm": "listen" },
        body: JSON.stringify(request),
      })
      const data = await response.json()
      if (!response.ok)
        setError(data.error || "Could not start T3. Copy the listening request instead.")
      else {
        setReceipt(data)
        setConfirm(false)
      }
    } catch {
      setError("No confirmation from Atelier. Check T3 before retrying.")
    } finally {
      setBusy(false)
    }
  }
  if (!confirm)
    return (
      <div className="line">
        <button
          type="button"
          onClick={() => {
            pause()
            setConfirm(true)
            setError("")
          }}
        >
          Generate annotations
        </button>
        {receipt ? (
          <small role="status">
            Started in T3 ·{" "}
            {receipt.link ? (
              <a href={receipt.link} target="_blank" rel="noreferrer">
                {receipt.title}
              </a>
            ) : (
              receipt.title
            )}
            . Review drafts here as they arrive.
          </small>
        ) : null}
      </div>
    )
  return (
    <section className="listening-confirm" aria-label="Generate spoken annotations">
      <div className="line">
        <b>Generate annotations</b>
        {canGroup ? (
          <select
            aria-label="Recordings to analyse"
            disabled={busy}
            value={all ? "session" : "clip"}
            onChange={(event) => setAll(event.target.value === "session")}
          >
            <option value="clip">This part only</option>
            <option value="session">All narrated parts ({parts.length})</option>
          </select>
        ) : null}
      </div>
      <p>{selected.map(siteOf).join(" → ")}</p>
      <small>
        Starts a T3 Code thread with Codex (Astra 6.3 high). Your configured provider may process
        audio, video and page measurements from these parts. Provider usage applies. You choose
        which drafts become notes.
      </small>
      <div className="line">
        <button type="button" className="primary" disabled={busy} onClick={start}>
          {busy ? "Starting…" : "Start in T3"}
        </button>
        <button type="button" disabled={busy} onClick={() => setConfirm(false)}>
          Cancel
        </button>
      </div>
      {error ? <small role="alert">{error}</small> : null}
    </section>
  )
}
