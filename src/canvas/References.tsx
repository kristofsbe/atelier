import type { Reference, ReferenceGroup } from "../shared/contract.ts"
import { DocView } from "./DocView.tsx"
import { designUrl, markdownUrl } from "./paths.ts"

const COLUMN = 320

const playMuted = (video: HTMLVideoElement | null) => {
  if (!video) return
  video.muted = true
  video.play().catch(() => {})
}

const Item = ({ item }: { item: Reference }) => {
  const src = designUrl(item.path, item.version)
  switch (item.kind) {
    case "image":
      return <img className="ref" src={src} alt={item.name} draggable={false} />
    case "video":
      return <video className="ref" src={src} ref={playMuted} muted loop autoPlay playsInline />
    case "note":
      return (
        <div className="ref">
          <DocView
            src={
              item.path.toLowerCase().endsWith(".md") ? markdownUrl(item.path, item.version) : src
            }
            width={COLUMN}
            maxHeight={480}
          />
        </div>
      )
    case "link":
      return (
        <div className="ref card">
          <div className="card-main">{item.host ?? item.url ?? item.name}</div>
          <div className="card-sub">{item.name}</div>
        </div>
      )
    case "file":
      return (
        <div className="ref card">
          <div className="card-main">{item.name}</div>
        </div>
      )
  }
}

/** One group per references/ subfolder (plus "Loose"), items as masonry. */
export const References = ({ groups }: { groups: ReadonlyArray<ReferenceGroup> }) => (
  <div className="groups">
    {groups.map((group) => (
      <div key={group.name} className="group">
        <div className="group-name tag">{group.name}</div>
        <div className="masonry">
          {group.items.map((item) => (
            <Item key={item.path} item={item} />
          ))}
        </div>
      </div>
    ))}
  </div>
)
