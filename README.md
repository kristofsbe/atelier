# Atelier

**Explore designs with AI agents, then pick the parts you want to keep.** Atelier is a local workspace where you collect references, compare HTML mockups and annotate exact elements or moments. Your agents turn those decisions into a design system you can hand to an implementation agent.

[Quick start](#quick-start) · [First round](#your-first-round) · [Capture and Replay](#capture-and-replay) · [User guide](docs/GUIDE.md)

![Two picks in Fieldwork. The serif masthead from draft 1A and the green Explore route button from 1B appear together in draft 2A.](docs/images/rounds/picks.png)

> Keep the serif masthead from 1A. Use the route button from 1B so hikers can spot the next step.

In this example from *Fieldwork*, a sample walking journal, each pick points to an element in the original draft. The next agent can inspect both elements and read the reasoning behind your choices.

## Quick start

Use **Node.js 24+**, **pnpm 12** and **Google Chrome**. Atelier runs locally on macOS. You bring your own coding agents through T3 Code or another client that supports stdio MCP and can edit local files.

### 1. Build Atelier

```sh
git clone https://github.com/kristofsbe/atelier.git
cd atelier
pnpm install --frozen-lockfile
pnpm build
ATELIER="$PWD/dist/cli.js"
echo "$ATELIER"
```

Keep the checkout and the absolute path printed above. The CLI uses the starter files in this checkout.

### 2. Start a project

In the same terminal, try it in a demo folder.

```sh
mkdir -p ~/Atelier-demo
cd ~/Atelier-demo
"$ATELIER"
```

Open the local address printed in the terminal. Leave the process running. For your own project, run the CLI from that project's root. Atelier creates a `design/` folder there. Stop it with **Ctrl+C**.

### 3. Connect your agents

In **T3 Code → Settings → Tools**, add a **stdio** MCP server.

| Setting | Value |
| --- | --- |
| Name | `atelier` |
| Command | The absolute path printed in step 1 |
| Arguments | `mcp` |

Open the **project folder** in T3 Code. Ask the agent to call Atelier’s `overview` tool and confirm the project name. All agents need access to the same checkout.

## Your first round

1. **Brief** · Write a goal and add an image or URL. Try *“Design a walking journal for weekend hikers. Make the first route easy to find.”*
2. **Plan first round** · Give one agent an editorial direction and another a pocket trail guide. Click **Queue round**, choose **Copy coordinator instruction** and paste it into T3 Code. You can also use **Copy job** in separate threads.
3. **Rounds** · Compare drafts as they arrive. **Flip drafts** keeps the same zoom and position when you switch.
4. **Review** · Click a detail, choose **Pick** and explain what to preserve. Use **↑ Parent** if you selected only the icon inside a button.
5. **Next round** · Combine your picks in one draft or ask for alternatives that vary one detail. Once you have a direction, choose **Create system** and send that assignment to one agent.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/rounds/review.png">
  <img src="docs/images/rounds/walkthrough.gif" alt="Five views of Fieldwork in Atelier. Compare two drafts, pick a heading and a button, review the combined page, check the component states and revise the accent colour.">
</picture>

**View each step** · [Compare](docs/images/rounds/compare.png) → [Review picks](docs/images/rounds/review.png) → [Combined draft](docs/images/rounds/combined.png) → [Design system](docs/images/rounds/system.png) → [Revision](docs/images/rounds/revision.png)

## Capture and Replay

Paste a domain into **Brief** to save a link. You can start with one colour or a two-second hover. A full screenshot is optional. [See the Chrome controls](docs/images/chrome.png).

| What you want to show | Where to start |
| --- | --- |
| Typography, a colour or a palette | **Inspect live** → **Select** → **Save font**, or choose **Colour** or **Palette** |
| The whole page in light and dark | **Capture**. Choose **Recapture** later to refresh both images. |
| A hover or transition | **Inspect live** → **Area** → **Record area**. For a page transition, use **Record view** and follow a link on the same site. |
| An interaction with your voice and pointer | [Chrome extension](docs/GUIDE.md#collect-from-chrome) → **Record tab**. Reopen the popup to pause, mark or save. |
| An intro, disappearing element or WebGL scene | **Record page load** in Atelier or **Record fresh visit** in Chrome. Check **Include WebGL** first for draw calls. Fresh visits are silent. |

Open **Replay**, pause and click a tracked element. For a detail inside a canvas, use **Mark area**. Press **I** and **O** to set a range, then **Save note**. Agents can inspect the matching frames and measurements. For narrated clips, [generate draft annotations](docs/GUIDE.md#turn-narration-into-notes) and approve the ones you want to share.

## What you take away

Each **System** edition lives in its own folder, such as `design/system/round-03/`. You can review it, request revisions and use **Copy implementation handoff** to send the chosen edition and your reasons to an agent.

| File | Contents |
| --- | --- |
| `theme.css` | Design tokens and reusable styles |
| `specimen.html` | Typography, colour, spacing and examples |
| `components.html` | Components and their interaction states |
| `DESIGN.md` | Usage guidance and how each pick shaped the system |

Mockups use scriptless HTML, CSS and inline SVG. Test real interactions in the implementation. [See a portfolio designed by two agents](docs/GUIDE.md#portfolio-example).

## Privacy

The canvas runs on loopback. Keep `design/.atelier/` private. It contains runtime credentials, recordings, captures and detailed logs. Review the rest of `design/` before committing it, especially reference URLs and comments. Agents and their providers can receive material you share with them. [Storage, permissions and backups](docs/GUIDE.md#storage-and-privacy)

## Development

```sh
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

The tests use disposable projects. [Install the matching Chromium build](docs/PLAN.md#before-submitting) to include the unpacked extension tests. See [the guide](docs/GUIDE.md#upgrading) for updating a running setup.

[User guide](docs/GUIDE.md) · [Specification](docs/SPEC.md) · [Design decisions](docs/DECISIONS.md) · [Validation](docs/PLAN.md) · [Contributing](AGENTS.md) · [MIT license](LICENSE)
