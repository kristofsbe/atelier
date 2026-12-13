import { useAtomValue } from "@effect/atom-react"
import type { MouseEvent } from "react"
import type { CaptureVariant, Reference, ReferenceGroup, Theme } from "../shared/contract.ts"
import { designUrl, markdownUrl, referenceGroups, referenceLabel } from "../shared/paths.ts"
import * as Camera from "./camera.ts"
import { DocView } from "./DocView.tsx"
import { Overlay } from "./Overlay.tsx"
import * as Selection from "./selection.ts"
import { pageMode, pageModesAtom } from "./state.ts"
import { focusPaths } from "./studio.ts"

const COLUMN = 320

const playMuted = (video: HTMLVideoElement | null) => {
  if (!video) return
  video.muted = true
  video.play().catch(() => {})
}

const LinkCard = ({ item, capture }: { item: Reference; capture: CaptureVariant | undefined }) => {
  return capture?.status === "ok" && capture.png ? (
    <img
      className={capture.original ? "original" : "shot"}
      src={designUrl(capture.original ?? capture.png, item.version)}
      alt={referenceLabel(item)}
      draggable={false}
    />
  ) : (
    <div className="capture-placeholder">
      {capture?.status === "failed" ? (
        <span className="capture-error">{capture.error ?? "capture failed"}</span>
      ) : capture?.status === "pending" ? (
        "capturing…"
      ) : null}
    </div>
  )
}

const Content = ({ item, capture }: { item: Reference; capture: CaptureVariant | undefined }) => {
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
      return <LinkCard item={item} capture={capture} />
    case "file":
      return (
        <div className="card">
          <div className="card-main">{item.name}</div>
        </div>
      )
  }
}

/** A click selects the whole reference, at the clicked point in its own px. */
const select = (path: string, theme?: Theme) => (e: MouseEvent<HTMLDivElement>) => {
  if ((e.target as Element).closest(".at")) return
  const r = e.currentTarget.getBoundingClientRect()
  const z = Camera.zoom()
  Selection.selectItem(
    path,
    {
      x: Math.round((e.clientX - r.left) / z),
      y: Math.round((e.clientY - r.top) / z),
    },
    theme,
  )
}

const ReferenceCard = ({ item }: { item: Reference }) => {
  const mode = pageMode(item, useAtomValue(pageModesAtom))
  const themes: (Theme | undefined)[] = item.capture?.dark ? ["light", "dark"] : [undefined]
  return (
    <div className={mode === "compare" ? "reference comparing" : "reference"}>
      {themes.map((theme) => {
        const capture = theme === "dark" ? item.capture?.dark : item.capture
        const visible = !theme || mode === "compare" || mode === theme
        // Preload the other image so switching and Review can measure it synchronously.
        if (!visible && !capture?.png) return null
        return (
          <div key={theme ?? "item"} hidden={!visible}>
            {item.kind === "link" && visible ? (
              <button
                type="button"
                className="page-label"
                title={item.url ?? item.path}
                onClick={() => focusPaths([item.path])}
              >
                <span>{referenceLabel(item)}</span>
                {theme ? <strong>{theme === "light" ? "Light" : "Dark"}</strong> : null}
              </button>
            ) : null}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: keys are handled canvas-wide */}
            <div
              className="ref"
              data-path={visible ? item.path : undefined}
              data-theme={theme}
              onClick={theme && capture?.status !== "ok" ? undefined : select(item.path, theme)}
            >
              <Content item={item} capture={capture} />
              {visible ? <Overlay path={item.path} theme={theme} /> : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export const References = ({ groups }: { groups: readonly ReferenceGroup[] }) => (
  <div className="groups">
    {referenceGroups(groups).map((group) => (
      <div key={group.key} className="group">
        <div className="group-name tag">{group.name}</div>
        <div
          className={
            group.site || group.items.some((item) => item.capture?.dark) ? "pages" : "masonry"
          }
        >
          {group.items.map((item) => (
            <ReferenceCard key={item.path} item={item} />
          ))}
        </div>
      </div>
    ))}
  </div>
)
