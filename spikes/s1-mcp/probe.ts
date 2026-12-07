// Local check of the S1 stub over stdio, without T3: node spikes/s1-mcp/probe.ts [command...]
import { spawn } from "node:child_process"
import path from "node:path"

const cmd = process.argv.slice(2)
const [bin, ...args] = cmd.length > 0 ? cmd : [process.execPath, path.join(import.meta.dirname, "stub.ts"), "mcp"]
const t0 = performance.now()
const child = spawn(bin!, args, { stdio: ["pipe", "pipe", "pipe"], cwd: process.env.PROBE_CWD ?? process.cwd() })
let buf = ""
const pending = new Map<number, (v: any) => void>()
const nonJson: string[] = []
child.stdout.on("data", (d) => {
  buf += d
  let i: number
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i)
    buf = buf.slice(i + 1)
    if (!line.trim()) continue
    try {
      const msg = JSON.parse(line)
      pending.get(msg.id)?.(msg)
    } catch {
      nonJson.push(line)
    }
  }
})
let stderr = ""
child.stderr.on("data", (d) => (stderr += d))
let id = 0
const rpc = (method: string, params: unknown) =>
  new Promise<any>((resolve) => {
    const n = ++id
    pending.set(n, resolve)
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`)
  })

const init = await rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "s1-probe", version: "0" },
})
console.log("initialize:", Math.round(performance.now() - t0), "ms; protocol", init.result?.protocolVersion)
console.log("instructions:", JSON.stringify(init.result?.instructions))
child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)
const list = await rpc("tools/list", {})
console.log("tools:", JSON.stringify(list.result?.tools?.map((t: any) => ({ name: t.name, input: t.inputSchema, hasOutputSchema: "outputSchema" in t }))))
const call = await rpc("tools/call", { name: "view", arguments: { path: "boards/01-home/opus.html" } })
const content = call.result?.content ?? []
console.log("content types:", content.map((c: any) => c.type).join(", "))
console.log("text:\n" + content.find((c: any) => c.type === "text")?.text)
const img = content.find((c: any) => c.type === "image")
console.log("image:", img?.mimeType, img ? Buffer.from(img.data, "base64").length : 0, "bytes; PNG magic:", img ? Buffer.from(img.data, "base64").subarray(1, 4).toString() : "-")
console.log("structuredContent present:", "structuredContent" in (call.result ?? {}), "isError:", call.result?.isError ?? false)
const bad = await rpc("tools/call", { name: "view", arguments: {} })
console.log("missing path ->", JSON.stringify(bad.error ?? bad.result).slice(0, 200))
child.stdin.end()
const code = await new Promise((r) => child.on("exit", r))
console.log("exit after stdin end:", code, "in", Math.round(performance.now() - t0), "ms")
console.log("non-JSON lines on stdout:", nonJson.length, nonJson.slice(0, 3))
console.log("stderr:", JSON.stringify(stderr.slice(0, 300)))
