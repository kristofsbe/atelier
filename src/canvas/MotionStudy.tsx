import { useAtomValue } from "@effect/atom-react"
import { Schema } from "effect"
import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import {
  type Box,
  type Detail,
  type Moment,
  PixelStudy,
  type RecordingAction,
  Routes,
} from "../shared/contract.ts"
import { motionStats } from "../shared/motionStudy.ts"
import { timecode } from "../shared/timeline.ts"
import { canvasFetch } from "./instance.ts"
import { MotionPreview } from "./MotionPreview.tsx"
import { projectAtom } from "./state.ts"
import { studyVideo } from "./studyVideo.ts"
import "./motionStudy.css"

type Props = {
  detail: Detail
  moment: Moment
  ms: number
  video: RefObject<HTMLVideoElement | null>
  seek: (ms: number) => void
}

function Readings({
  study,
  index,
  seek,
}: {
  study: PixelStudy
  index: number
  seek: Props["seek"]
}) {
  const { samples } = study
  const stats = useMemo(() => motionStats(study), [study])
  const sample = samples[index]
  const max = Math.max(1, ...samples.map((s) => s.change))
  const peak = samples[stats.strongest]
  const point = sample?.point
  const speed = stats.speeds[index]
  return (
    <>
      <div>{stats.path ?? "No reliable path. Try a more distinct detail."}</div>
      {stats.path && stats.tracked.length < samples.length && (
        <small>Lost the detail outside this path. Colour sampling continued.</small>
      )}
      <div>{stats.colors}</div>
      <div
        className="study-strip"
        title="Fixed area · mean colour and change since the preceding sample"
      >
        {samples.map((s) => (
          <button
            type="button"
            key={s.ms}
            tabIndex={-1}
            aria-current={s === sample ? "step" : undefined}
            aria-label={`Seek to ${timecode(s.ms)}, ${s.color}`}
            onClick={() => seek(s.ms)}
            title={`${timecode(s.ms)} · ${s.color} · change ${s.change}/255`}
            style={{ borderColor: s.color }}
          >
            <span style={{ height: `${(100 * s.change) / max}%` }} />
          </button>
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={samples.length - 1}
        aria-label="Motion sample"
        value={index}
        onChange={(e) => seek(samples[e.currentTarget.valueAsNumber]?.ms ?? study.seedMs)}
      />
      <div className="study-actions">
        <small>
          {sample
            ? `${timecode(sample.ms)} · ${sample.color} · Δ RGB ${sample.change}/255`
            : "Outside the study"}
          {point
            ? ` · x ${point.x}, y ${point.y} · ${point.confidence}% match`
            : sample && " · No match"}
          {speed !== undefined && ` · ${speed} px/s`}
        </small>
        <button type="button" onClick={() => seek(study.seedMs)}>
          Starting frame
        </button>
        {peak && peak.change > 0 && (
          <button type="button" onClick={() => seek(peak.ms)}>
            Biggest change
          </button>
        )}
      </div>
    </>
  )
}

export function MotionStudy({ detail, moment, ms, video, seek }: Props) {
  const project = useAtomValue(projectAtom)
  const clip = useMemo(
    () =>
      project?.references
        .flatMap((g) => g.items.flatMap((r) => r.recordings ?? []))
        .find((r) => r.detail.id === detail.id),
    [project, detail.id],
  )
  const [open, setOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [picked, pick] = useState<Box>()
  const [study, setStudy] = useState<PixelStudy>()
  const [progress, setProgress] = useState<number>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const run = useRef<AbortController | null>(null)
  const busy = progress !== undefined
  const area = detail.motion?.box
  const saved = clip?.studies ?? []
  const current = useMemo(() => {
    if (!study) return
    const key = JSON.stringify(study)
    return clip?.studies?.find((s) => JSON.stringify(s) === key)
  }, [study, clip])
  const region = study?.region ?? picked ?? moment.region
  const start = moment.endMs !== undefined ? moment.startMs : Math.max(0, ms - 2000)
  const end = moment.endMs ?? Math.min(detail.motion?.ms ?? 0, ms + 2000)
  const outside = ms < start || ms > end
  const samples = study?.samples ?? []
  const index = samples.reduce(
    (best, s, i) =>
      Math.abs(s.ms - ms) < Math.abs((samples[best]?.ms ?? Infinity) - ms) ? i : best,
    0,
  )
  const inside = ms >= (samples[0]?.ms ?? Infinity) && ms <= (samples.at(-1)?.ms ?? -1)

  useEffect(() => {
    const source = video.current
    if (!source || !open) return
    const update = () => setReady(source.paused && source.readyState >= 2)
    const events = ["pause", "play", "seeked", "loadeddata"]
    for (const event of events) source.addEventListener(event, update)
    update()
    return () => {
      for (const event of events) source.removeEventListener(event, update)
      run.current?.abort()
    }
  }, [open, video])

  const reset = (box?: Box) => {
    pick(box)
    setStudy(undefined)
    setError("")
  }
  const track = async () => {
    if (!region || busy || !ready || outside || video.current?.seeking) return
    const controller = new AbortController()
    run.current = controller
    setProgress(0)
    setError("")
    try {
      const result = await studyVideo(
        detail,
        region,
        start,
        ms,
        end,
        controller.signal,
        setProgress,
      )
      if (!controller.signal.aborted) {
        setStudy(Schema.decodeUnknownSync(PixelStudy)(result))
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Tracking failed.")
    } finally {
      run.current = null
      setProgress(undefined)
    }
  }
  const save = async () => {
    if (!study || !clip || saving) return
    setSaving(true)
    setError("")
    try {
      const action: RecordingAction = {
        action: "study",
        path: clip.path,
        detail: detail.id,
        study,
        remove: !!current,
      }
      const response = await canvasFetch(Routes.recording, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action),
      })
      if (!response.ok) throw Error((await response.json()).error ?? "Recording update failed.")
      if (current) reset()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update this recording.")
    } finally {
      setSaving(false)
    }
  }

  if (!area) return null
  return (
    <details
      className="motion-study"
      onToggle={(event) => {
        const show = event.currentTarget.open
        if (show) video.current?.pause()
        setOpen(show)
      }}
    >
      <summary>Track movement{saved.length > 0 && ` · ${saved.length} saved`}</summary>
      {open && (
        <div className="study-body">
          {saved.length > 0 && (
            <div className="study-actions">
              Saved
              {saved.map((s, i) => (
                <button
                  type="button"
                  key={JSON.stringify([s.seedMs, s.region, i])}
                  disabled={busy || saving}
                  aria-pressed={s === current}
                  onClick={() => {
                    setStudy(s)
                    seek(s.seedMs)
                    setError("")
                  }}
                >
                  {i + 1} · {timecode(s.seedMs)}
                </button>
              ))}
            </div>
          )}
          {ready ? (
            <MotionPreview
              area={area}
              detail={detail}
              video={video}
              region={region}
              study={study}
              sample={inside ? samples[index] : undefined}
              pick={reset}
              busy={busy || saving}
            />
          ) : (
            <div className="study-wait">
              <button type="button" onClick={() => video.current?.pause()}>
                Pause to inspect a frame
              </button>
            </div>
          )}
          {study ? (
            <>
              <Readings study={study} index={inside ? index : -1} seek={seek} />
              <div className="study-actions">
                <button type="button" disabled={saving} onClick={() => reset()}>
                  New study
                </button>
                {clip && (
                  <button
                    type="button"
                    className={current ? "soft" : "primary"}
                    disabled={saving}
                    onClick={save}
                  >
                    {current ? "Remove saved study" : "Save study"}
                  </button>
                )}
                <small>
                  Screen movement includes scrolling. Saved measurements are available to agents.
                </small>
              </div>
            </>
          ) : (
            <>
              <small>
                Click a detail or mark an area in Replay. Track its centre and measure colour across
                the fixed area.
              </small>
              <div className="study-actions">
                {busy ? (
                  <button type="button" className="soft" onClick={() => run.current?.abort()}>
                    Cancel · {progress}%
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary"
                    disabled={!ready || !region || outside || end <= start}
                    onClick={track}
                  >
                    Track movement
                  </button>
                )}
                {picked && (
                  <button type="button" disabled={busy} onClick={() => reset()}>
                    {moment.region ? "Use marked area" : "Clear point"}
                  </button>
                )}
                <small>
                  {timecode(start)}–{timecode(end)}
                  {moment.endMs === undefined ? " · Mark a range to adjust" : " · Marked range"}
                </small>
                {outside && (
                  <button type="button" onClick={() => seek(start)}>
                    Go to range
                  </button>
                )}
              </div>
            </>
          )}
          {error && <span role="alert">{error}</span>}
        </div>
      )}
    </details>
  )
}
