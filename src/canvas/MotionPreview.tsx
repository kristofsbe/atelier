import { type RefObject, useEffect, useRef, useState } from "react"
import type { Box, Detail, PixelStudy } from "../shared/contract.ts"
import { around } from "./pixelTracking.ts"
import { drawCrop } from "./studyVideo.ts"

type Sample = PixelStudy["samples"][number]

function fitted(area: Box, region: Box, points: readonly NonNullable<Sample["point"]>[]) {
  const x = points.map((p) => p.x)
  const y = points.map((p) => p.y)
  const left = Math.min(region.x, ...x)
  const top = Math.min(region.y, ...y)
  const right = Math.max(region.x + region.width, ...x)
  const bottom = Math.max(region.y + region.height, ...y)
  const width = Math.min(area.width, Math.max(128, Math.ceil((right - left) * 1.4)))
  const height = Math.min(area.height, Math.max(84, Math.ceil((bottom - top) * 1.4)))
  return {
    x: Math.max(
      area.x,
      Math.min(area.x + area.width - width, Math.floor((left + right - width) / 2)),
    ),
    y: Math.max(
      area.y,
      Math.min(area.y + area.height - height, Math.floor((top + bottom - height) / 2)),
    ),
    width,
    height,
  }
}

export function MotionPreview({
  area,
  detail,
  video,
  region,
  study,
  sample,
  pick,
  busy,
}: {
  area: Box
  detail: Detail
  video: RefObject<HTMLVideoElement | null>
  region: Box | undefined
  study: PixelStudy | undefined
  sample: Sample | undefined
  pick: (region: Box) => void
  busy: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [full, setFull] = useState(false)
  const points = study?.samples.flatMap((s) => (s.point ? [s.point] : [])) ?? []
  const crop = !full && region ? fitted(area, region, points) : area
  const { x, y, width, height } = crop
  const scale = Math.min(1200 / width, 560 / height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))

  useEffect(() => {
    const source = video.current
    const context = canvas.current?.getContext("2d")
    if (!source || !context) return
    const paint = () => {
      if (!source.seeking && source.readyState >= 2)
        drawCrop(context, source, detail, { x, y, width, height }, w, h)
    }
    paint()
    source.addEventListener("seeked", paint)
    source.addEventListener("loadeddata", paint)
    source.addEventListener("pause", paint)
    return () => {
      source.removeEventListener("seeked", paint)
      source.removeEventListener("loadeddata", paint)
      source.removeEventListener("pause", paint)
    }
  }, [video, detail, x, y, width, height, w, h])

  return (
    <div className="study-preview">
      <button
        type="button"
        className="study-pick"
        disabled={busy}
        aria-label="Pick a detail in the paused frame"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          const u = event.detail ? (event.clientX - rect.left) / rect.width : 0.5
          const v = event.detail ? (event.clientY - rect.top) / rect.height : 0.5
          pick(around(area, x + u * width, y + v * height))
          setFull(false)
        }}
      >
        <canvas ref={canvas} width={w} height={h} />
        <svg aria-hidden="true" viewBox={`${x} ${y} ${width} ${height}`} preserveAspectRatio="none">
          {region && <rect {...region} strokeDasharray="4 3" />}
          {points.length > 1 && <polyline points={points.map((p) => `${p.x},${p.y}`).join(" ")} />}
          {sample?.point && <circle cx={sample.point.x} cy={sample.point.y} r={8 / scale} />}
        </svg>
      </button>
      {region && (
        <button type="button" className="study-zoom" onClick={() => setFull(!full)}>
          {full ? "Fit detail" : "Full frame"}
        </button>
      )}
    </div>
  )
}
