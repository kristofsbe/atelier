// Private, best-effort session history (V-25). Keep the active event stream append-only.
// Only new, uniquely named runtime copies participate in eviction.

import { randomBytes } from "node:crypto"
import path from "node:path"
import { Context, Effect, FileSystem, Layer, Option, Semaphore } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR } from "../project/paths.ts"
import { ProjectRoot } from "./ProjectRoot.ts"

export type LogSource = "server" | "canvas" | "bridge"

export const logDir = (root: string) => path.join(root, DESIGN_DIR, ".atelier", "log")
export const eventsFile = (root: string) => path.join(logDir(root), "events.ndjson")

/** One log line. Used by the server and (directly, when no server runs) by the bridge. */
export const logLine = (
  src: LogSource,
  type: string,
  data: Record<string, unknown> = {},
  at = Date.now(),
) => `${JSON.stringify({ ...data, t: new Date(at).toISOString(), at, src, type })}\n`

const safeName = (designPath: string) => designPath.replaceAll("/", "__").replace(/[^\w.@-]/g, "_")

const MiB = 1024 * 1024
const eventLimit = 8 * MiB
const budgets = { snapshots: 64 * MiB, views: 128 * MiB }
const unique = () => `atl-${Date.now()}-${randomBytes(8).toString("hex")}`
const managed = {
  events: /^atl-\d{13}-[0-9a-f]{16}\.ndjson$/,
  snapshots: /^atl-\d{13}-[0-9a-f]{16}-[\w.@-]+@v\d+\.(?:html|css|md)$/i,
  views: /^atl-\d{13}-[0-9a-f]{16}-[\w.@-]*\.png$/,
}

const metadata = (fs: FileSystem.FileSystem, file: string) =>
  fs.lstat(file).pipe(
    Effect.catchIf(
      (e) => e.reason._tag === "NotFound",
      () => Effect.succeed(undefined),
    ),
  )

// Check each parent before creating a child. In particular a symlink named "log"
// must never turn a permissions fix or cleanup into a write outside this tree.
const privateDir = Effect.fn(function* (root: string, sub?: keyof typeof budgets) {
  const fs = yield* FileSystem.FileSystem
  const design = path.join(yield* fs.realPath(root), DESIGN_DIR)
  let dir = design
  for (const part of ["", ".atelier", "log", ...(sub ? [sub] : [])]) {
    dir = path.join(dir, part)
    let info = yield* metadata(fs, dir)
    if (part && !info) {
      yield* fs.makeDirectory(dir, { mode: 0o700 })
      info = yield* fs.lstat(dir)
    }
    if (info?.type !== "Directory") return yield* Effect.fail(new Error("Invalid log directory."))
    if (part && part !== ".atelier" && (info.mode & 0o777) !== 0o700) yield* fs.chmod(dir, 0o700)
  }
  return dir
})

const singleFile = (info: FileSystem.File.Info) =>
  info.type === "File" && Option.getOrUndefined(info.nlink) === 1n

type Copy = { name: string; bytes: number }
const inventory = Effect.fn(function* (dir: string, kind: keyof typeof managed) {
  const fs = yield* FileSystem.FileSystem
  const copies: Copy[] = []
  for (const name of (yield* fs.readDirectory(dir)).sort()) {
    if (!managed[kind].test(name)) continue
    const info = yield* fs.lstat(path.join(dir, name))
    if (singleFile(info)) copies.push({ name, bytes: Number(info.size) })
  }
  return copies
})

const trim = Effect.fn(function* (dir: string, copies: Copy[], budget: number, count: number) {
  const fs = yield* FileSystem.FileSystem
  let bytes = copies.reduce((sum, item) => sum + item.bytes, 0)
  while (copies.length > count || bytes > budget) {
    const oldest = copies[0]
    if (!oldest) return
    const file = path.join(dir, oldest.name)
    const info = yield* metadata(fs, file)
    if (info && singleFile(info)) yield* fs.remove(file)
    bytes -= oldest.bytes
    copies.shift()
  }
})

