import { type Box, type Detail, motionPath, type PixelStudy } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { tabContent } from "../shared/timeline.ts"
import { studyTimes, trackPixels } from "./pixelTracking.ts"

// Both the picker and the tracker use this projection. Scroll changes page
// coordinates only. These boxes remain in the original recording coordinates.
export function drawCrop(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  detail: Detail,
  crop: Box,
  width: number,
  height: number,
) {
  const area = detail.motion?.box
  if (!area) return
  const raster = detail.tab
    ? tabContent(detail.tab, video.videoWidth, video.videoHeight)
    : { x: 0, y: 0, width: video.videoWidth, height: video.videoHeight }
  const sx = raster.width / area.width
  const sy = raster.height / area.height
  context.drawImage(
    video,
    raster.x + (crop.x - area.x) * sx,
    raster.y + (crop.y - area.y) * sy,
    crop.width * sx,
    crop.height * sy,
    0,
    0,
    width,
    height,
  )
}

function waitFor(video: HTMLVideoElement, event: "loadedmetadata" | "seeked", signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const cleanup = () => {
      signal.removeEventListener("abort", fail)
      video.removeEventListener("error", fail)
      video.removeEventListener(event, done)
      clearTimeout(timer)
    }
    const done = () => {
      cleanup()
      resolve()
    }
    const fail = () => {
      cleanup()
      reject(Error("Could not read the recording. Try a shorter range."))
    }
    const timer = setTimeout(fail, 8000)
    signal.addEventListener("abort", fail)
    video.addEventListener("error", fail)
    video.addEventListener(event, done)
  })
}

export async function studyVideo(
  detail: Detail,
  region: Box,
  start: number,
  seed: number,
  end: number,
  cancel: AbortSignal,
  progress: (percent: number) => void,
): Promise<PixelStudy> {
  const video = document.createElement("video")
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(60000)])
  video.muted = true
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 96
  const context = canvas.getContext("2d", { willReadFrequently: true })
  const area = detail.motion?.box
  if (!context || !area) throw Error("No recording pixels available.")
  const times = studyTimes(start, seed, end)
  const total = 1 + times.earlier.length + times.later.length
  let count = 0
  try {
    video.src = designUrl(motionPath(detail), 1)
    await waitFor(video, "loadedmetadata", signal)
    return await trackPixels(area, region, seed, times, async (ms) => {
      signal.throwIfAborted()
      video.currentTime = ms / 1000
      await waitFor(video, "seeked", signal)
      signal.throwIfAborted()
      if (video.readyState < 2 || Math.abs(video.currentTime * 1000 - ms) > 40)
        throw Error("The video could not reach that frame. Mark a shorter range.")
      progress(Math.round((++count * 100) / total))
      return (box, width, height) => {
        drawCrop(context, video, detail, box, width, height)
        return context.getImageData(0, 0, width, height).data
      }
    })
  } finally {
    video.removeAttribute("src")
    video.load()
  }
}
