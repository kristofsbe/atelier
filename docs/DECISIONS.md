# Decisions · v3

The owner's corrected brief supersedes the v2 scope limits in V-1, V-4, V-7 and V-9. The original log below records the starting point. The following decisions take precedence for rounds.

| Decision | Reason |
|---|---|
| Direct the design process from a small sidebar over the live canvas. | The owner needs to start from a brief and references, critique alternatives and synthesize a system. A blank board and filename convention hid those steps. |
| Keep the queue, choices and round snapshots in versioned `rounds.json`. Keep existing threads in `comments.json`. | Old projects require no migration. Every worker sees earlier decisions and resolved discussion. The existing session log is private runtime evidence and may be deleted. |
| Provide a coordinator instruction and one MCP work operation with claim and finish. | Workers can use different providers concurrently in one checkout. Only a client can claim a job. No provider credentials or command execution enter the canvas. A label coordinates collaborators without authenticating individual workers. |
| Compare one active row by default and let the owner expand to all boards. | In a disposable Fieldwork run the canvas log measured starter pages at 2,758 and 3,662 px tall in an 860 × 700 panel. Fitting the entire project obscures the actual work. |
| Assign standalone HTML with embedded CSS to new mockups. Preserve injected Tailwind on free-form files. | A baseline fixture session logged a single full CSS build at version 1 and served the board with that shared link. Later theme changes would restyle the evidence for earlier choices. The workflow test compares earlier PNGs after a theme change. |
| Allocate a complete four-file system edition per synthesis or revision, with one writer. | Components and specimen share real tokens without competing edits. Keeping the earlier directory preserves old page and selector anchors. Shared assets still need stable filenames. |
| A pick and a positive reaction have distinct meanings. | A reviewer can like several alternatives while keeping only one specific detail. A round retains its original choices even as live choices change. |
| Use local starter fonts and keep HTTPS captures explicit. | A fresh project can be opened offline. Existing projects keep their own stylesheets. |
| Keep original raster responses alongside the PNG for linked images. | The original preserves GIF motion even for links without a file extension. Agents see a sequence of frames in one PNG. |
| Group loose website pages by hostname in the UI and show the full screenshot at the existing 320 px width. Focus by zooming the camera. | The 2026-12-13 portfolio log recorded four successful `capture.link` events and later item selections on three homepages. The saved images were 900–1424 px tall, but the 220 px preview cropped three of them. Keeping the same origin and width preserves saved point coordinates. About and the chosen article measured 3487 and 4543 px, within the 6000 px capture limit. |
| Keep both browser colour preferences for every website under one path. Treat existing captures and unthemed website anchors as light. | The owner chose a per-page switch and side-by-side comparison even when both versions look alike. The portfolio log shows a Remend selection at (106, 997) with no theme and a single capture per page. Keeping the light files and adding a dark sibling preserves the original points, choices and round paths. |
| Keep the 320 px card and add detail boxes in source pixels, with 64× pointer zoom. | The portfolio log on 2026-12-13 records repeated zoom stops at 4× (events 902–906). The owner needed to isolate a roughly 19 × 28 px figure. Distinct IDs keep verdicts and threads independent. |
| Record first and select in Replay. Preserve timed notes as optional fields on existing detail anchors. | Portfolio log entries 558, 561 and 564 on 2026-12-13 show repeated point selections on Benji without time or element identity. A moving figure and its sibling SVG lettering can change independently. Replay needs both the surrounding view and separate targets. |
| Arm the recorder before a first visit and retain bounded, redacted source locally during explicit recordings. | The owner requested evidence for an intro removed before page load. Reuse the response, observe changes before site scripts, and keep source in a private file. Agents receive timestamps, visual measurements, source IDs and a path. Redaction and sampling limit fidelity. |
| Use an explicit native picker with separate element and recording bounds. | The owner's screenshots show a pointer-transparent SVG group traveling from a header to a list. A frozen crop alone misses the path. Separate Chrome storage supports first visits. The owner chooses when to record and interact. Save clips independently of comments and send bounded visual evidence to agents. |
| Select the enclosing element with Parent. | The portfolio trial required picking an entire wordmark when the first click hit a nested span. The session log shows the selection moving up to the named heading. |
| Include the project path in copied tool instructions and use the overview already returned by a claim. | The trial ran in a separate temporary project. Both workers requested an overview before receiving the same information again in their claims. |

## Historical v2.1 decisions

