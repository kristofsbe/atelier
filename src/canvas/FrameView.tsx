import { useCallback, useEffect, useState } from "react"
import type { ElementAnchor, Frame } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { postFrameState } from "./frameState.ts"
import { Label } from "./Label.tsx"
import { log } from "./log.ts"
import { Overlay } from "./Overlay.tsx"
import { boxOf, refresh, resolve } from "./selection.ts"
import { useLiveFrame } from "./useLiveFrame.ts"

/** A board frame or system page: a script-less iframe at its viewport width, grown to fit. */
export const FrameView = ({ frame, name }: { frame: Frame; name: string }) => {
  const [usesVh, setUsesVh] = useState(false)
  const [pulse, setPulse] = useState(0)
  const [docTick, setDocTick] = useState(0)
  const { box, doc } = useLiveFrame({
    src: designUrl(frame.path, frame.version),
    width: frame.size.width,
    height: frame.size.height,
    path: frame.path,
    select: "element",
    checkVh: true,
    onMeasured: (m) => {
      setUsesVh(m.usesVh)
      postFrameState({ path: frame.path, height: m.height, usesVh: m.usesVh })
    },
    onSwapped: () => setPulse((n) => n + 1),
    onLoaded: (info) =>
      log(info.first ? "frame.load" : "frame.swap", {
        path: frame.path,
        version: frame.version,
        ...(info.first ? { ms: info.ms } : { ms: info.sinceMs, loadMs: info.ms }),
        height: info.height,
        usesVh: info.usesVh,
      }),
    onDocument: () => {
      setDocTick((n) => n + 1)
      window.dispatchEvent(new CustomEvent("atelier:frame-ready", { detail: frame.path }))
    },
  })
  useEffect(() => {
    const container = box.current
    if (!container) return
    const reposition = () => {
      refresh(frame.path, container, doc())
      setDocTick((n) => n + 1)
    }
    container.addEventListener("atelier:seek", reposition)
    return () => container.removeEventListener("atelier:seek", reposition)
  }, [box, doc, frame.path])
  // Element pins sit on the element's current box; null if the selector no longer resolves.
  const place = useCallback(
    (anchor: ElementAnchor) => {
      const el = resolve(doc(), anchor.selector)
      return el ? boxOf(el) : null
    },
    [doc],
  )
  return (
    <div className="item" data-path={frame.path}>
      <Label
        name={name}
        title={frame.title}
        changedAt={frame.changedAt}
        path={frame.path}
        pulse={pulse}
        usesVh={usesVh}
      />
      <div ref={box} className="sheet" style={{ width: frame.size.width }} />
      <Overlay path={frame.path} place={place} tick={docTick} />
    </div>
  )
}
