# Atelier

A local design workspace for exploring alternatives with AI agents. Collect references, compare mockups side by side, and pick a layout from one version and a detail from another. Give those choices to one agent to build a design system. You can keep commenting and revising it on the same canvas.

![Opus and Astra mockups of a fictional engineer’s homepage. The wordmark on the left and contact button on the right are picked.](docs/images/rounds/portfolio.png)

**One brief, two agents.** Opus explored a type-led portfolio. Astra drew a transit map. On the canvas, we picked the serif wordmark on the left and the “Work with me” button on the right. Opus then used both picks and their notes to build a single design system.

[See the combined homepage](docs/images/rounds/portfolio-system.png) · [Inspect the button states](docs/images/rounds/portfolio-components.png)

Atelier runs locally. Your AI tools run the agents. Send one instruction to a coordinator in T3 Code, or copy a job to each provider yourself. The agents share a project folder and can see each other’s work, including feedback on earlier versions.

## Start locally

Use Node.js 24+, pnpm 12 and Google Chrome. From the Atelier checkout, build once and start in a disposable project.

```sh
pnpm install --frozen-lockfile
pnpm build
ATELIER="$PWD/dist/cli.js"
echo "$ATELIER"
cd "$(mktemp -d)" || exit
pwd
"$ATELIER"
```

Open the printed loopback address in a browser or T3 Code panel. Keep that terminal running. For real work, run the same CLI in your project folder. Existing projects keep their boards, shared theme, assets and threads.

In T3 Code, add a stdio MCP server named **atelier** under **Settings → Tools**. Use the absolute CLI path printed by `echo` as the command and `mcp` as its only argument. Keep the checkout in place for templates. Restart the MCP connection after upgrading so the client sees the new `work` tool. All agents need file access to the **same project checkout**.

## Go from a brief to a system

1. **Brief** — describe the project, audience and constraints. Save the brief or queue it with your first round. Upload or drop files, paste an image or GIF, or paste a domain or HTTPS URL outside a text field. You can also enter a URL and press **Enter** or **Add**. Saving the link makes no visit. Choose what to collect from its card. GIFs play on the canvas. Imported videos have pause and seek controls. Agents see up to four frames together for either format. Add a screenshot if a site blocks Chrome. Click a reference to leave feedback. Your latest note appears under the matching thumbnail. Expand earlier notes or click a caption to jump to its pin or recorded moment.
2. **Plan first round** — choose one to four directions, edit the suggestions, and click **Queue round**. Atelier assigns distinct destinations. Click **Copy coordinator instruction** and paste it into T3 in the project folder. Alternatively, use **Copy job** for individual threads to choose a specific provider for each direction. You can run them in parallel.
3. **Rounds** — watch saves arrive. **Compare** shows the overview. Under **Flip drafts**, choose a draft, zoom and scroll to a detail, then choose another to see the same part at the same scale. **Queued** means available. **Claimed** means an MCP worker reserved the job. **Finished** means it reported completion and the files exist. Atelier runs no model or shell command itself. If a worker stops, stop its thread first, then **Release claim** and copy the job again. Existing files stay in place.
4. **Review** — click an element, or click a frame label to select everything. If you clicked a letter or an icon, **↑ Parent** steps out to the enclosing element. **Like** and **Dislike** give direction. **Pick** tells the next agent what to combine. Use **Comment** for a precise note. Review shows your picks first, with your notes on that exact frame or element. Click a pick or note to jump back. Resolved threads stay available to agents.
5. **Next round** — with picks, start with one combined draft. To compare treatments, choose more agents and describe the difference to test. For a wider search, select **Explore broadly around the picks**. Expand **Use a note in this round** and choose **Use** to prioritize an existing note. Remove it with ×. Queueing saves the wording and source alongside your picks. Workers also receive the full discussion. Find the saved instructions under **Brief & sources**.
6. **Create system** — after picking at least one frame or element, queue the system and paste its single instruction into T3. The worker produces semantic tokens, type, spacing, reusable components and states, a specimen and written usage and source notes. Open **How picks shaped this system** to see how the worker used each pick. Annotate the resulting pages, then **Revise system** for another edition. Use **Flip specimens** to compare it with the previous edition.

### Collect from Chrome

The optional Chrome extension sends references to a running Atelier on this Mac. It uses no account, hosted service or AI key.

