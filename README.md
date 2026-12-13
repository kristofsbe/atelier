# Atelier

Compare homepage drafts on one local canvas. Point at the exact headline, photo or button you want changed and leave a pin. Your coding agent edits the HTML and CSS in `design/`. You see each save alongside the other drafts.

![A phone headline gets a comment. The desktop and phone layouts update, the agent replies and the reviewer resolves the pin.](docs/images/redesign.gif)

[Open the review at full size](docs/images/review.png) · [See the whole canvas](docs/images/canvas-overview.png)

The demo shows a fictional portfolio on the live canvas. The two HTML files were edited directly. A local MCP client read the comment and posted the reply. Zooms and captions were added afterwards.

## Try one decision

**Personal site** — Should the work or the bio come first? Compare both with the same copy, then check the stronger layout at phone width.

**Company site** — Should the first screen explain the service or ask for a quote? In this trial, the revised draft combined the bindery’s 50–500 copy range with the three details needed for a quote.

![Two drafts for a fictional bindery, one leading with a quote request and one with the 50–500 copy range](docs/images/company.png)

Use Atelier to choose layout, copy and visual direction. Once you know what to build, switch to the site’s development server. Scripts are blocked in frames. Test navigation, forms and responsive behaviour in the implementation.

## First run

The target is macOS with Node.js 24+, pnpm 12 and Google Chrome. From the Atelier checkout, build once and start in a disposable folder.

```sh
pnpm install --frozen-lockfile
pnpm build
ATELIER="$PWD/dist/cli.js"
echo "$ATELIER"
cd "$(mktemp -d)" || exit
pwd
"$ATELIER"
```

Open the printed URL in a browser or T3 Code’s browser panel. Leave the terminal running. **The Boards area starts empty.** Each HTML file under `design/boards/<board>/` becomes a frame.

<details>
<summary>Try a frame without setting up an agent</summary>

Open another terminal in the folder printed by `pwd`.

```sh
mkdir -p design/boards/01-home
cat > design/boards/01-home/ink.html <<'HTML'
<!doctype html>
<html lang="en"><head>
<meta name="atelier:size" content="1440x900">
<title>Work first</title></head>
<body class="p-16">
  <h1 class="text-display" data-name="headline">Transit maps for print.</h1>
  <p class="mt-6 text-lead">I draw cities for guidebooks and posters.</p>
</body></html>
HTML
```

Press **3** and double-click the frame. Click the heading, press **C**, type a change and press **Enter**. Edit the heading in the file and save. Click the pin to read the original request.

</details>

## Work with an agent

In T3 Code’s **Settings → Tools**, add a stdio MCP server named `atelier`. The command is the absolute CLI path printed by `echo` above. Set the single argument to `mcp`. Keep the checkout in place for the guides and templates.

1. **Collect the brief.** Drop screenshots and a Markdown note onto the canvas. They go into `design/references/`. Put approved artwork in `design/assets/`.
2. **Ask for drafts.** Start one agent in the project folder. Multiple agents need distinct filenames in the same checkout.

   > Call Atelier’s `guide`, then `overview`. Read the brief and `design/system/DESIGN.md`. In `design/boards/01-home/`, write `ink.html` with the project first and `ink-v2.html` with the bio first. Keep the copy identical. Name the headline with `data-name="headline"`. Check each hero with `view`. Leave the site code alone.

3. **Pin a change.** Press **3** for Boards. Click an element, press **C**, type and press **Enter**. Posting a pin doesn’t start an agent. Ask it to call `comments`, make the edit, verify with `view` and `reply`. A selected element gives it a crop when available. Threads keep the original HTML snapshot.
4. **Check phone width.** Request `ink-mobile.html` with `<meta name="atelier:size" content="402x874">`. It’s a separate file. Ask for edits on both sizes and check the first screen with `view` using `full: false`.
5. **Hand off the choice.** Click the winning labels to copy their paths. Give the implementer both frames, the approved assets, `design/system/theme.css` and `design/system/DESIGN.md`. Record the chosen styles and any open questions in the design system. Opening HTML from disk misses the stylesheet Atelier injects.

Stop with **Ctrl+C**. For real work, run the same CLI in each site’s own folder. The bridge discovers `design/atelier.json` in the current folder or a parent. Pass the absolute project folder as `project` if needed.

## Canvas shortcuts

| Input | Action |
|---|---|
| `1` / `2` / `3` | References / Design system / Boards |
| `F` / double-click a frame | Fit everything / focus one frame |
| Scroll or Space + drag | Pan |
| Pinch or ⌘ + scroll | Zoom at the pointer |
| Click an element or reference, then `C` | Start a comment |
| Enter / Shift + Enter / Esc | Send / new line / close or clear |
| `R` | Show or hide resolved pins |

## How it works

```mermaid
flowchart LR
  A[Agent] -->|writes HTML and CSS| D[design folder]
  A <-->|stdio| B[atelier mcp]
  B <-->|tool calls| S[Local Atelier server]
  D -->|file changes| S
  S -->|comments and drops| D
  S <-->|live updates and feedback| C[Browser canvas]
  S <-->|screenshots| H[Headless Chrome]
```

One server per project compiles Tailwind v4 and Basecoat before sending updates to the React canvas. Frames grow to fit, so avoid `vh` heights. Tool paths start inside `design/`.

**Privacy.** The server binds to `127.0.0.1`, checks the host, validates the origin on canvas writes and authenticates the bridge. For local-only assets, remove the Google Fonts import from `design/system/theme.css` before opening the canvas and avoid remote images and HTTPS link captures. Connected agents can receive screenshots and comments.

**Git.** `design/.atelier/` ignores itself. It holds runtime state and a session log with tool results, snapshots and PNGs. Check references, assets and `design/comments.json` before committing.

## Development

`pnpm test` builds the canvas and runs Vitest, including a temporary project outside the checkout, the stdio bridge and a Chrome comment round trip. Run `pnpm lint`, `pnpm typecheck` and `pnpm build` before submitting changes.

[Design spec](docs/SPEC.md) · [Decisions](docs/DECISIONS.md) · [Plan](docs/PLAN.md) · [Contributing rules](AGENTS.md) · [MIT licence](LICENSE)
