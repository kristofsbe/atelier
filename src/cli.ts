#!/usr/bin/env node
// effect/cli entry (SPEC §9): `atelier` (start, or print the URL) and `atelier mcp`. Nothing else.
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect } from "effect"
import { Command } from "effect/cli"
import { runBridge } from "./mcp/bridge.ts"
import { startServer } from "./server/main.ts"

const mcp = Command.make("mcp", {}, () => runBridge).pipe(
  Command.withDescription("Run the stdio MCP bridge (registered once in T3 → Settings → Tools)."),
)

const atelier = Command.make("atelier", {}, () => startServer(process.cwd())).pipe(
  Command.withDescription(
    "Start Atelier for the project in this folder (creates design/ on first run).",
  ),
  Command.withSubcommands([mcp]),
)

atelier.pipe(
  Command.run({ version: "0.1.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
)
