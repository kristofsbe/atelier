import { useAtomValue } from "@effect/atom-react"
import { useState } from "react"
import { log } from "./log.ts"
import { selectItem } from "./selection.ts"
import { nowAtom } from "./state.ts"

const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  if (s < 86400) return `${Math.floor(s / 3600)} h`
  return `${Math.floor(s / 86400)} d`
}

const Ago = ({ at }: { at: number }) => {
  const now = useAtomValue(nowAtom)
  return <span className="ago">changed {ago(now - at)} ago</span>
}

export interface LabelProps {
  readonly name: string
  readonly title?: string
  readonly changedAt: number
  /** Copied to the clipboard on shift-click. */
  readonly path: string
  /** Bumps on every swapped-in change; restarts the pulse. */
  readonly pulse?: number
  readonly usesVh?: boolean
}

/** The label above a frame: name, title, "changed N s ago". Click selects the item. */
export const Label = ({ name, title, changedAt, path, pulse = 0, usesVh = false }: LabelProps) => {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(path).then(
      () => {
        log("copy.path", { path })
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      },
      (error: unknown) => {
        console.warn("[atelier] copy failed", error)
        log("copy.path", { path, error: String(error) })
      },
    )
  }
  return (
    <button
      type="button"
      className="label tag"
      tabIndex={-1}
      title={`Select whole frame · ${path} · Shift-click to copy path`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => (e.shiftKey ? copy() : selectItem(path, null))}
    >
      <span key={pulse} className={pulse > 0 ? "name pulse" : "name"}>
        {name}
      </span>
      {usesVh ? <span className="vh">uses vh?</span> : null}
      {title && title !== name ? <span className="title">{title}</span> : null}
      {copied ? <span className="ago">copied</span> : <Ago at={changedAt} />}
    </button>
  )
}
