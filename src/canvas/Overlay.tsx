// Comment UI on one item (a frame, a reference or DESIGN.md), in the item's own CSS px: the
// item's selection outline, numbered pins, the open thread and the comment box. Pins and
// popovers keep a constant screen size (scaled by --s).
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react"
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type { Anchor, Theme, Thread } from "../shared/contract.ts"
import type { ElementStatus } from "../shared/elementSnapshot.ts"
import * as Camera from "./camera.ts"
import * as Comments from "./comments.ts"
import { RegionOutline } from "./Detail.tsx"
import { boxOf, resolve, selectItem, warning } from "./selection.ts"
import {
  composingAtom,
  openThreadAtom,
  projectAtom,
  selectionAtom,
  showResolvedAtom,
} from "./state.ts"

export interface OverlayProps {
  readonly path: string
  readonly theme?: Theme | undefined
  /** A saved link without an image has no page coordinates to pin against. */
  readonly card?: boolean
  readonly doc?: Document | null
}

interface Spot {
  readonly x: number
  readonly y: number
  readonly status: ElementStatus
}

const spotOf = (anchor: Anchor, doc: OverlayProps["doc"]): Spot => {
  if (anchor.kind === "item")
    return { x: anchor.point?.x ?? 0, y: anchor.point?.y ?? 0, status: "ok" }
  const { status, el } = resolve(doc ?? null, anchor)
  const { x, y } = el ? boxOf(el) : anchor.box
  return { x, y, status }
}

/** A zero-size point in item px; its children keep their screen size. */
const At = ({ spot, front, children }: { spot: Spot; front?: boolean; children: ReactNode }) => (
  <div className={front ? "at front" : "at"} style={{ left: spot.x, top: spot.y }}>
    <div className="at-ui">{children}</div>
  </div>
)

