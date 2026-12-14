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
import { expect, it } from "vitest"
import { renderWork } from "../src/server/history.ts"
import { startServer } from "../src/server/main.ts"
import { renderOverview } from "../src/server/Tools.ts"
import type { Project, Recording, Round, Thread } from "../src/shared/contract.ts"
import { connect, waitFor } from "./client.ts"

const box = { x: 0, y: 0, width: 400, height: 300 }
const job = {
  id: "1A",
  direction: "Try a large title",
  outputs: ["boards/round-01/1A.html"],
  agent: "Willow",
  finished: null,
}
const ref = "references/example.url"
const clip: Recording = {
  path: ref,
  created: 1,
  theme: "dark",
  url: "https://example.test/",
  detail: { id: "a".repeat(32), box, motion: { box, ms: 1000, fromStart: false }, source: "still" },
}
const round: Round = {
  number: 1,
  kind: "mockups",
  created: 1,
  brief: "Frozen brief",
  focus: "Typography",
  jobs: [job],
  references: [ref],
  feedback: [],
}
const project: Project = {
  root: "/trial",
  name: "Trial",
  boards: [
    {
      name: "round-01",
      frames: [
        {
          board: "round-01",
          path: "boards/round-01/1A.html",
          agent: "1A",
          title: "A",
          size: box,
          version: 1,
          changedAt: 1,
        },
      ],
    },
  ],
  system: [],
  systemDocs: [],
  designMd: null,
  styles: { version: 0, error: null },
  studio: { version: 1, brief: "Current brief", rounds: [round], feedback: [] },
  comments: [],
  references: [
    {
      name: "Loose",
      items: [
        {
          name: "Example",
          kind: "link",
          path: ref,
          url: clip.url,
          version: 1,
          changedAt: 1,
          recordings: [clip],
        },
      ],
    },
  ],
}

it("keeps whole-page clips visible, precise timed calls intact and dispatched priorities independent of live organization", () => {
  const note = {
    id: "c",
    number: 1,
    text: "Keep this",
    status: "resolved",
    priority: true,
    anchor: { kind: "item", path: ref, theme: "dark", point: null },
  } as const
  const render = (r: Round) => renderWork(project, r, job, 0, () => undefined, new Set())
  expect(render({ ...round, notes: [note] })).toContain(
    JSON.stringify({ path: ref, detail: clip.detail.id, motion: true }),
  )
  const focused = render({
    ...round,
    collections: ["Original"],
    liked: true,
    priorityReferences: [ref],
  })
  expect(focused).toContain("Original")
  expect(focused).toContain("liked")
  expect(focused).toContain(clip.detail.id)
  const moment = { startMs: 150, endMs: 400, targetId: 4, region: box }
  const timed = render({
    ...round,
    notes: [{ ...note, anchor: { ...note.anchor, detail: { ...clip.detail, moment } } }],
  })
  expect(timed).toContain(
    JSON.stringify({ path: ref, theme: "dark", detail: clip.detail.id, ...moment }),
  )
  expect(timed).toContain("resolved")
  const index = renderOverview(project, new Set())
  expect(index).toContain("agent Willow")
  expect(index).toContain("1 saved detail")
  expect(index).not.toContain(clip.detail.id)
})

it("shows how to reach clips beyond the first three on a priority page", () => {
  const item = project.references[0]?.items[0]
  if (!item) throw Error()
  const recordings = Array.from({ length: 5 }, (_, i) => ({
    ...clip,
    created: i,
    detail: { ...clip.detail, id: String(i).repeat(32) },
  }))
  const p = { ...project, references: [{ name: "Loose", items: [{ ...item, recordings }] }] }
  const r = { ...round, priorityReferences: [ref] }
  const result = renderWork(p, r, job, 0, () => undefined, new Set())
  expect(result).toContain("4".repeat(32))
  expect(result).not.toContain("0".repeat(32))
  expect(result).toContain(JSON.stringify({ path: ref, offset: 3 }))
})

const threads: Thread[] = Array.from({ length: 30 }, (_, i) => ({
  id: `c-${i}`,
  number: i + 1,
  status: i === 0 ? "resolved" : "open",
  createdAt: 1,
  anchor: {
    kind: "element",
    path: "boards/old/frame.html",
    selector: `#item-${i}`,
    dataName: null,
    box,
    html: `${"x".repeat(4080)}end-of-snapshot`,
  },
  messages: [{ author: "owner", at: 1, text: `Feedback ${i}` }],
}))
const feedback = threads.slice(0, 20).map(({ anchor }, i) => ({
  anchor,
  picked: i === 0,
  verdict: i === 0 || i % 2 ? ("like" as const) : ("dislike" as const),
}))
const first = threads[0]
if (!first) throw Error()
const frozen = {
  ...round,
  feedback,
  notes: [{ ...first, text: "Exact priority", priority: true }],
  jobs: [{ ...job, agent: null }],
}

