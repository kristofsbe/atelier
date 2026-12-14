import type { Frame, Project, Reference } from "../shared/contract.ts"
import { fileName, markdownUrl } from "../shared/paths.ts"
import { DocView } from "./DocView.tsx"
import { FrameView } from "./FrameView.tsx"
import { Label } from "./Label.tsx"
import { Overlay } from "./Overlay.tsx"

const LEADING = new Set(["specimen.html", "components.html"])

export const hasEdition = (project: Project) =>
  project.system.some((frame) => frame.board !== "system") || project.systemDocs.length > 0

export interface SystemZoneProps {
  readonly system: ReadonlyArray<Frame>
  readonly designMd: Reference | null
  readonly starter?: boolean
}

/** system/*.html as frames (server order), with DESIGN.md after specimen and components. */
export const SystemZone = ({ system, designMd, starter }: SystemZoneProps) => {
  let lead = 0
  while (lead < system.length && LEADING.has(fileName(system[lead]?.path ?? ""))) lead++
  const page = (frame: Frame) => (
    <FrameView key={frame.path} frame={frame} name={fileName(frame.path)} />
  )
  const pages = (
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
  if (!starter || (!system.length && !designMd)) return pages
  return (
    <details className="starter-zone">
      <summary>Shared starter files</summary>
      {pages}
    </details>
  )
}
