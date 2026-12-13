import type { MouseEvent } from "react"
import type { Reference, ReferenceGroup } from "../shared/contract.ts"
import { designUrl, markdownUrl } from "../shared/paths.ts"
import * as Camera from "./camera.ts"
import { DocView } from "./DocView.tsx"
import { Overlay } from "./Overlay.tsx"
import * as Selection from "./selection.ts"

const COLUMN = 320

const playMuted = (video: HTMLVideoElement | null) => {
  if (!video) return
  video.muted = true
  video.play().catch(() => {})
}

/** Direct images retain their aspect ratio and animation. Crop webpage previews to the card. */
const LinkCard = ({ item }: { item: Reference }) => {
  const capture = item.capture
  const host = item.host ?? item.url ?? item.name
  return (
    <div className="link">
      {capture?.status === "ok" && capture.png ? (
        <img
          className={capture.original ? "original" : "shot"}
          src={designUrl(capture.original ?? capture.png, item.version)}
          alt={host}
          draggable={false}
        />
      ) : (
        <div className="shot empty">
          {capture?.status === "failed" ? (
            <span className="capture-error">{capture.error ?? "capture failed"}</span>
          ) : capture?.status === "pending" ? (
            "capturing…"
          ) : null}
        </div>
      )}
      <div className="link-host">{host}</div>
    </div>
  )
}

const Content = ({ item }: { item: Reference }) => {
  const src = designUrl(item.path, item.version)
  switch (item.kind) {
    case "image":
      return <img src={src} alt={item.name} draggable={false} />
    case "video":
      return <video src={src} ref={playMuted} muted loop autoPlay playsInline />
    case "note":
      return (
        <DocView
          path={item.path}
          src={item.path.toLowerCase().endsWith(".md") ? markdownUrl(item.path, item.version) : src}
          width={COLUMN}
          maxHeight={480}
        />
      )
    case "link":
      return <LinkCard item={item} />
    case "file":
      return (
        <div className="card">
          <div className="card-main">{item.name}</div>
        </div>
      )
  }
}

/** A click selects the whole reference, at the clicked point in its own px. */
const select = (path: string) => (e: MouseEvent<HTMLDivElement>) => {
  if ((e.target as Element).closest(".at")) return
  const r = e.currentTarget.getBoundingClientRect()
  const z = Camera.zoom()
  Selection.selectItem(path, {
    x: Math.round((e.clientX - r.left) / z),
    y: Math.round((e.clientY - r.top) / z),
  })
}

/** One group per references/ subfolder (plus "Loose"), items as masonry. */
export const References = ({ groups }: { groups: ReadonlyArray<ReferenceGroup> }) => (
  <div className="groups">
    {groups.map((group) => (
      <div key={group.name} className="group">
        <div className="group-name tag">{group.name}</div>
        <div className="masonry">
          {group.items.map((item) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: keys are handled canvas-wide
            <div key={item.path} className="ref" data-path={item.path} onClick={select(item.path)}>
              <Content item={item} />
              <Overlay path={item.path} />
            </div>
          ))}
        </div>
      </div>
    ))}
  </div>
)
