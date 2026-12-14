import { useEffect, useState } from "react"
import { type Detail, motionPath, type Trace } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { videoStats } from "../shared/webm.ts"

// Keep only the peak envelope and the video timestamp index. Neither the
// decoded audio nor the recording is cached or sent outside the canvas.
async function envelope(bytes: ArrayBuffer) {
  const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes)
  const channel = audio.getChannelData(0)
  const peaks = new Float32Array(Math.min(12000, Math.ceil(audio.duration * 100)))
  const stride = channel.length / peaks.length
  for (let i = 0; i < channel.length; i++) {
    const bin = Math.floor(i / stride)
    peaks[bin] = Math.max(peaks[bin] ?? 0, Math.abs(channel[i] ?? 0))
  }
  return peaks
}

type Index = {
  video?: Trace["video"]
  peaks?: Float32Array | undefined
  unavailable?: boolean
}
export function useMediaIndex(detail: Detail, trace: Trace | undefined, open: boolean) {
  const [index, setIndex] = useState<Index>({})
  const src = designUrl(motionPath(detail), 1)
  const narration = detail.motion?.microphone
  const duration = detail.motion?.ms ?? 0
  useEffect(() => {
    setIndex({})
    if (!open || !trace || (trace.video && !narration)) return
    const controller = new AbortController()
    const { signal } = controller
    async function read() {
      const response = await fetch(src, { signal })
      const size = Number(response.headers.get("content-length"))
      if (!response.ok || !(size > 0 && size <= 128_000_000)) {
        await response.body?.cancel()
        throw Error("No local index")
      }
      const bytes = await response.arrayBuffer()
      if (signal.aborted) return
      const video = trace?.video ? undefined : videoStats(new Uint8Array(bytes), duration)
      setIndex({ video })
      if (narration) {
        const peaks = await envelope(bytes)
        if (!signal.aborted) setIndex({ video, peaks })
      }
    }
    void read().catch(() => {
      if (!signal.aborted) setIndex((value) => ({ ...value, unavailable: true }))
    })
    return () => controller.abort()
  }, [src, narration, duration, trace, open])
  return { ...index, video: trace?.video ?? index.video }
}
