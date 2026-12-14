// `atelier mcp`: a thin stdio MCP bridge (SPEC §4–5). It finds the project from `project` or its cwd,
// reads design/.atelier/server.json, checks health and forwards each call. It never starts a server.
// stdout carries MCP protocol only: logs go to stderr.

import { readFileSync } from "node:fs"
import path from "node:path"
import { NodeServices, NodeStdio } from "@effect/platform-node"
import { Effect, FileSystem, Layer, Logger, Option, Schema } from "effect"
import { McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/ai"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { findProjectRoot } from "../project/discover.ts"
import { templatesDir } from "../root.ts"
import { runningServer } from "../server/main.ts"
import { eventsFile, logDir, logLine } from "../server/SessionLog.ts"
import {
  FilmRegion,
  Milliseconds,
  ProposalBatch,
  Routes,
  Theme,
  WorkAction,
} from "../shared/contract.ts"
import {
  CommentStatusFilter,
  GuideTopic,
  ReferenceQuery,
  type ToolCall,
  ToolFailure,
  type ToolMeta,
  ToolResult,
} from "./protocol.ts"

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
  dependencies: [McpSchema.McpRequestContext],
})

export const OverviewTool = Tool.make("overview", {
  description:
    "The Atelier project at a glance: brief, rounds, queue, choices, boards and frames (agent, size, title, last change, 'uses vh?'), references, design system files and any Tailwind compile error. Supply any filter to return compact reference summaries instead.",
  parameters: Schema.Struct({ project, ...ReferenceQuery.fields }),
  success: Schema.String,
  failure: AtelierError,
  dependencies: [McpSchema.McpRequestContext],
})

export const ViewTool = Tool.make("view", {
  description:
    "A PNG of a frame, system page or reference, rendered like the canvas shows it (path relative to design/, e.g. boards/01-home/opus.html). GIFs and videos show up to four frames in reading order. Use selector (e.g. [data-name=hero]) to see one section at readable size.",
  parameters: Schema.Struct({
    path: Schema.String.annotate({
      description: "Path relative to design/, e.g. boards/01-home/opus.html",
    }),
    detail: Schema.optional(Schema.String).annotate({
      description:
        "Website detail ID from comments or overview. Returns the crop or swatch and any measured style, even without a full capture.",
    }),
    startMs: Schema.optional(Milliseconds).annotate({
      description: "Recording timestamp in Replay milliseconds. Supply a detail ID.",
    }),
    endMs: Schema.optional(Milliseconds).annotate({
      description: "Optional end of a range, after startMs.",
    }),
    region: Schema.optional(FilmRegion).annotate({
      description:
        "With startMs, crop each frame to a fixed rectangle in the original recording box (CSS pixels). The result identifies its page position at each sampled time.",
    }),
    targetId: Schema.optional(Schema.Int).annotate({
      description: "Optional tracked element ID from comments or view.",
    }),
    motion: Schema.optional(Schema.Boolean).annotate({
      description: "With a detail ID, show recorded frames in reading order.",
    }),
    theme: Schema.optional(Theme).annotate({
      description:
        "Website references only. Use light (default) or dark for the saved browser preference.",
    }),
    selector: Schema.optional(Schema.String).annotate({
      description: "CSS selector to crop to, e.g. [data-name=hero]",
    }),
    full: Schema.optional(Schema.Boolean).annotate({
      description: "Whole page (default true, max 6000 px tall); false = first viewport only",
    }),
    project,
  }),
  success: Schema.Struct({ text: Schema.String, png: Schema.optional(Schema.Uint8Array) }),
  failure: AtelierError,
  dependencies: [McpSchema.McpRequestContext],
})

export const CommentsTool = Tool.make("comments", {
  description:
    "Check for new feedback before finishing. Returns the owner's current selection on the canvas first (path, selector, data-name, outerHTML and a cropped PNG), then the comment threads (id, anchor, the element's HTML when commented, messages). status: open (default), resolved or all. path: only threads on that file.",
  parameters: Schema.Struct({
    status: Schema.optional(CommentStatusFilter),
    path: Schema.optional(Schema.String).annotate({
      description: "Only threads on this path (relative to design/)",
    }),
    project,
  }),
  success: Schema.Struct({ text: Schema.String, png: Schema.optional(Schema.Uint8Array) }),
  failure: AtelierError,
  dependencies: [McpSchema.McpRequestContext],
})

export const ReplyTool = Tool.make("reply", {
  description:
    "Reply to a comment thread after you fixed what it asks, and set resolve: true only if the owner asked you to resolve it. agent is your agent label (e.g. opus).",
  parameters: Schema.Struct({
    agent: Schema.String.annotate({ description: "Your agent label, e.g. opus" }),
    id: Schema.String.annotate({ description: "Thread id (e.g. c-1a2b3c4d) or its pin number" }),
    text: Schema.String,
    resolve: Schema.optional(Schema.Boolean),
    project,
  }),
  success: Schema.String,
  failure: AtelierError,
  dependencies: [McpSchema.McpRequestContext],
})

export const WorkTool = Tool.make("work", {
  description:
    "Claim a queued Atelier assignment before writing. Supply action claim, round number, unique agent label and optional job ID. Returns the brief, exact outputs and history. After verifying with view, use action finish with the same round, job and agent.",
  parameters: Schema.Struct({ ...WorkAction.fields, project }),
  success: Schema.String,
  failure: AtelierError,
  dependencies: [McpSchema.McpRequestContext],
})

