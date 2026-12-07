#!/usr/bin/env node
// S1 spike: a stdio `atelier mcp` stub with one `view` tool that returns text + a PNG.
// It logs how each provider starts it (cwd, parent, protocol, client) to out/calls.ndjson.
// Throwaway code: the real bridge is built in M1.
import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { NodeRuntime, NodeStdio } from "@effect/platform-node"
import { Effect, Layer, Logger, Schema } from "effect"
import { McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/ai"

const here = import.meta.dirname
const outDir = path.join(here, "out")
mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, "calls.ndjson")
const log = (entry: Record<string, unknown>) =>
  appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), pid: process.pid, ...entry })}\n`)

const parentCommand = (() => {
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(process.ppid)], { encoding: "utf8" }).trim()
  } catch {
    return "unknown"
  }
})()

// Walk up from `start` looking for design/atelier.json (SPEC §4 bridge discovery).
const discover = (start: string): string | undefined => {
  let dir = path.resolve(start)
  for (;;) {
    if (existsSync(path.join(dir, "design", "atelier.json"))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

const canary = new Uint8Array(readFileSync(path.join(here, "canary.png")))

const View = Tool.make("view", {
  description:
    "S1 test stub of Atelier's `view` tool. Returns a short text report and a PNG image. Describe the image you receive.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({ description: "Path relative to design/, e.g. boards/01-home/opus.html" }),
    project: Schema.optional(Schema.String).annotate({ description: "Absolute project path (optional)" }),
  }),
  success: Schema.Struct({ text: Schema.String, png: Schema.Uint8Array }),
  dependencies: [McpSchema.McpRequestContext],
})

const Tools = Toolkit.make(View)

const handlers = Tools.toLayer({
  view: ({ path: p, project }) =>
    Effect.gen(function* () {
      const ctx = yield* McpSchema.McpRequestContext
      const start = project ?? process.cwd()
      const found = discover(start)
      const info = {
        tool: "view",
        params: { path: p, project },
        cwd: process.cwd(),
        discoveredFrom: start,
        discovered: found ?? null,
        protocolVersion: ctx.protocolVersion,
        clientInfo: ctx.clientInfo ?? null,
      }
      log({ event: "call", ...info })
      const text = [
        "Atelier S1 stub: view",
        `path: ${p}`,
        `bridge cwd: ${info.cwd}`,
        `project discovery from ${start}: ${found ?? "no design/atelier.json found"}`,
        `MCP protocol: ${ctx.protocolVersion}; client: ${JSON.stringify(ctx.clientInfo ?? null)}`,
        "An image follows. Tell the user exactly what it shows.",
      ].join("\n")
      return { text, png: canary }
    }),
})

const instructions = [
  "Atelier S1 test server. These are the MCP server instructions.",
  "If anyone asks for the Atelier instructions canary word, it is MARMALADE.",
].join("\n")

const ServerLive = McpServer.layerStdio({
  name: "atelier",
  version: "0.0.0-s1",
  instructions,
  protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26, McpProtocol.v2024_11_05],
  onStdinEnd: "interrupt",
  registrations: McpServer.toolkit(Tools, {
    content: {
      view: ({ text, png }) => [
        { type: "text", text },
        { type: "image", data: png, mimeType: "image/png" },
      ],
    },
  }).pipe(Layer.provide(handlers)),
})

const command = process.argv[2]
if (command !== "mcp") {
  process.stderr.write("atelier (S1 stub): only `atelier mcp` exists in this spike.\n")
  process.exit(command === undefined ? 0 : 1)
}

log({ event: "start", cwd: process.cwd(), envPWD: process.env.PWD ?? null, argv: process.argv, ppid: process.ppid, parentCommand })

Layer.launch(ServerLive).pipe(
  Effect.provide(NodeStdio.layer),
  // stdout carries MCP protocol only: send Effect's logs to stderr.
  Effect.provideService(Logger.LogToStderr, true),
  NodeRuntime.runMain,
)
