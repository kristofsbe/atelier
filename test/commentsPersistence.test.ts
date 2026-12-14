import { readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Schema } from "effect"
import { Comments } from "../src/server/Comments.ts"
import { ProjectRoot } from "../src/server/ProjectRoot.ts"
import { SessionLog } from "../src/server/SessionLog.ts"
import { CommentsFile } from "../src/shared/contract.ts"

const anchor = { kind: "item", path: "references/idea.md", point: null } as const
const saved = (file: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(CommentsFile))(readFileSync(file, "utf8")).threads

// Intentionally no watcher. An edit immediately before a mutation must be observed on disk.
const withComments = (
  run: (comments: typeof Comments.Service, file: string) => Effect.Effect<void, unknown>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "atelier-comments-" }),
    )
    const file = path.join(root, "design/comments.json")
    yield* fs.makeDirectory(path.dirname(file))
    yield* Effect.gen(function* () {
      yield* run(yield* Comments, file)
    }).pipe(
      Effect.provide(Comments.layer),
      Effect.provide(SessionLog.layer),
      Effect.provide(ProjectRoot.layer(root)),
    )
  }).pipe(Effect.provide(NodeServices.layer))

it.effect("uses outside edits for numbering, replies and status under concurrent writes", () =>
  withComments((comments, file) =>
    Effect.gen(function* () {
      const first = yield* comments.create(anchor, "First", "owner")
      const outside = { ...first, id: "external", number: 8 }
      writeFileSync(file, JSON.stringify({ version: 1, threads: [outside] }))
      const next = yield* comments.create(anchor, "Next", "owner")
      expect(next.number).toBe(9)
      expect(saved(file)).toEqual([outside, next])

      const edited = { ...outside, messages: [{ author: "owner", text: "Revised", at: 123 }] }
      writeFileSync(file, JSON.stringify({ version: 1, threads: [edited, next] }))
      const reply = yield* comments.reply("#8", "agent", "Seen")
      expect(reply.messages.map((m) => m.text)).toEqual(["Revised", "Seen"])

      writeFileSync(file, JSON.stringify({ version: 1, threads: [reply] }))
      yield* comments.setStatus(reply.id, "resolved", "owner")
      expect(saved(file)).toEqual([{ ...reply, status: "resolved" }])
      yield* Effect.all(
        [
          comments.create(anchor, "Another", "owner"),
          comments.create(anchor, "Last", "owner"),
          comments.reply(reply.id, "agent", "Updated"),
        ],
        { concurrency: "unbounded" },
      )
      const threads = saved(file)
      expect(threads.map((t) => t.number)).toEqual([8, 9, 10])
      expect(threads[0]?.messages.map((m) => m.text)).toEqual(["Revised", "Seen", "Updated"])
      expect((yield* comments.current).threads).toEqual(threads)

      unlinkSync(file)
      yield* Effect.flip(comments.reply(reply.id, "agent", "Do not recreate"))
      expect((yield* comments.current).threads).toEqual([])
    }),
  ),
)

it.effect("retains the last good threads and refuses every mutation until a repair", () =>
  withComments((comments, file) =>
    Effect.gen(function* () {
      const first = yield* comments.create(anchor, "First", "owner")
      for (const raw of [
        "{",
        '{"version":2,"threads":[]}',
        '{"version":1,"threads":[{}]}',
        '{"version":1,"threads":[],"unknown":"preserve"}',
      ]) {
        writeFileSync(file, raw)
        for (const operation of [
          comments.create(anchor, "Next", "owner"),
          comments.reply(first.id, "agent", "Seen"),
          comments.setStatus(first.id, "resolved", "owner"),
        ]) {
          expect((yield* Effect.flip(operation)).message).toContain("comments.json")
          expect(readFileSync(file, "utf8")).toBe(raw)
        }
        yield* comments.reload
        expect(yield* comments.current).toMatchObject({
          threads: [first],
          error: expect.stringContaining("comments.json"),
        })
        writeFileSync(file, JSON.stringify({ version: 1, threads: [first] }))
        yield* comments.setStatus(first.id, "open", "owner")
        expect((yield* comments.current).error).toBeUndefined()
      }
    }),
  ),
)

it.effect("refuses a symbolic link even when its destination is missing", () =>
  withComments((comments, file) =>
    Effect.gen(function* () {
      const target = path.join(path.dirname(file), "../outside.json")
      symlinkSync(target, file)
      yield* Effect.flip(comments.create(anchor, "First", "owner"))
      writeFileSync(target, '{"version":1,"threads":[]}')
      yield* Effect.flip(comments.create(anchor, "Second", "owner"))
      expect(readlinkSync(file)).toBe(target)
      expect(saved(target)).toEqual([])
    }),
  ),
)