const eventLock = Semaphore.makeUnsafe(1)
const append = (
  root: string,
  src: LogSource,
  type: string,
  payload: Record<string, unknown>,
  at = Date.now(),
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = yield* privateDir(root)
    const file = path.join(dir, "events.ndjson")
    const line = logLine(src, type, payload, at)
    const bytes = Buffer.byteLength(line)
    const data = Buffer.from(
      bytes <= eventLimit ? line : logLine(src, "log.oversize", { bytes }, at),
    )
    const info = yield* metadata(fs, file)
    let exists = !!info
    if (info) {
      if (!singleFile(info)) return
      if ((info.mode & 0o777) !== 0o600) yield* fs.chmod(file, 0o600)
      if (Number(info.size) + data.length > eventLimit) {
        // The first segment may contain history predating rotation. Keep it permanently.
        const legacy = path.join(dir, "events.legacy.ndjson")
        const archive = (yield* metadata(fs, legacy))
          ? path.join(dir, `${unique()}.ndjson`)
          : legacy
        yield* fs.rename(file, archive)
        exists = false
        yield* trim(dir, yield* inventory(dir, "events"), 2 * eventLimit, 2)
      }
    }
    yield* fs.writeFile(file, data, { mode: 0o600, flag: exists ? "a" : "ax" })
  }).pipe(eventLock.withPermit, Effect.ignore)

export const appendBridgeEvent = (root: string, type: string, data: Record<string, unknown>) =>
  append(root, "bridge", type, data)

export class SessionLog extends Context.Service<
  SessionLog,
  {
    readonly event: (
      type: string,
      data?: Record<string, unknown>,
      src?: LogSource,
      at?: number,
    ) => Effect.Effect<void>
    /** Keep a copy of a design file version. Returns the snapshot path relative to design/. */
    readonly snapshot: (
      designPath: string,
      version: number,
      data: Uint8Array,
    ) => Effect.Effect<string | undefined>
    /** Keep a PNG an agent received. Returns its path relative to design/. */
    readonly view: (label: string, png: Uint8Array) => Effect.Effect<string | undefined>
  }
>()("atelier/server/SessionLog") {
  static readonly layer = Layer.effect(
    SessionLog,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* ProjectRoot
      const lock = yield* Semaphore.make(1)
      const copies = new Map<keyof typeof budgets, Copy[]>()
      const save = (kind: keyof typeof budgets, suffix: string, data: Uint8Array) =>
        Effect.gen(function* () {
          if (data.length > budgets[kind]) return
          const dir = yield* privateDir(root, kind)
          const items = copies.get(kind) ?? (yield* inventory(dir, kind))
          copies.set(kind, items)
          const name = `${unique()}-${suffix}`
          if (!managed[kind].test(name)) return
          yield* writeAtomic(path.join(dir, name), data, { mode: 0o600 })
          items.push({ name, bytes: data.length })
          yield* trim(dir, items, budgets[kind], 1024)
          return `.atelier/log/${kind}/${name}`
        }).pipe(
          lock.withPermit,
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.orElseSucceed(() => undefined),
        )

      const event = (
        type: string,
        data: Record<string, unknown> = {},
        src: LogSource = "server",
        at = Date.now(),
      ) => append(root, src, type, data, at).pipe(Effect.provideService(FileSystem.FileSystem, fs))

      const snapshot = (designPath: string, version: number, data: Uint8Array) => {
        const ext = path.extname(designPath)
        const label = safeName(designPath.slice(0, -ext.length)).slice(0, 120)
        return save("snapshots", `${label}@v${version}${ext}`, data)
      }
      const view = (label: string, png: Uint8Array) =>
        save("views", `${safeName(label).slice(0, 80)}.png`, png)

      return SessionLog.of({ event, snapshot, view })
    }),
  )
}