| # | Decision | Why |
|---|---|---|
| V-1 (owner) | **Minimal first:** if a feature isn't needed to design the owner's website, it isn't in v2 | Owner's explicit instruction (2026-12-07) |
| V-2 (owner) | **Per project:** `design/` in the project folder, `atelier` starts a server for that project | "A folder in a project, start it locally" |
| V-3 (owner) | **HTML + CSS only.** Scripts never run in frames. Interactivity comes in the build | The owner designs static pages and adds interactivity later. Removes the harness and opaque-origin work |
| V-4 (owner) | **Agents design, the human directs:** selects, comments and drops in references. No manual editing UI or toolbar | The product idea since v5 |
| V-5 (owner) | **Tailwind v4 + shadcn-style theme via Basecoat** (plain HTML classes) | The owner wants Tailwind and shadcn for decent components, colours and spacing without React |
| V-6 | Agents write design files with their own file tools. Atelier never writes them | Removes the patcher, ids, commit protocol and conflicts |
| V-7 | 5 MCP tools: guide, overview, view, comments (incl. the current selection), reply | Only what files can't do. `status` and `selection` were cut or merged after the reviews |
| V-8 | One **foreground** server per project plus a thin stdio bridge that finds the project from `project` or cwd. The bridge never starts a server | One global T3 registration works for every project. No orphan servers or start races |
| V-9 | Folders and file names are the model (board = folder, agent = file name) | No manifests to keep in sync |
| V-10 | Same-origin, script-less sandboxed iframes, plus a CSP of `script-src 'none'` | Safe without JS, and the canvas reads frame DOMs directly (checked in Chrome on the Mac) |
| V-11 | Comments anchor by selector (from the nearest unique `data-name`/`id`) + box + an outerHTML snapshot, with `data-name` by convention, and show "moved?" only when the selector no longer resolves. References anchor as whole items | Atelier adds no ids |
| V-12 | **Grow-to-fit frames** measured at the viewport size, plus a guide rule against `vh` heights and a "uses vh?" flag | The whole page is visible while agents work. This replaces v2.0's fixed frames (Fable review) |
| V-13 | Double-buffered reload on change (`visibility: hidden` buffer, wait for fonts). CSS is rebuilt before the reload event, and theme changes only swap the stylesheet link | No flicker, no morph bugs, no unstyled flashes |
| V-14 | `playwright-core` + system Chrome for screenshots | Least code. Both reviewers verified it on the Mac |
| V-15 | DESIGN.md format from ibelick's extract-taste: Feels, numeric Rules, role-named Values, Avoid, Swaps, Sources | Short, testable rules beat prose |
| V-16 (owner) | Effect v4 as much as possible (server, CLI, MCP, frontend state) | Owner preference |
| V-17 (owner) | MIT licence, private repo `kristofsbe/atelier`, runs only on the owner's Mac | Earlier decisions D-18 and D-19, unchanged |
| V-18 | Runtime state in `design/.atelier/`, which ignores itself with its own `.gitignore` | One folder per project, and no edits to the user's `.gitignore` |
| V-19 | Install with `pnpm build` + a symlink in `~/.local/bin`. T3 registers command `atelier`, args `["mcp"]` | `pnpm link --global` doesn't exist in pnpm 12 (verified) |
| V-20 | The compiled stylesheet is served from its real location `/d/.atelier/styles.css` and injected. Tailwind resolves `tailwindcss` and `basecoat-css` from Atelier's install | `url(../assets/…)` resolves, and compiling works in folders without `node_modules` (both verified) |
| V-21 | Specimen and component sheet are starter HTML files that agents maintain, not generated by Atelier | No theme parser or contrast code, and comments get a real file to point at |
| V-22 | Link references (`.webloc`, `.url`) are captured with measured facts (fonts, sizes, colours) | Agents identify fonts poorly from screenshots |
| V-23 | Markdown is rendered server-side with raw HTML off and shown in a script-less frame | References are untrusted |
| V-24 | Agents are told to call `guide` first: in the `guide` tool description and in each delegate's brief. `start` is still sent as MCP `instructions` too | S1: only Claude received the server instructions; GPT and Gemini did not (owner approved 2026-12-07) |
| V-25 (owner) | **Session log** in `design/.atelier/log/`: every tool call (with caller, timings, full result and PNG), file change (with a snapshot), CSS build, comment, drop, capture, HTTP request and canvas event | The owner asked for detailed logs of real use, to improve Atelier from them (2026-12-07). Local, git-ignored, append-only |
| V-26 | Show a hint on an empty board and pan only as needed for comments. Rebind the live selection after a save. Use the same design URLs for Chrome and the canvas. | In a local portfolio trial, `canvas.camera` logged 0.074 zoom on first open. After focusing a frame the composer started 221 px offscreen. Across `canvas.frame.swap`, two `comments` results had identical old HTML and different PNGs. For `Brief #1.md`, the HTTP log showed 200 on the canvas and 404 for the truncated capture URL. |