it("uses the saved element when a selector now points elsewhere", () => {
  const text = renderWork(
    project,
    { ...frozen, feedback: feedback.slice(0, 1) },
    job,
    0,
    () => "Changed since selection",
    new Set(),
  )
  expect(text).toContain("Changed since selection")
  expect(text).not.toContain('"selector":')
  expect(text).toContain("Saved element")
})

it("bounds claim and comments over stdio, recovers the claim and pages frozen and live details without writes", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-compact-")))
  const design = path.join(root, "design")
  mkdirSync(design)
  const file = path.join(design, "rounds.json")
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      brief: `${"A".repeat(13000)}end-of-project-brief`,
      feedback,
      rounds: [
        frozen,
        {
          ...round,
          number: 2,
          brief: `${"🌿".repeat(15000)}end-of-brief`,
          jobs: [{ ...job, id: "2A", outputs: ["boards/round-02/2A.html"], agent: null }],
        },
      ],
    }),
  )
  writeFileSync(
    path.join(design, "comments.json"),
    JSON.stringify({
      version: 1,
      threads: [
        {
          ...first,
          messages: [
            ...first.messages,
            { author: "Fern", at: 2, text: `${"y".repeat(21000)}end-of-message` },
          ],
        },
        ...threads.slice(1),
      ],
    }),
  )
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  let client: Awaited<ReturnType<typeof connect>> | undefined
  try {
    expect(await waitFor(() => existsSync(path.join(design, ".atelier/server.json")), 12000)).toBe(
      true,
    )
    client = await connect(root)
    const { call } = client
    const text = async (tool: string, params: Record<string, unknown>) => {
      const response = await call(tool, params)
      const content = response?.content[0]?.text ?? ""
      expect(response?.isError, content.slice(0, 300)).not.toBe(true)
      expect(content.length).toBeGreaterThan(0)
      expect(content.length).toBeLessThan(17000)
      return content
    }
    const pages = async (tool: string, params: Record<string, unknown>) => {
      let result = ""
      let offset = 0
      for (;;) {
        const body = await text(tool, { ...params, offset })
        const more = body.match(/\n\nContinue with .* and offset (\d+)\.$/)
        if (!more) return result + body
        result += body.slice(0, more.index)
        expect(Number(more[1])).toBeGreaterThan(offset)
        offset = Number(more[1])
      }
    }
    const claim = { action: "claim", round: 1, job: "1A", agent: "Willow" }
    const summary = await text("work", claim)
    expect(summary.length).toBeLessThan(6000)
    expect(summary).toContain("Exact priority")
    expect(summary).toContain("Feedback 29")
    expect(summary).not.toContain("end-of-snapshot")
    expect(await text("work", claim)).toEqual(summary)
    const saved = readFileSync(file, "utf8")
    expect(await text("work", { ...claim, action: "read", pick: 1 })).toContain("end-of-snapshot")
    const listing = await text("comments", { status: "all" })
    expect(listing.length).toBeLessThan(6000)
    expect(listing).not.toContain("end-of-snapshot")
    expect(listing).toContain("Feedback 29")
    const thread = await pages("comments", { id: "1" })
    expect(thread).toContain("end-of-snapshot")
    expect(thread).toContain(`${"y".repeat(21000)}end-of-message`)
    const long = await pages("work", { ...claim, action: "read", round: 2, job: "2A" })
    expect(long).toContain(`${"🌿".repeat(15000)}end-of-brief`)
    expect(await text("overview", {})).toContain("2A · queued")
    const index = await pages("overview", {})
    expect(index).toContain(`${"A".repeat(13000)}end-of-project-brief`)
    expect(index).toContain("1A · claimed Willow")
    expect(readFileSync(file, "utf8")).toEqual(saved)
    expect((await call("reply", { agent: "  OwNeR  ", id: "1", text: "Spoof" }))?.isError).toBe(
      true,
    )
    expect(await text("guide", { topic: "recordings" })).toContain("startMs")
    expect(await text("guide", { topic: "design-system" })).toContain("theme.css")
    expect(client.instructions).toContain("atMs")
    expect(client.instructions.length).toBeLessThan(3000)
  } finally {
    await client?.close()
    await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