1. Build with `pnpm build`. In Chrome 120 or newer, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select **`dist/extension`** inside this checkout. Pin Atelier in Chrome. After upgrading, rebuild, reload the extension and restart the project servers.
2. Run `atelier` in each project you want to use. Click the extension and select the destination by project name. The number distinguishes projects with the same name. **Refresh** updates the list.
3. Click **Connect**. In the project that opens, check its name and click **Allow Chrome** within two minutes. Return to the website and reopen the extension. Each running project needs its own approval. Switch between connected projects in the dropdown.
4. To remove access, choose **Disconnect** in the popup or **Brief → Chrome extension → Revoke Chrome access** in Atelier. Reconnect after restarting Atelier or Chrome, or reloading the extension.

Use a public HTTPS page in a normal tab. **Save link** saves the exact URL, including its query and fragment, without visiting it again. It reuses a matching page card. **Capture both themes** asks Atelier for its usual isolated screenshots. The popup estimates Light or Dark from visible background and text colours. **Check theme** means the estimate was uncertain and Chrome’s preference was used. You can override it. This labels a tab pick or recording without changing the site. To correct an earlier label, select the saved tab item in Brief and change its Light/Dark dropdown. Existing notes and choices follow it.

- **Element** saves the visible part of a clicked element or SVG group. **Area** saves a rectangle you drag. **Colour** samples an actual pixel, **Palette** estimates colours from CSS, and **Font** saves a text specimen and its computed CSS stack. Use **Inspect live** for rendered font detection. Press Esc to cancel. Keep the tab active and reset pinch zoom for precise picks.
- **Set up mic** lets you choose the default microphone or another input. On first use, allow access in Chrome and macOS. Chrome briefly opens the device for permission and Atelier releases it immediately. **Use this microphone** enables narration. **Include pointer, scroll & motion styles** adds optional motion evidence. Both settings start off and remember your choices, including turning them off, until Chrome restarts or you reload the extension. Uncheck either before starting to opt out. If a device becomes unavailable, set it up again or record with the mic off.
- **Record tab** starts one recording. Tab sound is excluded. Reopen the popup for **Pause**, **Resume**, **Mark moment**, **Stop & save** or **Discard**. Red **REC** means Atelier is recording this tab. Purple **REC↗** means it is still recording a different tab, including any enabled mic. The popup identifies the recorded site and project.
- **Continue here** appears when you open Atelier on another HTTPS tab. Click once to save the previous part and start the next in the same project with the same mic and pointer choices. Wait for **Recording** and the new timer before demonstrating the effect. Each part has its own clock. Replay links the parts and marks when you switched away or returned. **Stop & save** from either tab ends the session and confirms the number of parts saved. If saving fails, recover the original first. Retry saves only that part.
- **Record fresh visit** uses the chosen theme in a separate, clean Chrome window with Atelier’s floating controls. Choose **Stop & save** there or press **Space**. Use this for first paint, local source history and deeper element tracking.

Find the results under the page in **Brief**. Choose **Replay** to hear recorded narration. Use **Sound on** or **Sound off** next to Play to toggle audio for all clips in this Atelier tab. The choice survives a reload. Opening a mark or timed note pauses at that moment. Press **Play** to listen. The original WebM stays in `design/.atelier/details/`. Agents can retrieve frames, measurements, marks and comments via MCP. Audio remains in the video.

**Turn narration into notes.** Open a narrated clip in Replay and choose **Copy T3 listening request**. Paste it into a T3 session with local audio support and the Atelier MCP tools. Reconnect MCP after upgrading to see `propose`. Atelier copies instructions only. It never submits audio or starts transcription. The agent should listen locally, check the video and send draft notes. Select a proposal in Replay to jump to its time and area. Edit the text, scrub or adjust the range and area, then **Approve note** or **Dismiss**. Approval creates an attributed owner note available in Review, rounds and MCP. Pending suggestions stay separate.

**Privacy and recovery.** Hide sensitive information before collecting. Pixels and narration can contain private information, even though the extension never logs keystrokes or reads form values. Check the URL for secrets. Chrome internal pages, restricted sites and incognito tabs are unsupported. Picks work in the main document. Tab recording follows same-origin browsing and saves when Chrome reports leaving the origin or closing the tab, or at six minutes or about 120 MB. The boundary can include a transition frame. A recording keeps its original destination. If saving fails, retry while the original project is available or download the WebM before closing Chrome or reloading the extension. Unsaved recordings are held in memory.

### Save a link and choose what to collect

Add, paste or drop a domain such as `example.com/work?sort=new#intro` or a full HTTPS address. Atelier adds `https://` when needed. New cards use Light for live visits. The **Light** and **Dark** buttons appear once a screenshot exists. You can inspect or record before taking any screenshots.

- **Capture** saves both page screenshots with measured CSS colours and type. For a direct image link it keeps the original file, including GIF animation. You can still paste or drop image files directly.
- **Inspect live** opens the site in Chrome. For a hover effect, choose **Area**, drag over the effect, click **Record area**, then hover and press **Space** to save. You can also save a still, colour or text style.
- **Record page load** records a fresh visit from before the first paint. Use it for an intro you might otherwise miss.

