// `atelier`: find or create design/, then run one foreground server for the project (SPEC §4, G1).

import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import net from "node:net"
import path from "node:path"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { Console, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { writeAtomic } from "../project/atomic.ts"
import { findProjectRoot, markerPath } from "../project/discover.ts"
import { ensureRuntimeDir, initProject, prepareRuntimeDir } from "../project/init.ts"
import { DESIGN_DIR } from "../project/paths.ts"
import { Routes, ServerInfo } from "../shared/contract.ts"
import { Capture } from "./Capture.ts"
import { Comments } from "./Comments.ts"
import { HttpLive } from "./Http.ts"
import { LinkCaptures } from "./LinkCaptures.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { ProjectState } from "./ProjectState.ts"
import { ServerConfig } from "./ServerConfig.ts"
import { SessionLog } from "./SessionLog.ts"
import { StudioStore } from "./Studio.ts"
import { Styles } from "./Styles.ts"
import { Tools } from "./Tools.ts"

export const FIRST_PORT = 4719

export const serverJsonPath = (root: string) =>
  path.join(root, DESIGN_DIR, ".atelier", "server.json")

const portFree = (port: number) =>
  Effect.callback<boolean>((resume) => {
    const probe = net.createServer()
    probe.once("error", () => resume(Effect.succeed(false)))
    probe.once("listening", () => probe.close(() => resume(Effect.succeed(true))))
    probe.listen(port, "127.0.0.1")
  })

const findFreePort = Effect.fn(function* (start: number) {
  for (let port = start; port < start + 200; port++) if (yield* portFree(port)) return port
  return yield* Effect.die(new Error(`No free port between ${start} and ${start + 199}`))
})

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH"
  }
}

class StartupError extends Schema.TaggedError<StartupError>()("StartupError", {
  message: Schema.String,
}) {}

const decodeInfo = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerInfo))
const readInfo = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const file = serverJsonPath(root)
  const stat = yield* fs.lstat(file).pipe(
    Effect.catchIf(
      (e) => e.reason._tag === "NotFound",
      () => Effect.succeed(null),
    ),
  )
  if (!stat) return
  const invalid = new StartupError({
    message: "Invalid design/.atelier/server.json. Check the file before starting Atelier.",
  })
  if (stat.type !== "File" || (yield* fs.realPath(file)) !== file) return yield* invalid
  const raw = yield* fs.readFileString(file)
  const info = yield* decodeInfo(raw).pipe(Effect.mapError(() => invalid))
  if (
    !Number.isInteger(info.pid) ||
    info.pid <= 0 ||
    info.pid > 0x7fffffff ||
    !Number.isInteger(info.port) ||
    info.port < FIRST_PORT ||
    info.port >= FIRST_PORT + 200 ||
    !info.token ||
    !Number.isFinite(Date.parse(info.startedAt))
  )
    return yield* invalid
  return { raw, info }
})

const isHealth = Schema.is(
  Schema.Struct({ ok: Schema.Literal(true), pid: Schema.Number, root: Schema.String }),
)

