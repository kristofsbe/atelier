// Comments (SPEC §3 "Comments", V-11): design/comments.json, written only by this server (atomically),
// plus the owner's current selection in memory.

import { randomBytes } from "node:crypto"
import path from "node:path"
import { Context, Effect, FileSystem, Layer, Ref, Schema, Semaphore } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR, normalizeDesignPath } from "../project/paths.ts"
import { type Anchor, CommentsFile, containsRegion, type Thread } from "../shared/contract.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { SessionLog } from "./SessionLog.ts"

export class CommentError extends Schema.TaggedError<CommentError>()("CommentError", {
  message: Schema.String,
}) {}

export const MAX_HTML = 4096

/** Enforce the anchor rules on input from the canvas: clean path, html ≤ 4 KB. */
export const cleanAnchor = (anchor: Anchor): Anchor | undefined => {
  const p = normalizeDesignPath(anchor.path)
  if (!p) return undefined
  if (anchor.kind === "item") {
    const m = anchor.detail?.moment
    if (
      m &&
      (!anchor.detail?.motion ||
        (m.endMs ?? m.startMs) > anchor.detail.motion.ms ||
        (m.region && !containsRegion(anchor.detail.motion.box, m.region)))
    )
      return undefined
    return { ...anchor, path: p }
  }
  const html =
    anchor.html.length > MAX_HTML ? `${anchor.html.slice(0, MAX_HTML - 1)}…` : anchor.html
  return { ...anchor, path: p, html }
}

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(CommentsFile))

export class Comments extends Context.Service<
  Comments,
  {
    readonly threads: Effect.Effect<ReadonlyArray<Thread>>
    /** Re-read comments.json (after an outside edit). Keeps the old threads if the file is invalid. */
    readonly reload: Effect.Effect<void>
    readonly create: (
      anchor: Anchor,
      text: string,
      author: string,
      proposal?: Thread["proposal"],
    ) => Effect.Effect<Thread, CommentError>
    readonly reply: (
      id: string,
      author: string,
      text: string,
      resolve?: boolean,
    ) => Effect.Effect<Thread, CommentError>
    readonly setStatus: (
      id: string,
      status: Thread["status"],
      by: string,
    ) => Effect.Effect<Thread, CommentError>
    readonly selection: Effect.Effect<Anchor | null>
    readonly select: (anchor: Anchor | null) => Effect.Effect<void>
  }
