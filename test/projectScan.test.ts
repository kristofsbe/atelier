import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import { scanProject, type Versions } from "../src/project/model.ts"
import { Comments } from "../src/server/Comments.ts"
import { LinkCaptures } from "../src/server/LinkCaptures.ts"
import { ProjectRoot } from "../src/server/ProjectRoot.ts"
import { ProjectState, watchDesign } from "../src/server/ProjectState.ts"
import { eventsFile, SessionLog } from "../src/server/SessionLog.ts"
import { StudioStore } from "../src/server/Studio.ts"
import { Styles } from "../src/server/Styles.ts"

it("reads only changed files, keeps frame age and detects same-size replacements", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "atelier-rescan-"))
  try {
    const design = path.join(root, "design")
    const board = "boards/01-home/a.html"
    const reference = "references/clip.webm"
    const movie = path.join(design, reference)
    const link = path.join(design, "references/site.url")
    const frame = path.join(design, board)
    const saved = new Date("2025-01-02T03:04:05Z")
    mkdirSync(path.dirname(frame), { recursive: true })
    mkdirSync(path.dirname(movie))
    writeFileSync(frame, "<title>A</title>")
    utimesSync(frame, saved, saved)
    writeFileSync(link, "https://example.org/a")
    utimesSync(link, saved, saved)
    writeFileSync(movie, "a")
    const bytes = 24 * 1024 * 1024
    truncateSync(movie, bytes)
    utimesSync(movie, saved, saved)
    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const reads: string[] = []
        const scan = (versions: Versions) =>
          scanProject(root, versions).pipe(
            Effect.provideService(FileSystem.FileSystem, {
              ...fs,
              readFile: (file) => {
                reads.push(path.relative(design, file))
                return fs.readFile(file)
              },
              stream: (file, options) => {
                reads.push(path.relative(design, file))
                return fs.stream(file, options)
              },
            }),
          )
        const initial = yield* scan(new Map())
        expect(initial.project.boards[0]?.frames[0]?.changedAt).toBe(saved.getTime())
        expect(initial.versions.get(reference)?.bytes).toBe(bytes)
        expect(initial.changedContents.has(reference)).toBe(false)
        expect(reads).toContain(reference)
        reads.length = 0

        writeFileSync(frame, "<title>B</title>")
        const next = yield* scan(initial.versions)
        expect(reads).toEqual([board])
        expect(next.changed).toEqual([board])
        expect(next.project.boards[0]?.frames[0]).toMatchObject({ title: "B", version: 2 })
        expect(next.project.references).toEqual(initial.project.references)
        expect([...next.changedContents.keys()]).toEqual([board])

        const replacement = `${movie}.new`
        writeFileSync(replacement, "b")
        truncateSync(replacement, bytes)
        utimesSync(replacement, saved, saved)
        renameSync(replacement, movie)
        writeFileSync(link, "https://example.org/b")
        utimesSync(link, saved, saved)
        const replaced = yield* scan(next.versions)
        expect(replaced.changed).toEqual([reference, "references/site.url"])
        expect(replaced.versions.get(reference)?.version).toBe(2)
        expect(replaced.project.references[0]?.items[1]?.url).toBe("https://example.org/b")
        expect(replaced.changedContents.size).toBe(0)

        utimesSync(frame, saved, saved)
        const touched = yield* scan(replaced.versions)
        expect(touched.changed).toEqual([])
        expect(touched.project.boards).toEqual(next.project.boards)
        reads.length = 0
        rmSync(link)
        const deleted = yield* scan(touched.versions)
        expect(deleted.changed).toEqual(["references/site.url"])
        expect(reads).toEqual([])
      }).pipe(Effect.provide(NodeServices.layer)),
    )
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})

it.effect("restarts a failed or closed watcher with backoff and reconciles after subscribing", () =>
  Effect.gen(function* () {
    const attempts: boolean[] = []
    const delays: number[] = []
    let scans = 0
    const fs = FileSystem.makeNoop({
      watch: (_, options) => {
        attempts.push(options?.recursive ?? false)
        if (attempts.length === 1) return Stream.die(new Error("lost watcher"))
        if (attempts.length === 2) return Stream.empty
        options?.onReady?.()
        return Stream.never
      },
    })
    yield* watchDesign(
      fs,
      "/design",
      Effect.sync(() => {
        scans++
      }),
      {
        event: (_, data) =>
          Effect.sync(() => {
            delays.push(Number(data?.retryMs))
          }),
      },
    ).pipe(Effect.forkScoped)
    yield* TestClock.adjust(749)
    expect(attempts).toEqual([true, true])
    expect(delays).toEqual([250, 500])
    expect(scans).toBe(0)
    yield* TestClock.adjust(2)
    expect(attempts).toEqual([true, true, true])
    expect(scans).toBe(1)
  }),
)

it("publishes a save missed during watcher failure and keeps watching nested edits", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-restart-")))
  try {
    const design = path.join(root, "design")
    const frame = path.join(design, "boards/home/a.html")
    const reference = "references/clip.webm"
    mkdirSync(path.dirname(frame), { recursive: true })
    mkdirSync(path.join(design, "references"))
    writeFileSync(frame, "<title>Before</title>")
    let lost = false
    const services = ProjectState.layer.pipe(
      Layer.provide(
        Layer.succeed(LinkCaptures, {
          get: Effect.succeed(new Map()),
          sync: () => Effect.void,
          start: () => Effect.succeed(false),
          updates: Stream.never,
        }),
      ),
      Layer.provide(Comments.layer),
      Layer.provide(StudioStore.layer),
      Layer.provide(Styles.layer),
      Layer.provide(SessionLog.layer),
      Layer.provide(ProjectRoot.layer(root)),
      Layer.updateService(FileSystem.FileSystem, (fs) => ({
        ...fs,
        watch: (dir, options) => {
          if (lost) return fs.watch(dir, options)
          lost = true
          writeFileSync(path.join(design, reference), "clip")
          return Stream.die(new Error("lost watcher"))
        },
      })),
      Layer.provide(NodeServices.layer),
    )
    await Effect.runPromise(
      Effect.gen(function* () {
        const state = yield* ProjectState
        yield* state.changes.pipe(
          Stream.filter((p) => p.references[0]?.items[0]?.path === reference),
          Stream.runHead,
        )
        writeFileSync(`${frame}.new`, "<title>After</title>")
        renameSync(`${frame}.new`, frame)
        yield* state.changes.pipe(
          Stream.filter((p) => p.boards[0]?.frames[0]?.title === "After"),
          Stream.runHead,
        )
        yield* state.refresh
      }).pipe(Effect.provide(services), Effect.timeout(4000)),
    )
    const changes = readFileSync(eventsFile(root), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .filter((e) => e.type === "fs.change")
    expect(changes).toHaveLength(2)
    expect(changes[0]).toMatchObject({ path: reference, version: 1, bytes: 4 })
    expect(changes[0].snapshot).toBeUndefined()
    expect(readFileSync(path.join(design, changes[1].snapshot), "utf8")).toBe(
      "<title>After</title>",
    )
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
