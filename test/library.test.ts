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
import { Effect, Fiber, Schema } from "effect"
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { clipSignals } from "../src/server/clipSignals.ts"
import { startServer } from "../src/server/main.ts"
import { referenceSummary, roundReferences } from "../src/server/referenceSummary.ts"
import {
  detailAnchor,
  type Project,
  type Recording,
  Routes,
  StudioAction,
  type Trace,
} from "../src/shared/contract.ts"
import { library, matches, organized } from "../src/shared/library.ts"
import { instanceHeader, mcpSession, waitFor } from "./client.ts"

const ref = "references/studio.test-home.url"
const id = "a".repeat(32)
const box = { x: 0, y: 0, width: 900, height: 600 }
const trace: Trace = {
  frames: [50, 150, 250],
  pointer: [],
  marks: [80, 110, 150, 200, 201],
  samples: [],
  tracks: [
    {
      id: 1,
      name: "canvas",
      changes: [
        {
          ms: 150,
          box,
          css: {
            backingSize: "1800×1200",
            declaredEngine: "three.js r175",
            activeTiming: "100ms delay 0ms ease-out, 200ms delay 40ms cubic-bezier(0.1, 0, 0.9, 1)",
            color: "rgb(12, 14, 16)",
          },
        },
        {
          ms: 200,
          css: {
            "animation 1": JSON.stringify({ duration: 350, delay: 0, easing: "linear" }),
            activeTiming: "180ms delay 0ms never-log-this",
            backgroundColor: "never-log-this",
            declaredEngine: "never-log-this",
          },
        },
        { ms: 500, css: { activeTiming: "135ms delay 0ms ease" } },
      ],
    },
  ],
}
const clip: Recording = {
  detail: { id, source: "still", motion: { box, ms: 200, fromStart: true }, box },
  created: 0,
  theme: "dark",
  path: ref,
  url: "https://studio.test/",
  drafts: [{ id: "b".repeat(32), agent: "Test", startMs: 150, text: "never-log-this" }],
  studies: [
    {
      seedMs: 100,
      region: box,
      samples: [
        { ms: 100, color: "#000000", change: 0 },
        { ms: 125, color: "#040000", change: 4 },
      ],
    },
  ],
}
const anchor = detailAnchor({ ...clip, detail: { ...clip.detail, moment: { startMs: 100 } } })
const entry = {
  path: ref,
  collections: ["  Hero ", "hero"],
  include: ["Layout"],
  exclude: ["Canvas"],
} as const
const project: Project = {
  name: "Trial",
  root: "/tmp",
  boards: [],
  systemDocs: [],
  system: [],
  designMd: null,
  styles: { version: 0, error: null },
  studio: {
    version: 1,
    brief: "",
    rounds: [],
    feedback: [{ anchor, picked: false, verdict: "like" }],
    organization: organized([], entry),
  },
  comments: [
    {
      createdAt: 0,
      anchor,
      id: "story",
      number: 1,
      status: "open",
      messages: [
        { author: "owner", at: 0, text: "Let the menu breathe." },
        { author: "Another", at: 1, text: "never-log-this" },
      ],
    },
  ],
  references: [
    {
      name: "Loose",
      items: [
        {
          kind: "link",
          name: "Studio",
          host: "studio.test",
          path: ref,
          version: 1,
          changedAt: 0,
          recordings: [{ ...clip, signals: clipSignals(trace, 200) }],
        },
      ],
    },
  ],
}

it("indexes safe observations in Replay time and separates preferences, observations and categories", () => {
  const result = clipSignals(trace, 200)
  expect(result.timings).toEqual([
    { startMs: 100, timing: "100ms ease-out" },
    { startMs: 100, timing: "200ms cubic-bezier(0.1, 0, 0.9, 1) · 40ms delay" },
    { startMs: 150, timing: "350ms linear" },
  ])
  expect(result.marks).toEqual([80, 110, 150, 200])
  expect(result.colors).toEqual(["rgb(12, 14, 16)"])
  expect(JSON.stringify(result)).not.toContain("never-log-this")
  const [row] = library(project)
  if (!row) throw Error()
  expect(row.tags).toEqual(["Layout", "Navigation", "Motion", "3D & WebGL"])
  expect(row.automatic.has("Canvas")).toBe(true)
  expect(row.entry.collections).toEqual(["Hero"])
  expect(
    matches(row, {
      liked: true,
      category: "navigation",
      site: "STUDIO.TEST",
      query: "ease-out BREATHE",
      collection: "Hero",
    }),
  ).toBe(true)
  expect(matches(row, { query: "never-log-this" })).toBe(false)
  const summary = referenceSummary(project, { detail: id })
  expect(summary).toContain("Owner #1 · dark")
  expect(summary).toContain("Owner like")
  expect(summary).toContain("Pixel study 100–125 ms")
  expect(summary).toContain("+Layout")
  expect(summary).not.toContain("never-log-this")
  expect(referenceSummary(project, { site: "unrelated.test" })).toContain("No matching")
  const round = {
    number: 1,
    kind: "mockups",
    created: 0,
    brief: "",
    focus: "",
    references: [ref],
    feedback: [],
    jobs: [],
  } as const
  expect(roundReferences(project, round).join(" ")).not.toContain("Pixel study")
  expect(
    roundReferences(project, {
      ...round,
      notes: row.notes.map((n) => ({ ...n, priority: true })),
    }).join(" "),
  ).toContain("Pixel study")
})
it("paginates a single site's measurements separately from a list of references", () => {
  const item = project.references[0]?.items[0]
  if (!item) throw Error()
  const many = {
    ...project,
    references: [
      {
        name: "Loose",
        items: [
          {
            ...item,
            recordings: [1, 2, 3, 4].map((n) => ({
              ...clip,
              created: n,
              detail: { ...clip.detail, id: String(n).repeat(32) },
            })),
          },
        ],
      },
    ],
  }
  const first = referenceSummary(many, { path: ref })
  expect(first).toContain("offset 3")
  expect(first).toContain("4".repeat(32))
  expect(first).not.toContain("1".repeat(32))
  const last = referenceSummary(many, { path: ref, offset: 3 })
  expect(last).toContain("1".repeat(32))
  expect(last).not.toContain("4".repeat(32))
})

