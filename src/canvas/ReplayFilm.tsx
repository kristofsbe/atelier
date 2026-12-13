import { type ReactNode, useEffect, useRef, useState } from "react"
import type { Box, Trace } from "../shared/contract.ts"
import type { visibleAt } from "../shared/timeline.ts"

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
  const drag = useRef<{ start: Point; view: View; moved: boolean } | null>(null)
  const [mouse, setMouse] = useState<Point>()
  const [miss, setMiss] = useState(false)
  const locked = visible.find((v) => v.track.id === target)
  const hit = (p: Point) => {
    const x = area.x + ((p.x - view.x) / view.z) * area.width
    const y = area.y + ((p.y - view.y) / view.z) * area.height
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
    return hits[0]
  }
  const hovered = mouse && hit(mouse)
  useEffect(() => {
    const el = film.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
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
          width: `min(82vw, ${(area.width / area.height) * 52}vh)`,
          aspectRatio: `${area.width}/${area.height}`,
        }}
      >
        <div
          className="film-image"
          style={{ transform: `translate(${percent(view.x)},${percent(view.y)}) scale(${view.z})` }}
        >
          {children}
        </div>
        <button
          type="button"
          className="pick-frame"
          aria-label="Pause and select a recorded element"
          style={{ cursor: hovered ? "pointer" : view.z > 1 ? "grab" : "crosshair" }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            drag.current = { start: position(e.currentTarget, e), view, moved: false }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            const p = position(e.currentTarget, e)
            const d = drag.current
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
            setMouse(undefined)
          }}
          onPointerUp={(e) => {
            if (e.button !== 0) return
            const d = drag.current
            drag.current = null
            if (!d || d.moved) return
            pause()
            const chosen = hit(position(e.currentTarget, e))
            pick(chosen?.track.id)
            setMiss(!chosen)
          }}
          onClick={(e) => {
            if (e.detail === 0) pause()
          }}
        />
        {hovered && hovered.track.id !== target ? outline(hovered, false) : null}
        {locked ? outline(locked, true) : null}
        {cursor ? (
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
        <button type="button" disabled={!locked} onClick={focus}>
          Focus target
        </button>
        <small>
          {miss && target === undefined
            ? "No match. Choose from the list or add a time note."
            : view.z > 1
              ? "Drag to pan · click to pick"
              : "Scroll to zoom · click to pick"}
        </small>
      </div>
    </>
  )
}
