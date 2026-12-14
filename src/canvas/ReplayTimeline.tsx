import { useEffect, useRef, useState } from "react"
import { detailPath, motionPath } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { tabContent, timecode } from "../shared/timeline.ts"
import { type Chapter, type Session, siteOf } from "./sessions.ts"

export function Chapters({
  session,
  part,
  jump,
  playAll,
  continuous,
}: {
  session: Session
  part: number
  jump: (ms: number) => void
  playAll: () => void
  continuous: boolean
}) {
  const current = session.chapters[part]
  const previous = session.chapters[part - 1]
  const next = session.chapters[part + 1]
  const gap = current?.gap ?? 0
  return (
    <div className="line chapters">
      <button
        type="button"
        className="soft"
        onClick={playAll}
        title="Play all parts from the beginning"
      >
        {continuous ? "Restart session" : "Play session"}
      </button>
      {previous && (
        <button type="button" onClick={() => jump(previous.start)}>
          ← Previous · {siteOf(previous.clip)}
        </button>
      )}
      <select
        aria-label="Session chapters"
        value={part}
        onChange={(e) => jump(session.chapters[e.currentTarget.selectedIndex]?.start ?? 0)}
      >
        {session.chapters.map((c, i) => (
          <option key={c.clip.detail.id} value={i}>
            {i + 1}/{session.chapters.length} · {timecode(c.start)} · {siteOf(c.clip)}
            {c.clip.detail.pagePath}
          </option>
        ))}
      </select>
      {next && (
        <button type="button" onClick={() => jump(next.start)}>
          Next → · {siteOf(next.clip)}
        </button>
      )}
      <small title="Recorded time skips switches. Estimates from save times include pauses and processing.">
        {current?.automatic
          ? "Automatic save"
          : part && gap >= 100
            ? `~${(gap / 1000).toFixed(1)}s gap before part`
            : next?.automatic
              ? "Playback continues automatically"
              : "Switch gaps skipped"}
      </small>
    </div>
  )
}