const ProposeTool = Tool.make("propose", {
  description:
    "Suggest 1–24 time notes for an existing recording. Use path and detail ID from overview, your agent label and notes with text, startMs, optional endMs and optional region in recording CSS coordinates. Only the owner can approve in Replay. Never invent unheard narration.",
  parameters: Schema.Struct({ ...ProposalBatch.fields, project }),
  success: Schema.String,
  failure: AtelierError,
  dependencies: [McpSchema.McpRequestContext],
})
export const AtelierTools = Toolkit.make(
  ProposeTool,
  WorkTool,
  GuideTool,
  OverviewTool,
  ViewTool,
  CommentsTool,
  ReplyTool,
)

/** When no server answers, the bridge writes the failure to the session log itself (if it found the project). */
const logDirect = (
  fs: FileSystem.FileSystem,
  root: string,
  type: string,
  data: Record<string, unknown>,
) =>
  fs.makeDirectory(logDir(root), { recursive: true }).pipe(
    Effect.andThen(
      fs.writeFile(eventsFile(root), new TextEncoder().encode(logLine("bridge", type, data)), {
        flag: "a",
      }),
    ),
    Effect.ignore,
  )

const forward = Effect.fn("forward")(function* (
  projectParam: string | undefined,
  call: ToolCall,
  meta: ToolMeta,
) {
  const start = projectParam ?? process.cwd()
  const root = yield* findProjectRoot(start)
  if (Option.isNone(root)) {
    return yield* new AtelierError({
      message: `No Atelier project found from ${start} (no design/atelier.json in it or its parents). Ask the owner to run \`atelier\` in the project folder, or pass project: "<absolute project path>".`,
    })
  }
  const server = yield* runningServer(root.value)
  if (Option.isNone(server)) {
    yield* logDirect(yield* FileSystem.FileSystem, root.value, "tool.notRunning", {
      tool: call.tool,
      meta,
    })
    return yield* new AtelierError({
      message: `Atelier isn't running for ${root.value}. Ask the owner to run \`atelier\` in the project folder.`,
    })
  }
  const client = yield* HttpClient.HttpClient
  const response = yield* HttpClientRequest.post(
    `http://127.0.0.1:${server.value.port}${Routes.tool}`,
  ).pipe(
    HttpClientRequest.bearerToken(server.value.token),
    HttpClientRequest.bodyJsonUnsafe({ call, meta }),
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
      Effect.gen(function* () {
        const ctx = yield* McpSchema.McpRequestContext
        const meta: ToolMeta = {
          ...(ctx.clientInfo
            ? {
                client: {
                  name: ctx.clientInfo.name,
                  ...(ctx.clientInfo.version ? { version: ctx.clientInfo.version } : {}),
                },
              }
            : {}),
          protocol: ctx.protocolVersion,
          bridgePid: process.pid,
          cwd: process.cwd(),
          ...(projectParam === undefined ? {} : { project: projectParam }),
        }
        return yield* forward(projectParam, call, meta).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(HttpClient.HttpClient, client),
        )
      })
    const withImage = (r: { text: string; png?: string | undefined }) =>
      r.png ? { text: r.text, png: new Uint8Array(Buffer.from(r.png, "base64")) } : { text: r.text }
    return {
      propose: ({ project, ...input }) =>
        run(project, { tool: "propose", ...input }).pipe(Effect.map((r) => r.text)),
      work: ({ project, ...input }) =>
        run(project, { tool: "work", ...input }).pipe(Effect.map((r) => r.text)),
      guide: ({ topic, project }) =>
        run(project, topic === undefined ? { tool: "guide" } : { tool: "guide", topic }).pipe(
          Effect.map((r) => r.text),
        ),
      overview: ({ project, ...filters }) =>
        run(project, { tool: "overview", ...filters }).pipe(Effect.map((r) => r.text)),
      view: ({
        path: p,
        selector,
        full,
        theme,
        detail,
        motion,
        startMs,
        endMs,
        targetId,
        region,
        project,
      }) =>
        run(project, {
          tool: "view",
          path: p,
          ...(detail === undefined ? {} : { detail }),
          startMs,
          endMs,
          targetId,
          region,
          ...(motion === undefined ? {} : { motion }),
          ...(theme === undefined ? {} : { theme }),
          ...(selector === undefined ? {} : { selector }),
          ...(full === undefined ? {} : { full }),
        }).pipe(Effect.map(withImage)),
      comments: ({ status, path: p, project }) =>
        run(project, {
          tool: "comments",
          ...(status === undefined ? {} : { status }),
          ...(p === undefined ? {} : { path: p }),
        }).pipe(Effect.map(withImage)),
      reply: ({ agent, id, text, resolve, project }) =>
        run(project, {
          tool: "reply",
          agent,
          id,
          text,
          ...(resolve === undefined ? {} : { resolve }),
        }).pipe(Effect.map((r) => r.text)),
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
  version: "0.3.0",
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
      view: ({ text, png }) =>
        png
          ? [
              { type: "text", text },
              { type: "image", data: png, mimeType: "image/png" },
            ]
          : [{ type: "text", text }],
      comments: ({ text, png }) =>
        png
          ? [
              { type: "text", text },
              { type: "image", data: png, mimeType: "image/png" },
            ]
          : [{ type: "text", text }],
    },
  }).pipe(Layer.provide(Handlers)),
}).pipe(Layer.provide(NodeStdio.layer))

export const runBridge = Layer.launch(BridgeLive).pipe(
  Effect.provideService(Logger.LogToStderr, true),
)
