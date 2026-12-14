import { useAtomValue } from "@effect/atom-react"
import { Schema } from "effect"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  type Box,
  type Detail,
  detailAnchor,
  type ItemAnchor,
  type Moment,
  motionPath,
  type Recording,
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
import { GenerateNotes } from "./GenerateNotes.tsx"
import { GraphicsInfo } from "./GraphicsInfo.tsx"
import { MotionStudy } from "./MotionStudy.tsx"
import { RecordingNotes } from "./RecordingNotes.tsx"
import { fitFilm, ReplayFilm } from "./ReplayFilm.tsx"
import { Chapters, ReplayTimeline } from "./ReplayTimeline.tsx"
import { useMediaIndex } from "./replayMedia.ts"
import { chapterAt, projectSessions, type Session, stepTime } from "./sessions.ts"
import { projectAtom } from "./state.ts"
import { visit } from "./studio.ts"
import "./replay.css"

const emptyTrace: Trace = { samples: [], frames: [], pointer: [] }
const shiftedLabel = (moment: Moment, offset: number) =>
  momentLabel({
    ...moment,
    startMs: moment.startMs + offset,
    endMs: moment.endMs === undefined ? undefined : moment.endMs + offset,
  })
const muteKey = "atelier.replay.muted"
function readMute() {
  try {
    return sessionStorage.getItem(muteKey) === "true"
  } catch {
    return false
  }
}