### Collect a colour, palette or text style

In **Inspect live**, browse to the part of the site you want. Choose one of these actions to save a sample and return to Atelier.

- **Colour** picks a rendered pixel when you click. This works over an image, gradient or canvas.
- **Palette** saves the page background and up to eight prominent CSS text and background colours. For colours inside artwork use **Colour**.
- **Select** locks an element. Choose **Text colour** for its CSS text colour or **Save font** for a small specimen, CSS family stack, size, weight, tracking, line height and text colour. **Rendered** lists the families Chrome saw drawing glyphs when available. The first font in the CSS list may be missing. Atelier saves no font files.

Find the sample under the page in **Brief**. Click it to see its source and values. Copy a hex value, a palette or the CSS. Press **C** to leave a note and use it in a round. Stills, samples, recordings and notes stay available if you skip Capture, a capture fails or you add screenshots later.

### Annotate website references

In **Brief**, pages from the same hostname appear together as **Home**, **/about** or their article path. Folders you create under `design/references/` stay together. **Loose** holds other unfiled references, including direct image links.

Click a page in Brief to fit its width. Click a canvas image or its label to highlight its entry without moving the canvas. Use **Light** or **Dark** in Brief or above the page to switch without losing your place. Once both screenshots are ready, **Compare** fits them side by side. Choose either theme to return to a single page.

Pinch or ⌘-scroll over a detail to zoom up to 64×. Scroll or Space-drag to pan. Click for a point or drag a box for an exact crop, then press **C** to annotate. Each side has its own notes, likes and dislikes. **Review** takes you back to that theme and spot. Existing notes and choices belong to Light.

On startup Atelier reuses saved captures and fills in a missing theme on a previously captured website. Uncaptured links stay idle. To retry a failed theme, select it and click **Capture**. Chrome requests each colour scheme separately. Sites that ignore the preference can look identical. If one fails, the other stays available. For sites that defer offscreen sections with CSS, Capture scrolls through the page once to load graphics and returns to the starting position. Some late-loading images may still be missing. Chrome captures up to 1,440 × 6,000 px, so upload a full-page screenshot yourself if the footer falls beyond that limit.

### Record a page load

For an intro that disappears quickly, click **Record page load** on the card or above a saved screenshot. Atelier starts recording a blank viewport, then opens the saved URL in a fresh Chrome window. If Chrome retries to send the site your colour preference, the recording still shows one page visit. Let the intro play. The floating Chrome controls work from the first visit. Choose **Stop & save** or press **Space** in Chrome.

Isolated Chrome recordings include local HTML, CSS, sampled JavaScript activity and DOM history for each main document, even when filming a small area. Only record public pages. Page text, including hidden text, can be sensitive. Opening **Inspect live**, sampling a style and clicking **Capture** do not start recording history.

### Inspect a live detail

1. On the card or above a screenshot, choose **Inspect live**. You can also draw a box first and choose **Inspect / record**. A separate Chrome window opens with the selected colour preference. Wait for delayed content if needed. No recording starts on open or selection.
2. **Browse** starts active. Scroll and follow same-origin links. Choose **Select** and click to lock an element, then **Parent** to widen the target or **Reselect** to try again. Choose **Area** to draw a rectangle. **Use still** returns the selected pixels. A subpage detail shows its shortened path and stays under the original reference.
3. Choose **Record area** for a fixed rectangle on screen or **Record view** for the visible page. Both keep filming as you scroll and follow links. **Record from start** opens the current page from the top in a fresh session. You can record without picking first.
4. Trigger the effect yourself. The picker disappears. The floating timer and controls stay outside the film. **Pause** lets you explore, then **Resume** continues the same clip without the wait. The site keeps running during a pause. Anything still present when you resume can be captured. Choose **Stop & save** or press **Space**, even while paused. Closing just the controls also saves. Keep the website open until saving finishes. Recordings are silent. Atelier warns near the limit and automatically saves at **six active minutes or about 120 MB**, whichever comes first.
5. Find the recording under the page in **Brief**, even before you leave feedback. Closing Replay and pressing **C** adds a whole-clip note when the recording itself is selected.

### Annotate a moment

Open **Replay**. Pause or scrub to the moment you want. Click a page or resume marker to jump there. The current path and page coordinates update as you scrub. Hover to see an outline and name. Click to lock the selection, or choose from the list. **Focus target** enlarges a tiny selection. Scroll or pinch over the video to zoom around the pointer up to 32×. Drag to pan, use **+** and **−** for steps, and choose **Fit** to see the whole recording. You can jump back to an element that has disappeared. **Clear target** removes the element selection.

