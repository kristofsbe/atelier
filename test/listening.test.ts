import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { threadLink } from "../src/server/listening.ts"
import { startServer } from "../src/server/main.ts"
import { listenRoute } from "../src/shared/listen.ts"
import { instanceHeader, waitFor } from "./client.ts"

it("only returns links to T3 threads", () => {
  for (const link of [
    "javascript:alert(1)",
    "https://app.t3.codes.example.org/threads/123",
    "http://127.0.0.1:2000",
    "file:///tmp/x",
  ])
    expect(threadLink(JSON.stringify({ link }))).toBeUndefined()
  expect(threadLink('{"thread":{"link":"t3-thread://v2/env/id"}}')).toBe("t3-thread://v2/env/id")
})

it("dispatches only confirmed narrated recordings to the installed T3 CLI and keeps the agent request out of the web API", async () => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-listen-")))
  const root = path.join(home, "Trial with spaces")
  const details = path.join(root, "design/.atelier/details")
  const file = path.join(home, "calls.log")
  const ids = ["a", "b", "c", "d"].map((k) => k.repeat(32))
  const link = "https://app.t3.codes/threads/example/id"
  const bin = path.join(home, ".local/bin")
  mkdirSync(bin, { recursive: true })
  // This is a self-contained fake CLI. Never launch a real provider in tests.
  writeFileSync(
    path.join(bin, "t3"),
    `#!/usr/bin/env node
const fs=require('node:fs')
fs.appendFileSync('calls.log', JSON.stringify({args:process.argv.slice(2),payload:fs.readFileSync(0,'utf8')})+'\\n')
console.log(JSON.stringify({link:${JSON.stringify(link)}}))
`,
    { mode: 0o700 },
  )
  vi.stubEnv("HOME", home)
  vi.stubEnv("PATH", bin + path.delimiter + path.dirname(process.execPath))
  try {
    expect(homedir()).toBe(home)
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    mkdirSync(details)
    for (const [i, id] of ids.entries()) {
      const box = { x: 0, y: 0, width: 300, height: 200 }
      const url = `https://demo.test/${i}`
      const ref = `references/site-${i}.url`
      const detail = {
        id,
        source: "still",
        tab: { width: 300, height: 200, dpr: 1 },
        box,
        previous: i === 1 ? ids[0] : undefined,
        motion: { box, ms: 1200, fromStart: false, microphone: i !== 2 },
      }
      writeFileSync(path.join(root, "design", ref), url)
      writeFileSync(
        path.join(details, `${id}.json`),
        JSON.stringify({ path: ref, url, theme: "light", created: Date.now(), detail }),
      )
      writeFileSync(
        path.join(details, `${id}.trace.json`),
        JSON.stringify({ samples: [], frames: [0], pointer: [] }),
      )
      writeFileSync(path.join(details, `${id}.webm`), "not-sent-as-stdin")
    }
    const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
    try {
      const info = path.join(root, "design/.atelier/server.json")
      expect(await waitFor(() => existsSync(info), 12000)).toBe(true)
      const base = `http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`
      const submit = async (body: unknown, origin = base, confirm = "listen") =>
        fetch(base + listenRoute, {
          method: "POST",
          headers: {
            ...(await instanceHeader(base)),
            origin,
            "x-atelier-confirm": confirm,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        })
      const a = { scope: "clip", detail: ids[0], parts: [ids[0]] }
      expect((await submit(a, "https://demo.test")).status).toBe(403)
      expect((await submit(a, base, "")).status).toBe(403)
      expect((await submit({ ...a, detail: "../../x" })).status).toBe(400)
      for (const id of [ids[2], "f".repeat(32)])
        expect((await submit({ ...a, detail: id, parts: [id] })).status).toBe(422)
      const session = { scope: "session", detail: ids[1], parts: ids.slice(0, 2) }
      expect((await submit({ ...session, parts: [ids[1], ids[3]] })).status).toBe(422)
      const bad = path.join(details, `${ids[3]}.webm`)
      unlinkSync(bad)
      symlinkSync(info, bad)
      expect((await submit({ ...a, detail: ids[3], parts: [ids[3]] })).status).toBe(422)
      expect(existsSync(file)).toBe(false)
      const res = await submit({
        ...a,
        command: "unexpected-command",
        prompt: "bad instruction",
        root: "/untrusted",
      })
      expect(await res.json()).toMatchObject({ link, count: 1 })
      expect((await submit(a)).ok).toBe(true)
      expect(await (await submit(session)).json()).toMatchObject({ link, count: 2 })
      const calls = readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      expect(calls).toHaveLength(2)
      expect(calls[0].args.slice(-2)).toEqual([root, "-"])
      expect(calls[0].args.slice(0, 2)).toEqual(["thread", "start"])
      expect(calls[0].payload).toContain(`${ids[0]}.webm`)
      expect(calls[0].payload).not.toContain(ids[1])
      expect(calls[1].payload).toContain(`${ids[1]}.webm`)
      expect(calls[1].payload).toContain("propose")
      expect(JSON.stringify(calls)).not.toMatch(
        /unexpected-command|bad instruction|untrusted-root|not-sent-as-stdin/,
      )
      expect(existsSync(path.join(root, "design/comments.json"))).toBe(false)
    } finally {
      await Effect.runPromise(Fiber.interrupt(server))
    }
  } finally {
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  }
}, 20000)