>()("atelier/server/Comments") {
  static readonly layer = Layer.effect(
    Comments,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* ProjectRoot
      const log = yield* SessionLog
      const file = path.join(root, DESIGN_DIR, "comments.json")
      const lock = yield* Semaphore.make(1)

      const read = Effect.gen(function* () {
        if (!(yield* fs.exists(file)))
          return { ok: true as const, threads: [] as ReadonlyArray<Thread> }
        const raw = yield* fs.readFileString(file)
        return yield* decodeFile(raw).pipe(
          Effect.map((f) => ({ ok: true as const, threads: f.threads })),
          Effect.orElseSucceed(() => ({
            ok: false as const,
            threads: [] as ReadonlyArray<Thread>,
          })),
        )
      }).pipe(
        Effect.orElseSucceed(() => ({ ok: false as const, threads: [] as ReadonlyArray<Thread> })),
      )

      const initial = yield* read
      if (!initial.ok) yield* log.event("comments.invalid", { file: "comments.json" })
      const state = yield* Ref.make(initial.threads)
      const fileOk = yield* Ref.make(initial.ok)
      const selection = yield* Ref.make<Anchor | null>(null)

      const write = (threads: ReadonlyArray<Thread>) =>
        writeAtomic(file, `${JSON.stringify({ version: 1, threads }, null, 2)}\n`).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.mapError(
            () =>
              new CommentError({
                message: "Couldn't write design/comments.json. Check the folder's permissions.",
              }),
          ),
        )

      /** Modify one thread under the lock and persist. */
      const update = (id: string, f: (t: Thread) => Thread) =>
        lock.withPermit(
          Effect.gen(function* () {
            if (!(yield* Ref.get(fileOk))) {
              return yield* new CommentError({
                message:
                  "design/comments.json is invalid JSON, so Atelier won't overwrite it. Fix or remove the file, then try again.",
              })
            }
            const threads = yield* Ref.get(state)
            const wanted = id.trim().replace(/^#/, "")
            const index = threads.findIndex((t) => t.id === wanted || String(t.number) === wanted)
            const current = threads[index]
            if (!current) {
              return yield* new CommentError({
                message: `No comment thread "${id}". Call comments with status "all" to list thread ids.`,
              })
            }
            const next = f(current)
            const all = threads.map((t, i) => (i === index ? next : t))
            yield* write(all)
            yield* Ref.set(state, all)
            return next
          }),
        )

      const create = (
        anchor: Anchor,
        text: string,
        author: string,
        proposal?: Thread["proposal"],
      ) =>
        lock.withPermit(
          Effect.gen(function* () {
            const clean = cleanAnchor(anchor)
            if (!clean)
              return yield* new CommentError({
                message: `"${anchor.path}" isn't a path inside design/.`,
              })
            if (!text.trim())
              return yield* new CommentError({ message: "A comment needs some text." })
            if (!(yield* Ref.get(fileOk))) {
              return yield* new CommentError({
                message:
                  "design/comments.json is invalid JSON, so Atelier won't overwrite it. Fix or remove it first.",
              })
            }
            const threads = yield* Ref.get(state)
            const approved = proposal && threads.find((t) => t.proposal?.id === proposal.id)
            if (approved) return approved
            const now = Date.now()
            const thread: Thread = {
              ...(proposal ? { proposal } : {}),
              id: `c-${randomBytes(4).toString("hex")}`,
              number: threads.reduce((n, t) => Math.max(n, t.number), 0) + 1,
              anchor: clean,
              status: "open",
              createdAt: now,
              messages: [{ author, text: text.trim(), at: now }],
            }
            const all = [...threads, thread]
            yield* write(all)
            yield* Ref.set(state, all)
            yield* log.event("comment.create", {
              id: thread.id,
              number: thread.number,
              author,
              anchor: clean,
              text: text.trim(),
            })
            return thread
          }),
        )

      const reply = (id: string, author: string, text: string, resolve?: boolean) =>
        Effect.gen(function* () {
          if (!text.trim()) return yield* new CommentError({ message: "A reply needs some text." })
          const t = yield* update(id, (t) => ({
            ...t,
            status: resolve ? "resolved" : t.status,
            messages: [...t.messages, { author, text: text.trim(), at: Date.now() }],
          }))
          yield* log.event("comment.reply", {
            id: t.id,
            number: t.number,
            author,
            text: text.trim(),
            resolve: resolve ?? false,
          })
          return t
        })

      const setStatus = (id: string, status: Thread["status"], by: string) =>
        update(id, (t) => ({ ...t, status })).pipe(
          Effect.tap((t) =>
            log.event("comment.status", { id: t.id, number: t.number, status, by }),
          ),
        )

      const reload = lock.withPermit(
        Effect.gen(function* () {
          const r = yield* read
          yield* Ref.set(fileOk, r.ok)
          if (r.ok) yield* Ref.set(state, r.threads)
          else yield* log.event("comments.invalid", { file: "comments.json" })
        }),
      )

      return Comments.of({
        threads: Ref.get(state),
        reload,
        create,
        reply,
        setStatus,
        selection: Ref.get(selection),
        select: (anchor) => {
          const clean = anchor ? (cleanAnchor(anchor) ?? null) : null
          return Ref.set(selection, clean).pipe(
            Effect.andThen(log.event("selection", { anchor: clean })),
          )
        },
      })
    }),
  )
}
