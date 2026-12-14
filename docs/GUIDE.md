# Using Atelier

[Quick start](../README.md#quick-start) · [Design rounds](#design-rounds) · [References](#references) · [Chrome extension](#collect-from-chrome) · [Replay](#annotate-a-moment) · [Voice notes](#turn-narration-into-notes) · [Shortcuts](#canvas-shortcuts) · [Troubleshooting](#troubleshooting)

## Design rounds

### Write the brief

Describe who the work is for, what they should be able to do and any constraints. Give the agents the same content to work with so you can compare their design choices. Save the brief explicitly or queue it with the first round.

The browser keeps unfinished briefs, mockup plans and system plans separately for the project on this address. Save or queue them before switching browsers or ports. If the running server changes, reload the board and check the project name before editing.

### Queue and dispatch

1. Choose **Plan first round** and edit one to four directions. For example, try an editorial walking journal and a pocket trail guide using the same route.
2. Under **Priority references**, choose collections or liked references. **Queue round** saves the matching paths with the brief and gives each assignment its own destination.
3. Choose **Copy coordinator instruction** and paste it into T3 Code in the project folder. To assign specific providers yourself, use **Copy job** in separate threads. You can run them in parallel.

Queueing prepares the assignments. Your coding agents write the files. Watch saves arrive in **Rounds**.

| Status | Meaning |
| --- | --- |
| Queued | An agent can claim the job. |
| Claimed | An agent reserved the job through MCP. Check the claim time and last file save for progress. |
| Finished | The agent reported completion and the expected files exist. Review the result on the canvas. |

### Compare and pick

**Compare** fits the drafts together. Under **Flip drafts**, choose a draft, zoom and scroll to a detail, then choose another to see the same part at the same scale.

Click an element or click a frame label to select the whole frame. **↑ Parent** steps out to the enclosing element. **Like** and **Dislike** give direction. **Pick** tells the next agent what to combine. Use **Comment** to explain why.

![Fieldwork in Review, with the picked masthead and route button listed beside both designs.](images/rounds/review.png)

**Review** shows picks first, with notes on the exact frame or element. Click a pick or note to return to it. A warning means Atelier could no longer match the saved selection confidently. Check the original note and pick the correct element again.

### Refine the direction

With picks, **Next round** starts with one combined draft. To compare treatments, choose more agents and describe the difference to test. For a wider search, select **Explore broadly around the picks**.

Expand **Use a note in this round** and choose **Use** to prioritize an existing note. Remove it with ×. Uncheck explanations that no longer apply. Queueing saves the wording and source alongside your picks. Find the saved instructions under **Brief & sources**. Agents get a discussion index and can open full threads, including resolved ones.

### Compare motion

To explore an interaction, select **Motion** when planning a round. Ask for the same interaction with one difference, such as a gentler landing. Add a timed note with **Use a note in this round**. Start with two alternatives. In Compare, play, slow down, scrub or loop the variants on one clock. Agents can also check an HTML frame with `view` at a specific `atMs` or separately with `reduced:true`. Check **Reduced motion**, pick the treatment you like and ask the system worker to preserve the timing and easing. Agents build these previews with CSS keyframes. The new starter includes examples. Existing system files stay intact.

### Create and hand off a system

After picking at least one frame or element, choose **Create system**. Send its single instruction to an agent. The result includes semantic tokens, type, spacing, reusable components and their states, a specimen and written usage guidance.

Open **How picks shaped this system** to see how the agent used each pick. Annotate the resulting pages, then **Revise system** for another edition. Use **Flip specimens** to compare editions.

Mockups are scriptless HTML and CSS with optional inline SVG. Open the finished edition in **System** and choose **Copy implementation handoff**. Paste it into the implementation agent’s thread. It identifies the original picks, your reasons and the exact edition files. Older shared files remain under **Shared starter files**. Each edition contains `theme.css`, `DESIGN.md`, `specimen.html` and `components.html`. Existing unassigned boards still use the shared Tailwind v4 and Basecoat build. Test real interaction in the implementation.

### Follow a design through four rounds

[Brief](images/rounds/brief.png) → [Two directions](images/rounds/compare.png) → [Mixed picks](images/rounds/review.png) → [Combined design](images/rounds/combined.png) → [System](images/rounds/system.png) → [Revised accent](images/rounds/revision.png)

![Fieldwork specimen and component states shown side by side](images/rounds/system.png)

Fieldwork uses original artwork from the [workflow test](../test/artwork.ts). To regenerate the six screenshots, set `ATELIER_MEDIA="$(mktemp -d)"` and run `ATELIER_MEDIA="$ATELIER_MEDIA" pnpm test test/rounds.test.ts` from the Atelier checkout. The output is in `$ATELIER_MEDIA`.

### Portfolio example

![Opus and Astra mockups of a fictional engineer’s homepage. The wordmark on the left and contact button on the right are picked.](images/rounds/portfolio.png)

**One brief, two agents.** Opus explored a type-led portfolio. Astra drew a transit map. On the canvas, we picked the serif wordmark on the left and the “Work with me” button on the right. Opus then used both picks and their notes to build a single design system.

[See the combined homepage](images/rounds/portfolio-system.png) · [Inspect the button states](images/rounds/portfolio-components.png)

This portfolio came from a live trial with two agents using a local stdio MCP client.

## References

Upload or drop files, or paste an image, GIF or link outside a text field. GIFs play on the canvas. Imported videos have pause and seek controls. Agents see up to four frames together for either format. Add a screenshot if a site blocks Chrome.

Click a reference to leave feedback. Your latest note appears under the matching thumbnail. Expand earlier notes or click a caption to jump to its pin or recorded moment.

Search **Brief** by site, note or collection. Filter to **Motion**, **3D & WebGL**, **Liked** or another category. Expand **Summary & collections** on a reference to see measurements, jump to an observed transition, correct a category or add the same page to several collections. Automatic categories use saved evidence and keywords. No files move.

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

On startup Atelier reuses saved captures and fills in a missing theme on a previously captured website. Uncaptured links stay idle. To retry a failed theme, select it and click **Capture**. Chrome requests each colour scheme separately. Sites that ignore the preference can look identical. If one fails, the other stays available. On long pages or pages with lazy content, Capture scrolls through the page once to load graphics and returns to the starting position. Some late-loading images may still be missing. Chrome captures up to 1,440 × 16,000 px. Brief flags longer pages. Choose **Recapture** in Brief or **Capture both themes** again in Chrome to refresh the screenshots. Each failed side keeps its previous image. Pins stay at the same coordinates even if the layout changes.

### Inspect a live detail

1. On the card or above a screenshot, choose **Inspect live**. You can also draw a box first and choose **Inspect / record**. A separate Chrome window opens with the selected colour preference. Wait for delayed content if needed. No recording starts on open or selection.
2. **Browse** starts active. Scroll and follow same-origin links. Choose **Select** and click to lock an element, then **Parent** to widen the target or **Reselect** to try again. Choose **Area** to draw a rectangle. **Use still** returns the selected pixels. A subpage detail shows its shortened path and stays under the original reference.
3. Choose **Record area** for a fixed rectangle on screen or **Record view** for the visible page. Both keep filming as you scroll and follow links. **Record from start** opens the current page from the top in a fresh session. You can record without picking first.
4. Trigger the effect yourself. The picker disappears. The floating timer and controls stay outside the film. **Pause** lets you explore, then **Resume** continues the same clip without the wait. The site keeps running during a pause. Anything still present when you resume can be captured. Choose **Stop & save** or press **Space**, even while paused. Closing just the controls also saves. Keep the website open until saving finishes. Recordings are silent. Atelier warns near the limit and automatically saves at **six active minutes or about 120 MB**, whichever comes first.
5. Find the recording under the page in **Brief**, even before you leave feedback. Closing Replay and pressing **C** adds a whole-clip note when the recording itself is selected.

### Record a page load

For an intro that disappears quickly, click **Record page load** on the card or above a saved screenshot. Atelier starts recording a blank viewport, then opens the saved URL in a fresh Chrome window. If Chrome retries to send the site your colour preference, the recording still shows one page visit. Let the intro play. The floating Chrome controls work from the first visit. Choose **Stop & save** or press **Space** in Chrome.

Isolated Chrome recordings include local HTML, CSS, sampled JavaScript activity and DOM history for each main document, even when filming a small area. Only record public pages. Page text, including hidden text, can be sensitive. Opening **Inspect live**, sampling a style and clicking **Capture** do not start recording history.

### WebGL and canvas animation

For a rotating wave or 3D scene, first try a normal tab recording with technical details enabled. Expand **Technical evidence** in Replay and look for the canvas dimensions and any declared engine. If you need deeper evidence, check **Include WebGL** next to **Record page load** in Atelier or **Record fresh visit** in the Chrome extension, then start the fresh visit. This one-time option observes graphics calls and can change page behaviour or performance. Replay reports sampled draws, shader feature hints, matrix changes and any exposed scene or camera information. Worker rendering and private scene objects may be invisible. This separate window records silently. Open **Technical evidence** in the narrated clip to find the separate WebGL recording for that URL. In that recording, use **Jump to first WebGL activity** to see measurements even when the first frame was blank.

### Limits of live inspection

Inspection allows ordinary links on the same HTTPS origin. Save other sites as separate references. Redirects, new tabs, downloads, form entry and submissions are blocked. Some sites need these features to work. Start a view or area within the first 16,000 page pixels. You can scroll further during recording. Frames and measurements are sampled. Very short effects, crowded pages, cross-origin content, shadow trees and canvas drawings may lack individual measurements. The [capture limits](SPEC.md#recording-evidence) describe what is retained.

## Collect from Chrome

The optional Chrome extension sends references to a running Atelier on your Mac. It uses no account, hosted service or AI key.

![The Chrome popup before a fresh visit with WebGL enabled and during a narrated tab recording with Pause, Mark moment and Stop & save.](images/chrome.png)

### Connect a project

1. Build with `pnpm build`. In Chrome 120 or newer, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select **`dist/extension`** inside this checkout. Pin Atelier in Chrome. After upgrading, rebuild, reload the extension and restart the project servers.
2. Start the [Atelier CLI](../README.md#quick-start) in each project you want to use. Click the extension and select the destination by project name. The number distinguishes projects with the same name. **Refresh** updates the list.
3. Click **Connect**. In the project that opens, check its name and click **Allow Chrome** within two minutes. Return to the website and reopen the extension. Each running project needs its own approval. Switch between connected projects in the dropdown.
4. **Brief → Chrome extension** shows whether this server has granted access. Chrome can close while the grant is still listed. To remove access, choose **Disconnect** in the popup or **Brief → Chrome extension → Revoke Chrome access** in Atelier. Reconnect after restarting Atelier or Chrome, or reloading the extension.

### Collect a detail

Use a public HTTPS page in a normal tab. **Save link** saves the exact URL, including its query and fragment, without visiting it again. It reuses a matching page card. **Capture both themes** asks Atelier for its usual isolated screenshots. The popup estimates Light or Dark from visible background and text colours. **Check theme** means the estimate was uncertain and Chrome’s preference was used. You can override it. This labels a tab pick or recording without changing the site. To correct an earlier label, select the saved tab item in Brief and change its Light/Dark dropdown. Existing notes and choices follow it.

**Element** saves the visible part of a clicked element or SVG group. **Area** saves a rectangle you drag. **Colour** samples an actual pixel, **Palette** estimates colours from CSS, and **Font** saves a text specimen and its computed CSS stack. Use **Inspect live** for rendered font detection. Press Esc to cancel. Keep the tab active and reset pinch zoom for precise picks.

### Record a tab

- **Set up mic** lets you choose the default microphone or another input. On first use, allow access in Chrome and macOS. Chrome briefly opens the device for permission and Atelier releases it immediately. **Use this microphone** enables narration. **Include pointer, scroll, styles & canvas details** adds optional motion evidence. Both settings start off and remember your choices, including turning them off, until Chrome restarts or you reload the extension. Uncheck either before starting to opt out. If a device becomes unavailable, set it up again or record with the mic off.
- **Record tab** starts one recording. Tab sound is excluded. Reopen the popup for **Pause**, **Resume**, **Mark moment**, **Stop & save** or **Discard**. Red **REC** means Atelier is recording this tab. Purple **REC↗** means it is still recording a different tab, including any enabled mic. The popup identifies the recorded site and project.
- **Continue here** appears when you open Atelier on another HTTPS tab. Click once to save the previous part and start the next in the same project with the same mic and pointer choices. Wait for **Recording** and the new timer before demonstrating the effect. Each part has its own clock. Replay links the parts and marks when you switched away or returned. **Stop & save** from either tab ends the session and confirms the number of parts saved. If saving fails, recover the unsaved parts first. Retry saves them in order and leaves recording stopped.
- **Record fresh visit** uses the chosen theme in a separate, clean Chrome window with Atelier’s floating controls. Choose **Stop & save** there or press **Space**. Use this for first paint, local source history and deeper element tracking. Check **Include WebGL** first to measure graphics calls on that visit. This window records without a microphone.

Chrome shows the assigned shortcuts in the popup. On Mac the defaults are **⌥⇧R** to record or stop and save, **⌥⇧P** to pause or resume, **⌥⇧M** to mark a moment and **⌥⇧E** to pick an element. Connect a project first. Check **Shortcuts** if Chrome did not assign a key. Switching sites still requires **Continue here**.

### Long recordings and recovery

Tab capture requests up to 60 fps when supported. The actual frame count depends on the device and page. Long recordings save in the background just before six active minutes or 120 MB per file. The timer keeps running and the tab and microphone stay open. Brief shows one recording and Replay advances through its files automatically. A file change can cause a brief playback hiccup. You can mark moments anywhere. Keep each range within one part.

**Discard** affects only unsaved parts. Earlier saves stay in Brief. If a save fails, recording stops and the popup offers **Retry save** or a WebM download for each pending part. If saving takes a whole additional part, recording stops to bound memory and finishes saving both parts.

**Privacy and recovery.** Hide sensitive information before collecting. Pixels and narration can contain private information, even though the extension never logs keystrokes or reads form values. Check the URL for secrets. Chrome internal pages, restricted sites and incognito tabs are unsupported. Picks work in the main document. Tab recording follows same-origin browsing and ends when Chrome reports leaving the origin or closing the recorded tab. Opening and closing another tab keeps the original recording running. The boundary can include a transition frame. A recording keeps its original destination. If saving fails, retry while the original project is available or download the WebM before closing Chrome or reloading the extension. Unsaved recordings are held in memory.

## Annotate a moment

Find the results under the page in **Brief**. Choose **Replay** to hear recorded narration. Use **Sound on** or **Sound off** next to Play to toggle audio for all clips in this Atelier tab. The choice survives a reload. Opening a mark or timed note pauses at that moment. Press **Play** to listen. The original WebM stays in `design/.atelier/details/`. Agents can retrieve frames, measurements, marks and comments via MCP. Audio remains in the video.

Open **Replay**. For linked tabs, **Play session** runs through the parts in order. The chapter menu jumps between sites. The timeline skips unrecorded gaps. Their estimated length can include pauses and save time. Notes stay on the original part.

Use **K** to play or pause and **←** or **→** to step a frame. Zoom the timeline around the playhead. The waveform shows where you spoke. **I** and **O** mark the start and end of a range on one part. **L** loops it. Try **0.25×** to hear slow narration. At **0.1×**, Chrome may mute it. **Trail** shows recent pointer movement. **Before / after** holds the first view while you scrub to the second.

Pause or scrub to the moment you want. Click a page or resume marker to jump there without losing your range, target, area or zoom within the same part. The current path and page coordinates update as you scrub. Hover to see an outline and name. Click to lock the selection, or choose from the list. **Focus target** enlarges a tiny selection. Scroll or pinch over the video to zoom around the pointer up to 32×. Drag to pan, use **+** and **−** for steps, and choose **Fit** to see the whole recording. You can jump back to an element that has disappeared. **Clear target** removes the element selection.

For a detail inside a canvas or an older clip, choose **Mark area** and drag over the paused image. The amber rectangle stays fixed while the scene moves. You can combine it with a tracked element. **Clear area** removes just the rectangle. Agents receive the cropped frames.

Type a comment and choose **Save note**. For a sequence, choose **Mark start**, scrub forward, then **Mark end** before saving. Choose **Clear range** to return to a single time. **Review** reopens the recording paused at the saved start, with its theme, target and fixed area. Agents can request matching frames and measurements.

### Track movement

Pause where the character is clearly visible. Open **Technical evidence** and expand **Track movement**, click it in the preview or use a marked area, then choose **Track movement**. Check the path, speed and colour samples. Click a sample to revisit it. **Save study** shares the measurements with project agents. For a brief gesture, mark a short range first. Tracking works on saved recording pixels, including older clips. Scrolling moves the image too. A disappearing or ambiguous shape can break the path. The colour strip always samples the fixed area.

### Read the technical evidence

Choose a canvas to see its size on the page, backing size and presentation styles. Expand **Sampled page JavaScript** for the current time or marked range. Chrome samples named functions across the page, including unrelated work. A caller and function name can help explain an animation, but cannot prove which code drew a pixel. Atelier keeps local summaries without script bodies, paths or arguments.

**Private HTML and CSS history** in Replay shows the local file path. Open that JSON as text. Use the source node ID to follow an element through insertions, changes and removal. Keep both `design/.atelier/details/` and `design/.atelier/source/` with your project. The source archive is excluded from HTTP and automatic tool responses. Scripts, form contents and many attribute values are omitted. Redaction cannot guarantee removal of all personal information.

New recordings use CSS pixels on Retina and standard displays. Older Retina recordings may have lost the right and bottom of the image. Replay warns about possible misalignment. Record the page again to capture missing pixels.

## Turn narration into notes

Saving a recording alone starts no analysis. When you choose to generate annotations, your provider may process voice, video and page measurements and count usage.

1. Open a narrated clip and choose **Generate annotations**. Select one part or all narrated parts. Check the provider and model shown before choosing **Start in T3**.
2. The local T3 CLI normally starts Codex with Astra 6.3 high. If the CLI or model is unavailable, choose **Copy listening request** and paste it into a session with audio support and Atelier MCP.
3. In Replay, select a proposal to jump to its time and area. Edit the text, scrub or adjust the range and area, then **Approve note** or **Dismiss**. Approval creates an attributed owner note available in Review, rounds and MCP. Pending suggestions stay separate.

To change the listening target, set both `ATELIER_LISTEN_PROVIDER` and `ATELIER_LISTEN_MODEL` in the shell that starts Atelier. Use provider and model IDs from T3. Set both to empty strings for T3 defaults or unset both for the built-in choice. An incomplete pair disables launching. Copying still works.

## Canvas shortcuts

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

## Storage and privacy

Saved project data lives in `design/`. Unsent drafts live in your browser. Back up the entire folder, including `rounds.json`, `comments.json`, references and assets. Each round uses fresh files. Manually editing or deleting old files or shared assets changes what can be reviewed. Use version control for recovery.

Atelier listens on loopback, checks Host and Origin, and authenticates the bridge. The git-ignored `.atelier/` directory contains runtime credentials, captures and detailed session logs including tool results, snapshots and PNGs. Keep it private. The server rotates logs and limits new diagnostic copies. Back up captures separately from logs. Connected agents can receive project material. HTTPS capture visits the site in a fresh Chrome context. Remote resources in your files can also make network requests. New starters use local fonts. Stop the server with Ctrl+C.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The extension cannot find the project | Start Atelier in the project folder, choose **Refresh** in the popup and check the project name and port. Reconnect after a restart. |
| A queued job has no output | Send the coordinator instruction or individual job to your agent. Check that `overview` reports the correct project and that the agent has write access to the same folder. |
| An agent lost its instructions | Retry the same claim with the same job and label, or use `work` with `action: "read"`. To reassign, stop the worker first, use **Release claim** or **Reopen job**, then copy the job again. Existing files stay in place. |
| Clicking a link selects it | In **Inspect live**, switch to **Browse**. To follow a different site in another tab, use **Record tab** and **Continue here** in the extension. |
| Replay says WebGL tracking was off | Check for a separate WebGL recording under **Technical evidence**. To make one, select **Include WebGL** before a fresh visit. |
| Narration is silent | Check the clip was recorded with **Use microphone**, turn on sound in Replay and try normal speed. Fresh visits are silent. |

## Upgrading

Save any active recording and recover any unsaved parts first. Stop the project servers, update the Atelier checkout, run `pnpm install --frozen-lockfile` and `pnpm build`, then restart the CLI in each project. Reload the canvas and confirm its project name.

Restart the MCP connection so your client sees the current tool parameters. If you use the extension, reload it at `chrome://extensions` and connect each project again.

[Back to the README](../README.md) · [Specification](SPEC.md) · [Validation](PLAN.md)
