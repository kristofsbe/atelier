import { useCallback, useEffect, useRef, useState } from "react"
import * as Camera from "./camera.ts"
import "./motionControls.css"

type Scene = {
  path: string
  frame: HTMLIFrameElement
  doc: Document
  region: Element
  animations: Animation[]
  duration: number
}

const endTime = (animation: Animation) => {
  const t = animation.effect?.getComputedTiming()
  if (!t) return 0
  // One cycle for a looping study. Scroll timelines have no millisecond clock.
  const end =
    t.endTime === Infinity && typeof t.duration === "number"
      ? t.duration + (t.delay ?? 0)
      : t.endTime
  return typeof end === "number" && Number.isFinite(end) ? Math.max(0, Math.ceil(end)) : 0
}

function scenes(paths: string[], specimen: boolean, reduced: boolean): Scene[] {
  return paths.flatMap((path) => {
    const frame = document.querySelector<HTMLIFrameElement>(
      `.item[data-path="${CSS.escape(path)}"] .sheet iframe:not(.buffer)`,
    )
    const doc = frame?.contentDocument
    if (!frame || !doc?.body) return []
    const region = doc.querySelector('[data-name="motion"]') ?? (specimen ? null : doc.body)
    if (!region) return []
    doc.documentElement.toggleAttribute("data-atelier-reduced", reduced)
    const animations = region
      .getAnimations({ subtree: true })
      .filter((a) => "animationName" in a && a.timeline === doc.timeline && endTime(a) > 0)
    for (const animation of animations) animation.pause()
    const duration = animations.reduce((maximum, a) => Math.max(maximum, endTime(a)), 0)
    return [{ path, frame, doc, region, animations, duration }]
  })
}

function focus(scenes: Scene[]) {
  const bounds = Camera.union(
    scenes.map(({ region, frame }) => {
      const stage = region.getBoundingClientRect()
      const origin = Camera.rectOf(frame)
      return { x: origin.x + stage.left, y: origin.y + stage.top, w: stage.width, h: stage.height }
    }),
  )
  if (bounds) {
    window.dispatchEvent(new Event("atelier:show"))
    Camera.fit(bounds, 44, 66)
  }
}

// Drive the real sandboxed frames from one clock. They retain their usual
// element selection, review pins and live updates throughout the comparison.
export function MotionControls({
  paths,
  specimen,
}: {
  paths: readonly string[]
  specimen: boolean
}) {
  const [studies, setStudies] = useState<Scene[]>([])
  const [time, setTime] = useState(0)
  const [rate, setRate] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [reduced, setReduced] = useState(false)
  const current = useRef(0)
  const key = paths.join("\n")
  const duration = studies.reduce((maximum, s) => Math.max(maximum, s.duration), 0)
  const disabled = !duration || reduced
  useEffect(() => {
    const names = key.split("\n").filter(Boolean)
    const media = matchMedia("(prefers-reduced-motion: reduce)")
    let live: Scene[] = []
    function reset(event?: Event) {
      if (event instanceof CustomEvent && !names.includes(event.detail)) return
      live = scenes(names, specimen, reduced)
      setPlaying(false)
      setStudies(live)
      setTime(0)
      current.current = 0
      for (const scene of live)
        for (const animation of scene.animations)
          animation.currentTime = reduced ? endTime(animation) : 0
      for (const scene of live)
        scene.frame.dispatchEvent(new Event("atelier:seek", { bubbles: true }))
    }
    reset()
    window.addEventListener("atelier:frame-ready", reset)
    media.addEventListener("change", reset)
    return () => {
      window.removeEventListener("atelier:frame-ready", reset)
      media.removeEventListener("change", reset)
      for (const scene of live) scene.doc.documentElement.removeAttribute("data-atelier-reduced")
    }
  }, [key, specimen, reduced])

  const seek = useCallback(
    (ms: number, settled = true) => {
      current.current = ms
      setTime(Math.round(ms))
      for (const scene of studies) {
        for (const animation of scene.animations)
          animation.currentTime = Math.min(ms, endTime(animation))
        if (settled) scene.frame.dispatchEvent(new Event("atelier:seek", { bubbles: true }))
      }
    },
    [studies],
  )
  useEffect(() => {
    if (!playing || disabled) return
    let frame = 0
    let last = performance.now()
    function tick(now: number) {
      const elapsed = current.current + Math.max(0, now - last) * rate
      last = now
      if (!loop && elapsed >= duration) {
        seek(duration)
        setPlaying(false)
        return
      }
      seek(elapsed % duration, false)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, rate, loop, duration, disabled, seek])

  if (!studies.length) return null
  const play = (restart: boolean) => {
    if (restart || time >= duration) seek(0)
    if (playing && !restart) {
      seek(current.current)
      setPlaying(false)
    } else {
      if (specimen) focus(studies)
      setPlaying(true)
    }
  }
  return (
    <section className="motion-clock" aria-label="Motion playback">
      <div className="line spread">
        <b>
          {specimen
            ? "Motion specimen"
            : studies.length > 1
              ? "Shared timeline"
              : "Motion timeline"}
        </b>
        <button type="button" onClick={() => focus(studies)}>
          Focus
        </button>
      </div>
      {!disabled ? (
        <>
          <input
            type="range"
            min="0"
            max={duration}
            value={time}
            aria-label="Motion time"
            aria-valuetext={`${time} milliseconds`}
            onChange={(e) => {
              setPlaying(false)
              seek(e.currentTarget.valueAsNumber)
            }}
          />
          <div className="line spread">
            <small>
              {time} / {duration} ms
            </small>
            <small>
              {studies.length > 1
                ? studies
                    .map((s) => `${s.path.split("/").pop()?.split(".")[0]} · ${s.duration} ms`)
                    .join("   ")
                : null}
            </small>
          </div>
          <div className="line">
            <button type="button" className="primary" onClick={() => play(false)}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className="soft" onClick={() => play(true)}>
              Restart
            </button>
            <select
              aria-label="Motion speed"
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
            >
              {[0.25, 0.5, 1].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
          </div>
        </>
      ) : reduced ? (
        <small>Settled state · motion paused</small>
      ) : (
        <small>
          {matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "Reduced motion is on in your system."
            : "No CSS keyframes found. Use paused animations with fill mode both."}
        </small>
      )}
      {duration || reduced ? (
        <div className="line spread">
          <label className="line">
            <input
              type="checkbox"
              checked={loop}
              disabled={disabled}
              onChange={(e) => setLoop(e.target.checked)}
            />{" "}
            Loop
          </label>
          <label className="line">
            <input
              type="checkbox"
              checked={reduced}
              onChange={(e) => setReduced(e.target.checked)}
            />{" "}
            Reduced motion
          </label>
        </div>
      ) : null}
    </section>
  )
}