const time = (at: number) => {
  const d = new Date(at)
  const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  return d.toDateString() === new Date().toDateString()
    ? hm
    : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${hm}`
}

/** A text box: Enter sends, Shift+Enter makes a newline, Esc closes. */
const TextBox = ({
  placeholder,
  onSend,
  onClose,
  autoFocus,
}: {
  placeholder: string
  onSend: (text: string) => Promise<boolean>
  onClose: () => void
  autoFocus: boolean
}) => {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true })
  }, [autoFocus])
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation()
    if (e.key === "Escape") {
      e.preventDefault()
      onClose()
    } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      const value = text.trim()
      if (!value || busy) return
      setBusy(true)
      onSend(value).then((ok) => {
        setBusy(false)
        if (ok) setText("")
      })
    }
  }
  return (
    <textarea
      ref={ref}
      className="text"
      rows={1}
      placeholder={placeholder}
      value={text}
      disabled={busy}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => e.stopPropagation()}
    />
  )
}

/** Make room beside the pin on open and as a draft or thread grows. */
const Popover = ({ children }: { children: ReactNode }) => {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const card = ref.current
    if (!card) return
    const reveal = () => {
      const r = card.getBoundingClientRect()
      const viewport = document.querySelector(".viewport")?.getBoundingClientRect()
      const dx = Math.max(
        (viewport?.left ?? 0) + 12 - r.left,
        Math.min(0, window.innerWidth - 12 - r.right),
      )
      const dy = Math.max(
        (viewport?.top ?? 0) + 12 - r.top,
        Math.min(
          0,
          window.innerHeight -
            (document.querySelector(".review-bar")?.clientHeight ?? 50) -
            34 -
            r.bottom,
        ),
      )
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) Camera.panBy(dx, dy)
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(card)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} className="pop">
      {children}
    </div>
  )
}

const ThreadCard = ({ thread, status }: { thread: Thread; status: ElementStatus }) => {
  const setOpen = useAtomSet(openThreadAtom)
  const resolved = thread.status === "resolved"
  const toggle = () => {
    void Comments.setStatus(thread.id, resolved ? "open" : "resolved").then((t) => {
      if (t?.status === "resolved") setOpen(null)
    })
  }
  return (
    <Popover>
      <div className="pop-head">
        <span className="pop-title">
          #{thread.number}
          {status !== "ok" ? <span className="moved"> {warning(status)}</span> : null}
        </span>
        <button
          type="button"
          className="pop-button"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggle}
        >
          {resolved ? "Reopen" : "Resolve"}
        </button>
      </div>
      {thread.messages.map((m, i) => (
        // Messages are append-only, so the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: append-only list
        <div key={i} className="msg">
          <div className="msg-meta">
            <span className="msg-author">{m.author === "owner" ? "you" : m.author}</span>
            <span className="msg-time">{time(m.at)}</span>
          </div>
          <div className="msg-text">{m.text}</div>
        </div>
      ))}
      <TextBox
        placeholder="Reply"
        autoFocus={false}
        onClose={() => setOpen(null)}
        onSend={(text) => Comments.reply(thread.id, text).then((t) => t !== null)}
      />
    </Popover>
  )
}

const Composer = () => {
  const setComposing = useAtomSet(composingAtom)
  return (
    <Popover>
      <TextBox
        placeholder="Comment"
        autoFocus
        onClose={() => setComposing(false)}
        onSend={(text) =>
          Comments.create(text).then((t) => {
            if (t) setComposing(false)
            return t !== null
          })
        }
      />
    </Popover>
  )
}

export const Overlay = ({ path, doc, theme, card }: OverlayProps) => {
  const project = useAtomValue(projectAtom)
  const selection = useAtomValue(selectionAtom)
  const composing = useAtomValue(composingAtom)
  const showResolved = useAtomValue(showResolvedAtom)
  const [open, setOpen] = useAtom(openThreadAtom)
  const matches = (anchor: Anchor) =>
    anchor.path === path &&
    (!theme || (anchor.kind === "item" && (anchor.theme ?? "light") === theme))
  const detached = (a: Anchor) =>
    card || (a.kind === "item" && (a.detail?.sample || a.detail?.pagePath))
  const spot = (a: Anchor): Spot => (detached(a) ? { x: 0, y: 0, status: "ok" } : spotOf(a, doc))
  const threads = (project?.comments ?? []).filter(
    (t) => matches(t.anchor) && (t.status === "open" || showResolved),
  )
  const selected = selection && matches(selection.anchor) ? selection.anchor : null
  return (
    <>
      {selected?.kind === "item" ? (
        selected.detail && !detached(selected) ? (
          <RegionOutline box={selected.detail.box} detail={selected.detail} />
        ) : (
          <div className="item-selected" />
        )
      ) : null}
      {project?.studio?.feedback
        .filter((f) => matches(f.anchor) && !detached(f.anchor))
        .map((f) => {
          const spot = spotOf(f.anchor, doc)
          return (
            <At
              key={
                f.anchor.kind === "item"
                  ? (JSON.stringify(f.anchor.detail) ?? "whole")
                  : f.anchor.selector
              }
              spot={spot}
            >
              {spot.status === "ok" ? (
                <div
                  className={
                    f.picked ? "mark picked" : f.verdict === "like" ? "mark liked" : "mark rejected"
                  }
                  aria-hidden="true"
                >
                  {f.picked ? "★" : f.verdict === "like" ? "+" : "−"}
                </div>
              ) : (
                <span className="pin-moved" style={{ top: 5, bottom: "auto" }}>
                  {warning(spot.status, f.picked)}
                </span>
              )}
            </At>
          )
        })}
      {threads.map((thread) => {
        const isOpen = open === thread.id
        if (!isOpen && detached(thread.anchor)) return null
        const location = spot(thread.anchor)
        return (
          <At key={thread.id} spot={location} front={isOpen}>
            <button
              type="button"
              className={thread.status === "resolved" ? "pin resolved" : "pin"}
              tabIndex={-1}
              title={warning(location.status) || `#${thread.number}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const a = thread.anchor
                if (!isOpen && a.kind === "item" && a.detail)
                  selectItem(a.path, a.point, a.theme, a.detail)
                setOpen(isOpen ? null : thread.id)
              }}
            >
              {thread.number}
            </button>
            {location.status !== "ok" ? (
              <span className="pin-moved">{warning(location.status)}</span>
            ) : null}
            {isOpen ? <ThreadCard thread={thread} status={location.status} /> : null}
          </At>
        )
      })}
      {selected && composing ? (
        <At spot={spot(selected)} front>
          <Composer />
        </At>
      ) : null}
    </>
  )
}
