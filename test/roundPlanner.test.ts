import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { initProject } from "../src/project/init.ts"
import { startServer } from "../src/server/main.ts"
import type { Studio } from "../src/shared/contract.ts"
import { mcpSession, waitFor } from "./client.ts"

it("restores independent round drafts, copies a finished edition and confirms reopening inline", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-planner-")))
  await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
  const design = path.join(root, "design")
  const file = path.join(design, "rounds.json")
  const info = path.join(design, ".atelier/server.json")
  const state = (): Studio => JSON.parse(readFileSync(file, "utf8"))
  const anchor = { kind: "item", path: "boards/home/sample.html", point: null } as const
  const feedback = [{ anchor, picked: true, verdict: "like" }] as const
  const ref = "references/type.md"
  const outputs = ["specimen.html", "components.html", "theme.css", "DESIGN.md"].map(
    (n) => `system/round-01/${n}`,
  )
  for (const name of [ref, anchor.path, ...outputs]) {
    const dest = path.join(design, name)
    mkdirSync(path.dirname(dest), { recursive: true })
    writeFileSync(dest, name.endsWith(".css") ? ":root { --ink: blue }" : "Sample")
  }
  const note = {
    id: "c",
    number: 1,
    anchor,
    status: "resolved",
    text: "Keep the serif",
    priority: false,
  } as const
  writeFileSync(
    path.join(design, "comments.json"),
    JSON.stringify({
      version: 1,
      threads: [
        {
          id: note.id,
          number: note.number,
          anchor,
          status: note.status,
          createdAt: 1,
          messages: [{ author: "owner", at: 1, text: note.text }],
        },
      ],
    }),
  )
  const studio: Studio = {
    version: 1,
    brief: "Saved brief",
    feedback,
    organization: [{ path: ref, collections: ["Serifs"], include: [], exclude: [] }],
    rounds: [
      {
        number: 1,
        kind: "system",
        created: 1,
        brief: "Edition brief",
        focus: "",
        references: [ref],
        notes: [note],
        feedback,
        jobs: [
          { id: "1A", agent: "Oak", claimedAt: 2, finished: 3, outputs, direction: "Combine" },
        ],
      },
    ],
  }
  writeFileSync(file, JSON.stringify(studio))
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    expect(await waitFor(() => existsSync(info), 12000)).toBe(true)
    const page = await browser.newPage({
      permissions: ["clipboard-read", "clipboard-write"],
      viewport: { width: 1180, height: 840 },
    })
    page.setDefaultTimeout(5000)
    const click = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: typeof name === "string" }).click()
    await page.goto(`http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`)
    await click("Copy implementation handoff")
    await expect
      .poll(() => page.evaluate("navigator.clipboard.readText()"))
      .toContain("Keep the serif")
    await page.getByText(/Claimed ·/).waitFor()
    await page.getByText(/Last save ·/).waitFor()
    expect(await page.locator(".starter-files[open],.starter-zone[open]").count()).toBe(0)
    await page.locator(".starter-files summary").click()
    await click(/↗ system\/specimen.html/)
    await page.locator(".starter-zone[open]").waitFor()
    await click("Reopen job")
    await click("Cancel")
    expect(state().rounds[0]?.jobs[0]?.finished).toBe(3)
    await click("Reopen job")
    await click("Reopen")
    await page.getByText("Copy job 1A").waitFor()
    await mcpSession(root, [
      { name: "work", arguments: { action: "claim", job: "1A", round: 1, agent: "Birch" } },
    ])
    await click("Release claim")
    await click("Cancel")
    expect(state().rounds[0]?.jobs[0]?.agent).toBe("Birch")
    await click("Release claim")
    await click("Release")
    await page.getByText("Copy job 1A").waitFor()
    await click("Brief")
    const brief = page.getByLabel("Project brief")
    await page.evaluate(
      'localStorage.setItem("atelier.draft.brief:/other", JSON.stringify("Other project"))',
    )
    await brief.fill("Unsent brief")
    await click(/Next round/)
    const focus = page.getByLabel("What should change?")
    await focus.fill("Mockup focus")
    await page.getByLabel("Direction A").fill("First direction")
    await page.getByText("Used in Round 1").waitFor()
    await page
      .locator(".pick-explanation")
      .getByText(/Resolved/)
      .waitFor()
    const include = page.getByLabel("Include note #1 with pick")
    await include.uncheck()
    await page.locator(".reference-priorities summary").click()
    await page.getByLabel("Serifs").check()
    await click("System")
    await click(/Revise system/)
    await focus.fill("System focus")
    await page.reload()
    await click("Brief")
    expect(await brief.inputValue()).toBe("Unsent brief")
    await click(/Next round/)
    expect(await focus.inputValue()).toBe("Mockup focus")
    expect(await page.getByLabel("Direction A").inputValue()).toBe("First direction")
    expect(await include.isChecked()).toBe(false)
    await page.getByText("Priority references · 1").waitFor()
    await click("Queue round")
    await page.getByText("Copy job 2A").waitFor()
    expect(state().rounds[1]).toMatchObject({
      brief: "Unsent brief",
      priorityReferences: [ref],
      notes: [],
    })
    await page.reload()
    expect(await page.evaluate('localStorage.getItem("atelier.draft.brief:/other")')).toBe(
      JSON.stringify("Other project"),
    )
    expect(
      await page.evaluate(`localStorage.getItem(${JSON.stringify(`atelier.draft.brief:${root}`)})`),
    ).toBeNull()
    await click(/Next round/)
    expect(await focus.inputValue()).toBe("")
    await click("System")
    await click(/Revise system/)
    expect(await focus.inputValue()).toBe("System focus")
  } finally {
    await browser.close()
    await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
