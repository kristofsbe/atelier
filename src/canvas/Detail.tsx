import { useAtomValue } from "@effect/atom-react"
import { Schema } from "effect"
import { Atom } from "effect/reactivity"
import { lazy, type PointerEvent, Suspense, useRef, useState } from "react"
import {
  type Box,
  cardBox,
  Detail,
  detailAnchor,
  detailPath,
  type Inspect,
  type ItemAnchor,
  PAGE_HEIGHT_LIMIT,
  PAGE_WIDTH,
  Routes,
  recordingLimits,
  type Theme,
} from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { recordingNotice } from "../shared/timeline.ts"
import { startsPan } from "./input.ts"
import { canvasFetch } from "./instance.ts"
import { TabTheme } from "./RecordingNotes.tsx"
import { SamplePreview } from "./Samples.tsx"
import { selectItem } from "./selection.ts"
import { activateReference, registry, toast } from "./state.ts"
import { visit } from "./studio.ts"
import "./graphics.css"

const Replay = lazy(() => import("./Replay.tsx").then(({ Replay }) => ({ default: Replay })))
const inspecting = Atom.keepAlive(Atom.make(false))
export const InspectButton = ({ path, theme, box }: Inspect) => {
  const busy = useAtomValue(inspecting)
  const [graphics, setGraphics] = useState(false)
  const open = async (recordLoad = false) => {
    if (registry.get(inspecting)) return
    registry.set(inspecting, true)
    setGraphics(false)
    if (recordLoad)
      toast(
        `Use the floating controls to pause or save. Space saves. Auto-save at ${recordingLimits}.`,
      )
    activateReference(path)
    try {
      const response = await canvasFetch(Routes.inspect, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, theme, box, recordLoad, graphics: recordLoad && graphics }),
      })
      if (response.status === 204) return
      const result = await response.json()
      if (!response.ok) throw new Error(result.error ?? "Could not inspect this page.")
      const detail = Schema.decodeUnknownSync(Detail)(result)
      visit(detailAnchor({ path, theme, detail }))
      toast(
        detail.motion
          ? recordingNotice(detail.motion) || "Recording saved. Open Replay to annotate a moment."
          : detail.sample
            ? "Sample saved. Press C to annotate."
            : "Detail ready. Press C to annotate.",
      )
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not open Chrome.")
    } finally {
      registry.set(inspecting, false)
    }
  }
  return (
    <>
      <button
        className="inspect"
        type="button"
        disabled={busy}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => open()}
        title="Browse, save a colour, palette or text style, or select a detail. Recording includes local HTML, CSS and sampled JS activity."
      >
        {busy ? "Inspecting…" : box ? "Inspect / record" : "Inspect live"}
      </button>
      {!box ? (
        <button
          type="button"
          className="inspect load"
          disabled={busy}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => open(true)}
          title={`Record the first visit and local HTML, CSS and sampled JS activity. Space saves. Auto-save at ${recordingLimits}.`}
        >
          Record page load
        </button>
      ) : null}
      {!box ? (
        <label
          className="inspect-graphics"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === " ") event.stopPropagation()
          }}
          title="For this page load only, wrap WebGL calls in fresh Chrome. Saves draw, shader and uniform summaries. May change timing or break the page."
        >
          <input
            type="checkbox"
            checked={graphics}
            disabled={busy}
            onChange={(event) => {
              setGraphics(event.currentTarget.checked)
              if (event.currentTarget.checked)
                toast(
                  "Record page load will observe WebGL calls in fresh Chrome. This can affect timing.",
                )
            }}
          />
          <span>
            <span className="graphics-prefix">Include </span>WebGL
            <span className="graphics-prefix"> in page load</span>
          </span>
        </label>
      ) : null}
    </>
  )
}

const position = (img: HTMLImageElement, e: PointerEvent) => {
  const bounds = img.getBoundingClientRect()
  const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max))
  return {
    x: clamp(((e.clientX - bounds.left) * PAGE_WIDTH) / bounds.width, PAGE_WIDTH),
    y: clamp(
      ((e.clientY - bounds.top) * PAGE_WIDTH) / bounds.width,
      Math.min(PAGE_HEIGHT_LIMIT, (bounds.height * PAGE_WIDTH) / bounds.width),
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

export const DetailPreview = ({
  anchor,
  src,
}: {
  anchor: ItemAnchor
  src?: string | undefined
}) => {
  if (!anchor.detail || !anchor.theme) return null
  const { box, motion, sample } = anchor.detail
  const scale = Math.min(210 / box.width, 82 / box.height, 8)
  const size =
    sample?.kind === "color"
      ? { width: 42, height: 42 }
      : { width: box.width * scale, height: box.height * scale }
  return (
    <>
      {sample?.kind !== "palette" ? (
        <div className="crop" style={size}>
          <DetailImage detail={anchor.detail} src={src} />
        </div>
      ) : null}
      <TabTheme anchor={anchor} />
      {sample ? (
        <SamplePreview
          sample={sample}
          theme={anchor.theme === "dark" ? "Dark" : "Light"}
          path={anchor.detail.pagePath}
        />
      ) : (
        <>
          <div className="detail-meta">
            <b>
              {anchor.theme === "dark" ? "Dark" : "Light"} · {motion ? "Motion" : "Detail"}
            </b>
            {anchor.detail.pagePath ? (
              <small title={anchor.detail.pagePath} className="subpage">
                From {anchor.detail.pagePath}
              </small>
            ) : null}
            <small>
              {box.x}, {box.y} · {box.width}×{box.height}
            </small>
          </div>
          {motion ? (
            <Suspense fallback={<small>Loading Replay…</small>}>
              <Replay key={anchor.detail.id} anchor={anchor} detail={anchor.detail} />
            </Suspense>
          ) : (
            <InspectButton
              path={anchor.path}
              theme={anchor.theme}
              box={anchor.detail.pagePath ? undefined : box}
            />
          )}
        </>
      )}
    </>
  )
}
