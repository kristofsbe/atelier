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

1. **Brief** — describe the project, audience and constraints. Save the brief or queue it with your first round. Upload or drop files, paste an image or GIF, or paste an HTTPS URL outside a text field. You can also enter a URL and click **Capture**. Websites get a screenshot and a font and colour summary. GIFs play on the canvas. Agents see up to four frames together. Add a screenshot if a site blocks Chrome. Click a reference to leave feedback.
2. **Plan first round** — choose one to four directions, edit the suggestions, and click **Queue round**. Atelier assigns distinct destinations. Click **Copy coordinator instruction** and paste it into T3 in the project folder. Alternatively, use **Copy job** for individual threads to choose a specific provider for each direction. You can run them in parallel.
3. **Rounds** — watch saves arrive. **Queued** means available. **Claimed** means an MCP worker reserved the job. **Finished** means it reported completion and the files exist. Atelier runs no model or shell command itself. If a worker stops, stop its thread first, then **Release claim** and copy the job again. Existing files stay in place.
4. **Review** — click an element, or click a frame label to select everything. If you clicked a letter or an icon, **↑ Parent** steps out to the enclosing element. **Like** and **Dislike** give direction. **Pick** tells the next agent what to combine. Use **Comment** for a precise note. Open choices or threads from Review to jump back. Resolved threads stay available to agents.
5. **Next round** — specify what to change. Every worker receives the saved choices, earlier briefs, all threads and paths to earlier work. Use the round selector to revisit any version.
6. **Create system** — after picking at least one frame or element, queue the system and paste its single instruction into T3. The worker produces semantic tokens, type, spacing, reusable components and states, a specimen and written usage and source notes. Annotate the resulting pages, then **Revise system** for another edition.

### Annotate website references

Capture each page you want to discuss. In **Brief**, pages from the same hostname appear together as **Home**, **/about** or their article path. Folders you create under `design/references/` stay together. **Loose** holds other unfiled references, including direct image links.

Click a page in the sidebar or its label on the canvas to read it at canvas width. Use **Light** or **Dark** under its name in Brief to switch without losing your place. **Compare** fits the two versions side by side. Choose either theme to return to a single page.

Scroll to pan, click the detail you want to discuss, press **C** and enter your note. Each side has its own notes, likes and dislikes. **Review** takes you back to that theme and spot. Existing notes and choices belong to Light.

On startup Atelier reuses saved captures and fills in missing themes. Chrome requests each colour scheme separately. Sites that ignore the preference can look identical. If one fails, the other stays available. Chrome captures up to 1,440 × 6,000 px, so upload a full-page screenshot yourself if the footer falls beyond that limit.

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