it("rejects ambiguous categories and invalid names and clears overrides without mutating earlier records", () => {
  expect(organized([], { ...entry, exclude: ["Layout"] })).toBeUndefined()
  expect(organized([], { ...entry, collections: ["   "] })).toBeUndefined()
  expect(
    Schema.is(StudioAction)({ action: "organize", entry: { ...entry, collections: ["a,b"] } }),
  ).toBe(false)
  const before = project.studio?.organization ?? []
  expect(organized(before, { path: ref, collections: [], include: [], exclude: [] })).toEqual([])
  expect(before).toHaveLength(1)
})
it("searches legacy captures, persists collections and serves the same filtered summary through MCP", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-library-")))
  const design = path.join(root, "design")
  const dir = path.join(design, ".atelier", "details")
  mkdirSync(dir, { recursive: true })
  mkdirSync(path.join(design, "references"))
  writeFileSync(path.join(design, ref), clip.url)
  writeFileSync(
    path.join(design, "references/logo.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>',
  )
  const manifest = path.join(dir, `${id}.json`)
  writeFileSync(manifest, JSON.stringify(clip))
  writeFileSync(path.join(dir, `${id}.trace.json`), JSON.stringify(trace))
  const marker = path.join(design, ".atelier/server.json")
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    expect(await waitFor(() => existsSync(marker), 12000)).toBe(true)
    const base = `http://127.0.0.1:${JSON.parse(readFileSync(marker, "utf8")).port}`
    const page = await browser.newPage()
    page.setDefaultTimeout(7500)
    await page.goto(base)
    const filter = page.getByLabel("Filter references")
    await filter.selectOption("tag/Canvas")
    const row = page.locator(".reference-row")
    await expect.poll(() => row.count()).toBe(1)
    await row.locator(".library-info summary").click()
    await row.getByText("▶ 0:00.100 · 100ms ease-out").waitFor()
    await row.getByLabel("Collections").fill("Hero, hero, Inspiration")
    await row.getByRole("button", { name: "Save", exact: true }).click()
    await filter.selectOption("collection/Hero")
    await row.getByRole("button", { name: "Layout", exact: true }).click()
    await row.getByText("Reset to auto").waitFor()
    await page.reload()
    await filter.selectOption("site/studio.test")
    await page.getByLabel("Search references").fill("EASE-OUT")
    await expect.poll(() => row.count()).toBe(1)
    await page.getByLabel("Search references").fill("never-log-this")
    await page.getByText("No matching references").waitFor()
    await page.getByText("Clear filters").click()
    await expect.poll(() => row.count()).toBe(2)
    const res = await fetch(base + Routes.studio, {
      method: "POST",
      headers: {
        ...(await instanceHeader(base)),
        origin: base,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        action: "organize",
        entry: { ...entry, path: "references/gone.svg" },
      }),
    })
    expect(res.ok).toBe(false)
    const { results } = await mcpSession(root, [
      { name: "overview", arguments: {} },
      {
        name: "overview",
        arguments: { category: "Layout", site: "studio.test", collection: "hero" },
      },
      { name: "overview", arguments: { query: "never-log-this" } },
    ])
    expect(results[0]?.content[0]?.text).toContain("## Boards")
    expect(results[1]?.content[0]?.text).toContain("Pixel study")
    expect(results[1]?.content[0]?.text).toContain('Collections "Hero", "Inspiration"')
    expect(results[1]?.content[0]?.text).not.toContain("logo.svg")
    expect(results[2]?.content[0]?.text).toContain("No matching")
    expect(readFileSync(manifest, "utf8")).toEqual(JSON.stringify(clip))
  } finally {
    await browser.close()
    await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
