# S2: canvas in T3's browser panel (2026-12-07)

**Result: PASS.** A few minor hands-on items weren't checked in the panel (marked below).

Spike: `spikes/s2-canvas/` — a throwaway canvas page (plain JS, `node:http`), not the M1 stack.
- `node spikes/s2-canvas/server.ts` serves `http://127.0.0.1:4799/` (and `/?n=30` for 30 frames).
- It generates a fixture `design/` with 3 frames (`opus` 1440×900, ~2,235 px tall; `gemini` 402×874 using `min-height: 100vh` on purpose; `sol` rewritten every 4 s with an atomic temp file + rename) and one image reference.
- Every `/d/*` response carries `script-src 'none'; object-src 'none'; base-uri 'none'` + `nosniff`. Frames are `<iframe sandbox="allow-same-origin">`. Each frame contains an inline `<script>` that must never run.
- `node spikes/s2-canvas/check.ts [3|30]` runs the automated checks in headless system Chrome.

## Automated (headless system Chrome, 3 and 30 frames: all PASS)
| Check | Result |
|---|---|
| Scripts blocked | Yes. Chrome logs "Blocked script execution … sandboxed" for every frame load; no frame's script ran |
| Grow-to-fit | `opus` measured at 2,235 px, shown at full height |
| "uses vh?" | `gemini` grew 1,095 → 1,316 px after display and was flagged. Measured once more only, so no loop |
| Wheel over a frame pans | Yes, forwarded from the frame document |
| Ctrl+wheel (pinch) / ⌘+wheel over a frame zooms | Yes, around the pointer |
| Click a link in a frame | Selects it; no navigation (`preventDefault` works) |
| Click an input in a frame | Not focused |
| `F` after clicking in a frame | Works. Focus stays in the canvas because `mousedown` is prevented in frames |
| `F` with focus forced into a frame | Works, forwarded from the frame's keydown |
| `Esc` from a frame | Clears the selection |
| Double-buffered swap | `sol` swapped every 4 s, 19–67 ms from file change to swap. 0 of 541 animation frames without a visible frame (no flicker) |
| 30 frames | All loaded in 186 ms; 20 swaps in 9 s with no flicker |

## In T3's panel (owner, 2026-12-07)
| Item | Result |
|---|---|
| Canvas in the panel | Runs at 121 fps, worst frame 9 ms (HUD), 3 frames loaded in 23 ms |
| Click to select in a frame, no navigation | Works (HUD log: "click → select hero in frame:opus (navigation prevented: true)") |
| Wheel pan over a frame | Works ("wheel pan from frame:opus") |
| Live swap of `sol` | Works: 9 swaps, last 17 ms change → swap |
| **Finder drop** | **Works** on the canvas and on a frame. The server received the full file each time (`Screenshot … .png`, 150,385 bytes: twice on the canvas, once on `frame:sol`). The owner first thought it failed because the spike only logs the drop; it doesn't save or show the file. M2 must show the dropped reference immediately |
| Frame's own URL (`/d/boards/01-home/opus.html`) | Script blocked there too, by the CSP ("Executing inline script violates … script-src 'none'") |
| Pinch and ⌘+scroll zoom | **Work** on the canvas (owner) |
| Space + drag, double-click, copy path, 30 frames in the panel | Not checked by hand (30 frames passed headless) |

## T3's element picker (SPEC §12 Q2)
- **On a frame's own URL: works well.** The agent receives:
  - page title and URL
  - the owner's comment
  - tag, a selector (`body > [data-name="work"] > h2`, so `data-name` is used)
  - the element's outerHTML
  - key computed styles (width, height, margins, font family, font size, colour)
  - a cropped screenshot as an image attachment
- **On the canvas: no annotation popup.** The picker doesn't reach elements inside the canvas's frames. The likely cause is that the canvas captures the frames' pointer events and prevents default, but this wasn't investigated further.
- **Answer to Q2:** T3's picker gives good element context only when a frame is opened on its own URL, not while watching the canvas. So build comments in M2 as planned (the default). Opening a frame's URL with T3's picker stays a usable stopgap until then.

## Findings for M1
- Prevent `mousedown` in frames: no focus or text selection inside frames, and focus stays in the canvas, so shortcuts work without depending on key forwarding.
- Document-level `wheel` listeners must be `{ passive: false, capture: true }`, or `preventDefault` is ignored.
- "uses vh?": force layout (`iframe.offsetHeight`) and wait two animation frames before re-measuring; one frame was not enough.
- Fit the camera once when all frames have loaded and no camera is saved (a timer raced with user input).
- Watcher: the atomic temp + rename write was seen as a change and the temp file was ignored by name.
