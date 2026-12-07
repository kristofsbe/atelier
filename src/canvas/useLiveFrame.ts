import { useEffect, useRef } from "react"
import * as Camera from "./camera.ts"
import { LiveFrame, type LoadSpec, type Measured } from "./liveFrame.ts"

export interface LiveFrameProps extends LoadSpec {
  readonly checkVh: boolean
  readonly maxHeight?: number
  readonly onMeasured?: (m: Measured) => void
  readonly onSwapped?: () => void
}

/** Runs a LiveFrame in the returned container; loads again when src or size change. */
export const useLiveFrame = (props: LiveFrameProps) => {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<LiveFrame | null>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const container = box.current
    if (!container) return
    const { checkVh, maxHeight } = latest.current
    const live = new LiveFrame({
      container,
      checkVh,
      ...(maxHeight === undefined ? {} : { maxHeight }),
      onDoubleClick: () => Camera.fit(Camera.rectOf(container), 40, 24),
      onMeasured: (m) => latest.current.onMeasured?.(m),
      onSwapped: () => latest.current.onSwapped?.(),
    })
    frame.current = live
    return () => {
      live.dispose()
      frame.current = null
    }
  }, [])

  const { src, width, height } = props
  useEffect(() => {
    frame.current?.load({ src, width, height })
  }, [src, width, height])

  return box
}
