import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem } from "effect"
import { ProjectRoot } from "../src/server/ProjectRoot.ts"
import { SessionLog } from "../src/server/SessionLog.ts"
import { StudioStore } from "../src/server/Studio.ts"
import type { Project } from "../src/shared/contract.ts"
import { implementationHandoff } from "../src/shared/rounds.ts"

const queue = {
  action: "round",
  kind: "mockups",
  brief: "Local journal",
  focus: "Hero",
  directions: ["Graphic", "Editorial"],
} as const
const claim = { action: "claim", job: "1A", agent: "Fern", round: 1 } as const
const anchor = {
  kind: "element",
  path: "boards/home/first.html",
  selector: "#hero",
  dataName: null,
  html: "<h1>Home</h1>",
  box: { x: 0, y: 1, width: 40, height: 20 },
} as const
const fixture = (
  run: (store: typeof StudioStore.Service, p: Project) => Effect.Effect<void, unknown>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "atelier-studio-" }),
    )
    yield* fs.makeDirectory(path.join(root, "design"))
    const project: Project = {
      root,
      name: "Test",
      studio: null,
      system: [],
      designMd: null,
      systemDocs: [],
      styles: { version: 1, error: null },
      references: [
        {
          name: "Loose",
          items: ["a", "b", "c"].map((name) => ({
            name,
            path: `references/${name}.png`,
            version: 1,
            changedAt: 1,
            kind: "image",
          })),
        },
      ],
      boards: [
        {
          name: "home",
          frames: [
            {
              path: anchor.path,
              title: "Home",
              board: "home",
              agent: "first",
              size: { width: 1440, height: 900 },
              version: 1,
              changedAt: 1,
            },
          ],
        },
      ],
      comments: ["Keep the serif", "Ignore this"].map((text, i) => ({
        id: String(i),
        number: i + 1,
        anchor,
        status: i ? "open" : "resolved",
        createdAt: 1,
        messages: [{ author: "owner", at: 1, text }],
      })),
    }
    yield* Effect.gen(function* () {
      yield* run(yield* StudioStore, project)
    }).pipe(
      Effect.provide(StudioStore.layer),
      Effect.provide(SessionLog.layer),
      Effect.provide(ProjectRoot.layer(root)),
    )
  }).pipe(Effect.provide(NodeServices.layer))

it.effect("serializes claim races and permits only exact retries without replacing the file", () =>
  fixture((store, p) =>
    Effect.gen(function* () {
      yield* store.change(queue, p)
      for (const agent of ["", " OwNeR ", "x\ny"])
        yield* Effect.flip(store.change({ ...claim, agent }, p))
      const race = yield* Effect.all(
        ["Fern", "Ridge"].map((agent) => Effect.exit(store.change({ ...claim, agent }, p))),
        { concurrency: "unbounded" },
      )
      expect(race.filter((r) => r._tag === "Success")).toHaveLength(1)
      const job = (yield* store.current)?.rounds[0]?.jobs[0]
      if (!job?.agent) throw Error("missing winner")
      const agent = job.agent
      expect(job.claimedAt).toBeGreaterThan(0)
      const file = path.join(p.root, "design/rounds.json")
      const before = statSync(file).ino
      expect(yield* store.change({ ...claim, agent: ` ${agent} ` }, p)).toEqual(job)
      expect(statSync(file).ino).toBe(before)
      yield* Effect.flip(store.change({ ...claim, agent: agent.toLowerCase() }, p))
      yield* Effect.flip(store.change({ ...claim, job: "1B", agent: agent.toUpperCase() }, p))
      yield* Effect.flip(store.change({ action: "claim", round: 1, agent }, p))
      expect((yield* store.current)?.rounds[0]?.jobs[1]?.agent).toBeNull()
    }),
  ),
)

