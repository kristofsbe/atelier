import type { Frame, Reference } from "../shared/contract.ts"
import { fileName, markdownUrl } from "../shared/paths.ts"
import { DocView } from "./DocView.tsx"
import { FrameView } from "./FrameView.tsx"
import { Label } from "./Label.tsx"
import { Overlay } from "./Overlay.tsx"

const LEADING = new Set(["specimen.html", "components.html"])

export interface SystemZoneProps {
  readonly system: ReadonlyArray<Frame>
  readonly designMd: Reference | null
}

/** system/*.html as frames (server order), with DESIGN.md after specimen and components. */
export const SystemZone = ({ system, designMd }: SystemZoneProps) => {
  let lead = 0
  while (lead < system.length && LEADING.has(fileName(system[lead]?.path ?? ""))) lead++
  const page = (frame: Frame) => (
    <FrameView key={frame.path} frame={frame} name={fileName(frame.path)} />
  )
  return (
    <div className="column">
      {system.slice(0, lead).map(page)}
      {designMd ? (
        <div className="item" data-path={designMd.path}>
          <Label name={designMd.name} changedAt={designMd.changedAt} path={designMd.path} />
          <DocView
            path={designMd.path}
            src={markdownUrl(designMd.path, designMd.version)}
            width={960}
          />
          <Overlay path={designMd.path} />
        </div>
      ) : null}
      {system.slice(lead).map(page)}
    </div>
  )
}
