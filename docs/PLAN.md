# Validation plan

The [v3 spec](SPEC.md) defines the product. The earlier [MCP](spikes/S1-mcp-bridge-in-t3.md), [canvas](spikes/S2-canvas-in-t3-panel.md) and [Tailwind](spikes/S3-tailwind-outside-repo.md) experiments document the foundation.

## Before submitting

Run `pnpm typecheck`, `pnpm lint`, `pnpm build` and `pnpm test`. Use a disposable project outside the repository. No model or external website is required for these checks.

- **Existing projects** — preserve unassigned boards, CSS injection, references, the server log and comment snapshots. Exercise a live save with an open draft and verify the updated selection reaches MCP.
- **Collect** — save a brief, upload an image, paste and drop the same GIF, paste an HTTPS URL, and inspect pending and failed captures. Test capture facts separately. Check that the canvas never runs a design script.
- **Website references** — group pages by hostname while preserving explicit folders and loose media. Focus a long cached screenshot from Brief, check label clearance and aspect ratio, pan to the footer and leave a Like and a note. Reload and verify that both Review entries reveal the same point.
- **Website themes** — exercise real Chrome colour preferences with intercepted responses. Check a light-only cache upgrade, identical images, a failed side and direct media. Switch at reading zoom, compare, pin the same point in both themes and verify independent choices. Check the theme and PNG through MCP, then reopen each version from Review after reload. Verify legacy notes and choices appear on Light.
- **Details** — exercise repeated sidebar focus, canvas row reveal, keyboard focus, Compare controls, 64× pointer zoom, Space-pan and two independent rectangles. Reload and verify the crop via Review and MCP.
- **Live inspection** — intercept HTTPS fixtures in isolated Chrome. Check no recording on selection, no navigation, manual rectangles, delayed artwork, pointer-transparent SVG groups, first-visit storage, a 160 ms transition, pointer interactions, timestamped geometry and path changes. Save a clip without feedback. Restart, replay in Brief, annotate, reload, open from Review and check MCP. Import the WebM and check playback controls and the frame sheet. Reject unknown paths, invalid rectangles and cross-origin requests.
- **Page load and Replay** — use a single intercepted visit with a slow resource. Decode an early video frame of an intro removed before load. Check its source ID, insert, intermediate attributes, text, removal, external CSS, CSSOM changes, clip path and animation timing. Test unpicked SVG siblings inside a zero-size wrapper. Check redaction and private file permissions, including HTTP denial through a symlink. Save independent range and time-only notes. Reload, check Review seek and target, request timed MCP evidence and read a legacy trace.
- **Recording fidelity** — force 1× and 2× native Chrome raster scales on local fixtures. Check decoded pixels for a far-right scrolled target in the still, poster, WebM and frame sheet, including a nonzero area origin and pointer coordinates. Exercise hover and lock for a 5 × 3 px SVG group with a tiny child, pointer zoom, drag, Focus target, Fit and a miss. Test elapsed and size limits, manual stop and repeated SVG source changes. On a Retina display also verify with a disposable headed window.
- **Dispatch** — queue two distinct directions, copy the coordinator instruction, race two real MCP bridges for one job, release and reclaim, then complete separate assignments. Reject empty outputs, duplicate claims, wrong owners and foreign origins.
- **Review** — combine picks from two drafts with likes, dislikes, open and resolved notes. Jump to the original element from a thread. Confirm a subsequent claim receives the entire review context. Check one whole-frame pick as well.
- **System** — request one four-file edition, inspect specimen and components, annotate a token, then revise into a new edition. Compare the earlier artwork and specimen PNGs after changing the global theme. Restart and confirm history survives. Refuse malformed metadata without overwriting it.

[The end-to-end fixture](../test/rounds.test.ts) uses original [artwork](../test/artwork.ts). Set `ATELIER_MEDIA` to a directory to record its six canvas screenshots. Review them at full size.

## Provider check when explicitly authorized

Register the stdio bridge once in T3. Use a disposable folder with two configured providers in the same checkout. Confirm each follows the copied instruction, claims a different job, inspects the earlier designs with `view`, writes only its paths, verifies and finishes. Check a public HTTPS capture with the owner's chosen website. Report provider and network results separately from local fixtures.
