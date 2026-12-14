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
  markerLanding,
  momentLabel,
  pageAt,
  pagePosition,
  pagesDuring,
  pointerAt,
  recordingNotice,
  tabContent,
  timecode,
  timelines,
  visibleAt,
} from "../shared/timeline.ts"
import { create } from "./comments.ts"
import { linkedMoment, RecordingNotes } from "./RecordingNotes.tsx"
import { fitFilm, ReplayFilm } from "./ReplayFilm.tsx"
import { projectAtom } from "./state.ts"

const muteKey = "atelier.replay.muted"
function readMute() {
  try {
    return sessionStorage.getItem(muteKey) === "true"
  } catch {
    return false
  }
}

export const Replay = ({ anchor, detail }: { anchor: ItemAnchor; detail: Detail }) => {
  const project = useAtomValue(projectAtom)
  const dialog = useRef<HTMLDialogElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [raster, setRaster] = useState<{ width: number; height: number }>()
  const [view, setView] = useState(fitFilm)
  const [open, setOpen] = useState(false)
  const narrated = detail.motion?.microphone === true
  const [muted, setMuted] = useState(readMute)
  const [playing, setPlaying] = useState(false)
  const [ms, setMs] = useState(0)
  const [start, setStart] = useState<number>()
  const [end, setEnd] = useState<number>()
  const [region, setRegion] = useState<Box>()
  const [marking, setMarking] = useState(false)
  const [selected, setTarget] = useState<number>()
  const [text, setText] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [trace, setTrace] = useState<Trace>({ samples: [], frames: [], pointer: [] })
  const tracks = useMemo(() => timelines(trace, detail), [trace, detail])
  const from = end === undefined ? ms : (start ?? ms)
  const pages = pagesDuring(trace, from, end ?? from)
  // Scrubbing into another document must not attach an old element to a
  // new time note. A marked range can still include the earlier selection.
  const chosen = tracks.find((t) => t.id === selected)
  const source = chosen?.states[0]
  const doc = !detail.tab && source && pageAt(trace, source.ms)?.document
  const active = doc && !pages.some((p) => p.document === doc) ? undefined : chosen
  const target = active?.id
  const sample = active && atTime(active, ms)
  const visible = visibleAt(tracks, ms)
  const elsewhere = tracks.filter((t) => t.states.length && !atTime(t, ms))
  const clips = useMemo(
    () => project?.references.flatMap((g) => g.items.flatMap((r) => r.recordings ?? [])) ?? [],
    [project],
  )
  const clip = clips.find((r) => r.detail.id === detail.id)
  const links = clips.filter(
    (r) => r.detail.id === detail.previous || r.detail.previous === detail.id,
  )
  const duration = detail.motion?.ms ?? 0
  const area = detail.motion?.box
  const page = pageAt(trace, ms)
  const markers = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!page) return
    const row = markers.current
    const current = row?.querySelector<HTMLButtonElement>('[aria-current="step"]')
    if (!row || !current) return
    const left = current.offsetLeft
    const right = left + current.offsetWidth
    if (left < row.scrollLeft) row.scrollLeft = left
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth
  }, [page])
  const seek = useCallback((time: number) => {
    const v = video.current
    if (!v) return
    v.pause()
    setMs(time)
    v.currentTime = time / 1000
  }, [])
  const play = () => {
    void video.current?.play().catch((e) => {
      // Seeking or closing while the first frame loads interrupts play().
      if (e.name !== "AbortError") setError("Could not play this recording.")
    })
  }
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
      }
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
  const measure = ({ currentTarget: v }: React.SyntheticEvent<HTMLVideoElement>) => {
    if (detail.tab && v.videoWidth && v.videoHeight)
      setRaster({ width: v.videoWidth, height: v.videoHeight })
  }
  // Expand the padded video around its center inside the existing film.
  // All overlays, hit testing and zoom remain in the original CSS viewport.
  const content = detail.tab && raster && tabContent(detail.tab, raster.width, raster.height)
  const activity = activitySummary(trace.activity, from, end, pages)
  const origin = pagePosition(trace, area, ms, region ?? area)
  const box = sample && pagePosition(trace, area, ms, sample.box)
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
      <button
        type="button"
        className="soft"
        onClick={() => {
          show(detail.moment)
          play()
        }}
      >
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
            {detail.tab
              ? "Chrome tab"
              : detail.motion?.fromStart
                ? "First visit"
                : "Recorded motion"}{" "}
            · {timecode(ms)}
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
          pointer={pointerAt(trace, ms)}
          target={target}
          pick={setTarget}
          pause={() => video.current?.pause()}
          view={view}
          setView={setView}
        >
          <video
            ref={video}
            onLoadedMetadata={measure}
            onResize={measure}
            style={
              content && raster
                ? {
                    height: "100%",
                    objectFit: "fill",
                    transform: `scale(${raster.width / content.width},${raster.height / content.height})`,
                  }
                : undefined
            }
            muted={!narrated || muted}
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
                play()
              }
            }}
          >
            {playing ? "Pause" : "Play"}
          </button>
          {narrated ? (
            <button
              type="button"
              aria-label="Sound"
              aria-pressed={!muted}
              title={muted ? "Unmute narration" : "Mute narration"}
              onClick={() => {
                setMuted(!muted)
                try {
                  sessionStorage.setItem(muteKey, String(!muted))
                } catch {
                  // The control still works when browser storage is blocked.
                }
              }}
            >
              {muted ? "Sound off" : "Sound on"}
            </button>
          ) : null}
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
        {links.length || trace.focus?.length ? (
          <section className="page-markers" aria-label="Tab changes">
            {links.map((c) => (
              <button
                type="button"
                key={c.detail.id}
                onClick={() => {
                  dialog.current?.close()
                  linkedMoment(c)
                }}
              >
                {c.detail.id === detail.previous ? "← Previous" : "Next →"} ·{" "}
                {URL.canParse(c.url) ? new URL(c.url).host : c.path}
              </button>
            ))}
            {trace.focus?.map((e) => (
              <button
                type="button"
                key={`${e.ms}-${e.away}`}
                onClick={() => show({ startMs: e.ms })}
              >
                {e.away ? "Away" : "Returned"} · {timecode(e.ms)}
              </button>
            ))}
          </section>
        ) : null}
        {trace.marks?.length ? (
          <section className="page-markers" aria-label="Owner marks">
            {trace.marks.map((t) => (
              <button type="button" key={t} onClick={() => show({ startMs: t })}>
                Mark · {timecode(t)}
              </button>
            ))}
          </section>
        ) : null}
        {trace.pages && trace.pages.length > 1 ? (
          <section className="page-markers" ref={markers} aria-label="Page timeline">
            {trace.pages.map((marker, i) => {
              const landing = markerLanding(trace, i, duration)
              return (
                <button
                  type="button"
                  key={`${marker.document}-${marker.ms}-${marker.kind}-${marker.path}`}
                  aria-current={page === marker ? "step" : undefined}
                  title={`Document ${marker.document} · ${marker.path}`}
                  onClick={() => {
                    seek(landing)
                    if (start === undefined) setTarget(undefined)
                  }}
                >
                  {timecode(landing)} · {marker.kind === "resume" ? "Resume · " : ""}
                  {marker.path}
                </button>
              )
            })}
          </section>
        ) : null}
        {page ? (
          <small className="page-position">
            Document {page.document} · {region ? "Area" : "View"} at x {origin.x}, y {origin.y} on
            page · {page.path}
          </small>
        ) : null}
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
        {clip && project ? (
          <RecordingNotes
            root={project.root}
            clip={clip}
            show={show}
            moment={moment}
            ready={!marking && !playing && (start === undefined || end !== undefined)}
          />
        ) : null}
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
            {sample && box ? (
              <pre>
                {[
                  `At ${ms} ms · page x ${box.x}, y ${box.y} · ${box.width}×${box.height}`,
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
