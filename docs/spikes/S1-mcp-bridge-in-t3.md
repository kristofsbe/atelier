# S1: MCP bridge in T3 (2026-12-07)

**Result: PASS, with one finding: server `instructions` don't reliably reach GPT or Gemini, so agents must call `guide` (see "Proposed change").**

## Setup
- Stub: `spikes/s1-mcp/stub.ts`. An Effect 4.2.1 `McpServer.layerStdio` with the spec's stateful protocol list, `onStdinEnd: "interrupt"`, `Logger.LogToStderr`, and one `view` tool. It returns text + a canary PNG (orange circle, "PELICAN 7") through a `content` mapper. Its `instructions` contain a canary word (MARMALADE). It logs how it was started and every call to `out/calls.ndjson`.
- Installed as `~/.local/bin/atelier` (a symlink to the stub; M1 re-points it to `dist/cli.js`).
- The owner registered it in T3 → Settings → Tools: name `atelier`, command `atelier`, args `["mcp"]`. T3 found it through the login-shell PATH; no absolute path was needed.
- A temporary `design/atelier.json` at the repo root gave discovery something to find (removed afterwards).
- Three delegated children in the same checkout (`isolation: shared`, runtime mode full-access): Claude Opus 5.5, GPT 6.2 Sol, Gemini 4 Neon (the provider reported `gemini-4-neon-high`).
- `spikes/s1-mcp/watch-saves.ts` logged every distinct save of `design/boards/00-s1/*.html`.

Local check before T3 (`spikes/s1-mcp/probe.ts`): `initialize` in ~0.5–0.7 s, text + image content, no `structuredContent`, no `outputSchema`, nothing but protocol on stdout, empty stderr, a clean exit when stdin closes, and discovery walking up from a subfolder.

## Results per provider
| Item | Claude Opus 5.5 | GPT 6.2 Sol (Codex) | Gemini 4 Neon (Antigravity) |
|---|---|---|---|
| 1. PNG reaches the model | **Yes**: described the navy background, orange circle and "PELICAN 7" | **Yes**: same, plus "640 × 400" | **Yes**: same. Antigravity also offloads the image to a file and appends a `[Resource offloaded to file://…]` line to the text |
| 2. `instructions` arrive | **Yes**: quoted MARMALADE before any tool call | **No (unreliable)**: first stated a made-up canary (`saffron-compass`), then claimed the tool description supplied MARMALADE (it doesn't; it's only in `instructions`) | **No**: "the server and its `view` tool were listed, with no server instructions" |
| 3. Bridge cwd / discovery without `project` | cwd = repo root; discovery works | cwd = repo root; discovery works, **even through Codex's shared `codex app-server`** | cwd = repo root; discovery works |
| 4. Calls run unattended | Yes, no prompt | Yes, no prompt | Yes, no prompt |
| 5. Page built in several saves | 4 saves, 2.6–5 s apart | 4 saves, 3–6 s apart (save 1 via a shell heredoc, then 3 edits) | 4 saves, 3–13 s apart |
| MCP protocol negotiated | `2025-11-25` | `2025-06-18` | `2025-11-25` |
| Client info | `claude-code` 2.1.337 | `codex-mcp-client` 0.174.0 | `antigravity-client` v1.0.0 |
| Parent process | `claude --output-format stream-json …` | `codex app-server -c thread_unload_delay_secs=0` | `agy acp --gemini-dir …` |

The save watcher saw every save as its own change, with sections filling in one by one (`filled` 0 → 1 → 2 → 4), for all three agents. That is what G2 needs.

### Caveats
- **Approvals:** all children ran in T3's full-access runtime mode (inherited). "No prompt" is shown for that mode only; a supervised mode might prompt.
- **Codex instructions:** I can't tell whether Codex passed the instructions on and the model ignored them, or never passed them. Either way, GPT didn't use them reliably.
- The `project` param made no difference here because every bridge already started in the project folder.

## Conclusions
- **No fallback needed:** every provider gets the PNG, so the "CLI subcommands + a project skill" fallback isn't needed.
- **Discovery from cwd works everywhere,** so the guide doesn't need to tell agents to always pass `project`. `project` stays optional, as specced.
- **The spec's stateful protocol list is fine:** clients use `2025-11-25` and `2025-06-18`. The newer `2026-07-28` protocol isn't needed.
- **`instructions` only reach Claude.** GPT and Gemini need the `guide` tool.

## Change (owner approved 2026-12-07, V-24)
SPEC §5 says the `start` guide "is also sent as the MCP `instructions`." Keep that, and add:
1. The `guide` tool description says "Call this first, before designing" so every model sees it in the tool list.
2. SPEC §7 "A design round": the brief to each delegate includes "Call the atelier `guide` tool first."

No new tool or feature: both are wording changes.

## Cleanup
- Removed the temporary `design/` folder from the repo root.
- `~/.local/bin/atelier` and the T3 registration stay; M1 re-points the symlink.
- Logs stay in `spikes/s1-mcp/out/` (git-ignored).
