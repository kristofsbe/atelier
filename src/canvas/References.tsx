import { useAtomValue } from "@effect/atom-react"
import { type MouseEvent, useState } from "react"
import {
  type CaptureVariant,
  type Reference,
  type ReferenceGroup,
  Routes,
  type Theme,
} from "../shared/contract.ts"
import { designUrl, markdownUrl, referenceGroups, referenceLabel } from "../shared/paths.ts"
import * as Camera from "./camera.ts"
import { InspectButton, RegionOutline, useRegion } from "./Detail.tsx"
import { DocView } from "./DocView.tsx"
import { canvasFetch } from "./instance.ts"
import { Overlay } from "./Overlay.tsx"
import * as Selection from "./selection.ts"
import { activateReference, pageMode, pageModesAtom, toast } from "./state.ts"
import { focusCanvas } from "./studio.ts"
import { Themes } from "./Themes.tsx"

const COLUMN = 320

const playMuted = (video: HTMLVideoElement | null) => {
  if (!video) return
  video.muted = true
  video.play().catch(() => {})
}

const LinkCard = ({
  item,
  theme,
  capture,
}: {
  item: Reference
  theme: Theme
  capture?: CaptureVariant | undefined
}) => {
  const [sending, setSending] = useState(false)
  const image = item.url && /\.(gif|png|jpe?g|webp|avif)$/i.test(new URL(item.url).pathname)
  const busy =
    sending || item.capture?.status === "pending" || item.capture?.dark?.status === "pending"
  const request = async () => {
    setSending(true)
    try {
      const response = await canvasFetch(Routes.capture, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: item.path }),
      })
      if (!response.ok) throw Error((await response.json()).error ?? "Could not capture this link.")
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not capture this link.")
    } finally {
      setSending(false)
    }
  }
  return (
    <div className="link-card ui">
      {capture?.status === "failed" ? (
        <small title={capture.error}>Capture failed. Try again or inspect the live page.</small>
      ) : image ? (
        <small>Capture to save the original image or animated GIF.</small>
      ) : (
        <small>Capture both themes or inspect live to save colours, type and motion.</small>
      )}
      <div>
        <button
          type="button"
          className="capture"
          disabled={busy}
          onClick={request}
          title={image ? "Save the original image" : "Save full Light and Dark screenshots"}
        >
          {busy ? "Capturing…" : "Capture"}
        </button>
        <InspectButton path={item.path} theme={theme} />
      </div>
    </div>
  )
}

const LinkImage = ({ item, capture }: { item: Reference; capture: CaptureVariant | undefined }) => {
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
      ) : (
        "This shortcut needs a valid HTTPS address."
      )}
    </div>
  )
}

const Content = ({ item, capture }: { item: Reference; capture: CaptureVariant | undefined }) => {
  const src = designUrl(item.path, item.version)
  switch (item.kind) {
    case "image":
      return <img src={src} alt={item.name} draggable={false} />
    case "video":
      return <video src={src} ref={playMuted} muted loop autoPlay playsInline controls />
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
      return <LinkImage item={item} capture={capture} />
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

const Side = ({
  item,
  theme,
  visible,
  capture,
  compare,
}: {
  item: Reference
  theme: Theme | undefined
  visible: boolean
  capture: CaptureVariant | undefined
  compare: boolean
}) => {
  const { box, events } = useRegion(item.path, theme)
  const card = theme && !capture?.png
  return (
    <div
      hidden={!visible}
      onPointerDownCapture={(e) => {
        if (
          e.button === 0 &&
          !(e.target as Element).closest(".pop") &&
          !e.currentTarget.closest(".space")
        ) {
          focusCanvas()
          activateReference(item.path)
          window.dispatchEvent(new Event("atelier:reference"))
        }
      }}
    >
      {item.kind === "link" && visible ? (
        <div className={card ? "page-head compact" : "page-head"}>
          <div className="page-actions ui">
            <button
              type="button"
              className="page-label"
              title={item.url ?? item.path}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => activateReference(item.path)}
            >
              <span>{referenceLabel(item)}</span>
              {compare ? <strong>{theme === "light" ? "Light" : "Dark"}</strong> : null}
            </button>
            {theme && capture?.status === "ok" ? (
              <InspectButton path={item.path} theme={theme} />
            ) : null}
            <Themes item={item} canvas />
          </div>
        </div>
      ) : null}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: keys are handled canvas-wide */}
      <div
        className={card ? "ref unpictured" : "ref"}
        data-path={visible ? item.path : undefined}
        data-theme={theme}
        {...events}
        onClick={
          !theme
            ? select(item.path)
            : card
              ? (e) => {
                  if (!(e.target as Element).closest("button,.at"))
                    Selection.selectItem(item.path, null, theme)
                }
              : undefined
        }
      >
        {card ? (
          <LinkCard item={item} capture={capture} theme={theme} />
        ) : (
          <Content item={item} capture={capture} />
        )}
        {box ? <RegionOutline box={box} /> : null}
        {visible ? <Overlay path={item.path} theme={theme} card={!!card} /> : null}
      </div>
    </div>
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
          <Side
            key={theme ?? "item"}
            item={item}
            theme={theme}
            visible={visible}
            capture={capture}
            compare={mode === "compare"}
          />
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