For a detail inside a canvas or an older clip, choose **Mark area** and drag over the paused image. The amber rectangle stays fixed while the scene moves. You can combine it with a tracked element. **Clear area** removes just the rectangle. Agents receive the cropped frames.

Choose a canvas to see its size on the page, backing size and presentation styles. Expand **Sampled page JavaScript** for the current time or marked range. Chrome samples named functions across the page, including unrelated work. A caller and function name can help explain an animation, but cannot prove which code drew a pixel. Atelier keeps local summaries without script bodies, paths or arguments.

Type a comment and choose **Save note**. For a sequence, choose **Mark start**, scrub forward, then **Mark end** before saving. Choose **Clear range** to return to a single time. **Review** reopens the recording paused at the saved start, with its theme, target and fixed area. Agents can request matching frames and measurements.

New recordings use CSS pixels on Retina and standard displays. Older Retina recordings may have lost the right and bottom of the image. Replay warns about possible misalignment. Record the page again to capture missing pixels.

**Private HTML and CSS history** in Replay shows the local file path. Open that JSON as text. Use the source node ID to follow an element through insertions, changes and removal. Keep both `design/.atelier/details/` and `design/.atelier/source/` with your project. The source archive is excluded from HTTP and automatic tool responses. Scripts, form contents and many attribute values are omitted. Redaction cannot guarantee removal of all personal information.

Inspection allows ordinary links on the same HTTPS origin. Save other sites as separate references. Redirects, new tabs, downloads, form entry and submissions are blocked. Some sites need these features to work. Start a view or area within the first 6,000 page pixels. You can scroll further during recording. Frames and measurements are sampled. Very short effects, crowded pages, cross-origin content, shadow trees and canvas drawings may lack individual measurements. The [capture limits](docs/SPEC.md#recording-evidence) describe what is retained.

### Follow a design through four rounds

[Brief](docs/images/rounds/brief.png) → [Two directions](docs/images/rounds/compare.png) → [Mixed picks](docs/images/rounds/review.png) → [Combined design](docs/images/rounds/combined.png) → [System](docs/images/rounds/system.png) → [Revised accent](docs/images/rounds/revision.png)

![Fieldwork specimen and component states shown side by side](docs/images/rounds/system.png)

Fieldwork is a walking journal used in the automated test. It uses fixed artwork so we can verify that later edits leave previous rounds intact. The portfolio screenshots above come from a separate trial with live agents using a local stdio MCP client.

## Inspect and hand off

| Input | Action |
|---|---|
| Scroll or Space + drag | Pan |
| Pinch or ⌘ + scroll | Zoom at the pointer |
| Double-click a frame | Read at frame width |
| F or All | Fit the whole project |
| 1 / 2 / 3 | References / system / boards |
| Click a frame label / Shift-click it | Select the frame / copy its path |
| C or Enter with a selection | Start a thread |
| Enter / Shift + Enter / Esc | Send / new line / close |
| R | Toggle resolved pins |

Mockups are scriptless HTML and CSS with optional inline SVG. Give the implementer the selected board files and one complete `design/system/round-…/` directory. Each edition contains `theme.css`, `DESIGN.md`, `specimen.html` and `components.html`. Existing unassigned boards still use the shared Tailwind v4 and Basecoat build. Test real interaction in the implementation.

## Storage and privacy

Everything lives in `design/`. Back up the entire folder, including `rounds.json`, `comments.json`, references and assets. Each round uses fresh files. Manually editing or deleting old files or shared assets changes what can be reviewed. Use version control for recovery.

Atelier listens on loopback, checks Host and Origin, and authenticates the bridge. The git-ignored `.atelier/` directory contains runtime credentials, captures and detailed session logs including tool results, snapshots and PNGs. Keep it private. Connected agents can receive project material. HTTPS capture visits the site in a fresh Chrome context. Remote resources in your files can also make network requests. New starters use local fonts. Stop the server with Ctrl+C.

## Development

Run `pnpm typecheck`, `pnpm lint`, `pnpm build` and `pnpm test`. The suite runs real Chrome and stdio bridges in temporary projects. To reproduce the Fieldwork screenshots, run `ATELIER_MEDIA="$(mktemp -d)"` and then `ATELIER_MEDIA="$ATELIER_MEDIA" pnpm test`. The output is in `$ATELIER_MEDIA`.

[Spec](docs/SPEC.md) · [Decisions](docs/DECISIONS.md) · [Validation](docs/PLAN.md) · [Contributing](AGENTS.md) · [MIT](LICENSE)