it.effect("races one label across jobs and preserves files on release and guarded reopen", () =>
  fixture((store, p) =>
    Effect.gen(function* () {
      yield* store.change(queue, p)
      const race = yield* Effect.all(
        ["1A", "1B"].map((job) => Effect.exit(store.change({ ...claim, job }, p))),
        { concurrency: "unbounded" },
      )
      expect(race.filter((r) => r._tag === "Success")).toHaveLength(1)
      const winner = (yield* store.current)?.rounds[0]?.jobs.find((j) => j.agent)
      if (!winner?.agent || !winner.outputs[0]) throw Error("missing assignment")
      const job = winner.id
      const release = {
        action: "release",
        job,
        agent: winner.agent,
        claimedAt: winner.claimedAt,
      } as const
      yield* store.change(release, p)
      yield* store.change({ ...claim, job }, p)
      yield* Effect.flip(store.change(release, p))
      const output = path.join(p.root, "design", winner.outputs[0])
      mkdirSync(path.dirname(output), { recursive: true })
      writeFileSync(output, "Keep me")
      const finish = { ...claim, job, action: "finish" } as const
      yield* Effect.flip(store.change({ ...finish, agent: "fern" }, p))
      yield* store.change(finish, p)
      yield* Effect.flip(store.change({ ...claim, job }, p))
      const finished = (yield* store.current)?.rounds[0]?.jobs.find((j) => j.id === job)?.finished
      if (!finished) throw Error("not finished")
      const reopen = { action: "reopen", job, agent: winner.agent, finished } as const
      yield* Effect.flip(store.change({ ...reopen, agent: "other" }, p))
      yield* Effect.flip(store.change({ ...reopen, finished: finished - 1 }, p))
      const reopened = yield* store.change(reopen, p)
      expect(reopened).toMatchObject({ agent: null, finished: null })
      expect(reopened).not.toHaveProperty("claimedAt")
      yield* Effect.flip(store.change(reopen, p))
      yield* store.change({ ...claim, job }, p)
      yield* store.change(finish, p)
      yield* Effect.flip(store.change(reopen, p))
      expect(readFileSync(output, "utf8")).toBe("Keep me")
    }),
  ),
)

it.effect("freezes collections, likes, pick explanations and status in both planners", () =>
  fixture((store, p) =>
    Effect.gen(function* () {
      const entry = { path: "references/a.png", include: [], exclude: [], collections: ["Type"] }
      yield* store.change({ action: "organize", entry }, p)
      yield* store.change(
        { action: "feedback", feedback: { anchor, picked: true, verdict: "like" } },
        p,
      )
      yield* store.change(
        {
          action: "feedback",
          feedback: {
            anchor: { ...anchor, selector: "#other" },
            picked: false,
            verdict: "dislike",
          },
        },
        p,
      )
      const like = {
        anchor: { kind: "item", path: "references/b.png", point: null },
        picked: false,
        verdict: "like",
      } as const
      yield* store.change({ action: "feedback", feedback: like }, p)
      yield* Effect.flip(store.change({ ...queue, collections: ["Missing"] }, p))
      mkdirSync(path.join(p.root, "design/system/round-02"), { recursive: true })
      for (const kind of ["mockups", "system"] as const) {
        yield* store.change(
          { ...queue, kind, liked: true, collections: ["Type"], excludeNoteIds: ["1"] },
          p,
        )
      }
      yield* store.change({ action: "organize", entry: { ...entry, collections: [] } }, p)
      yield* store.change({ action: "feedback", feedback: { ...like, verdict: null } }, p)
      const studio = yield* store.current
      expect(studio?.rounds).toHaveLength(2)
      for (const round of studio?.rounds ?? []) {
        expect(round).toMatchObject({
          collections: ["Type"],
          liked: true,
          priorityReferences: ["references/a.png", "references/b.png"],
        })
        expect(round.references).toHaveLength(3)
        expect(round.notes).toMatchObject([
          { id: "0", status: "resolved", text: "Keep the serif", priority: false },
        ])
        expect(round.feedback[0]?.anchor).toEqual(anchor)
        expect(round.feedback[1]?.anchor).toMatchObject({ html: "" })
      }
      expect(studio?.feedback[1]?.anchor).toMatchObject({ html: anchor.html })
      const system = studio?.rounds[1]
      if (!system) throw Error("missing system")
      const text = implementationHandoff(p.root, system)
      for (const name of ["theme.css", "components.html", "specimen.html", "DESIGN.md"])
        expect(text).toContain(`design/system/round-02-new/${name}`)
      expect(text).toContain("design/boards/home/first.html · #hero")
      expect(text).toContain("Keep the serif")
      expect(text).not.toContain("Ignore this")
    }),
  ),
)
