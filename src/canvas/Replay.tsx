import { useAtomValue } from "@effect/atom-react"
import { Schema } from "effect"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  type Box,
  type Detail,
  type ItemAnchor,
  type Moment,
  motionPath,
  sourcePath,
  Trace,
  tracePath,
} from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import {
  activitySummary,
  atTime,
  momentLabel,
  recordingNotice,
  timecode,
  timelines,
  visibleAt,
} from "../shared/timeline.ts"
import { create } from "./comments.ts"
import { fitFilm, ReplayFilm } from "./ReplayFilm.tsx"
import { projectAtom } from "./state.ts"

export const Replay = ({ anchor, detail }: { anchor: ItemAnchor; detail: Detail }) => {
  const project = useAtomValue(projectAtom)
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [view, setView] = useState(fitFilm)
  const [open, setOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [ms, setMs] = useState(0)
  const [start, setStart] = useState<number>()
  const [end, setEnd] = useState<number>()
  const [region, setRegion] = useState<Box>()
  const [marking, setMarking] = useState(false)
  const [target, setTarget] = useState<number>()
  const [text, setText] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [trace, setTrace] = useState<Trace>({ samples: [], frames: [], pointer: [] })
  const tracks = useMemo(() => timelines(trace, detail), [trace, detail])
  const active = tracks.find((t) => t.id === target)
  const sample = active && atTime(active, ms)
  const visible = visibleAt(tracks, ms)
  const elsewhere = tracks.filter((t) => t.states.length && !atTime(t, ms))
  const duration = detail.motion?.ms ?? 0
  const area = detail.motion?.box
  const pointer = trace.pointer.findLast((s) => s.ms <= ms + (trace.frames[0] ?? 0))
  const seek = useCallback((time: number) => {
    const v = video.current
    if (!v) return
    v.pause()
    setMs(time)
    v.currentTime = time / 1000
  }, [])
  const show = useCallback(
    (moment?: Moment) => {
      dialog.current?.showModal()
      setOpen(true)
      setView(fitFilm)
      setMarking(false)
      setRegion(moment?.region)
      setStart(moment?.endMs === undefined ? undefined : moment.startMs)
      setEnd(moment?.endMs)
      setTarget(moment ? moment.targetId : detail.element ? 0 : undefined)
      if (moment) {
        if (video.current) video.current.preload = "auto"
        seek(moment.startMs)
      } else void video.current?.play().catch(() => setError("Could not play this recording."))
    },
    [detail.element, seek],
  )
  useEffect(() => {
    if (anchor.detail?.moment) show(anchor.detail.moment)
  }, [anchor, show])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const update = () => {
      const time = Math.min(duration, Math.round((video.current?.currentTime ?? 0) * 1000))
      if (end !== undefined && time >= end) {
        seek(start ?? 0)
        return
      }
      setMs(time)
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [playing, start, end, duration, seek])
  useEffect(() => {
    if (!open || trace.frames.length) return
    const controller = new AbortController()
    fetch(designUrl(tracePath(detail), 1), { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => setTrace(Schema.decodeUnknownSync(Trace)(data)))
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Tracking unavailable. You can still add a time note.")
      })
    return () => controller.abort()
  }, [detail, open, trace.frames.length])
  if (!area) return null
  const activity = activitySummary(trace.activity, end === undefined ? ms : (start ?? ms), end)
  const moment: Moment = {
    region,
    startMs: start ?? ms,
    endMs: end,
    targetId: target,
    name: active?.name,
  }
  const submit = async () => {
    if (marking || saving || !text.trim()) return
    setSaving(true)
    const thread = await create(text.trim(), { ...anchor, detail: { ...detail, moment } })
    if (thread) setText("")
    else setError("Could not save your note.")
    setSaving(false)
  }
  return (
    <>
      <button type="button" className="soft" onClick={() => show(detail.moment)}>
        ▶ Replay · {Math.round(duration / 100) / 10}s
      </button>
      <dialog
        className="replay"
        ref={dialog}
        onClose={() => {
          video.current?.pause()
          setOpen(false)
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="line spread">
          <b>
            {anchor.theme === "dark" ? "Dark" : "Light"} ·{" "}
            {detail.motion?.fromStart ? "First visit" : "Recorded motion"} · {timecode(ms)}
          </b>
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        {recordingNotice(detail.motion) ? <small>{recordingNotice(detail.motion)}</small> : null}
        <ReplayFilm
          area={area}
          marking={marking}
          setMarking={setMarking}
          region={region}
          setRegion={setRegion}
          visible={visible}
          pointer={pointer}
          target={target}
          pick={setTarget}
          pause={() => video.current?.pause()}
          view={view}
          setView={setView}
        >
          <video
            ref={video}
            muted
            loop={end === undefined}
            onEnded={() => {
              if (start !== undefined && end !== undefined) seek(start)
            }}
            playsInline
            preload="none"
            src={designUrl(motionPath(detail), 1)}
            onPlay={() => {
              setMarking(false)
              setPlaying(true)
            }}
            onPause={() => setPlaying(false)}
            onError={() => setError("Could not load this recording.")}
          />
        </ReplayFilm>
        <div className="line">
          <button
            type="button"
            onClick={() => {
              const v = video.current
              if (!v) return
              if (playing) v.pause()
              else {
                if (start !== undefined && end !== undefined && (ms < start || ms >= end))
                  seek(start)
                void v.play().catch(() => setError("Could not play this recording."))
              }
            }}
          >
            {playing ? "Pause" : "Play"}
          </button>
          <input
            aria-label="Replay time"
            type="range"
            min={0}
            max={duration}
            step={1}
            value={ms}
            onChange={(e) => seek(e.currentTarget.valueAsNumber)}
          />
          {timecode(duration)}
        </div>
        <div className="line">
          <select
            aria-label="Tracked element"
            value={target ?? ""}
            onChange={(e) => {
              video.current?.pause()
              const id = e.target.value === "" ? undefined : Number(e.target.value)
              setTarget(id)
              const first = elsewhere.find((t) => t.id === id)?.states[0]
              if (first) seek(first.ms)
            }}
          >
            <option value="">
              {tracks.length ? "Click video or choose element" : "Time only"}
            </option>
            {visible.map(({ track: t }) => (
              <option key={t.id} value={t.id}>
                {t.name} · #{t.id}
              </option>
            ))}
            {elsewhere.length ? (
              <optgroup label="Jump to first appearance">
                {elsewhere.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · #{t.id} · {timecode(t.states[0]?.ms ?? 0)}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
          {target !== undefined ? (
            <button type="button" onClick={() => setTarget(undefined)}>
              Clear target
            </button>
          ) : null}
          {start === undefined ? (
            <button
              type="button"
              onClick={() => {
                video.current?.pause()
                setStart(ms)
              }}
            >
              Mark start
            </button>
          ) : (
            <>
              {end === undefined ? (
                <button
                  type="button"
                  disabled={ms <= start}
                  onClick={() => {
                    video.current?.pause()
                    setEnd(ms)
                  }}
                >
                  Mark end
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setStart(undefined)
                  setEnd(undefined)
                }}
              >
                Clear range
              </button>
            </>
          )}
        </div>
        <div className="line">
          <textarea
            rows={1}
            placeholder="Comment on this moment"
            value={text}
            onFocus={() => video.current?.pause()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!playing && (start === undefined || end !== undefined)) void submit()
              }
            }}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="primary"
            disabled={
              marking ||
              playing ||
              saving ||
              !text.trim() ||
              (start !== undefined && end === undefined)
            }
            onClick={submit}
          >
            Save note
          </button>
        </div>
        <small>
          {momentLabel(moment)}
          {start !== undefined && end === undefined ? " · Scrub forward and mark the end" : ""}
        </small>
        {error ? <p>{error}</p> : null}
        {project?.comments.map((t) => {
          const d = t.anchor.kind === "item" ? t.anchor.detail : undefined
          const m = d?.moment
          return d?.id === detail.id && m ? (
            <button type="button" className="time-note" key={t.id} onClick={() => show(m)}>
              #{t.number} · {momentLabel(m)} · {t.messages[0]?.text}
            </button>
          ) : null
        })}
        {activity.length ? (
          <details className="activity">
            <summary>
              Sampled page JavaScript · {end === undefined ? "current moment" : "marked range"}
            </summary>
            <pre>{activity.join("\n")}</pre>
          </details>
        ) : null}
        {active ? (
          <details open>
            <summary>
              {active.name} · #{active.id}
              {active.nodeId ? ` · source node ${active.nodeId}` : ""}
            </summary>
            {sample?.css.backingSize ? (
              <p>
                Canvas surface. The recording shows its pixels. The rendering API and shader are
                unknown.
              </p>
            ) : null}
            {sample ? (
              <pre>
                {[
                  `At ${sample.ms} ms · x ${sample.box.x}, y ${sample.box.y} · ${sample.box.width}×${sample.box.height}`,
                  ...Object.entries(sample.css).map(([k, v]) => `${k}: ${v}`),
                  ...sample.svg.map((s) => `${s.node} ${s.transform} ${s.d}`),
                ].join("\n")}
              </pre>
            ) : (
              <p>Outside the recorded view at this time.</p>
            )}
          </details>
        ) : null}
        {trace.limited ? <small>Visual tracking was sampled or truncated.</small> : null}
        {detail.motion?.history ? (
          <details>
            <summary>
              Private HTML and CSS history
              {detail.motion.history === "partial" ? " · incomplete" : ""}
            </summary>
            <code>design/{sourcePath(detail)}</code>
            <p>
              Open this local file as text. Node IDs link the changes to the recording. Some content
              is redacted.
            </p>
          </details>
        ) : null}
      </dialog>
    </>
  )
}
