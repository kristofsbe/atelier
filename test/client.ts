import { spawn } from "node:child_process"
import path from "node:path"

const cli = path.resolve(import.meta.dirname, "../src/cli.ts")
export const waitFor = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

type Content = { type: string; text?: string; data?: string }
export const connect = async (cwd: string) => {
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
  const close = async () => {
    child.stdin.end()
    await new Promise((r) => child.on("exit", r))
  }
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await rpc("tools/call", { name, arguments: args })).result
  return { call, close, instructions: init.result?.instructions ?? "", junk }
}

export const mcpSession = async (
  cwd: string,
  calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>,
) => {
  const { call, close, instructions, junk } = await connect(cwd)
  try {
    const results = []
    for (const c of calls) results.push(await call(c.name, c.arguments))
    return { instructions, results, junk }
  } finally {
    await close()
  }
}
