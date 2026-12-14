import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, Fiber, Schema } from "effect"
import { initProject } from "../src/project/init.ts"
import { serverJsonPath, startServer } from "../src/server/main.ts"
import { Project, Routes, ServerInfo } from "../src/shared/contract.ts"

const cli = path.resolve(import.meta.dirname, "../src/cli.ts")
const projectDir = () => realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-start-")))
const info = (root: string) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(ServerInfo))(
    readFileSync(serverJsonPath(root), "utf8"),
  )

function launch(cwd: string) {
  const child = spawn(process.execPath, [cli], { cwd, stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout.on("data", (chunk) => {
    output += chunk
  })
  child.stderr.on("data", (chunk) => {
    output += chunk
  })
  const exit = new Promise<number | null>((resolve) => child.once("close", resolve))
  return { child, exit, output: () => output }
}

it("starts once from an empty folder, recovers a killed owner once and releases on Ctrl+C", async () => {
  const root = projectDir()
  const file = serverJsonPath(root)
  const lock = path.join(path.dirname(file), "server.lock")
  const children: ReturnType<typeof launch>[] = []
  async function race() {
    const pair = [launch(root), launch(root)]
    children.push(...pair)
    await expect
      .poll(() => pair.map((p) => p.output()), { timeout: 10000 })
      .toEqual([
        expect.stringContaining("http://127.0.0.1:"),
        expect.stringContaining("http://127.0.0.1:"),
      ])
    const record = info(root)
    const owner = pair.find((p) => p.child.pid === record.pid)
    const follower = pair.find((p) => p !== owner)
    if (!owner || !follower) throw new Error("Missing project owner")
    expect(follower.output()).toContain("already running")
    expect(follower.output()).toContain(`http://127.0.0.1:${record.port}`)
    expect(await follower.exit).toBe(0)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(existsSync(lock)).toBe(true)
    return owner
  }
  try {
    const first = await race()
    expect(children.filter((p) => p.output().includes("Created "))).toHaveLength(1)
    first.child.kill("SIGKILL")
    await first.exit
    expect(existsSync(file)).toBe(true)
    const second = await race()
    expect(children.filter((p) => p.output().includes("Created "))).toHaveLength(1)
    const log = readFileSync(path.join(path.dirname(file), "log/events.ndjson"), "utf8")
    expect(log.match(/"type":"server.start"/g)).toHaveLength(2)
    second.child.kill("SIGINT")
    await second.exit
    expect(existsSync(file)).toBe(false)
    expect(existsSync(lock)).toBe(false)
  } finally {
    for (const { child } of children)
      if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL")
    await Promise.all(children.map((p) => p.exit))
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)

it("preserves malformed server metadata and releases the lock on startup failure", async () => {
  const root = projectDir()
  const file = serverJsonPath(root)
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    for (const raw of [
      "{",
      '{"pid":42}',
      '{"pid":0,"port":4719,"token":"a","startedAt":"2026-01-01"}',
    ]) {
      writeFileSync(file, raw)
      const result = await Effect.runPromiseExit(
        startServer(root).pipe(Effect.provide(NodeServices.layer)),
      )
      expect(result._tag).toBe("Failure")
      expect(readFileSync(file, "utf8")).toBe(raw)
      expect(existsSync(path.join(root, "design/atelier.json"))).toBe(false)
      expect(existsSync(path.join(path.dirname(file), "server.lock"))).toBe(false)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it("leaves unrecognized lock contents alone before writing starter files", async () => {
  const root = projectDir()
  const lock = path.join(root, "design/.atelier/server.lock")
  try {
    mkdirSync(lock, { recursive: true })
    writeFileSync(path.join(lock, "unknown"), "preserve")
    const result = await Effect.runPromiseExit(
      startServer(root).pipe(Effect.provide(NodeServices.layer)),
    )
    expect(result._tag).toBe("Failure")
    expect(readFileSync(path.join(lock, "unknown"), "utf8")).toBe("preserve")
    expect(readdirSync(path.join(root, "design"))).toEqual([".atelier"])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it("refuses a redirected runtime or starter directory without writing through it", async () => {
  const root = projectDir()
  const outside = projectDir()
  try {
    mkdirSync(path.join(root, "design"))
    for (const folder of [".atelier", "system"]) {
      const link = path.join(root, "design", folder)
      symlinkSync(outside, link)
      const result = await Effect.runPromiseExit(
        initProject(root).pipe(Effect.provide(NodeServices.layer)),
      )
      expect(result._tag).toBe("Failure")
      expect(readdirSync(outside)).toEqual([])
      rmSync(link)
    }
    mkdirSync(path.join(root, "design/system"))
    const theme = path.join(root, "design/system/theme.css")
    const target = path.join(outside, "missing.css")
    symlinkSync(target, theme)
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    expect(existsSync(theme)).toBe(false)
    writeFileSync(target, "/* existing */")
    expect(readFileSync(theme, "utf8")).toBe("/* existing */")
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

it("publishes comment errors and preserves a replacement with the same PID on shutdown", async () => {
  const root = projectDir()
  const file = serverJsonPath(root)
  const comments = path.join(root, "design/comments.json")
  mkdirSync(path.dirname(comments))
  writeFileSync(comments, "{")
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  try {
    await expect.poll(() => existsSync(file), { timeout: 5000 }).toBe(true)
    const record = info(root)
    const project = async () => {
      const response = await fetch(`http://127.0.0.1:${record.port}${Routes.project}`)
      return Schema.decodeUnknownSync(Project)(await response.json())
    }
    expect((await project()).commentsError).toContain("comments.json")
    writeFileSync(comments, '{"version":1,"threads":[]}')
    await expect
      .poll(async () => (await project()).commentsError, { timeout: 3000 })
      .toBeUndefined()
    const replacement = JSON.stringify({ ...record, token: "replacement" }, null, 2)
    writeFileSync(file, replacement)
    await Effect.runPromise(Fiber.interrupt(server))
    expect(readFileSync(file, "utf8")).toBe(replacement)
    expect(existsSync(path.join(path.dirname(file), "server.lock"))).toBe(false)
  } finally {
    await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 12000)
