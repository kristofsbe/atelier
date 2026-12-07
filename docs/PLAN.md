# Plan v2.1 (minimal): about 3 weeks

The goal is to design kristofs.be with Atelier as early as possible, and to let real use decide what comes next. The two reviewers estimated 2–3 and 3–4 weeks with the v2.1 cuts.

## M0: spikes (2 days)
Each spike lives in `spikes/<name>/`, with a short report in `docs/spikes/`. If a spike fails, stop and report to the owner before building around it. The reviewers already verified outside T3:
- Tailwind + Basecoat compile
- playwright-core with system Chrome
- script-less frames with parent listeners
- the Effect MCP stdio stub

The spikes test what only works **inside T3**.

| Spike | Pass when |
|---|---|
| **S1 MCP bridge in T3** | A stdio `atelier mcp` stub, registered once in T3 (Settings → Tools, command `atelier`, args `["mcp"]`), with a `view` tool that returns text + a PNG. Record each item per provider (Claude Opus 5.5, GPT 6.2 Sol, Gemini 4 Neon). **Fallback** if a provider drops MCP images: CLI subcommands + a project skill |
| **S2 Canvas in T3's panel** | A throwaway canvas page with 3 script-less frames and an image. Report what happens with 30 frames |
| **S3 Tailwind outside the repo** | The compile with `customCssResolver` on a fixture folder in `/tmp` (no `node_modules`) produces Basecoat classes and custom theme utilities. A confirmation only: the reviewers measured 65–75 ms full and 5–10 ms incremental |

**S1 items:**
1. Whether the PNG reaches the model (ask it what it sees).
2. Whether `instructions` arrive, or `guide` is needed.
3. The bridge's cwd, and whether discovery works without `project`. Codex runs one shared app-server, so check it especially.
4. Whether calls run unattended (no approval prompts).
5. Whether the child builds a file in several saves when told to: ask for a page in four saves and watch the file.

**S2 items, all inside T3's browser panel:**
1. Pan and zoom with wheel, pinch and ⌘ + scroll, including over frames (through the forwarded events), without fighting T3.
2. Single-key shortcuts after clicking inside a frame.
3. Dragging a file from Finder onto the canvas and onto a frame.
4. Grow-to-fit measuring, plus a double-buffered swap with no flicker.
5. A 15-minute check of T3's own element picker and region annotation, on the canvas and on a frame's own URL: record what the agent receives (SPEC §12 Q2).

## M1: start designing (about 1 week)
- **CLI:** `atelier` init and foreground start, `server.json` + health check + cleanup on exit. The `atelier mcp` bridge with discovery and the "not running" error.
- **Watcher → project model → SSE:** recursive, ignoring `.atelier/` and temp files.
- **Styles service:** the resolver, incremental builds, the error banner, CSS before the reload event, versioned stylesheet URL, and the link swap on theme changes.
- **Canvas:**
  - camera and gestures
  - three zones: boards with grow-to-fit live frames, references (images, GIFs, video, notes, file cards), and the system zone (system HTML + rendered DESIGN.md)
  - frame labels with the pulse and copy-path
  - frame event forwarding
- **Tools:**
  - `view` (frames, sections, references, system pages)
  - `overview`
  - `guide` (`start` + `design-system`)
  - the starter templates
- **Done when:** three real agents each design `boards/01-home/<agent>.html` from one brief. The owner watches them update live, and each agent checks its own sections with `view`.

## M2: point, comment, collect (about 1 week)
- **Selecting and commenting:**
  - hover outline + names, click to select (elements and whole references)
  - pins, threads, replies, resolve
  - `comments.json` with outerHTML snapshots and the "moved?" state
  - the `comments` and `reply` tools
- **References:**
  - drag and drop of files and links into `references/`
  - `.webloc`/`.url` captures with measured facts, for drops and for files added in Finder
- **Done when:**
  1. The owner drops 5 references.
  2. Three agents make direction boards.
  3. One agent builds `theme.css`, `DESIGN.md`, `specimen.html` and `components.html` from the chosen direction.
  4. The owner comments "bigger headings" on the specimen.
  5. The agent fixes it, and every frame updates.

## M3: use it for real (a few days, then as needed)
- Design the kristofs.be home page, about page and logo with it.
- Fix only what gets in the way during that work.
- Profile with real content. Add an iframe budget only if needed.
- Write the README's how-to-use.

## Testing
- **Unit tests** (Vitest + `@effect/vitest`) cover:
  - the project model from fixture folders
  - path normalisation
  - comment anchors
  - Host and Origin checks
  - path containment
  - the CSP headers
  - the Tailwind resolver outside the repo
- **End-to-end:** one script runs `atelier` on a fixture project copied to a temp dir, calls each MCP tool through the bridge and checks the results, including a non-empty PNG and the "not running" error.
- **Manual checklist** per milestone, run in T3's browser panel.
