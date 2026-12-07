# Atelier

A minimal, local, Paper-like canvas for one project folder.

- AI agents design in plain HTML + CSS (Tailwind v4 + shadcn-style classes via Basecoat) by editing files in `design/`.
- You watch them work live, select and comment on elements, and drop references in.
- Scripts never run in frames. There is no manual editing UI.
- Runs only on the owner's Mac (Node ≥ 24, Google Chrome installed).

**Status:** M1 + M2 built (design live, comment, drop references, link captures, session log). M3: real use.

## Install (once)
```bash
pnpm install && pnpm build
ln -sf "$PWD/dist/cli.js" ~/.local/bin/atelier
```
Then in T3 → **Settings → Tools**, add a stdio MCP server named `atelier`: command `atelier`, args `mcp`.

## Use (per project)
1. In the project folder, run `atelier`. It creates `design/` on the first run and prints `http://127.0.0.1:<port>`. Keep it running; Ctrl+C stops it.
2. Open that URL in T3's browser panel (maximize the panel).
3. Give the brief and start the agents in the **same checkout** (not worktrees). Tell each one its label and board, and to call the atelier `guide` tool first. Example:
   > You're `opus`. Design the home page in `design/boards/01-home/opus.html`. Call the atelier `guide` tool first.
4. **Comment:** click an element in a frame (or a reference), press `C` or `Enter`, type, Enter. A numbered pin appears; agents read it with `comments` and answer with `reply`. Click a pin to see the thread, reply or resolve. `R` shows resolved threads. `Esc` clears.
5. **Add references:** drop files or links on the canvas, or put files in `design/references/` (subfolders become groups). Links are screenshotted with their fonts and colours measured.
6. **Session log:** everything is recorded in `design/.atelier/log/` (tool calls, saves with snapshots, comments, drops, canvas events) for improving Atelier later.
7. Watch the frames update. Gestures: two-finger scroll pans, pinch or ⌘ + scroll zooms, space + drag pans, `F` fits all, `1` `2` `3` jump to references / design system / boards, double-click zooms to a frame, click a frame's label to copy its path.

## Develop
`pnpm test` · `pnpm lint` · `pnpm typecheck` · `pnpm build` · `pnpm atelier` (runs `src/cli.ts`).

- What it does: [`docs/SPEC.md`](docs/SPEC.md) · plan: [`docs/PLAN.md`](docs/PLAN.md) · why: [`docs/DECISIONS.md`](docs/DECISIONS.md) · agent rules: [`AGENTS.md`](AGENTS.md)

MIT licence. See [`LICENSE`](LICENSE).