/** A running, healthy server for this project, if any (reads server.json + checks health). */
export const runningServer = Effect.fn("runningServer")(function* (root: string) {
  const record = yield* readInfo(root).pipe(Effect.orElseSucceed(() => undefined))
  if (!record || !pidAlive(record.info.pid)) return Option.none<ServerInfo>()
  const { info } = record
  const ok = yield* Effect.tryPromise(async () => {
    const response = await fetch(`http://127.0.0.1:${info.port}${Routes.health}`, {
      headers: { authorization: `Bearer ${info.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) return false
    const health = await response.json()
    return isHealth(health) && health.pid === info.pid && health.root === root
  }).pipe(Effect.orElseSucceed(() => false))
  return ok ? Option.some(info) : Option.none<ServerInfo>()
})

// Rename a populated directory into place. POSIX rename cannot replace a nonempty directory.
// A stale owner is removed by its unique name, so two contenders cannot evict each other.
const claimProject = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const dir = yield* prepareRuntimeDir(root)
  const lock = path.join(dir, "server.lock")
  const owner = `${process.pid}-${randomBytes(16).toString("hex")}`
  const staging = yield* fs.makeTempDirectoryScoped({ directory: dir, prefix: ".atl-tmp-" })
  yield* fs.makeDirectory(path.join(staging, owner))
  const tryClaim = fs.rename(staging, lock).pipe(
    Effect.as(true),
    Effect.catchIf(
      (e) => e.reason._tag === "DirectoryNotEmpty" || e.reason._tag === "AlreadyExists",
      () => Effect.succeed(false),
    ),
  )
  const release = fs
    .remove(path.join(lock, owner))
    .pipe(Effect.andThen(fs.remove(lock)), Effect.ignore)
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (yield* Effect.acquireRelease(tryClaim, (won) => (won ? release : Effect.void)))
      return Option.none<ServerInfo>()
    const entries = yield* fs.readDirectoryEntries(lock).pipe(
      Effect.catchIf(
        (e) => e.reason._tag === "NotFound",
        () => Effect.succeed([]),
      ),
    )
    const [entry] = entries
    if (!entry) continue
    const pid = Number(/^(\d+)-[a-f0-9]{32}$/.exec(entry.name)?.[1])
    if (entries.length !== 1 || entry.type !== "Directory" || !(pid > 0 && pid <= 0x7fffffff))
      return yield* new StartupError({
        message: "Invalid design/.atelier/server.lock. Check the lock directory.",
      })
    if (!pidAlive(pid)) {
      yield* fs.remove(path.join(lock, entry.name), { force: true })
      continue
    }
    const existing = yield* runningServer(root)
    if (Option.isSome(existing)) return existing
    yield* Effect.sleep("100 millis")
  }
  return yield* new StartupError({ message: "Atelier is starting or busy. Try again shortly." })
})

const serveProject = Effect.fn("startServer")(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem
  const found = yield* findProjectRoot(cwd)
  const root = Option.isSome(found) ? found.value : yield* fs.realPath(cwd)
  const existing = yield* claimProject(root)
  if (Option.isSome(existing)) {
    yield* Console.log(
      `Atelier is already running for ${root}:\nhttp://127.0.0.1:${existing.value.port}`,
    )
    return
  }
  // Also recognize servers started before the project lock was introduced.
  const previous = yield* readInfo(root)
  if (previous && pidAlive(previous.info.pid)) {
    const live = yield* runningServer(root)
    if (Option.isNone(live))
      return yield* new StartupError({
        message: "The recorded Atelier process is still alive but is not responding.",
      })
    yield* Console.log(
      `Atelier is already running for ${root}:\nhttp://127.0.0.1:${live.value.port}`,
    )
    return
  }
  if (!(yield* fs.exists(markerPath(root)))) {
    yield* initProject(root)
    yield* Console.log(`Created ${path.join(root, DESIGN_DIR)}/ with the starter design system.`)
  } else {
    yield* ensureRuntimeDir(root)
  }

  const port = yield* findFreePort(FIRST_PORT)
  const token = randomBytes(24).toString("hex")

  const Services = Layer.mergeAll(Tools.layer, Layer.empty).pipe(
    Layer.provideMerge(ProjectState.layer),
    Layer.provideMerge(LinkCaptures.layer),
    Layer.provideMerge(Comments.layer),
    Layer.provideMerge(StudioStore.layer),
    Layer.provideMerge(Capture.layer),
    Layer.provideMerge(Styles.layer),
    Layer.provideMerge(SessionLog.layer),
    Layer.provideMerge(ProjectRoot.layer(root)),
    Layer.provideMerge(ServerConfig.layer({ port, token })),
    Layer.provideMerge(NodeServices.layer),
  )

  const Announce = Layer.effectDiscard(
    Effect.gen(function* () {
      yield* HttpServer.HttpServer
      const log = yield* SessionLog
      yield* log.event("server.start", { port, pid: process.pid, root, node: process.version })
      yield* Effect.addFinalizer(() => log.event("server.stop", { pid: process.pid }))
      const file = serverJsonPath(root)
      const info: ServerInfo = {
        port,
        pid: process.pid,
        token,
        startedAt: new Date().toISOString(),
      }
      if ((yield* readInfo(root))?.raw !== previous?.raw)
        return yield* new StartupError({
          message: "design/.atelier/server.json changed during startup.",
        })
      const published = `${JSON.stringify(info, null, 2)}\n`
      yield* Effect.acquireRelease(writeAtomic(file, published, { mode: 0o600 }), () =>
        readInfo(root).pipe(
          Effect.flatMap((s) => (s?.raw === published ? fs.remove(file) : Effect.void)),
          Effect.ignore,
        ),
      )
      yield* Console.log(
        `Atelier · ${path.basename(root)}\nhttp://127.0.0.1:${port}\nSession log: ${path.join(root, DESIGN_DIR, ".atelier", "log")}\n(Ctrl+C to stop)`,
      )
    }),
  )

  const App = Layer.mergeAll(HttpRouter.serve(HttpLive, { disableLogger: true }), Announce).pipe(
    Layer.provide(Services),
    Layer.provide(
      NodeHttpServer.layer(createServer, {
        port,
        host: "127.0.0.1",
        gracefulShutdownTimeout: "1 second",
      }),
    ),
    Layer.provide(NodeServices.layer),
  )
  return yield* Layer.launch(App)
})

// Release the lock only after the HTTP server and all application resources have shut down.
export const startServer = (cwd: string) => Effect.scoped(serveProject(cwd))
