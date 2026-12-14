// Saving a URL is local. Capture visits the saved address on explicit request.
// The original cache files hold light or direct media. Dark uses its own .dark.png/.dark.json.

import path from "node:path"
import { Context, Effect, FileSystem, Layer, PubSub, Queue, Ref, Schema, Stream } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR } from "../project/paths.ts"
import { type CaptureVariant, type LinkCapture, LinkFacts, type Theme } from "../shared/contract.ts"
import { Capture, imageFormats } from "./Capture.ts"
import { publicSite } from "./navigation.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { SessionLog } from "./SessionLog.ts"

const Stored = Schema.Struct({
  url: Schema.String,
  capturedAt: Schema.optional(Schema.Int),
  clipped: Schema.optional(Schema.Boolean),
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

export const captureName = (designPath: string, theme: Theme = "light") =>
  designPath
    .replace(/^references\//, "")
    .replaceAll("/", "__")
    .replace(/[^\w.@-]/g, "_") + (theme === "dark" ? ".dark" : "")

export class LinkCaptures extends Context.Service<
  LinkCaptures,
  {
    /** Restore previous captures and complete a legacy one-sided cache. */
    readonly sync: (links: ReadonlyArray<LinkInput>) => Effect.Effect<void>
    readonly start: (path: string, refresh?: boolean) => Effect.Effect<boolean>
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
      const queue = yield* Queue.unbounded<LinkInput & { theme: Theme }>()
      const updates = yield* PubSub.unbounded<void>()
      const decodeStored = Schema.decodeUnknownEffect(Schema.fromJsonString(Stored))

      const fromStored = (name: string, s: Stored): CaptureVariant =>
        s.status === "ok"
          ? {
              status: "ok",
              capturedAt: s.capturedAt,
              clipped: s.clipped,
              png: `.atelier/captures/${name}.png`,
              ...(s.format ? { original: `.atelier/captures/${name}.source.${s.format}` } : {}),
              ...(s.facts ? { facts: s.facts } : {}),
            }
          : { status: "failed", error: s.error }

      // Remember failures across restarts. A retry is an explicit choice.
      const cached = (link: LinkInput, theme: Theme) =>
        Effect.gen(function* () {
          const name = captureName(link.path, theme)
          const stored = yield* decodeStored(
            yield* fs.readFileString(path.join(dir, `${name}.json`)),
          )
          if (stored.url !== link.url) return
          if (stored.status === "failed") return fromStored(name, stored)
          if (!(yield* fs.exists(path.join(dir, `${name}.png`)))) return
          if (
            stored.format &&
            !(yield* fs.exists(path.join(dir, `${name}.source.${stored.format}`)))
          )
            return
          return fromStored(name, stored)
        }).pipe(Effect.orElseSucceed(() => undefined))

      const set = (p: string, entry: Entry | undefined) =>
        Ref.update(entries, (m) => {
          const next = new Map(m)
          if (entry) next.set(p, entry)
          else next.delete(p)
          return next
        })

      const pending = { status: "pending" } as const
      const idle = { status: "idle" } as const
      const start = (p: string, refresh = false) =>
        Effect.gen(function* () {
          const entry = (yield* Ref.get(entries)).get(p)
          if (!entry?.capture.dark || !publicSite(new URL(entry.url))) return false
          const { capture: light, url } = entry
          const dark = entry.capture.dark
          if (light.status === "pending" || dark.status === "pending") return true
          // Retry just the missing side of a partial capture.
          const replace = refresh && light.status === "ok" && dark.status === "ok"
          const needLight = replace || light.status !== "ok"
          const needDark = replace || dark.status !== "ok"
          if (!needLight && !needDark) return true
          yield* set(p, {
            url,
            capture: {
              ...light,
              ...(needLight ? pending : {}),
              dark: needDark ? { ...dark, ...pending } : dark,
            },
          })
          if (needLight) yield* Queue.offer(queue, { path: p, url, theme: "light" })
          if (needDark) yield* Queue.offer(queue, { path: p, url, theme: "dark" })
          return true
        })

      const sync = (links: ReadonlyArray<LinkInput>) =>
        Effect.gen(function* () {
          const current = yield* Ref.get(entries)
          const wanted = new Set(links.map((l) => l.path))
          for (const p of current.keys()) if (!wanted.has(p)) yield* set(p, undefined)
          for (const link of links) {
            if (current.get(link.path)?.url === link.url) continue
            const light = yield* cached(link, "light")
            const website = !light?.original && link.url.startsWith("https:")
            const dark = website ? yield* cached(link, "dark") : undefined
            const fallback = website
              ? idle
              : { status: "failed" as const, error: "Only HTTPS links can be captured." }
            yield* set(link.path, {
              url: link.url,
              capture: { ...(light ?? fallback), ...(website ? { dark: dark ?? idle } : {}) },
            })
            if (website && ((!dark && light?.png) || (!light && dark?.png))) yield* start(link.path)
          }
        })

      const work = Effect.gen(function* () {
        const link = yield* Queue.take(queue)
        const current = (yield* Ref.get(entries)).get(link.path)
        // The first response can identify an extensionless image. Never download it twice.
        if (current?.url !== link.url || current.capture.original) return
        const started = Date.now()
        const result = yield* capture.link(link.url, link.theme).pipe(Effect.result)
        const name = captureName(link.path, link.theme)
        if ((yield* Ref.get(entries)).get(link.path)?.url !== link.url) return
        let stored: Stored
        if (result._tag === "Success") {
          const { original, png, facts, clipped } = result.success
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
                  capturedAt: Date.now(),
                  clipped,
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
        // A failed refresh must leave the last good screenshot usable.
        const old = link.theme === "dark" ? current.capture.dark : current.capture
        const keep = old?.png && stored.status === "failed"
        if (!keep)
          yield* writeAtomic(
            path.join(dir, `${name}.json`),
            `${JSON.stringify(stored, null, 2)}\n`,
          ).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.ignore)
        const variant = keep
          ? { ...old, status: "ok" as const, error: stored.error }
          : fromStored(name, stored)
        yield* Ref.update(entries, (all) => {
          const previous = all.get(link.path)
          if (previous?.url !== link.url) return all
          const capture =
            link.theme === "dark"
              ? { ...previous.capture, dark: variant }
              : variant.original
                ? variant
                : { ...variant, dark: previous.capture.dark }
          return new Map(all).set(link.path, { url: link.url, capture })
        })
        yield* log.event("capture.link", {
          path: link.path,
          url: link.url,
          theme: link.theme,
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
        start,
        get: Ref.get(entries).pipe(
          Effect.map((m) => new Map([...m].map(([k, v]) => [k, v.capture]))),
        ),
        updates: Stream.fromPubSub(updates),
      })
    }),
  )
}
