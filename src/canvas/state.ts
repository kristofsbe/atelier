// App state: the project, fed by the server's SSE stream (GET /_atelier/api/events), plus the
// selection and comment UI state. One registry, shared with the plain-TS input code.
import { Effect, Option, Queue, Schema, Stream } from "effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import * as AtomRegistry from "effect/reactivity/AtomRegistry"
import {
  type Anchor,
  type Project,
  type Reference,
  Routes,
  ServerEvent,
  type Theme,
} from "../shared/contract.ts"
import { instance, staleCanvas } from "./instance.ts"
import { log } from "./log.ts"

/** The app's atom registry. Plain TS (input, selection) reads and writes atoms through it. */
export const registry = AtomRegistry.make()

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(ServerEvent))

let lastProjectAt = Date.now()
/** When the latest project event arrived (epoch ms): the start of "event → swap" timings. */
export const projectEventAt = () => lastProjectAt

/**
 * Every "project" event, decoded with the contract schema. EventSource reconnects by itself and
 * the server sends the full project on connect, so the stream never fails or ends.
 */
const projectEvents = Stream.callback<Project>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const source = new EventSource(Routes.events)
      source.addEventListener("open", () => log("sse.open"))
      source.addEventListener("error", () =>
        log("sse.disconnect", { readyState: source.readyState }),
      )
      source.addEventListener("project", (message) => {
        if (!message.lastEventId || message.lastEventId !== instance()) {
          source.close()
          staleCanvas()
          return
        }
        const event = decodeEvent(message.data)
        lastProjectAt = Date.now()
        if (Option.isSome(event)) Queue.offerUnsafe(queue, event.value.project)
        else {
          console.warn("[atelier] ignored a project event that doesn't match the contract")
          log("error", { message: "project event doesn't match the contract" })
        }
      })
      return source
    }),
    (source) => Effect.sync(() => source.close()),
  ),
)

const projectResult = Atom.make(projectEvents)

/** The latest project, or null until the first event arrives. */
export const projectAtom = Atom.make((get) =>
  Option.getOrNull(AsyncResult.value(get(projectResult))),
)

/** The current time, ticking once a second (for "changed N s ago"). */
export const nowAtom = Atom.make((get) => {
  const timer = window.setInterval(() => get.setSelf(Date.now()), 1000)
  get.addFinalizer(() => window.clearInterval(timer))
  return Date.now()
})

export const activeReferenceAtom = Atom.keepAlive(Atom.make<{ path: string } | null>(null))
/** The drop response and the project update can arrive in either order. */
export const addedLinkAtom = Atom.keepAlive(Atom.make<string | null>(null))
export const activateReference = (path: string) => {
  window.dispatchEvent(new Event("atelier:show"))
  registry.set(activeReferenceAtom, { path })
}

export type PageMode = Theme | "compare"
export const pageModesAtom = Atom.keepAlive(Atom.make(new Map<string, PageMode>()))
export const pageMode = (item: Reference, modes: ReadonlyMap<string, PageMode>): PageMode => {
  const capture = item.capture
  if (!capture?.dark) return "light"
  const chosen = modes.get(item.path)
  if (chosen && (chosen !== "compare" || (capture.png && capture.dark.png))) return chosen
  return capture.status !== "ok" && capture.dark.status === "ok" ? "dark" : "light"
}

export interface Selected {
  readonly anchor: Anchor
  /** Shown in the UI: data-name, #id or tag; the file name for items. */
  readonly name: string
}

/** The selected element or item (see selection.ts, which owns it). */
export const selectionAtom = Atom.keepAlive(Atom.make<Selected | null>(null))
/** The comment box is open next to the selection. */
export const composingAtom = Atom.keepAlive(Atom.make(false))
/** The thread whose popover is open. */
export const openThreadAtom = Atom.keepAlive(Atom.make<string | null>(null))
/** `R`: show resolved threads (dimmed). */
export const showResolvedAtom = Atom.keepAlive(Atom.make(false))

export interface Toast {
  readonly id: number
  readonly text: string
}
export const toastsAtom = Atom.keepAlive(Atom.make<ReadonlyArray<Toast>>([]))

let toastId = 0
/** A small message at the bottom of the screen for a few seconds. */
export const toast = (text: string) => {
  const id = ++toastId
  registry.update(toastsAtom, (list) => [...list, { id, text }])
  window.setTimeout(
    () => registry.update(toastsAtom, (list) => list.filter((t) => t.id !== id)),
    3500,
  )
}
