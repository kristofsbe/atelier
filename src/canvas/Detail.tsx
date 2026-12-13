import { useAtomValue } from "@effect/atom-react"
import { Schema } from "effect"
import { Atom } from "effect/reactivity"
import { type PointerEvent, useEffect, useRef, useState } from "react"
import {
  type Box,
  cardBox,
  Detail,
  detailAnchor,
  detailPath,
  type Inspect,
  type ItemAnchor,
  motionPath,
  PAGE_WIDTH,
  Routes,
  type Theme,
  Trace,
  tracePath,
} from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { startsPan } from "./input.ts"
import { selectItem } from "./selection.ts"
import { activateReference, registry, toast } from "./state.ts"
import { visit } from "./studio.ts"

const inspecting = Atom.keepAlive(Atom.make(false))
export const InspectButton = ({ path, theme, box }: Inspect) => {
  const busy = useAtomValue(inspecting)
  const open = async () => {
    if (registry.get(inspecting)) return
    registry.set(inspecting, true)
    activateReference(path)
    try {
      const response = await fetch(Routes.inspect, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, theme, box }),
      })
      if (response.status === 204) return
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? "Could not inspect this page.")
      const detail = Schema.decodeUnknownSync(Detail)(result)
      visit(detailAnchor({ path, theme, detail }))
      toast(
        detail.motion
          ? "Recording saved. Press C to annotate."
          : "Detail ready. Press C to annotate.",
      )
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not open Chrome.")
    } finally {
      registry.set(inspecting, false)
    }
  }
  return (
    <button
      className="inspect"
      type="button"
      disabled={busy}
      onMouseDown={(e) => e.preventDefault()}
      onClick={open}
      title="Pick a detail or record motion in a fresh Chrome window"
    >
      {busy ? "Inspecting…" : box ? "Inspect / record" : "Inspect live"}
    </button>
  )
}

const position = (img: HTMLImageElement, e: PointerEvent) => {
  const bounds = img.getBoundingClientRect()
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max))
  return {
    x: clamp(((e.clientX - bounds.left) * PAGE_WIDTH) / bounds.width, PAGE_WIDTH),
    y: clamp(
      ((e.clientY - bounds.top) * PAGE_WIDTH) / bounds.width,
      Math.min(6000, (bounds.height * PAGE_WIDTH) / bounds.width),
    ),
  }
}

