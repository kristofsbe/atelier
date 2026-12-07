import { useState } from "react"
import type { Frame } from "../shared/contract.ts"
import { postFrameState } from "./frameState.ts"
import { Label } from "./Label.tsx"
import { designUrl } from "./paths.ts"
import { useLiveFrame } from "./useLiveFrame.ts"

/** A board frame or system page: a script-less iframe at its viewport width, grown to fit. */
export const FrameView = ({ frame, name }: { frame: Frame; name: string }) => {
  const [usesVh, setUsesVh] = useState(false)
  const [pulse, setPulse] = useState(0)
  const box = useLiveFrame({
    src: designUrl(frame.path, frame.version),
    width: frame.size.width,
    height: frame.size.height,
    checkVh: true,
    onMeasured: (m) => {
      setUsesVh(m.usesVh)
      postFrameState({ path: frame.path, height: m.height, usesVh: m.usesVh })
    },
    onSwapped: () => setPulse((n) => n + 1),
  })
  return (
    <div className="item">
      <Label
        name={name}
        title={frame.title}
        changedAt={frame.changedAt}
        path={frame.path}
        pulse={pulse}
        usesVh={usesVh}
      />
      <div ref={box} className="sheet" style={{ width: frame.size.width }} />
    </div>
  )
}
