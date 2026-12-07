# Atelier

A minimal, local, Paper-like infinite canvas where AI agents design in plain HTML and CSS inside one project folder.

![Atelier canvas showing References, Design system, and Boards side by side](docs/images/canvas-overview.png)

## What it does

- **Plain files, live canvas.** Agents write HTML and CSS in `design/` with Tailwind v4 and shadcn-style Basecoat classes. Saves show up live on the canvas with no manual editing UI.
- **Multiple agents side by side.** Each `.html` file in a board folder becomes a labelled frame (`opus.html`, `gemini.html`, `sol.html`), with desktop and mobile sizes side by side.
- **Point-and-comment feedback.** Click any element in a frame (or a reference), press `C`, and leave a numbered pin. Agents receive the exact element, its HTML snapshot, and a cropped PNG.
- **References and link captures.** Drop images, videos, notes, or links onto the canvas (or into `design/references/`). Links are screenshotted with their fonts and colours measured.
- **Shared design system.** `design/system/theme.css` compiles automatically and updates every open frame in place alongside `specimen.html`, `components.html`, and `DESIGN.md`.

![Boards zone with multiple agent directions across home and about pages](docs/images/boards-view.png)

## How it works

Atelier runs one local server per project folder (`atelier`) and a thin stdio MCP bridge (`atelier mcp`) that forwards tool calls from your agents to that server. Agents edit design files directly with their own file tools; Atelier never rewrites your HTML or CSS.

```
design/
  atelier.json        project name
  references/         moodboards, notes, and links (subfolders become groups)
  system/             theme.css, DESIGN.md, specimen.html, components.html
  assets/             images used by designs
  boards/01-home/     one folder per board, one .html file per agent
  comments.json       comment threads (written by the server)
  .atelier/           compiled styles.css, server.json, link captures, session log
```

The MCP server exposes 5 tools:

| Tool | What it does |
|---|---|
| `guide` | Returns Atelier's design rules (`start` or `design-system`). |
| `overview` | Lists boards, frames, references (with measured link facts), system files, Tailwind errors, and open comment count. |
| `view` | Renders a PNG of a frame, system page, or reference. Accepts a CSS `selector` (e.g. `[data-name=hero]`) to crop to one section. |
| `comments` | Returns the currently selected element (selector, HTML, cropped PNG) followed by comment threads. |
| `reply` | Posts an agent reply to a thread and optionally resolves it. |

![Element selection outline, numbered comment pins, and an open comment thread](docs/images/comments-workflow.png)

![References zone with captured links, notes, and moodboard cards next to the design system specimen](docs/images/references-system.png)

## Requirements

- macOS
- Node >= 24
- Google Chrome

## Install (once)

```bash
pnpm install && pnpm build
ln -sf "$PWD/dist/cli.js" ~/.local/bin/atelier
```

Then in T3 Code → **Settings → Tools**, add a stdio MCP server named `atelier`:

- **Command:** `atelier`
- **Args:** `mcp`

## Use (per project)

1. In your project folder, run `atelier`. On the first run it creates `design/` with a starter design system, starts the local server, and prints `http://127.0.0.1:<port>`. Keep it running; `Ctrl+C` stops it.
2. Open that URL in T3 Code's browser panel (maximize the panel for room).
3. Start your agents in the **same checkout** (not worktrees). Give each one its label and board, and tell it to call the atelier `guide` tool first:
   > You're `opus`. Design the home page in `design/boards/01-home/opus.html`. Call the atelier `guide` tool first.
4. **Comment:** click an element in a frame (or a reference), press `C` or `Enter`, type, and press `Enter`. A numbered pin appears; agents read it with `comments` and answer with `reply`. Click a pin to view, reply, or resolve.
5. **Add references:** drop files or links onto the canvas, or place them in `design/references/` (subfolders become groups). Links are captured in headless Chrome with their fonts and colours measured.

## Keyboard and gestures

There is no toolbar.

| Input | Action |
|---|---|
| Two-finger scroll, or Space + drag | Pan |
| Pinch, or `⌘` + scroll | Zoom around the pointer |
| `F` | Fit everything |
| `1` `2` `3` | Jump to References, Design system, or Boards |
| Double-click a frame | Zoom to that frame |
| Click a frame's label | Copy its path (e.g. `boards/01-home/opus.html`) |
| Click an element or reference | Select it |
| `C` or `Enter` (with a selection) | Write a comment |
| `R` | Show or hide resolved threads |
| `Esc` | Close the open thread or clear the selection |
| Drop files or links | Save into `design/references/` |

## Security

- Binds to `127.0.0.1` only, checks `Host` on every request, and requires same-origin `Origin` on state-changing routes.
- Scripts never run in frames: design files and rendered Markdown are served with `Content-Security-Policy: script-src 'none'; object-src 'none'; base-uri 'none'` inside `sandbox="allow-same-origin"` iframes, with realpath containment to `design/`.
- The tool API requires a per-run bearer token stored in `design/.atelier/server.json` (mode `0600`).

## Session log

Every session is recorded under `design/.atelier/log/` (`events.ndjson` for tool calls, file changes, CSS builds, comments, drops, and canvas events; `snapshots/` for saved design files; `views/` for PNGs returned to agents). `design/.atelier/` ignores itself from git.

## Develop

```bash
pnpm test       # Vitest unit and end-to-end tests
pnpm lint       # Biome check
pnpm typecheck  # TypeScript check (server + canvas)
pnpm build      # Emit dist/cli.js and dist/canvas/
pnpm atelier    # Run the CLI directly from src/cli.ts
```

Docs: [`docs/SPEC.md`](docs/SPEC.md) · [`docs/PLAN.md`](docs/PLAN.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md) · [`AGENTS.md`](AGENTS.md)

## Licence

MIT. See [`LICENSE`](LICENSE).
