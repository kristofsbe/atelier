# Atelier design workspace · v3

## 1. Product

Atelier is a local alternative for the design loop that [Paper](https://paper.design/docs/mcp) and [Figma](https://www.figma.com/design-systems/) inform. The designer collects references, directs parallel explorations, critiques exact elements and combines choices. One worker turns the result into a reusable design system. The same critique loop applies to that system.

A project lives in one checkout. Agents work from T3 or another stdio MCP host and use their ordinary file tools. The canvas owns direction and review. Art is inspectable, scriptless HTML, CSS and inline SVG. No account, model SDK, server-side command runner, native Figma document or production site build is required.

## 2. Project files

Start `atelier` from the project. Discover `design/atelier.json` in the current folder or a parent. If missing, create the starter without replacing existing files. MCP paths are relative to `design/`. A leading `design/` is accepted for view and comment filters.

```text
design/
  atelier.json                project marker and name
  references/                 uploads, pasted images, links and grouped files
  assets/                     shared artwork
  boards/01-home/opus.html    existing free-form boards remain live
  boards/round-01/1A.html     one standalone page per assignment
  boards/round-01/1B.html
  boards/round-02/2A.html     later attempts have new destinations
  system/                     shared theme, rules and starter pages
  system/round-03/            edition with theme.css, DESIGN.md, specimen.html, components.html
  system/round-04/            complete revision
  rounds.json                 version 1 studio state, created on first change
  comments.json               version 1 threads across all work
  .atelier/                   server.json, styles.css, captures and detailed log
```

Version 1 rounds can also store `notes` and `broad`. Each note holds the thread ID and number, original anchor, owner messages joined in order and a flag for explicit priority. Preserve older rounds without these fields. A true `broad` records a request to explore widely around picks.

The server writes the two metadata files, references, runtime data and starter files. Agents write all assignments. Atomic replacements use same-directory `.atl-tmp-*` files. Runtime logs are append-only. Preserve earlier outputs and asset paths for review. A user with file access can still change them. Git or backups provide recovery.

## 3. Canvas

- **Brief** edits a project-wide brief. Save explicitly or queue with the edited text. Upload, paste and drag files or HTTPS links. Pasting or dragging text in an editor keeps native editing. Duplicate uploads receive numbered suffixes. The server serializes destination allocation.
- **References** shows explicit folders, then groups top-level website links by hostname on the canvas and in Brief. Label pages by path, using Home for the root. Other unfiled items, including direct image responses, stay in Loose. These groups are visual only. Keep the original file paths, capture cache and round snapshots.
- Show one short owner caption with an expandable count of other matching notes under each thumbnail. Include resolved notes. Match the reference path and displayed theme, both themes in Compare. Show recording notes with their own poster by recording ID and theme. Open the pin or exact timed moment directly from the caption.
- Adding a public domain or HTTPS URL with **Add**, Enter, paste or drop writes a local shortcut and focuses its card. Supply HTTPS for bare domains, keeping the path, query and fragment. Reject credentials and other schemes in the canvas. Never visit a new URL on add, rescan, restart or MCP lookup. Show **Capture**, **Inspect live** and **Record page load** on the card. Only Capture requests full screenshots. The other actions work without one, including during pending or failed capture. Keep one path through all states. Direct image URLs also wait for Capture. File uploads remain immediate.
- Display the full saved screenshot at its natural aspect ratio. Chrome captures up to 1440 × 6000 px. For full website screenshots only, if HTML sections use computed `content-visibility: auto`, scroll once within the capture limit to trigger lazy graphics. Restore the original position and force only auto sections to render before measuring height. Preserve explicit hidden content and the 1440 × 900 viewport. Longer pages need a separate screenshot for the remainder. Clicking a sidebar entry fits the width every time. Clicking a reference or its label highlights its row and scrolls the sidebar without moving the canvas. Pan on the canvas, with no inner scrolling or live embed. Keep points relative to the image origin in the existing 320 px column. Agent text reports these whole-page pins in 1440 px screenshot pixels. Review opens choices and threads at the saved point.
- Each HTTPS website has one page entry. Default new links to Light. Hide **Light** and **Dark** in Brief and on the canvas until at least one screenshot exists. Keep existing details and their saved themes accessible throughout. Offer **Compare** once both screenshots exist. Light and Dark keep the reading position and zoom. Compare fits both full images side by side with their own labels and points. A note or verdict belongs to the clicked theme. Review opens that version even after reload. Website item anchors have an optional `theme` of `light` or `dark`. Older website anchors count as light. Keep other references unthemed.
- Pinch or command-scroll around the pointer up to 64×. Clicking keeps a whole-item point. Dragging a website rectangle adds a detail ID and box in original screenshot pixels. Keep verdicts independent by ID, preserve theme and show the crop in the review bar. Review focuses the rectangle. Space-drag still pans.
- **Inspect live** opens temporary Chrome in **Browse**. Allow scrolling and intentional same-origin links. **Select** highlights elements, locks a click and supports Parent and Reselect. **Area** draws a rectangle. Selection gestures stay out of site handlers. Hit-test SVG groups by geometry even when they ignore pointer events. Return a still or explicitly record a fixed screen area, viewport or fresh first visit. A detail started on another route keeps the reference and theme with a shortened `pagePath`. Do not reuse its coordinates to preselect on the original URL.
- In **Inspect live**, **Colour** saves an sRGB hex value from one clicked CSS pixel, including raster and canvas artwork. **Palette** saves up to nine distinct hex values, using the page background and prominent CSS text and background colours. Sample at most 5,000 elements within the first 6,000 px. The palette is an estimate and excludes most translucent colours. After **Select**, **Text colour** saves computed foreground RGB and **Save font** adds the CSS family stack, size, weight, letter spacing, line height and a specimen crop up to 640 × 144 px. When available, retain up to six rendered family names from Chrome's glyph usage for the locked node. Keep declarations distinct from actual rendered fonts. Never store font files.
- Keep a PNG and manifest per live still, sample or recording in `design/.atelier/details/`. Publish the manifest last. Associate with the exact reference path, saved URL, theme and optional shortened subpage path. Store the optional `detail.sample` as a colour, palette or font measurement. List stills and samples in `reference.details`, keeping `reference.recordings` for motion. Both appear in Brief independently of screenshots and notes. Click to inspect, copy values, comment or react. Keep notes with their own detail IDs through Review and round handoff. Show detached notes on demand without pinning unrelated page pixels.
- During recording, allow hover, clicks, drags, scroll and eligible links. Show a separate floating Chrome timer with **Pause**, **Resume** and **Stop & save** from the start, including page loads. The tab also displays time and the Space shortcut. Space and closing the controls save even while paused. Show the limits before recording and warn during the last minute or final 12 MB. Save automatically at six active minutes or approximately 120 MB. Store the reason and show it on save and in Replay. The five-minute idle timeout applies only to the picker.
- Keep the selected crop separate from the recording bounds. Store the silent WebM, poster crop, sampled frames, visual measurements and recording metadata in `design/.atelier/details/`. Publish the manifest last. List recordings by saved path, URL and theme even without feedback. Replay shows timestamped pointer markers, tracked geometry, computed visual styles, animation timing and SVG changes when available. Keep artwork in context as the selection moves. The recording rectangle stays fixed on screen as its content changes. Start within the original 1440 × 6000 coordinate bounds. Subsequent scrolling may go further.
- Capture both browser colour preferences in separate fresh contexts, including sites that look identical. Keep the existing light PNG and JSON and store dark alongside them with a `.dark` suffix before the extension. Each side has independent facts and status. Use idle, pending, ok and failed states. Restore matching caches and backfill the absent theme of a previously captured page on startup. Retain failures until explicit retry and preserve successful sides. Coalesce repeated capture requests. If one fails, show the available side and indicate the failure. Direct image responses need only one download.
- Images and GIFs render as images, video loops muted with native playback controls, Markdown and text open as scriptless documents, and other files show cards. Folder groups and Finder `.webloc` and `.url` files remain supported. An explicit same-origin `POST /_atelier/api/capture` with a saved path queues missing or failed screenshots in fresh Chrome contexts. Save measured colours, font families, sizes and weights with the screenshot. Keep the original bytes for direct GIF, PNG, JPEG, WebP and AVIF responses up to 300 MB in the local capture cache. Show the original on the canvas. The UI accepts HTTPS. Legacy HTTP link files can be listed but capture refuses them.
- **Rounds** gives one to four workers distinct editable design directions, a shared focus and fresh paths. A round freezes its number, kind, creation time, brief, focus, reference paths and review choices. A pre-existing destination folder gets a `-new` suffix. The queue lives alongside the files. A coordinator instruction covers available jobs or each can be copied to a different provider. The user sends the instruction in T3.
- With picks, suggest a single combined draft. Multiple directions should preserve the picks and common content and test one unresolved difference. Keep the count and directions editable and allow explicit broad exploration. Preserve separate draft edits while checking sources or changing panels within this session.
- In either planner, show picks with matching explanations. Allow adding and removing existing notes as priorities independently of the focus text. At queue time, resolve `noteIds` against owner messages on the server. Reject unknown IDs. Freeze both priority notes and all matching explanations once per thread. Keep later replies in the discussion. Show the saved instructions in **Brief & sources**.
- **Review** distinguishes a temporary selection, a like/dislike verdict, a pick and a threaded note. Use a frame label for the whole item, or click inside a page for a precise element. Parent selects the enclosing element, including SVG groups. Pick across any number of pages. Dislike clears a pick, picking clears a dislike. References accept verdicts and threads. Show picks first with owner notes on the same path and selector or the same whole frame. Keep other reactions separate. Removing a pick preserves its Like. The review list jumps to each target and exposes resolved history.
- **System** keeps every edition available for comparison with the same selection, pin and critique tools. Shared pages remain reachable separately.
- **Flip drafts** opens one available draft at reading width and moves between alternatives at the same zoom and offset, including footer margins. Bring a shorter destination into view if needed. A single draft can be flipped against the previous mockup round. **Flip specimens** uses the current and preceding available system specimens. Keep the overview Compare action and website theme comparison independent.
- The infinite canvas arranges references, system pages and boards. Compare focuses one row, individual paths focus a page. Fit all with F, jump with 1/2/3, pan by scrolling or Space-drag, zoom around the pointer with pinch or command-scroll and double-click to read at frame width. Shift-click a label to copy its path. The sidebar can collapse.

### Optional Chrome extension

- Build the local Manifest V3 popup and worker from `extension/` into `dist/extension/`. Show the active host and a refreshable list of running projects by name and port. The owner chooses and connects each destination. No code, typed address, permanent page UI or hosted service.
- Reuse the exact saved HTTPS URL across calls, including references in explicit folders. **Save link** makes no visit. **Capture both themes** and **Record fresh visit** use the project’s existing isolated engines. Fresh visits use the selected theme, separate floating controls and the evidence rules below.
- For live tab details the owner labels the theme, initially the browser preference. Use temporary isolated-world selection for a visible element (including geometric SVG groups), dragged area, sRGB pixel, estimated CSS palette or computed text style with specimen. Remove the overlay before capturing. Escape, page changes or timeout cancel. Validate the same document, tab, scroll and viewport around the screenshot. Scale each raster axis to the CSS rectangle, bound the saved crop to 2400 px per side and send only the crop or swatch. Retain the initial viewport, DPR and page-space coordinates, separate from full website screenshot pins.
- **Record tab** explicitly starts one offscreen tabCapture session bound to the initial page, tab, theme and project instance. Show a badge and popup controls for pause, resume, mark, stop and discard. Keep the original VP8 WebM with optional chosen microphone audio (Opus, off by default), poster, sheet and trace. No tab sound. Exclude paused time. Auto-save at six minutes, about 120 MB, tab closure or reported navigation to another origin. Keep failed uploads in memory for retry, local download or discard.
- Use recording CSS coordinates from the starting tab (up to 8192 px on each axis). Keep up to 256 owner marks, 128 shortened page markers and, on opt-in, up to 8000 pointer observations, 16000 scroll offsets and 1000 bounded hover style samples. Tab evidence is approximate, especially during navigation, resize or zoom. No source archive or JS profiling in a personal tab. Replay starts muted, offers narration playback and jumps to marks. Keep existing moment, range, crop, note, priority and MCP workflows for all recordings.
- For Chrome tab clips only, fit the initial CSS viewport uniformly inside the decoded video and center it. Use this active rectangle for Replay, including pointer and target overlays, zoom and area selection, and for timed MCP frames and crops. Ignore letterbox and pillarbox padding. Preserve existing WebMs and CSS anchors. Keep independent axis scaling for other videos.

### Recording evidence

The following source and profiler rules apply to Atelier’s isolated Chrome sessions. Tab recordings use the lighter evidence above.

- **Record page load** starts one explicit first visit in the selected theme without a preview. Arm the viewport encoder on a blank document. Register the isolated observer before navigation and site scripts. Include navigation, document start, sampled frames, pointer events and visual changes on the same clock. **Record from start** in the picker uses the current same-origin page with optional re-selection. Opening the picker and automatic screenshots never start recording.
- A single silent clip can span documents and client-side routes. Pause suspends the encoder, recording clock, pointer, visual, source and JS sampling. The website continues running. Resume records the current tree and styles as a new baseline. A document opened while paused has no saved response body. Page changes during a pause collapse into the resume marker.
- Keep optional `Trace.pages` with active timestamps, document numbers, shortened paths and document, route or resume events. Omit query strings, hashes and opaque path segments. Retain up to 512 markers, 16,000 changes to `Trace.scroll` (current page origin of the recorded rectangle) and 8,000 pointer samples. Subtract the first frame timestamp for Replay. Page buttons seek just inside the next scene. Keep exact event times for evidence. Track IDs and source node IDs are distinct across documents. End old tracks on departure. Scope sampled JS by document. Reuse shared budgets across the recording and flag reduced coverage.
- During recording, sample visible main-document changes inside the recording bounds. Use mutation signals, active animations and rotating layout checks. Include pointer-transparent SVG groups even inside zero-sized wrappers. Keep sparse geometry, selected visual CSS properties, animation timing, transforms and limited SVG paths. Up to 96 regular tracks and eight reserved canvas tracks share about four million serialized characters. Fold older adjacent updates as needed and report reduced coverage. The preselected track has a separate budget of about ten million characters. Video aims for 30 fps. Sampling, painting and encoding can drift by several frames.
- Track visible main-document canvas elements that intersect the recording even when only their pixels change. Keep source node IDs, presentation styles, page bounds, backing dimensions and device pixel ratio. Allow only the exact engine declaration `three.js rN` with a positive revision of up to four digits. Ignore pointer transparency and ARIA hiding when checking visual geometry. A canvas can be occluded. Never open its rendering context or instrument page JavaScript. Engine declarations are page claims.
- For manual recordings only, request a Chrome CPU profile at a 4 ms interval. Arm it before navigation for a first visit. Align Chrome timestamps with the first recorded frame. Examine up to 50,000 nodes and 100,000 samples. In each 250 ms Replay window retain up to six frequent named HTTPS script functions with sample counts, one-based line and column and the nearest named caller up to twelve levels up. Allow only short identifier names. Discard raw profiles, URLs, paths, function bodies and arguments. Only the summaries accompany the local visual trace. Replay and agent views summarize overlapping windows for the time or range. Samples include unrelated page work and cannot establish pixel causality. Profiling is optional and can miss short, anonymous, worker, GPU and minified work.
- Map the entire device raster to the CSS recording bounds for viewport and area clips, stills, poster crops and agent frames. Retain the document origin for off-center selections and scrolled pages. Preserve old files and warn about possible cropping and offset overlays in earlier recordings.
- In **Replay**, pause, scrub and pick by geometry or list. Show hover and locked outlines and names. Prefer meaningful SVG groups over their smaller paths. Zoom to 32× at the pointer or focus a target, pan by dragging and reset with Fit. Transform video and overlay coordinates together and keep labels and controls at reading size. Allow jumping to a vanished target, clearing the selection and commenting without any tracking data. **Mark start** and **Mark end** define a range. Store optional `detail.moment` with integer `startMs`, optional later `endMs`, and optional `targetId` and name. Replay starts at the first encoded frame. Keep moments independent by recording, theme, times and target. Review reopens at the start with the target highlighted when visible. Preserve legacy traces and whole-clip notes.
- **Mark area** pauses Replay for a single drag. Store an optional fixed `region` in CSS pixels relative to the original recording bounds on the moment, independent of the tracked target. Bound it to the recorded viewport or area, including its page offset. Project it through zoom and pan. Restore it from Review and distinguish notes by region. For Replay measurements and timed agent evidence, add the current page origin and subtract the original recording origin. A trace without scroll data has zero displacement. This also works without tracking data. **Clear area** keeps the target and time. Convert the crop independently on each axis to encoded video pixels for agent frames.
- Save passive source history as private JSON in `design/.atelier/source/<detail-id>.json` with mode 0600. The whole main document is in scope even for area recordings. Reuse main responses, parse offline and store normalized redacted HTML up to two million total input characters and 128 responses. Keep the first visit in `html`, later responses in `documents` and the document number on styles and events. Already-open pages start with the current tree. Keep stable node IDs across inserts, moves, removals, text and attribute changes. Preserve earlier records for removed subtrees. Omit unchanged attribute writes and redundant prior SVG path values. At 80,000 events or ten million serialized characters, thin intermediate geometry changes before dropping later history. Preserve structural events and flag reduced coverage. Subtract `replayZeroMs` from event times to compare with Replay.
- Collect author styles from Chrome, including external stylesheets when available, with up to 256 reads and four million characters. Sample accessible CSSOM changes every 200 ms within a 2,048-rule budget. Mark incomplete collection on known limits or errors. Observer timestamps describe batches. Animation measurements cover a visual subset of computed properties. Changes between samples, shadow trees, frames, cross-origin rules, canvas internals and script state can be absent.

### Frames and comments

Use `<meta name="atelier:size" content="1440x900">` or another viewport, a title and unique `data-name` attributes. Measure at viewport height, grow to fit, flag viewport-height loops. Load saves through hidden buffers and wait for fonts. Forward gestures, shortcuts and drops from each same-origin sandbox. Prevent navigation and input in the artwork.

C or Enter starts a note. Enter posts, Shift+Enter adds a line, Esc closes. Pins open beside the target. Pan enough to keep the card visible. R toggles resolved pins. Retain the original path, selector, box and up to 4 KB of outer HTML for element anchors. Build the selector from a unique data-name or id and nth-of-type steps. On reload, rebind live selections and reposition pins. Keep snapshots intact and flag missing targets. Whole-item anchors store a path and optional point.

## 4. Local architecture

A foreground loopback server per project publishes the project model over SSE. A second invocation prints the healthy server URL. Ctrl+C removes its mode-0600 server file and closes Chrome. The stdio bridge discovers the project from cwd or an explicit absolute project path, authenticates the server and forwards each tool call. It never starts a server.

Effect services own scanning, style compilation, screenshots, captures, threads, studio state and logging. Reconcile recursive file events by content hash after debounce. Serialize project publication with rescans. Only the server changes studio state through the same-origin `POST /_atelier/api/studio` or the authenticated work tool. Re-read and validate under a semaphore before atomic replacement. Refuse invalid data and unexpected job destinations. Old projects start with empty state.

The private session log records HTTP, canvas, watcher, CSS, capture, studio, selection, comment, bridge and tool events. Keep full tool responses, caller metadata, screenshots and saved design snapshots. Studio history is project data and never reconstructed from logs.

## 5. MCP tools

Use the shared Effect schemas in `src/shared/contract.ts` and `src/mcp/protocol.ts`. All tools accept optional `project`. The bridge uses text and PNG content. Call `guide` explicitly even on clients that receive startup instructions.

| Tool | Contract |
|---|---|
| guide | Start guide or topic `design-system` |
| overview | Current brief, choices, rounds and assignments, reference facts, board and system paths, open counts and CSS errors |
| work | `action`, `round`, unique `agent` label and `job`. Claim a specified or next free assignment. Return exact outputs and direction, then the frozen brief, focus, picks with owner reasons and priority notes before general history and all open and resolved threads. Include matching view arguments for selectors, theme, clip, time, target and area. Finish requires the job ID, matching label and non-empty, contained local output files. |
| view | `path`, optional `selector` and `full`. For website references, optional `theme` selects `light` (default) or `dark` with its measured facts. PNG of a frame, reference, rendered rules or crop. Full page capped at 1440 × 6000. GIFs and imported videos appear as up to four evenly sampled frames, read across each row. An uncaptured theme returns a text summary of available evidence. A website `detail` ID selects a saved crop, swatch, palette or specimen with structured style measurements even without a page screenshot. Add `motion: true` for a sheet of up to twelve frames and tracking samples. With a detail ID, pass `startMs` for one frame or add `endMs` for four frames. Optional `targetId` prioritizes measurements of that element alongside other tracked changes. With `startMs`, optional `region` (`x`, `y`, `width`, `height`) crops each frame and prioritizes intersecting canvases. |
| comments | Current selection with crop when possible, plus threads filtered by optional path and status (open by default, resolved or all). Website notes identify the theme, detail, coordinates, recording, optional time range and target with a matching view request. Return the selection crop when available. |
| reply | Agent label (reserve `owner` for the canvas), thread ID or number, text and optional resolve flag |

Claims are cooperative. One label can take one job per round. Two clients cannot both claim a job. The owner can release an unfinished assignment from the canvas after stopping the worker. A finished job records agent confirmation and file presence. The designer judges quality.

## 6. Styling and systems

Round mockups own their embedded CSS. Standalone system pages link their sibling theme and reload when that file changes. The shared Tailwind v4 and Basecoat compiler and live injected link remain for unassigned boards and top-level system pages. Resolve dependencies from Atelier itself. Preserve the last good stylesheet on build error. New starters use local fonts.

Queue a system only with at least one picked frame or element. Allocate one job for all four edition files. The [system guide](../src/templates/guide/design-system.md) specifies semantic tokens, type, spacing, layout, component variants, states, accessibility, usage, sources and specimen. Start DESIGN.md with **How the picks shaped this system**. For each frozen pick name its source, kept/adapted/omitted decision, reason and destination where applicable. Compare sources and results with `view`. Link to these rules from System. A revision gets the earlier files and their feedback and writes a new complete edition, reusing the same realistic composed example. These are worker instructions. Completion checks file presence and safety, leaving the design judgment to the owner.

## 7. Acceptance

Follow [the workflow in the README](../README.md) and [the validation plan](PLAN.md). Test fixture clients stand in for providers. The design tools do not claim model generation or provider availability.

## 8. Security (single Mac, but browsers can reach localhost)
- **Network:**
  - Bind to `127.0.0.1` only.
  - Reject requests whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>`.
  - Canvas changes (studio, drop upload, comments, selection, capture, inspect, extension approval and revocation) need `Origin` to equal the server's origin.
  - The tool API and health check need the bearer token from `server.json`.
- **Chrome extension** uses activeTab, scripting, session storage, tabCapture, offscreen and loopback-only host permission. No background site injection. Discovery uses only Atelier’s rendezvous at `127.0.0.1:4718` and registered project instances on ports 4719–4918. A running process holds the directory and others register over open connections. Reject browser registrations. Only the exact extension Origin can list port/run IDs and resolve project names. Never enable cross-origin reads for ordinary sites.
  - Approval and revocation require the canvas Origin. Protect the canvas against framing. Pending approvals expire after two minutes and are single-use. The dedicated collection endpoint checks Host, exact extension Origin, a per-run random ID and a separate session grant after approval. Recheck before and after bounded uploads. No bridge token, filesystem path, executable source, arbitrary command or broad CORS. Restart invalidates old approvals, including on port reuse.
  - Accept only strict metadata for public HTTPS pages, reject credential URLs and common token parameters, and check media sizes, signatures and dimensions. Allocate filenames on the server and use normal contained atomic writes. Avoid keystrokes, form values and raw markup. Screen pixels, exact saved URLs and optional narration can still be sensitive.
- **Design content:**
  - Serve local WebM and MP4 files with `Accept-Ranges: bytes`. Stream a single requested byte interval with HTTP 206 and its inclusive content range. Return HTTP 416 and the file size for an invalid or unsatisfiable byte interval. Apply the same path and security checks as for full files. Agent frame requests wait for the requested seek to finish and report a failure if the decoder cannot reach it.
  - Every `/d/*` response gets the script-blocking CSP and `nosniff`. Frames and markdown pages render in `sandbox="allow-same-origin"` iframes without `allow-scripts`.
  - Verified in Chrome 158 on the Mac by both reviewers: no script runs, the parent can read the DOM and receives real pointer, click, wheel and key events through capture listeners, and `preventDefault` stops navigation.
  - Markdown is converted with raw HTML disabled.
- **Files:** `/d/*` serves only files inside `design/` after realpath containment, and exclude `.atelier/server.json` and the private `.atelier/source/` tree, including aliases.
- **Link capture** resolves a saved website path on the server and accepts only public HTTPS addresses without credentials. Use the headless browser with a fresh profile.
- **Live inspection** accepts a reference path, theme and optional rectangle. Resolve the saved HTTPS URL on the server. Use an isolated browser and script world with no host binding or project credentials. Allow one same-origin HTTPS navigation for an intentional link in Browse or while recording. A Chrome Critical-CH restart must match the approved main frame, GET, exact request URL and network ID. Validate each response and commit the document once. Explain blocked initial loads without echoing URL data. Snapshot outgoing evidence before releasing that navigation. Keep same-document routes in the current document. Block other origins as destinations, redirects on document navigation, popups, downloads, form input and submissions, WebSockets and non-read requests. Restrict resource requests to public HTTPS sites and check DNS addresses. A different origin requires its own saved reference. Keep recording controls in a separate offline context. Encode in a separate clean page. Keep source history inert and separate from the public visual trace. Exclude script bodies, inline handlers, form contents, data attribute values, cookies, headers, credentials and keystrokes. Use a visual attribute allowlist and redact URL payloads. Treat remaining text and CSS as potentially sensitive and untrusted. Never include the archive contents in the project model, automatic logs or tool responses. Expose its local path and node IDs.

## 9. Stack
| Part | Choice |
|---|---|
| Runtime | Node ≥ 24 (the Mac has 26), TypeScript strict, pnpm |
| Core | **Effect v4** (`effect` 4.2.1 at handoff). The server, watcher, studio, styles, capture and comments are Effect services with Layers. `Schema` covers `rounds.json`, `comments.json`, `server.json`, tool params and API bodies |
| HTTP + SSE | `effect/http` (layer-based `HttpRouter`; `HttpServerResponse.stream` + `Sse.encode`) on `@effect/platform-node` |
| MCP | `effect/ai` `McpServer.layerStdio` in the bridge, forwarding with the `effect/http` HttpClient |
| CLI | `effect/cli`: `atelier` (start or print the URL) and `atelier mcp`. Nothing else |
| CSS | `tailwindcss` 4 + `@tailwindcss/node` + `@tailwindcss/oxide`, `basecoat-css` |
| Screenshots | `playwright-core` driving the installed Google Chrome (`channel: "chrome"`), one persistent headless browser and a temporary window for explicit live inspection |
| Canvas app | Vite + React 19 + `@effect/atom-react` (owner preference, V-16). The camera, gestures and frame event forwarding are plain TS outside React state |
| Markdown | `marked` with raw HTML disabled |
| Tests | Vitest + `@effect/vitest`. `pnpm test` builds the canvas and runs a fixture **outside** the Atelier repo, including a Chrome review across a live save |

Things deliberately not used: parse5 patching, idiomorph, effect/rpc WebSockets, postcss, a database, tldraw or xyflow.

**Effect 4.2.1 traps,** verified by the reviewers:
- **MCP stdio setup:** use the stateful `protocols` list `[v2025_11_25, v2025_06_18, v2025_03_26, v2024_11_05]` plus `onStdinEnd: "interrupt"`.
- **Image results:** use a **`content` mapper returning `[text, image]`** (image data as `Uint8Array`). The `toModelOutput` route would also put the PNG's base64 into `structuredContent`.
- **Tools with no params** use `Tool.EmptyParams`.
- **Errors:** only the error's `message` reaches the model. A declared failure arrives as one text block with `isError`.
- **Logging:** Effect's default logger writes to **stdout**. In the bridge, replace it with a stderr logger, because stdout carries MCP protocol only.
- **`FileSystem.watch`:**
  - It needs `{ recursive: true }`, or nested files report nothing.
  - Paths come back relative to the watched folder.
  - An in-place save can show as `Create`, and events can reorder.
  - So debounce (100 ms) and reconcile by content hash.

## 10. Layout of the Atelier repo
```
src/
  cli.ts                 effect/cli entry: `atelier`, `atelier mcp`
  server/                Http, Watcher, ProjectModel, Styles, Capture, Comments, Api
  mcp/                   bridge + tool definitions (shared Schemas)
  project/               design/ discovery, init, path rules, the project model (shared by server and bridge)
  shared/                the server ↔ canvas contract (Schemas)
  canvas/                Vite app: camera, zones, frame view + event forwarding, selection, comments, drop
  templates/             starter design/ files, guide markdown
extension/               optional Chrome popup, worker, picker and offscreen recorder
test/fixtures/           sample design/ folders (copied to a temp dir for tests)
docs/                    SPEC, PLAN, DECISIONS, spikes/, images/
```
