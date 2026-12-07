// Session log (V-25, owner request): everything needed to study and improve Atelier from real use.
// design/.atelier/log/
//   events.ndjson        one JSON object per line: {t, at, src, type, ...data} (at = epoch ms; "ms" in data is a duration)
//   snapshots/           every saved version of design files (html, css, md): <path with / → __>@v<version>.<ext>
//   views/               every PNG an agent received from view/comments
// It lives in design/.atelier/ (ignored by git through its own .gitignore). Appends only; never read by Atelier.

import path from "node:path"
import { Context, Effect, FileSystem, Layer } from "effect"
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
      const dir = logDir(root)
      yield* fs.makeDirectory(path.join(dir, "snapshots"), { recursive: true }).pipe(Effect.ignore)
      yield* fs.makeDirectory(path.join(dir, "views"), { recursive: true }).pipe(Effect.ignore)
      const encoder = new TextEncoder()
      let counter = 0

      const event = (
        type: string,
        data: Record<string, unknown> = {},
        src: LogSource = "server",
        at = Date.now(),
      ) =>
        fs
          .writeFile(eventsFile(root), encoder.encode(logLine(src, type, data, at)), { flag: "a" })
          .pipe(Effect.ignore)

      const snapshot = (designPath: string, version: number, data: Uint8Array) => {
        const ext = path.extname(designPath)
        const name = `${safeName(designPath.slice(0, designPath.length - ext.length))}@v${version}${ext}`
        return fs.writeFile(path.join(dir, "snapshots", name), data).pipe(
          Effect.as(`.atelier/log/snapshots/${name}`),
          Effect.orElseSucceed(() => undefined),
        )
      }

      const view = (label: string, png: Uint8Array) => {
        const name = `${new Date().toISOString().replace(/[:.]/g, "-")}-${++counter}-${safeName(label).slice(0, 80)}.png`
        return fs.writeFile(path.join(dir, "views", name), png).pipe(
          Effect.as(`.atelier/log/views/${name}`),
          Effect.orElseSucceed(() => undefined),
        )
      }

      return SessionLog.of({ event, snapshot, view })
    }),
  )
}
