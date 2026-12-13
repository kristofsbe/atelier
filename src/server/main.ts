// `atelier`: find or create design/, then run one foreground server for the project (SPEC §4, G1).

import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import net from "node:net"
import path from "node:path"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { Console, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { writeAtomic } from "../project/atomic.ts"
import { findProjectRoot } from "../project/discover.ts"
import { ensureRuntimeDir, initProject } from "../project/init.ts"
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
    return (e as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** A running, healthy server for this project, if any (reads server.json + checks health). */
export const runningServer = Effect.fn("runningServer")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const raw = yield* fs.readFileString(serverJsonPath(root)).pipe(Effect.option)
  if (Option.isNone(raw)) return Option.none<ServerInfo>()
  const info = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ServerInfo))(raw.value).pipe(
    Effect.option,
  )
  if (Option.isNone(info) || !pidAlive(info.value.pid)) return Option.none<ServerInfo>()
  const ok = yield* Effect.tryPromise(() =>
    fetch(`http://127.0.0.1:${info.value.port}${Routes.health}`, {
      headers: { authorization: `Bearer ${info.value.token}` },
      signal: AbortSignal.timeout(1500),
    }).then((r) => r.ok),
  ).pipe(Effect.orElseSucceed(() => false))
  return ok ? info : Option.none<ServerInfo>()
})

export const startServer = Effect.fn("startServer")(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem
  const found = yield* findProjectRoot(cwd)
  let root: string
  if (Option.isSome(found)) {
    root = found.value
  } else {
    root = yield* fs.realPath(cwd)
    yield* initProject(root)
    yield* Console.log(`Created ${path.join(root, DESIGN_DIR)}/ with the starter design system.`)
  }
  yield* ensureRuntimeDir(root)

  const existing = yield* runningServer(root)
  if (Option.isSome(existing)) {
    yield* Console.log(
      `Atelier is already running for ${root}:\nhttp://127.0.0.1:${existing.value.port}`,
    )
    return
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
      yield* writeAtomic(file, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 })
      yield* fs.chmod(file, 0o600)
      // On exit, remove server.json (only if it's still ours).
      yield* Effect.addFinalizer(() =>
        fs.readFileString(file).pipe(
          Effect.flatMap((s) =>
            s.includes(`"pid": ${process.pid}`) ? fs.remove(file) : Effect.void,
          ),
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