// Sample this part only, in a detached muted decoder. Seeking the playhead
// or recording a note never competes for the same video element.
function Strip({
  chapter,
  from,
  to,
  peaks,
}: {
  chapter: Chapter
  from: number
  to: number
  peaks: Float32Array | undefined
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const wave = useRef<HTMLCanvasElement>(null)
  const { detail } = chapter.clip
  const src = designUrl(motionPath(detail), 1)
  const width = detail.tab?.width
  const height = detail.tab?.height
  useEffect(() => {
    const target = canvas.current
    const ctx = target?.getContext("2d")
    if (!target || !ctx) return
    const video = document.createElement("video")
    video.muted = true
    let i = 0
    const count = Math.max(1, Math.min(12, Math.round(target.clientWidth / 66)))
    const cell = target.width / count
    const next = () => {
      video.currentTime = (from + ((i + 0.5) * (to - from)) / count) / 1000
    }
    video.onloadedmetadata = next
    video.onseeked = () => {
      if (video.readyState < 2) return
      const crop =
        width && height
          ? tabContent({ width, height }, video.videoWidth, video.videoHeight)
          : { x: 0, y: 0, width: video.videoWidth, height: video.videoHeight }
      ctx.drawImage(
        video,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        i * cell,
        0,
        cell,
        target.height,
      )
      target.dataset.frames = String(++i)
      if (i < count) next()
      else video.removeAttribute("src")
    }
    ctx.clearRect(0, 0, target.width, target.height)
    // Debounce timeline zoom so repeated clicks don't spawn extra decoders.
    const timer = setTimeout(() => {
      video.src = src
    }, 150)
    return () => {
      clearTimeout(timer)
      video.onseeked = video.onloadedmetadata = null
      video.removeAttribute("src")
      video.load()
    }
  }, [src, width, height, from, to])
  useEffect(() => {
    const target = wave.current
    const ctx = target?.getContext("2d")
    if (!ctx || !target || !peaks) return
    ctx.clearRect(0, 0, target.width, target.height)
    ctx.fillStyle = "#725acc"
    const bin = (i: number) =>
      ((from + (i * (to - from)) / target.width) * peaks.length) / chapter.duration
    const max = Math.max(0.01, ...peaks)
    for (let i = 0; i < target.width; i++) {
      let peak = 0
      for (let j = Math.floor(bin(i)); j < bin(i + 1); j++) peak = Math.max(peak, peaks[j] ?? 0)
      const h = Math.max(1, (peak * target.height) / max)
      ctx.fillRect(i, (target.height - h) / 2, 1, h)
    }
  }, [peaks, from, to, chapter.duration])
  return (
    <>
      <canvas aria-label="Filmstrip" ref={canvas} width="1200" height="60" />
      {peaks && (
        <canvas
          className="waveform"
          aria-label="Narration waveform"
          ref={wave}
          width="1200"
          height="40"
        />
      )}
    </>
  )
}

export function ReplayTimeline({
  session,
  part,
  ms,
  start,
  end,
  peaks,
  jump,
  marks,
}: {
  session: Session
  part: number
  ms: number
  start: number | undefined
  end: number | undefined
  peaks: Float32Array | undefined
  marks: readonly number[] | undefined
  jump: (time: number) => void
}) {
  const { duration, chapters } = session
  const [window, setWindow] = useState({ scale: 1, left: 0 })
  const chapter = chapters[part]
  const offset = chapter?.start ?? 0
  const time = offset + ms
  const span = duration / window.scale
  const clamp = (n: number, s: number) => Math.max(0, Math.min(n, duration - s))
  const zoom = (scale: number) =>
    setWindow({ scale, left: clamp(time - duration / scale / 2, duration / scale) })
  const left = window.left
  useEffect(() => {
    if (time < left || time > left + span) {
      setWindow({
        scale: window.scale,
        left: Math.min(Math.max(0, time - span / 2), duration - span),
      })
    }
  }, [time, left, span, window.scale, duration])
  if (!chapter || !duration) return null
  const position = (t: number) => `${(100 * (t - left)) / span}%`
  return (
    <div className="line session-timeline">
      <div className="time-track">
        {chapters.map((c, i) => {
          const a = Math.max(left, c.start),
            b = Math.min(left + span, c.start + c.duration)
          if (b <= a) return null
          return (
            <div
              key={c.clip.detail.id}
              className="time-part"
              style={{ left: position(a), width: `${((b - a) * 100) / span}%` }}
            >
              <img alt="" src={designUrl(detailPath(c.clip.detail), 1)} />
              {part === i && (
                <Strip chapter={c} from={a - c.start} to={b - c.start} peaks={peaks} />
              )}
              {!c.automatic && i > 0 && a === c.start && <i className="switch-gap" />}
            </div>
          )
        })}
        {start !== undefined && (
          <div
            className="time-range"
            style={{
              left: position(start + offset),
              width: `${(100 * Math.max(0, (end ?? ms) - start)) / span}%`,
            }}
          />
        )}
        {marks?.map((m) => (
          <i key={m} className="time-mark" style={{ left: position(m) }} />
        ))}
        <div className="playhead" style={{ left: position(time) }} />
        <input
          type="range"
          aria-label="Replay time"
          min={Math.floor(left)}
          max={Math.ceil(left + span)}
          step={1}
          value={time}
          aria-valuetext={timecode(time)}
          onChange={(e) => jump(e.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="timeline-zoom">
        <small>
          {timecode(time)} / {timecode(duration)}
        </small>
        <button
          type="button"
          aria-label="Zoom out timeline"
          disabled={window.scale === 1}
          onClick={() => zoom(window.scale / 2)}
        >
          −
        </button>
        <button type="button" title="Fit timeline" onClick={() => zoom(1)}>
          {window.scale}×
        </button>
        <button
          type="button"
          aria-label="Zoom in timeline"
          disabled={window.scale >= 128 || span < 500}
          onClick={() => zoom(window.scale * 2)}
        >
          +
        </button>
      </div>
    </div>
  )
}
