import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { afterEach, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { ProjectRoot } from "../src/server/ProjectRoot.ts"
import { appendBridgeEvent, eventsFile, logDir, SessionLog } from "../src/server/SessionLog.ts"

const roots: string[] = []
const fixture = () => {
  const root = mkdtempSync(path.join(tmpdir(), "atelier-private-log-"))
  roots.push(root)
  const design = path.join(root, "design")
  mkdirSync(design)
  const dir = logDir(root)
  const file = eventsFile(root)
  const provide = Effect.provide(
    SessionLog.layer.pipe(
      Layer.provide(ProjectRoot.layer(root)),
      Layer.provide(NodeServices.layer),
    ),
  )
  const bridge = () =>
    Effect.runPromise(
      appendBridgeEvent(root, "tool.notRunning", {}).pipe(Effect.provide(NodeServices.layer)),
    )
  return { root, design, dir, file, provide, bridge }
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const mode = (file: string) => statSync(file).mode & 0o777

it("keeps bridge, server, snapshot and view history private across restarts", async () => {
  const { design, dir, file, provide, bridge } = fixture()
  await bridge()
  expect(mode(dir)).toBe(0o700)
  expect(mode(file)).toBe(0o600)
  chmodSync(dir, 0o755)
  chmodSync(file, 0o644)
  const save = (data: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const log = yield* SessionLog
        yield* log.event("fs.change")
        const snapshot = yield* log.snapshot("boards/a/b.html", 1, Buffer.from(data))
        const view = yield* log.view("a/b", Buffer.from(data))
        return [snapshot, view].map((p) => path.join(design, p ?? ""))
      }).pipe(provide),
    )
  const first = await save("first")
  const second = await save("second")
  expect(mode(dir)).toBe(0o700)
  expect(mode(file)).toBe(0o600)
  expect(
    readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l).src),
  ).toEqual(["bridge", "server", "server"])
  for (const p of [...first, ...second]) {
    expect(mode(path.dirname(p))).toBe(0o700)
    expect(mode(p)).toBe(0o600)
    expect(readFileSync(p, "utf8")).toBe(first.includes(p) ? "first" : "second")
  }
})

it("rotates only managed history and leaves legacy copies, artwork and captures intact", async () => {
  const { design, dir, file, provide, bridge } = fixture()
  await bridge()
  const mb = 1024 * 1024
  const prefix = "atl-1000000000000-0123456789abcdef-"
  const snapshot = path.join(dir, "snapshots", `${prefix}boards__a__b@v1.html`)
  const view = path.join(dir, "views", `${prefix}sample.png`)
  const protectedPaths = [
    path.join(dir, "snapshots", "boards__a__b@v1.html"),
    path.join(dir, "views", "sample.png"),
    path.join(design, "boards/a/b.html"),
    path.join(design, "references/sample.png"),
    path.join(design, ".atelier/captures/sample.png"),
    path.join(design, ".atelier/details/sample.webm"),
  ]
  for (const p of protectedPaths) {
    mkdirSync(path.dirname(p), { recursive: true })
    writeFileSync(p, "original")
  }
  writeFileSync(snapshot, "")
  truncateSync(snapshot, 64 * mb)
  writeFileSync(view, "")
  truncateSync(view, 128 * mb)
  for (let i = 0; i < 5; i++) {
    truncateSync(file, 8 * mb)
    await bridge()
  }
  expect(statSync(path.join(dir, "events.legacy.ndjson")).size).toBe(8 * mb)
  expect(readdirSync(dir).filter((name) => name.startsWith("atl-"))).toHaveLength(2)
  expect(JSON.parse(readFileSync(file, "utf8")).src).toBe("bridge")
  await Effect.runPromise(
    Effect.gen(function* () {
      const log = yield* SessionLog
      expect(yield* log.snapshot("boards/a/b.html", 1, Buffer.from("new"))).toBeDefined()
      expect(yield* log.view("sample", Buffer.from("new"))).toBeDefined()
    }).pipe(provide),
  )
  expect(existsSync(snapshot)).toBe(false)
  expect(existsSync(view)).toBe(false)
  for (const p of protectedPaths) expect(readFileSync(p, "utf8")).toBe("original")
})

it("refuses aliased log directories and linked event files", async () => {
  const { design, dir, file, provide, bridge } = fixture()
  const art = path.join(design, "references")
  mkdirSync(art)
  const target = path.join(art, "sample.png")
  writeFileSync(target, "original")
  chmodSync(target, 0o644)
  mkdirSync(path.dirname(dir))
  symlinkSync(art, dir)
  await bridge()
  expect(readdirSync(art)).toEqual(["sample.png"])
  rmSync(dir)
  mkdirSync(dir)
  symlinkSync(art, path.join(dir, "views"))
  symlinkSync(target, file)
  await bridge()
  await Effect.runPromise(
    Effect.gen(function* () {
      const log = yield* SessionLog
      expect(yield* log.view("sample", Buffer.from("new"))).toBeUndefined()
      rmSync(file)
      linkSync(target, file)
      yield* log.event("server.start")
    }).pipe(provide),
  )
  expect(readFileSync(target, "utf8")).toBe("original")
  expect(mode(target)).toBe(0o644)
  expect(readdirSync(art)).toEqual(["sample.png"])
})

it("records a bounded notice for a single event beyond the segment limit", async () => {
  const { provide, file } = fixture()
  await Effect.runPromise(
    Effect.gen(function* () {
      const log = yield* SessionLog
      yield* log.event("tool.call", { result: "z".repeat(8 * 1024 * 1024) })
      yield* log.event("server.stop")
    }).pipe(provide),
  )
  const lines = readFileSync(file, "utf8")
  expect(lines.length).toBeLessThan(512)
  expect(
    lines
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).type),
  ).toEqual(["log.oversize", "server.stop"])
})
