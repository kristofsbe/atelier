import { type ReactNode, useEffect, useRef, useState } from "react"
import type { Box, Trace } from "../shared/contract.ts"
import { timecode, type visibleAt } from "../shared/timeline.ts"

type Visible = ReturnType<typeof visibleAt>
interface Point {
  x: number
  y: number
}
interface View extends Point {
  z: number
}
export const fitFilm: View = { x: 0, y: 0, z: 1 }
const center = { x: 0.5, y: 0.5 }
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const bounded = (x: number, y: number, z: number) => ({
  x: clamp(x, 1 - z, 0),
  y: clamp(y, 1 - z, 0),
  z,
})
const zoom = (v: View, factor: number, p = center) => {
  const z = clamp(v.z * factor, 1, 32)
  return bounded(p.x - ((p.x - v.x) * z) / v.z, p.y - ((p.y - v.y) * z) / v.z, z)
}
const position = (el: HTMLElement, e: { clientX: number; clientY: number }) => {
  const r = el.getBoundingClientRect()
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
}
const percent = (v: number) => `${100 * v}%`

// Transform only the video. Project all geometry through the same view so labels,
// outlines, pointer markers and controls stay readable at every scale.
export const ReplayFilm = ({
  area,
  video,
  content,
  ms,
  trail,
  hasPointer,
  showTrail,
  toggleTrail,
  marking,
  setMarking,
  region,
  setRegion,
  visible,
  pointer,
  target,
  children,
  pick,
  pause,
  view,
  setView,
}: {
  area: Box
  video: React.RefObject<HTMLVideoElement | null>
  content: Box | undefined
  ms: number
  trail: Trace["pointer"]
  hasPointer: boolean
  showTrail: boolean
  toggleTrail: () => void
  marking: boolean
  setMarking: (value: boolean) => void
  region: Box | undefined
  setRegion: (value: Box | undefined) => void
  visible: Visible
  pointer: Trace["pointer"][number] | undefined
  target: number | undefined
  children: ReactNode
  pick: (id: number | undefined) => void
  pause: () => void
  view: View
  setView: React.Dispatch<React.SetStateAction<View>>
}) => {
  const film = useRef<HTMLDivElement>(null)
  const before = useRef<HTMLCanvasElement>(null)
  const [frozen, setFrozen] = useState<number>()
  const [split, setSplit] = useState(50)
  function compare() {
    if (frozen !== undefined) {
      setFrozen(undefined)
      return
    }
    const v = video.current,
      canvas = before.current
    if (!canvas || !v || v.readyState < 2 || v.seeking) return
    pause()
    const box = content ?? { x: 0, y: 0, width: v.videoWidth, height: v.videoHeight }
    const scale = Math.min(1, 2560 / Math.max(box.width, box.height))
    canvas.width = Math.max(1, Math.round(box.width * scale))
    canvas.height = Math.max(1, Math.round(box.height * scale))
    canvas
      .getContext("2d")
      ?.drawImage(v, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height)
    setFrozen(ms)
    setSplit(50)
    setMouse(undefined)
  }
  const drag = useRef<{ start: Point; view: View; moved: boolean } | null>(null)
  const [mouse, setMouse] = useState<Point>()
  const [draft, setDraft] = useState<Box>()
  const [miss, setMiss] = useState(false)
  const locked = visible.find((v) => v.track.id === target)
  const unproject = (p: Point) => ({
    x: area.x + ((clamp(p.x, 0, 1) - view.x) / view.z) * area.width,
    y: area.y + ((clamp(p.y, 0, 1) - view.y) / view.z) * area.height,
  })
  const rectangle = (from: Point, to: Point) => {
    const a = unproject(from),
      b = unproject(to)
    const x = Math.max(area.x, Math.floor(Math.min(a.x, b.x))),
      y = Math.max(area.y, Math.floor(Math.min(a.y, b.y)))
    const width = Math.min(area.x + area.width, Math.ceil(Math.max(a.x, b.x))) - x
    const height = Math.min(area.y + area.height, Math.ceil(Math.max(a.y, b.y))) - y
    return width > 0 && height > 0 ? { x, y, width, height } : undefined
  }
  const hit = (p: Point) => {
    const { x, y } = unproject(p)
    const hits = visible.filter(
      ({ sample: { box: b } }) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height,
    )
    // A small decorative path may be nested inside the named moving character.
    const named = (v: Visible[number]) =>
      v.track.name.startsWith("g[") || v.track.name.startsWith("g.")
    const exact = hits.find(named)
    if (exact) return exact
    // Allow a few screen pixels around tiny, pointer-transparent artwork at Fit.
    const r = film.current?.getBoundingClientRect()
    if (r) {
      const dx = (3 * area.width) / r.width / view.z,
        dy = (3 * area.height) / r.height / view.z
      const near = visible.find((v) => {
        const b = v.sample.box
        return (
          named(v) &&
          b.width <= dx * 3 &&
          b.height <= dy * 3 &&
          x >= b.x - dx &&
          x <= b.x + b.width + dx &&
          y >= b.y - dy &&
          y <= b.y + b.height + dy
        )
      })
      if (near) return near
    }
    return hits.find((v) => v.sample.css.backingSize) ?? hits[0]
  }
  const hovered = frozen === undefined && !marking && mouse && hit(mouse)
  useEffect(() => {
    const el = film.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (drag.current) return
      const p = position(el, e)
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
      setView((v) => zoom(v, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.012 : 0.004)), p))
      setMouse(p)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  }, [setView])
  const project = (p: Point) => ({
    x: view.x + ((p.x - area.x) / area.width) * view.z,
    y: view.y + ((p.y - area.y) / area.height) * view.z,
  })
  const areaBox = marking && draft ? draft : region
  const areaOrigin = areaBox && project(areaBox)
  const outline = (v: Visible[number], selected: boolean) => {
    const box = v.sample.box
    const { x, y } = project(box),
      width = (box.width / area.width) * view.z,
      height = (box.height / area.height) * view.z
    if (x >= 1 || y >= 1 || x + width <= 0 || y + height <= 0) return null
    return (
      <>
        <div
          className={selected ? "track" : "track-hover"}
          style={{
            left: percent(x),
            top: percent(y),
            width: percent(width),
            height: percent(height),
          }}
        />
        <span
          className={selected ? "track-name locked" : "track-name"}
          style={{
            left: `clamp(3px,${percent(x)},max(3px,100% - 155px))`,
            top: `clamp(3px,calc(${percent(y)} - 25px),100% - 23px)`,
          }}
        >
          {selected ? "✓ " : ""}
          {v.track.name}
        </span>
      </>
    )
  }
  const cursor = pointer && project(pointer)
  const focus = () => {
    if (!locked) return
    pause()
    const b = locked.sample.box
    const z = clamp(0.48 * Math.min(area.width / b.width, area.height / b.height), 1, 32)
    setView(
      bounded(
        0.5 - ((b.x + b.width / 2 - area.x) / area.width) * z,
        0.5 - ((b.y + b.height / 2 - area.y) / area.height) * z,
        z,
      ),
    )
  }
  return (
    <>
      <div
        ref={film}
        className="film"
        style={{
          width: `min(82vw, ${(area.width / area.height) * 42}vh)`,
          aspectRatio: `${area.width}/${area.height}`,
        }}
      >
        <div
          className="film-image"
          style={{ transform: `translate(${percent(view.x)},${percent(view.y)}) scale(${view.z})` }}
        >
          {children}
        </div>
        <div
          className="before-pane"
          hidden={frozen === undefined}
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        >
          <canvas
            ref={before}
            style={{
              transform: `translate(${percent(view.x)},${percent(view.y)}) scale(${view.z})`,
            }}
          />
        </div>
        {frozen !== undefined && <div className="wipe" style={{ left: `${split}%` }} />}
        <button
          type="button"
          className="pick-frame"
          aria-label={marking ? "Drag to mark a fixed area" : "Pause and select a recorded element"}
          style={{
            cursor: marking ? "crosshair" : hovered ? "pointer" : view.z > 1 ? "grab" : "crosshair",
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            drag.current = { start: position(e.currentTarget, e), view, moved: false }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            const p = position(e.currentTarget, e)
            const d = drag.current
            if (d && marking) {
              setDraft(rectangle(d.start, p))
              return
            }
            if (d && d.view.z > 1) {
              const dx = p.x - d.start.x,
                dy = p.y - d.start.y
              if (
                d.moved ||
                Math.hypot(dx * e.currentTarget.clientWidth, dy * e.currentTarget.clientHeight) > 3
              ) {
                d.moved = true
                setMouse(undefined)
                setView(bounded(d.view.x + dx, d.view.y + dy, d.view.z))
                return
              }
            }
            setMouse(p)
          }}
          onPointerLeave={() => setMouse(undefined)}
          onPointerCancel={() => {
            drag.current = null
            setDraft(undefined)
            setMouse(undefined)
          }}
          onPointerUp={(e) => {
            if (e.button !== 0) return
            const d = drag.current
            drag.current = null
            if (!d || d.moved) return
            pause()
            const p = position(e.currentTarget, e)
            if (marking) {
              setDraft(undefined)
              const box = rectangle(d.start, p)
              if (box && (p.x !== d.start.x || p.y !== d.start.y)) {
                setRegion(box)
                setMarking(false)
                setMouse(undefined)
              }
              return
            }
            if (frozen !== undefined) return
            const chosen = hit(p)
            pick(chosen?.track.id)
            setMiss(!chosen)
          }}
          onClick={(e) => {
            if (e.detail === 0) pause()
          }}
        />
        {hovered && hovered.track.id !== target ? outline(hovered, false) : null}
        {locked && frozen === undefined ? outline(locked, true) : null}
        {areaOrigin && areaBox ? (
          <div
            className="marked-area"
            style={{
              left: percent(areaOrigin.x),
              top: percent(areaOrigin.y),
              width: percent((areaBox.width / area.width) * view.z),
              height: percent((areaBox.height / area.height) * view.z),
            }}
          />
        ) : null}
        {trail.length > 1 && frozen === undefined && (
          <svg
            aria-hidden="true"
            className="pointer-trail"
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
          >
            <polyline
              vectorEffect="non-scaling-stroke"
              points={trail
                .map((p) => {
                  const point = project(p)
                  return `${1000 * point.x},${1000 * point.y}`
                })
                .join(" ")}
            />
          </svg>
        )}
        {cursor && frozen === undefined ? (
          <div
            className={pointer?.buttons ? "cursor pressed" : "cursor"}
            style={{ left: percent(cursor.x), top: percent(cursor.y) }}
          />
        ) : null}
      </div>
      <div className="line film-tools">
        <button
          type="button"
          aria-label="Zoom out"
          disabled={view.z <= 1}
          onClick={() => setView(zoom(view, 0.5))}
        >
          −
        </button>
        <span>{Math.round(view.z * 100)}%</span>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={view.z >= 32}
          onClick={() => setView(zoom(view, 2))}
        >
          +
        </button>
        <button type="button" onClick={() => setView(fitFilm)}>
          Fit
        </button>
        <button type="button" disabled={!locked || frozen !== undefined} onClick={focus}>
          Focus target
        </button>
        <button
          type="button"
          disabled={frozen !== undefined}
          aria-pressed={marking}
          onClick={() => {
            pause()
            setMiss(false)
            setDraft(undefined)
            setMarking(!marking)
          }}
        >
          {marking ? "Cancel area" : "Mark area"}
        </button>
        {region && !marking ? (
          <button type="button" onClick={() => setRegion(undefined)}>
            Clear area
          </button>
        ) : null}
        {hasPointer && (
          <button
            type="button"
            disabled={frozen !== undefined}
            aria-pressed={showTrail}
            onClick={toggleTrail}
          >
            Trail
          </button>
        )}
        <button
          type="button"
          disabled={marking}
          aria-pressed={frozen !== undefined}
          onClick={compare}
          title="Freeze this frame on the left, then scrub to compare"
        >
          Before / after
        </button>
        {frozen !== undefined ? (
          <label className="wipe-control">
            Before {timecode(frozen)}
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              aria-label="Before and after split"
              onChange={(e) => setSplit(e.target.valueAsNumber)}
            />{" "}
            Now
          </label>
        ) : (
          <small>
            {marking
              ? "Drag a fixed area on the paused frame"
              : region
                ? "Area stays fixed as targets move"
                : miss && target === undefined
                  ? "No match. Choose from the list or add a time note."
                  : view.z > 1
                    ? "Drag to pan · click to pick"
                    : "Scroll to zoom · click to pick"}
          </small>
        )}
      </div>
    </>
  )
}
