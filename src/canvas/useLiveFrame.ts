import { useCallback, useEffect, useRef } from "react"
import * as Camera from "./camera.ts"
import { LiveFrame, type Loaded, type LoadSpec, type Measured } from "./liveFrame.ts"
import { log } from "./log.ts"
import * as Selection from "./selection.ts"
import { projectEventAt } from "./state.ts"

export interface LiveFrameProps extends LoadSpec {
  /** Design-relative path: names the frame in the log and in anchors. */
  readonly path: string
  /**
   * "element": hover outlines and element selection (frames, system pages).
   * "item": a click selects the whole item at the clicked point (DESIGN.md, notes).
   */
  readonly select: "element" | "item"
  readonly checkVh: boolean
  readonly maxHeight?: number
  readonly onMeasured?: (m: Measured) => void
  readonly onSwapped?: () => void
  readonly onLoaded?: (info: Loaded) => void
  /** The document changed (load, swap, restyle, height): anchors should resolve again. */
  readonly onDocument?: () => void
}

/**
 * Runs a LiveFrame in the returned container; loads again when src or size change. `doc()` is
 * the document shown now.
 */
export const useLiveFrame = (props: LiveFrameProps) => {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<LiveFrame | null>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const container = box.current
    if (!container) return
    const { checkVh, maxHeight } = latest.current
    const changed = () => {
      Selection.refresh(latest.current.path, container, live.document())
      latest.current.onDocument?.()
    }
    const live: LiveFrame = new LiveFrame({
      container,
      checkVh,
      ...(maxHeight === undefined ? {} : { maxHeight }),
      hooks: {
        dropTarget: latest.current.path,
        onDoubleClick: () => Camera.focus(Camera.rectOf(container), 24, 48),
        onHover: (el) => {
          if (latest.current.select === "element") Selection.hover(container, el)
        },
        onClick: (el, x, y) => {
          const { path, select } = latest.current
          if (select === "element") Selection.selectElement(path, container, el)
          else Selection.selectItem(path, { x: Math.round(x), y: Math.round(y) })
        },
      },
      onMeasured: (m) => {
        latest.current.onMeasured?.(m)
        changed()
      },
      onSwapped: () => {
        latest.current.onSwapped?.()
        // Rebind as soon as the buffer replaces the old frame. The viewport
        // height check can finish several frames later.
        changed()
      },
      onLoaded: (info) => latest.current.onLoaded?.(info),
      onRestyled: changed,
      onError: (message) => log("frame.error", { path: latest.current.path, message }),
    })
    frame.current = live
    return () => {
      live.dispose()
      frame.current = null
    }
  }, [])

  const { src, width, height } = props
  useEffect(() => {
    frame.current?.load({ src, width, height }, projectEventAt())
  }, [src, width, height])

  const doc = useCallback(() => frame.current?.document() ?? null, [])
  return { box, doc }
}
