# AGENTS.md: rules for agents working on Atelier

Atelier is a minimal, local, MIT-licensed Paper-like canvas for one project folder. Agents design in HTML + CSS files, and the human watches, selects, comments and drops in references. Read these before writing code:
- `docs/SPEC.md` (v2.1): what to build, including the 5 MCP tools
- `docs/PLAN.md`: spikes and milestones
- `docs/DECISIONS.md`: why

`docs/archive/v1.1/` is the older, larger design. Use it only for background facts (e.g. `RESEARCH.md` §4a, the Effect traps). Don't bring its features back.

## Ground rules
1. **Minimal first (V-1).**
   - Don't add a feature, option, flag, file or dependency the spec doesn't ask for.
   - If something seems missing, ask the owner. Don't build it on a hunch.
2. **The spec is the source of truth.** If you must deviate, update `docs/SPEC.md` and `docs/DECISIONS.md` in the same change. "(owner)" decisions need the owner's approval.
3. **Follow `docs/PLAN.md` in order.** No M1 code before the M0 spike reports exist in `docs/spikes/`.
4. **Honest reporting.** Only say a check passed if you ran it. End each session with: **Changed / Checks run / Not working or not tested / Decisions made.**
5. **Licences: clean room.**
   - Never copy code from AGPL projects (Doop, Straye, Stagewise) or PolyForm projects (Agentation). Reading them for ideas is fine.
   - MIT, BSD, ISC, 0BSD and Apache-2.0 dependencies are fine. Ported Apache code needs attribution in `THIRD_PARTY_NOTICES.md`.
   - No tldraw SDK.
6. **Don't push, publish or create remote resources** (repo, npm, releases) without the owner's explicit go-ahead.

## Code rules
- **TypeScript strict + Effect v4, as much as possible:**
  - services as Effect services with Layers
  - `Schema` for files, tool params and API bodies
  - typed errors
  - `effect/http`, `effect/cli`, `effect/ai` (McpServer), `FileSystem`, `Stream`
  - `@effect/atom-react` in the canvas
- **Pin `effect`, `@effect/platform-node`, `@effect/atom-react` and `@effect/vitest` to the same exact version** (4.2.1 at handoff). Never add the v3-line packages `@effect/platform`, `@effect/rpc`, `@effect/ai`, `@effect/cli` or `@effect-atom/atom`.
- **Check Effect 4 APIs** against `node_modules/effect` and `pingdotgg/t3code` (Effect 4.2.0), not memory. Most examples online are v3.
- **Effect 4.2.1 traps (SPEC §9):**
  - stateful MCP `protocols` and `onStdinEnd: "interrupt"`
  - a `content` mapper for text + image, not `toModelOutput`
  - `Tool.EmptyParams`
  - self-contained error messages
  - `FileSystem.watch` needs `recursive: true`, and its events can reorder
- **The MCP bridge's stdout carries protocol only.** Effect's default logger writes to stdout, so replace it with a stderr logger in the bridge.
- **Atelier never writes design files** (frames, system files, assets). It writes only:
  - `comments.json`
  - dropped references and URL captures
  - `design/.atelier/`
  - the starter files on init

  All writes are atomic: a temp file in the same directory + rename.
- **Security defaults (SPEC §8) are not optional:**
  - 127.0.0.1 only
  - Host check
  - Origin check on state-changing routes
  - bearer token for the tool API
  - script-less sandboxed frames with the CSP
  - realpath containment
- **Tests:** Vitest + `@effect/vitest`. Every bug fix gets a regression test. The end-to-end script must keep passing. Test fixtures run from a temp folder outside the repo, so a missing `node_modules` is caught (e.g. the Tailwind resolver).
- **Style:** Biome. Small modules. Use the words in the spec: board, frame, reference, design system, comment, agent label.

## Commands
- `pnpm install` · `pnpm test` · `pnpm lint` · `pnpm typecheck` · `pnpm build`
- `pnpm atelier` runs the local CLI from `src/` (in a project folder: `node <repo>/src/cli.ts`)
- `pnpm build` emits `dist/cli.js` (tsc) and `dist/canvas/` (Vite). The installed `atelier` is a symlink to `dist/cli.js`

## Learning from real use
- Every project keeps a session log in `<project>/design/.atelier/log/` (V-25):
  - `events.ndjson`: tool calls with caller and full results, file changes, CSS builds, comments, drops, captures, HTTP and canvas events
  - `snapshots/`: every saved design file version
  - `views/`: every PNG an agent received
- Read it before changing Atelier's behaviour, and cite what you found.

## Owner context
- Kristof works on a MacBook Pro M1 in T3 Code with Claude, GPT and Gemini agents.
- Atelier runs only on that Mac.
- First use: designing his personal website, kristofs.be.
- He wants it simple and minimal.
- He prefers short, plain-language updates.
