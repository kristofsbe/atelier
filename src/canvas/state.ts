// Project state, fed by the server's SSE stream (GET /_atelier/api/events).
import { Effect, Option, Queue, Schema, Stream } from "effect"
import * as AsyncResult from "effect/reactivity/AsyncResult"
import * as Atom from "effect/reactivity/Atom"
import { type Project, Routes, ServerEvent } from "../shared/contract.ts"

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(ServerEvent))

/**
 * Every "project" event, decoded with the contract schema. EventSource reconnects by itself and
 * the server sends the full project on connect, so the stream never fails or ends.
 */
const projectEvents = Stream.callback<Project>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const source = new EventSource(Routes.events)
      source.addEventListener("project", (message) => {
        const event = decodeEvent(message.data)
        if (Option.isSome(event)) Queue.offerUnsafe(queue, event.value.project)
        else console.warn("[atelier] ignored a project event that doesn't match the contract")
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
