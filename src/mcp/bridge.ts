// `atelier mcp`: a thin stdio MCP bridge (SPEC §4–5). It finds the project from `project` or its cwd,
// reads design/.atelier/server.json, checks health and forwards each call. It never starts a server.
// stdout carries MCP protocol only: logs go to stderr.

import { readFileSync } from "node:fs"
import path from "node:path"
import { NodeServices, NodeStdio } from "@effect/platform-node"
import { Effect, FileSystem, Layer, Logger, Option, Schema } from "effect"
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { findProjectRoot } from "../project/discover.ts"
import { templatesDir } from "../root.ts"
import { runningServer } from "../server/main.ts"
import { Routes } from "../shared/contract.ts"
import { GuideTopic, type ToolCall, ToolFailure, ToolResult } from "./protocol.ts"

export class AtelierError extends Schema.TaggedError<AtelierError>()("AtelierError", {
  message: Schema.String,
}) {}

const project = Schema.optional(Schema.String).annotate({
  description:
    "Absolute path of the project folder (optional: defaults to the folder you're working in).",
})

export const GuideTool = Tool.make("guide", {
  description:
    "Call this first, before designing. How to design in Atelier: where your frame goes, what to write, the design system rules, and how to check your work. topic: start (default) or design-system.",
  parameters: Schema.Struct({ topic: Schema.optional(GuideTopic), project }),
  success: Schema.String,
  failure: AtelierError,
})

export const OverviewTool = Tool.make("overview", {
  description:
    "The Atelier project at a glance: boards and frames (agent, size, title, last change, 'uses vh?'), references, design system files and any Tailwind compile error.",
  parameters: Schema.Struct({ project }),
  success: Schema.String,
  failure: AtelierError,
})

export const ViewTool = Tool.make("view", {
  description:
    "A PNG of a frame, system page or reference, rendered like the canvas shows it (path relative to design/, e.g. boards/01-home/opus.html). Use selector (e.g. [data-name=hero]) to see one section at readable size.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({
      description: "Path relative to design/, e.g. boards/01-home/opus.html",
    }),
    selector: Schema.optional(Schema.String).annotate({
      description: "CSS selector to crop to, e.g. [data-name=hero]",
    }),
    full: Schema.optional(Schema.Boolean).annotate({
      description: "Whole page (default true, max 6000 px tall); false = first viewport only",
    }),
    project,
  }),
  success: Schema.Struct({ text: Schema.String, png: Schema.Uint8Array }),
  failure: AtelierError,
})

export const AtelierTools = Toolkit.make(GuideTool, OverviewTool, ViewTool)

const forward = Effect.fn("forward")(function* (projectParam: string | undefined, call: ToolCall) {
  const start = projectParam ?? process.cwd()
  const root = yield* findProjectRoot(start)
  if (Option.isNone(root)) {
    return yield* new AtelierError({
      message: `No Atelier project found from ${start} (no design/atelier.json in it or its parents). Ask the owner to run \`atelier\` in the project folder, or pass project: "<absolute project path>".`,
    })
  }
  const server = yield* runningServer(root.value)
  if (Option.isNone(server)) {
    return yield* new AtelierError({
      message: `Atelier isn't running for ${root.value}. Ask the owner to run \`atelier\` in the project folder.`,
    })
  }
  const client = yield* HttpClient.HttpClient
  const response = yield* HttpClientRequest.post(
    `http://127.0.0.1:${server.value.port}${Routes.tool}`,
  ).pipe(
    HttpClientRequest.bearerToken(server.value.token),
    HttpClientRequest.bodyJsonUnsafe(call),
    client.execute,
    Effect.mapError(
      (e) =>
        new AtelierError({
          message: `Couldn't reach the Atelier server for ${root.value} (${e.message}). Ask the owner to check that \`atelier\` is running.`,
        }),
    ),
  )
  const body = yield* response.json.pipe(Effect.orElseSucceed(() => ({}) as unknown))
  if (response.status !== 200) {
    const failure = Schema.decodeUnknownOption(ToolFailure)(body)
    return yield* new AtelierError({
      message: Option.isSome(failure)
        ? failure.value.error
        : `Atelier answered ${response.status}.`,
    })
  }
  return yield* Schema.decodeUnknownEffect(ToolResult)(body).pipe(
    Effect.mapError(
      () =>
        new AtelierError({
          message: "Atelier sent an unexpected answer. Update Atelier and restart it.",
        }),
    ),
  )
})

const Handlers = AtelierTools.toLayer(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const client = yield* HttpClient.HttpClient
    const run = (projectParam: string | undefined, call: ToolCall) =>
      forward(projectParam, call).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(HttpClient.HttpClient, client),
      )
    return {
      guide: ({ topic, project }) =>
        run(project, topic === undefined ? { tool: "guide" } : { tool: "guide", topic }).pipe(
          Effect.map((r) => r.text),
        ),
      overview: ({ project }) => run(project, { tool: "overview" }).pipe(Effect.map((r) => r.text)),
      view: ({ path: p, selector, full, project }) =>
        run(project, {
          tool: "view",
          path: p,
          ...(selector === undefined ? {} : { selector }),
          ...(full === undefined ? {} : { full }),
        }).pipe(
          Effect.map((r) => ({
            text: r.text,
            png: new Uint8Array(Buffer.from(r.png ?? "", "base64")),
          })),
        ),
    }
  }),
).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(NodeServices.layer))

const startGuide = (() => {
  try {
    return readFileSync(path.join(templatesDir, "guide", "start.md"), "utf8")
  } catch {
    return "Atelier: call the guide tool first."
  }
})()

export const BridgeLive = McpServer.layerStdio({
  name: "atelier",
  version: "0.1.0",
  instructions: startGuide,
  protocols: [
    McpProtocol.v2025_11_25,
    McpProtocol.v2025_06_18,
    McpProtocol.v2025_03_26,
    McpProtocol.v2024_11_05,
  ],
  onStdinEnd: "interrupt",
  registrations: McpServer.toolkit(AtelierTools, {
    content: {
      view: ({ text, png }) => [
        { type: "text", text },
        { type: "image", data: png, mimeType: "image/png" },
      ],
    },
  }).pipe(Layer.provide(Handlers)),
}).pipe(Layer.provide(NodeStdio.layer))

export const runBridge = Layer.launch(BridgeLive).pipe(
  Effect.provideService(Logger.LogToStderr, true),
)