export const Replay = ({
  anchor: initial,
  detail: original,
}: {
  anchor: ItemAnchor
  detail: Detail
}) => {
  const project = useAtomValue(projectAtom)
  const [id, setId] = useState(original.id)
  const sessions = useMemo(() => projectSessions(project), [project])
  const entry = sessions.get(id)
  const part = entry?.part ?? 0
  const clip = entry?.session.chapters[part]?.clip
  const related = useMemo(
    () =>
      clip && !clip.signals?.webgl
        ? project?.references
            .flatMap((g) => g.items)
            .find((r) => r.path === clip.path)
            ?.recordings?.find((c) => c.url === clip.url && c.detail.id !== id && c.signals?.webgl)
        : undefined,
    [clip, id, project],
  )
  const detail = clip?.detail ?? original
  const anchor = clip ? detailAnchor(clip) : initial
  const duration = detail.motion?.ms ?? 0
  // Older anchors without a recording manifest still have their own clock.
  const session: Session = entry?.session ?? {
    chapters: [
      {
        clip: { detail, path: initial.path, url: "", created: 0, theme: initial.theme ?? "light" },
        start: 0,
        duration,
        gap: 0,
      },
    ],
    duration,
  }
  const multiple = session.chapters.length > 1
  const next = session.chapters[part + 1]
  const take = entry?.take
  const takeDuration = take?.reduce((total, c) => total + c.duration, 0) ?? duration
  const first = take?.[0]
  const offset = (session.chapters[part]?.start ?? 0) - (first?.start ?? 0)
  const [continuous, setContinuous] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(false)
  const [trail, setTrail] = useState(false)
  const pending = useRef<{ id: string; ms: number; play: boolean } | null>(null)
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
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const text = drafts[id] ?? ""
  const setText = (value: string) => setDrafts((prev) => ({ ...prev, [id]: value }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [loaded, setTrace] = useState<Trace>()
  const trace = loaded ?? emptyTrace
  const media = useMediaIndex(detail, loaded, open)
  const times = useMemo(
    () => media.video?.times ?? trace.frames.map((t) => t - (trace.frames[0] ?? 0)),
    [media.video, trace.frames],
  )
  // Keep the full trace local to the playing part. Neighbouring parts
  // already expose their first marks in the lightweight project index.
  const marks = useMemo(() => {
    if (!take || take.length === 1) return trace.marks ?? []
    return [
      ...new Set(
        take.flatMap((c) => {
          const times = c.clip.detail.id === id ? trace.marks : c.clip.signals?.marks
          return (times ?? []).map((ms) => c.start - (first?.start ?? 0) + ms)
        }),
      ),
    ]
  }, [take, trace.marks, id, first])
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
  const play = useCallback(() => {
    void video.current?.play().catch((e) => {
      // Seeking or closing while the first frame loads interrupts play().
      if (e.name !== "AbortError") setError("Could not play this recording.")
    })
  }, [])
  useLayoutEffect(() => {
    const v = video.current
    if (!v) return
    v.defaultPlaybackRate = speed
    v.playbackRate = speed
    const action = pending.current
    if (action?.id !== id) return
    pending.current = null
    v.preload = "auto"
    seek(action.ms)
    if (action.play) play()
  }, [id, speed, seek, play])
  const switchClip = (
    destination: { clip: Recording; ms: number },
    autoplay: boolean,
    note?: Moment,
  ) => {
    if (destination.clip.detail.id === id) {
      seek(destination.ms)
      if (autoplay) play()
      return
    }
    video.current?.pause()
    setPlaying(false)
    setRaster(undefined)
    if (sessions.get(destination.clip.detail.id)?.take !== take) setView(fitFilm)
    setTrace(undefined)
    setTarget(note?.targetId)
    setError("")
    setMs(destination.ms)
    setStart(note?.endMs === undefined ? undefined : note.startMs)
    setEnd(note?.endMs)
    setLoop(false)
    if (note) {
      setContinuous(false)
      setView(fitFilm)
    }
    setRegion(note?.region)
    setMarking(false)
    pending.current = { id: destination.clip.detail.id, ms: destination.ms, play: autoplay }
    setId(destination.clip.detail.id)
  }
  const jump = (time: number, autoplay = false) => {
    const destination = chapterAt(session, time)
    if (destination) switchClip(destination, autoplay)
  }
  const show = useCallback(
    (moment?: Moment) => {
      dialog.current?.showModal()
      setOpen(true)
      setContinuous(false)
      setLoop(false)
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
    if (id === original.id && initial.detail?.moment && !dialog.current?.open)
      show(initial.detail.moment)
  }, [id, initial, original.id, show])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const update = () => {
      const time = Math.min(duration, Math.round((video.current?.currentTime ?? 0) * 1000))
      if (end !== undefined && time >= end) {
        if (!loop) {
          seek(start ?? 0)
          return
        }
        if (video.current) video.current.currentTime = (start ?? 0) / 1000
        setMs(start ?? 0)
      } else setMs(time)
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [playing, start, end, duration, seek, loop])
  const traceUrl = designUrl(tracePath(detail), 1)
  useEffect(() => {
    if (!open || loaded) return
    const controller = new AbortController()
    fetch(traceUrl, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (!controller.signal.aborted) setTrace(Schema.decodeUnknownSync(Trace)(data))
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setTrace(emptyTrace)
          setError("Tracking unavailable. You can still add a time note.")
        }
      })
    return () => controller.abort()
  }, [traceUrl, open, loaded])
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
  const toggle = () => {
    const v = video.current
    if (!v) return
    if (!v.paused) v.pause()
    else if (v.ended && first && take && take.length > 1 && start === undefined)
      jump(first.start, true)
    else {
      if (start !== undefined && end !== undefined && (ms < start || ms >= end)) seek(start)
      play()
    }
  }
  const frame = (direction: number) => seek(stepTime(times, ms, direction, duration))
  const begin = () => {
    video.current?.pause()
    setContinuous(false)
    setStart(ms)
    setEnd(undefined)
    setLoop(false)
  }
  const finish = () => {
    if (start === undefined || ms <= start) return
    video.current?.pause()
    setEnd(ms)
  }
  const shortcut = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    e.stopPropagation()
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.nativeEvent.isComposing ||
      !(e.target instanceof HTMLElement) ||
      e.target.closest("input,textarea,select,[contenteditable]")
    )
      return
    const key = e.key.toLowerCase()
    if (key === " " && e.target.closest("button,summary")) return
    if (key === " " || key === "k") toggle()
    else if (key === "," || key === "arrowleft") frame(-1)
    else if (key === "." || key === "arrowright") frame(1)
    else if (key === "i") begin()
    else if (key === "o") finish()
    else if (key === "l" && end !== undefined) setLoop(!loop)
    else return
    e.preventDefault()
  }
  const ended = () => {
    if (start !== undefined && end !== undefined) {
      seek(start)
      if (loop) play()
    } else if (next && (continuous || next.automatic)) {
      jump(next.start, true)
    } else {
      setMs(duration)
      setContinuous(false)
    }
  }
  const stats = media.video
  const frameHint = stats
    ? "WebM frame"
    : times.length > 1
      ? "Capture sample (approximate)"
      : "Approximate 33 ms step"
  return (
    <>
      <button
        type="button"
        className="soft"
        onClick={() => {
          show(original.moment)
          if (!original.moment && first && first.clip.detail.id !== id) jump(first.start, true)
          else play()
        }}
      >
        ▶ Replay · {Math.round(takeDuration / 100) / 10}s
      </button>
      <dialog
        className="replay"
        ref={dialog}
        onClose={() => {
          video.current?.pause()
          setOpen(false)
          setContinuous(false)
          if (clip && id !== original.id) visit(detailAnchor(clip))
        }}
        onKeyDown={shortcut}
      >
        <div className="line spread player-heading">
          <b>
            {anchor.theme === "dark" ? "Dark" : "Light"} ·{" "}
            {detail.tab
              ? "Chrome tab"
              : detail.motion?.fromStart
                ? "First visit"
                : "Recorded motion"}{" "}
            · {timecode(offset + ms)}
            {take && take.length > 1
              ? ` / ${timecode(takeDuration)}`
              : multiple
                ? ` in part ${part + 1}`
                : ""}
          </b>
          <small>
            {stats
              ? `${stats.width}×${stats.height} · ${stats.times.length} frames · ${Math.round(stats.bitrate / 1000)} kb/s`
              : frameHint}
          </small>
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        {multiple && (
          <Chapters
            session={session}
            part={part}
            jump={jump}
            continuous={continuous}
            playAll={() => {
              setContinuous(true)
              setStart(undefined)
              setEnd(undefined)
              setLoop(false)
              setRegion(undefined)
              setTarget(undefined)
              jump(0, true)
            }}
          />
        )}
        {!next?.automatic && recordingNotice(detail.motion) ? (
          <small>{recordingNotice(detail.motion)}</small>
        ) : null}
        <ReplayFilm
          key={`film-${id}`}
          video={video}
          content={content}
          ms={ms}
          trail={
            trail
              ? trace.pointer
                  .filter(
                    (p) =>
                      p.ms >= (page?.ms ?? 0) &&
                      p.ms <= ms + (trace.frames[0] ?? 0) &&
                      p.ms > ms + (trace.frames[0] ?? 0) - 800,
                  )
                  .slice(-64)
              : []
          }
          hasPointer={!!trace.pointer.length}
          showTrail={trail}
          toggleTrail={() => setTrail(!trail)}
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
            loop={!multiple && end === undefined}
            onEnded={ended}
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
        <div className="line transport">
          <button type="button" title="Play or pause (K)" onClick={toggle}>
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
          <button
            type="button"
            aria-label="Previous frame"
            title={`${frameHint} (←)`}
            onClick={() => frame(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next frame"
            title={`${frameHint} (→)`}
            onClick={() => frame(1)}
          >
            ›
          </button>
          <select
            aria-label="Playback speed"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {[0.1, 0.25, 0.5, 0.75, 1, 1.5, 2].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
          {open && narrated && clip && project && (
            <GenerateNotes
              root={project.root}
              session={session}
              key={`generate-${id}`}
              clip={clip}
              pause={() => video.current?.pause()}
            />
          )}
          {clip?.drafts?.length ? (
            <button
              type="button"
              onClick={() => {
                video.current?.pause()
                dialog.current?.querySelector<HTMLSelectElement>(".spoken select")?.focus()
              }}
            >
              {clip.drafts.length} proposed
            </button>
          ) : null}
          {speed < 0.25 && narrated && !muted && <small>Audio may be silent at 0.1×</small>}
          <small className="shortcut-hint">K play · ← → frame · I O range · L loop</small>
        </div>
        {open && (
          <ReplayTimeline
            session={session}
            part={part}
            ms={ms}
            start={start}
            end={end}
            jump={jump}
            peaks={media.peaks}
            marks={marks.map((t) => (first?.start ?? 0) + t)}
          />
        )}
        {narrated && media.unavailable && <small>Waveform unavailable</small>}
        {trace.focus?.length ? (
          <section className="page-markers" aria-label="Tab changes">
            {trace.focus?.map((e) => (
              <button type="button" key={`${e.ms}-${e.away}`} onClick={() => seek(e.ms)}>
                {e.away ? "Away" : "Returned"} · {timecode(offset + e.ms)}
              </button>
            ))}
          </section>
        ) : null}
        {marks.length ? (
          <section className="page-markers" aria-label="Owner marks">
            {marks.map((t) => (
              <button type="button" key={t} onClick={() => jump((first?.start ?? 0) + t)}>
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
                  {timecode(offset + landing)} · {marker.kind === "resume" ? "Resume · " : ""}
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
                    {t.name} · #{t.id} · {timecode(offset + (t.states[0]?.ms ?? 0))}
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
            <button type="button" onClick={begin}>
              Mark start
            </button>
          ) : (
            <>
              {end === undefined ? (
                <button type="button" disabled={ms <= start} onClick={finish}>
                  Mark end
                </button>
              ) : (
                <button type="button" aria-pressed={loop} onClick={() => setLoop(!loop)}>
                  Loop range
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setLoop(false)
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
          {shiftedLabel(moment, offset)}
          {start !== undefined && end === undefined ? " · Scrub forward and mark the end" : ""}
        </small>
        {error ? <p>{error}</p> : null}
        {clip ? (
          <RecordingNotes
            key={`notes-${clip.detail.id}`}
            clip={clip}
            show={show}
            moment={moment}
            ready={!marking && !playing && (start === undefined || end !== undefined)}
          />
        ) : null}
        {project?.comments.map((t) => {
          const d = t.anchor.kind === "item" ? t.anchor.detail : undefined
          const m = d?.moment
          if (!d || !m) return null
          const chapter = take?.find((c) => c.clip.detail.id === d.id)
          if (d.id !== id && !chapter) return null
          const shift = (chapter?.start ?? 0) - (first?.start ?? 0)
          return (
            <button
              type="button"
              className="time-note"
              key={t.id}
              onClick={() =>
                !chapter || d.id === id
                  ? show(m)
                  : switchClip({ clip: chapter.clip, ms: m.startMs }, false, m)
              }
            >
              #{t.number} · {shiftedLabel(m, shift)} · {t.messages[0]?.text}
            </button>
          )
        })}
        <details className="technical-evidence">
          <summary>
            <span>Technical evidence</span>
            {clip?.signals?.webgl
              ? ` · WebGL ${clip.signals.webgl}`
              : clip?.signals?.canvas
                ? " · Canvas"
                : ""}
          </summary>
          {open && loaded && (
            <GraphicsInfo
              key={`graphics-${id}`}
              trace={trace}
              ms={ms}
              related={related}
              seek={seek}
              pause={() => video.current?.pause()}
            />
          )}
          {open && (
            <MotionStudy
              key={`motion-${id}`}
              detail={detail}
              moment={moment}
              ms={ms}
              video={video}
              seek={seek}
            />
          )}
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
                  Canvas surface. These measurements describe the visible layer. Graphics evidence,
                  when available, is listed separately.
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
                Open this local file as text. Node IDs link the changes to the recording. Some
                content is redacted.
              </p>
            </details>
          ) : null}
        </details>
      </dialog>
    </>
  )
}
