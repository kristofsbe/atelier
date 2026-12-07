// End-to-end (PLAN "Testing"): run `atelier` on a fixture copied to a temp folder OUTSIDE the repo,
// call each MCP tool through the bridge, and check the "not running" error.
import { type ChildProcess, spawn } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const repo = path.resolve(import.meta.dirname, "..")
const cli = path.join(repo, "src", "cli.ts")
let project = ""
let server: ChildProcess | undefined

const waitFor = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

type Content = { type: string; text?: string; data?: string }
const mcpSession = async (
  cwd: string,
  calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>,
) => {
  const child = spawn(process.execPath, [cli, "mcp"], { cwd, stdio: ["pipe", "pipe", "pipe"] })
  let buf = ""
  const junk: Array<string> = []
  const pending = new Map<
    number,
    (m: { result?: { content: Array<Content>; isError?: boolean; instructions?: string } }) => void
  >()
  child.stdout.on("data", (d) => {
    buf += d
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      try {
        const m = JSON.parse(line)
        pending.get(m.id)?.(m)
      } catch {
        junk.push(line)
      }
    }
  })
  let id = 0
  const rpc = (method: string, params: unknown) =>
    new Promise<{ result?: { content: Array<Content>; isError?: boolean; instructions?: string } }>(
      (resolve) => {
        const n = ++id
        pending.set(n, resolve)
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`)
      },
    )
  const init = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "e2e", version: "0" },
  })
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)
  const results = []
  for (const c of calls) results.push((await rpc("tools/call", c)).result)
  child.stdin.end()
  await new Promise((r) => child.on("exit", r))
  return { instructions: init.result?.instructions ?? "", results, junk }
}

beforeAll(() => {
  project = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-e2e-")))
  cpSync(path.join(repo, "test", "fixtures", "basic"), project, { recursive: true })
})

afterAll(() => {
  server?.kill("SIGINT")
  if (project) rmSync(project, { recursive: true, force: true })
})

describe("atelier end to end", () => {
  it("the bridge says when Atelier isn't running", async () => {
    const { results, junk } = await mcpSession(project, [{ name: "overview", arguments: {} }])
    expect(results[0]?.isError).toBe(true)
    expect(results[0]?.content[0]?.text).toContain(`Atelier isn't running for ${project}`)
    expect(junk).toEqual([])
  })

  it("starts, serves the tools, and cleans up on Ctrl+C", async () => {
    server = spawn(process.execPath, [cli], { cwd: project, stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    server.stdout?.on("data", (d) => (out += d))
    const serverJson = path.join(project, "design", ".atelier", "server.json")
    expect(
      await waitFor(() => existsSync(serverJson) && out.includes("http://127.0.0.1:"), 15000),
    ).toBe(true)
    const info = JSON.parse(readFileSync(serverJson, "utf8"))
    expect(out).toContain(`http://127.0.0.1:${info.port}`)

    // The compiled CSS was built outside the repo (no node_modules): Basecoat + custom theme utility.
    const css = readFileSync(path.join(project, "design", ".atelier", "styles.css"), "utf8")
    expect(css).toContain(".btn")
    expect(css).toContain(".text-brand")

    // Design files carry the CSP and the injected stylesheet.
    const res = await fetch(`http://127.0.0.1:${info.port}/d/boards/01-home/opus.html`)
    expect(res.headers.get("content-security-policy")).toContain("script-src 'none'")
    expect(await res.text()).toMatch(
      /<head><link rel="stylesheet" href="\/d\/\.atelier\/styles\.css\?v=\d+">/,
    )

    const { instructions, results, junk } = await mcpSession(
      path.join(project, "design", "boards"),
      [
        { name: "guide", arguments: {} },
        { name: "overview", arguments: {} },
        { name: "view", arguments: { path: "boards/01-home/opus.html" } },
        {
          name: "view",
          arguments: { path: "design/boards/01-home/opus.html", selector: "[data-name=hero]" },
        },
        { name: "view", arguments: { path: "references/moodboard/dot.svg" } },
        { name: "view", arguments: { path: "references/idea.md" } },
        { name: "view", arguments: { path: "boards/missing.html" } },
      ],
    )
    expect(junk).toEqual([])
    expect(instructions.length).toBeGreaterThan(100)
    const [guide, overview, view, section, svg, note, missing] = results
    expect(guide?.content[0]?.text).toContain("guide")
    expect(overview?.content[0]?.text).toContain(
      'boards/01-home/opus.html · agent opus · 800x600 · "Fixture home"',
    )
    expect(overview?.content[0]?.text).toContain("references/moodboard/dot.svg · image")
    for (const r of [view, section, svg, note]) {
      if (r?.isError) console.log("TOOL ERROR:", r.content[0]?.text)
      expect(r?.isError ?? false).toBe(false)
      const png = Buffer.from(r?.content.find((c) => c.type === "image")?.data ?? "", "base64")
      expect(png.subarray(1, 4).toString()).toBe("PNG")
      expect(png.length).toBeGreaterThan(500)
    }
    expect(missing?.isError).toBe(true)
    expect(missing?.content[0]?.text).toContain("Call overview")

    server.kill("SIGINT")
    expect(await waitFor(() => !existsSync(serverJson), 10000)).toBe(true)
    server = undefined
  }, 60000)
})
