import { Schema } from "effect"
import { useEffect, useMemo, useState } from "react"
import type { Recording } from "../shared/contract.ts"
import {
  ListeningInfo,
  type ListeningRequest,
  listeningBrief,
  listenRoute,
  maxListeningParts,
  type Receipt,
} from "../shared/listen.ts"
import { type Session, siteOf } from "../shared/sessions.ts"
import { canvasFetch } from "./instance.ts"

export function GenerateNotes({
  root,
  clip,
  session,
  pause,
}: {
  root: string
  clip: Recording
  session: Session
  pause: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState<"copy" | "start">()
  const [error, setError] = useState("")
  const [info, setInfo] = useState<ListeningInfo>()
  const [copy, setCopy] = useState<"copied" | "manual">()
  const [receipt, setReceipt] = useState<Receipt>()
  const parts = useMemo(
    () => session.chapters.map((c) => c.clip).filter((c) => c.detail.motion?.microphone),
    [session],
  )
  const canGroup = parts.length > 1 && parts.length <= maxListeningParts
  const grouped = canGroup && all
  const selected = grouped ? parts : [clip]
  useEffect(() => {
    if (!confirm) return
    const controller = new AbortController()
    fetch(listenRoute, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const data = Schema.decodeUnknownSync(ListeningInfo)(await response.json())
        if (!controller.signal.aborted) setInfo(data)
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setInfo({
            error: "Could not check the T3 settings. Reopen this panel or copy the request.",
          })
      })
    return () => controller.abort()
  }, [confirm])
  const target = info && "target" in info ? info.target : undefined
  const copyRequest = async () => {
    setBusy("copy")
    try {
      await navigator.clipboard.writeText(listeningBrief(root, selected))
      setCopy("copied")
    } catch {
      setCopy("manual")
    } finally {
      setBusy(undefined)
    }
  }
  const start = async () => {
    if (busy || !target) return
    setBusy("start")
    setError("")
    const request: ListeningRequest = {
      detail: clip.detail.id,
      scope: grouped ? "session" : "clip",
      parts: selected.map((c) => c.detail.id),
    }
    try {
      const response = await canvasFetch(listenRoute, {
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
      setBusy(undefined)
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
            setInfo(undefined)
            setCopy(undefined)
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
            disabled={!!busy}
            value={all ? "session" : "clip"}
            onChange={(event) => {
              setAll(event.target.value === "session")
              setCopy(undefined)
              setError("")
            }}
          >
            <option value="clip">This part only</option>
            <option value="session">All narrated parts ({parts.length})</option>
          </select>
        ) : null}
      </div>
      <p>{selected.map(siteOf).join(" → ")}</p>
      <small>
        {target ? `Starts a T3 Code thread with ${target}. ` : null}
        Your provider may process audio, video and page measurements from these parts. Provider
        usage applies. You choose which drafts become notes.
      </small>
      <div className="line">
        <button type="button" className="primary" disabled={!!busy || !target} onClick={start}>
          {busy === "start" ? "Starting…" : "Start in T3"}
        </button>
        <button type="button" disabled={!!busy} onClick={copyRequest}>
          Copy listening request
        </button>
        <button type="button" disabled={!!busy} onClick={() => setConfirm(false)}>
          Cancel
        </button>
      </div>
      {copy === "copied" ? <small role="status">Copied · paste in T3</small> : null}
      {copy === "manual" ? (
        <textarea
          readOnly
          aria-label="Listening request"
          rows={4}
          value={listeningBrief(root, selected)}
          onFocus={(event) => event.target.select()}
        />
      ) : null}
      {info && "error" in info ? <small role="alert">{info.error}</small> : null}
      {error ? <small role="alert">{error}</small> : null}
    </section>
  )
}