export const useRegion = (path: string, theme: Theme | undefined) => {
  const start = useRef<{ id: number; px: number; py: number; x: number; y: number } | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const measure = (e: PointerEvent<HTMLDivElement>) => {
    const a = start.current
    const img = e.currentTarget.querySelector<HTMLImageElement>("img.shot")
    if (!a || a.id !== e.pointerId || !img || Math.hypot(e.clientX - a.px, e.clientY - a.py) < 4)
      return null
    const b = position(img, e)
    const x = Math.floor(Math.min(a.x, b.x)),
      y = Math.floor(Math.min(a.y, b.y))
    return {
      x,
      y,
      width: Math.max(1, Math.ceil(Math.max(a.x, b.x)) - x),
      height: Math.max(1, Math.ceil(Math.max(a.y, b.y)) - y),
    }
  }
  const cancel = () => {
    start.current = null
    setBox(null)
  }
  return {
    box,
    events: {
      onPointerDown(e: PointerEvent<HTMLDivElement>) {
        if (
          !theme ||
          !e.isPrimary ||
          e.button !== 0 ||
          startsPan(e.nativeEvent) ||
          !(e.target instanceof HTMLImageElement) ||
          !e.target.matches(".shot")
        )
          return
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { id: e.pointerId, px: e.clientX, py: e.clientY, ...position(e.target, e) }
      },
      onPointerMove(e: PointerEvent<HTMLDivElement>) {
        if (start.current) setBox(measure(e))
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onPointerUp(e: PointerEvent<HTMLDivElement>) {
        if (!theme || !start.current || start.current.id !== e.pointerId) return
        const b = measure(e)
        const a = start.current
        cancel()
        if (b) {
          const { x, y } = cardBox(b)
          selectItem(path, { x, y }, theme, {
            id: crypto.randomUUID().replaceAll("-", ""),
            source: "page",
            box: b,
          })
        } else {
          const { x, y } = cardBox({ ...a, width: 0, height: 0 })
          selectItem(path, { x: Math.round(x), y: Math.round(y) }, theme)
        }
      },
    },
  }
}

export const RegionOutline = ({ box, detail }: { box: Box; detail?: Detail }) => {
  const { x, y, width, height } = cardBox(box)
  return (
    <div className="item-selected region" style={{ left: x, top: y, width, height }}>
      {detail && detail.source !== "page" ? <DetailImage detail={detail} /> : null}
    </div>
  )
}

const DetailImage = ({ detail, src }: { detail: Detail; src?: string | undefined }) => {
  const { x, y, width, height } = detail.box
  const page = detail.source === "page"
  return (
    <img
      draggable={false}
      alt="Selected detail"
      src={page ? src : designUrl(detailPath(detail), 1)}
      style={
        page
          ? {
              width: `${(PAGE_WIDTH / width) * 100}%`,
              height: "auto",
              left: `${(-x / width) * 100}%`,
              top: `${(-y / height) * 100}%`,
            }
          : { width: "100%", height: "100%" }
      }
    />
  )
}

const Replay = ({ detail }: { detail: Detail }) => {
  const dialog = useRef<HTMLDialogElement>(null)
  const [ms, setMs] = useState(0)
  const [trace, setTrace] = useState<Trace>({ samples: [], frames: [], pointer: [] })
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const update = () => {
      setMs((video.current?.currentTime ?? 0) * 1000)
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [playing])
  const [error, setError] = useState("")
  useEffect(() => {
    if (!playing || trace.frames.length) return
    const controller = new AbortController()
    fetch(designUrl(tracePath(detail), 1), { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => setTrace(Schema.decodeUnknownSync(Trace)(data)))
      .catch(() => {
        if (!controller.signal.aborted) setError("Tracking data unavailable.")
      })
    return () => controller.abort()
  }, [detail, playing, trace.frames.length])
  const now = ms + (trace.frames[0] ?? 0)
  const sample = trace.samples.findLast((s) => s.ms <= now)
  const pointer = trace.pointer.findLast((s) => s.ms <= now)
  const area = detail.motion?.box
  if (!area) return null
  return (
    <>
      <button
        type="button"
        className="soft"
        onClick={() => {
          dialog.current?.showModal()
          void video.current?.play().catch(() => setError("Could not play this recording."))
        }}
      >
        ▶ Replay · {Math.round((detail.motion?.ms ?? 0) / 100) / 10}s
      </button>
      <dialog
        className="replay"
        ref={dialog}
        onClose={() => video.current?.pause()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="line spread">
          <b>
            {detail.element ?? "Recorded motion"} ·{" "}
            {detail.motion?.fromStart ? "First visit" : "Live"} · {(ms / 1000).toFixed(1)}s
          </b>
          <button type="button" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div
          className="film"
          style={{
            width: `min(82vw, ${(area.width / area.height) * (detail.element ? 55 : 76)}vh)`,
          }}
        >
          <video
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={(e) => setMs(e.currentTarget.currentTime * 1000)}
            onError={() => setError("Could not load this recording.")}
            src={designUrl(motionPath(detail), 1)}
            muted
            loop
            controls
            playsInline
            ref={video}
            preload="none"
          />
          {sample && now - sample.ms < 400 ? (
            <div
              className="track"
              style={{
                left: `${((sample.box.x - area.x) / area.width) * 100}%`,
                top: `${((sample.box.y - area.y) / area.height) * 100}%`,
                width: `${(sample.box.width / area.width) * 100}%`,
                height: `${(sample.box.height / area.height) * 100}%`,
              }}
            />
          ) : null}
          {pointer ? (
            <div
              className={pointer.buttons ? "cursor pressed" : "cursor"}
              style={{
                left: `${((pointer.x - area.x) / area.width) * 100}%`,
                top: `${((pointer.y - area.y) / area.height) * 100}%`,
              }}
            />
          ) : null}
        </div>
        {error ? <p>{error}</p> : null}
        {detail.element ? (
          <details open>
            <summary>Element · {trace.samples.length} samples</summary>
            {sample ? (
              <pre>
                {[
                  `At ${sample.ms} ms · x ${sample.box.x.toFixed(1)}, y ${sample.box.y.toFixed(1)} · ${sample.box.width.toFixed(1)}×${sample.box.height.toFixed(1)}`,
                  ...Object.entries(sample.css).map(([k, v]) => `${k}: ${v}`),
                  ...sample.svg.map((s) => `${s.node} ${s.transform} ${s.d}`),
                ].join("\n")}
              </pre>
            ) : (
              <p>Waiting for the element to appear.</p>
            )}
          </details>
        ) : null}
      </dialog>
    </>
  )
}

export const DetailPreview = ({
  anchor,
  src,
}: {
  anchor: ItemAnchor
  src?: string | undefined
}) => {
  if (!anchor.detail || !anchor.theme) return null
  const { box, motion } = anchor.detail
  const scale = Math.min(210 / box.width, 82 / box.height, 8)
  return (
    <>
      <div className="crop" style={{ width: box.width * scale, height: box.height * scale }}>
        <DetailImage detail={anchor.detail} src={src} />
      </div>
      <div className="detail-meta">
        <b>
          {anchor.theme === "dark" ? "Dark" : "Light"} · {motion ? "Motion" : "Detail"}
        </b>
        <small>
          {box.x}, {box.y} · {box.width}×{box.height}
        </small>
      </div>
      {motion ? (
        <Replay key={anchor.detail.id} detail={anchor.detail} />
      ) : (
        <InspectButton path={anchor.path} theme={anchor.theme} box={box} />
      )}
    </>
  )
}
