// Link references (.webloc/.url) are captured in the background (SPEC §3, V-22):
// screenshot + measured facts in design/.atelier/captures/<name>.png/.json, once per URL.

import path from "node:path"
import { Context, Effect, FileSystem, Layer, PubSub, Queue, Ref, Schema, Stream } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR } from "../project/paths.ts"
import { type LinkCapture, LinkFacts } from "../shared/contract.ts"
import { Capture, imageFormats } from "./Capture.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { SessionLog } from "./SessionLog.ts"

const Stored = Schema.Struct({
  url: Schema.String,
  status: Schema.Literals(["ok", "failed"]),
  format: Schema.optional(Schema.Literals(imageFormats)),
  facts: Schema.optional(LinkFacts),
  error: Schema.optional(Schema.String),
})
type Stored = typeof Stored.Type

export interface LinkInput {
  readonly path: string
  readonly url: string
}

interface Entry {
  readonly url: string
  readonly capture: LinkCapture
}

export const captureName = (designPath: string) =>
  designPath
    .replace(/^references\//, "")
    .replaceAll("/", "__")
    .replace(/[^\w.@-]/g, "_")

export class LinkCaptures extends Context.Service<
  LinkCaptures,
  {
    /** Called after every scan with the current link references: queues new or changed URLs. */
    readonly sync: (links: ReadonlyArray<LinkInput>) => Effect.Effect<void>
    readonly get: Effect.Effect<ReadonlyMap<string, LinkCapture>>
    /** Emits when a capture finishes. */
    readonly updates: Stream.Stream<void>
  }
>()("atelier/server/LinkCaptures") {
  static readonly layer = Layer.effect(
    LinkCaptures,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* ProjectRoot
      const capture = yield* Capture
      const log = yield* SessionLog
      const dir = path.join(root, DESIGN_DIR, ".atelier", "captures")
      yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.ignore)

      const entries = yield* Ref.make<ReadonlyMap<string, Entry>>(new Map())
      const queue = yield* Queue.unbounded<LinkInput>()
      const updates = yield* PubSub.unbounded<void>()
      const decodeStored = Schema.decodeUnknownEffect(Schema.fromJsonString(Stored))

      const pngRel = (p: string) => `.atelier/captures/${captureName(p)}.png`
      const fromStored = (p: string, s: Stored): LinkCapture =>
        s.status === "ok"
          ? {
              status: "ok",
              png: pngRel(p),
              ...(s.format
                ? { original: `.atelier/captures/${captureName(p)}.source.${s.format}` }
                : {}),
              ...(s.facts ? { facts: s.facts } : {}),
            }
          : { status: "failed", ...(s.error ? { error: s.error } : {}) }

      const set = (p: string, entry: Entry | undefined) =>
        Ref.update(entries, (m) => {
          const next = new Map(m)
          if (entry) next.set(p, entry)
          else next.delete(p)
          return next
        })

      const sync = (links: ReadonlyArray<LinkInput>) =>
        Effect.gen(function* () {
          const current = yield* Ref.get(entries)
          const wanted = new Set(links.map((l) => l.path))
          for (const p of current.keys()) if (!wanted.has(p)) yield* set(p, undefined)
          for (const link of links) {
            if (current.get(link.path)?.url === link.url) continue
            // Reuse a capture from an earlier run if it's for the same URL.
            const stored = yield* fs
              .readFileString(path.join(dir, `${captureName(link.path)}.json`))
              .pipe(Effect.flatMap(decodeStored), Effect.option)
            if (stored._tag === "Some" && stored.value.url === link.url) {
              yield* set(link.path, { url: link.url, capture: fromStored(link.path, stored.value) })
              continue
            }
            yield* set(link.path, { url: link.url, capture: { status: "pending" } })
            yield* Queue.offer(queue, link)
          }
        })

      const work = Effect.gen(function* () {
        const link = yield* Queue.take(queue)
        if ((yield* Ref.get(entries)).get(link.path)?.url !== link.url) return // removed or changed meanwhile
        const started = Date.now()
        const result = yield* capture.link(link.url).pipe(Effect.result)
        const name = captureName(link.path)
        let stored: Stored
        if (result._tag === "Success") {
          const { original, png, facts } = result.success
          const saved = yield* Effect.gen(function* () {
            if (original)
              yield* writeAtomic(
                path.join(dir, `${name}.source.${original.format}`),
                original.bytes,
              )
            yield* writeAtomic(path.join(dir, `${name}.png`), png)
          }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.result)
          stored =
            saved._tag === "Success"
              ? {
                  url: link.url,
                  status: "ok",
                  // Chrome's image viewer has its own background and fonts.
                  ...(original ? { format: original.format } : { facts }),
                }
              : {
                  url: link.url,
                  status: "failed",
                  error: "Could not save the capture. Check design/.atelier/captures permissions.",
                }
        } else {
          stored = { url: link.url, status: "failed", error: result.failure.message }
        }
        yield* writeAtomic(
          path.join(dir, `${name}.json`),
          `${JSON.stringify(stored, null, 2)}\n`,
        ).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.ignore)
        if ((yield* Ref.get(entries)).get(link.path)?.url === link.url) {
          yield* set(link.path, { url: link.url, capture: fromStored(link.path, stored) })
        }
        yield* log.event("capture.link", {
          path: link.path,
          url: link.url,
          ms: Date.now() - started,
          ok: stored.status === "ok",
          error: stored.error,
          facts: stored.facts,
        })
        yield* PubSub.publish(updates, undefined)
      })
      yield* Effect.forever(work).pipe(Effect.forkScoped)

      return LinkCaptures.of({
        sync,
        get: Ref.get(entries).pipe(
          Effect.map((m) => new Map([...m].map(([k, v]) => [k, v.capture]))),
        ),
        updates: Stream.fromPubSub(updates),
      })
    }),
  )
}
