// Watcher → project model → live updates (SPEC §3 "Updates", §9 FileSystem.watch traps).
// Every debounced batch rescans design/ and reconciles by content hash, so event order doesn't matter.
// The CSS is rebuilt BEFORE the new project is published. Comments and link captures are merged in.

import path from "node:path"
import {
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Ref,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect"
import { type FileVersion, type ScanResult, scanProject } from "../project/model.ts"
import { DESIGN_DIR, isRuntimePath, isTempFile } from "../project/paths.ts"
import type { FrameState, Project, Recording, Styles as StylesState } from "../shared/contract.ts"
import { currentTheme } from "../shared/rounds.ts"
import { Comments } from "./Comments.ts"
import { detailsIn } from "./details.ts"
import { LinkCaptures } from "./LinkCaptures.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { type Edit, EditError, editRecording } from "./recordingEdits.ts"
import { SessionLog } from "./SessionLog.ts"
import { StudioStore } from "./Studio.ts"
import { Styles } from "./Styles.ts"

const SNAPSHOT = /^(boards|system)\/.*\.(html|css|md)$/

export class ProjectState extends Context.Service<
  ProjectState,
  {
    readonly current: Effect.Effect<Project>
    /** The current project, then every change. */
    readonly changes: Stream.Stream<Project>
    readonly setFrameState: (state: FrameState) => Effect.Effect<void>
    readonly frameStates: Effect.Effect<ReadonlyMap<string, FrameState>>
    /** Rescan now (after the server changes files itself, and in tests). */
    readonly refresh: Effect.Effect<void>
    readonly captureLink: (path: string) => Effect.Effect<boolean>
    readonly editDetail: (change: Edit) => Effect.Effect<string, EditError>
    readonly addDetail: (r: Recording) => Effect.Effect<void>
    /** Re-publish without rescanning (comments or captures changed in memory). */
    readonly republish: Effect.Effect<void>
  }
>()("atelier/server/ProjectState") {
  static readonly layer = Layer.effect(
    ProjectState,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* ProjectRoot
      const styles = yield* Styles
      const studio = yield* StudioStore
      const lock = yield* Semaphore.make(1)
      const comments = yield* Comments
      const captures = yield* LinkCaptures
      const log = yield* SessionLog
      const design = path.join(root, DESIGN_DIR)

      const saved = yield* detailsIn(design)
      const timedStyles = (
        mode: "full" | "incremental",
        run: Effect.Effect<StylesState>,
        files?: number,
      ) =>
        Effect.gen(function* () {
          const started = Date.now()
          const result = yield* run
          yield* log.event("styles.build", {
            mode,
            ms: Date.now() - started,
            version: result.version,
            error: result.error,
            files,
          })
          return result
        })

      const linksOf = (scan: ScanResult) =>
        scan.project.references.flatMap((g) =>
          g.items.flatMap((r) =>
            r.kind === "link" && r.url ? [{ path: r.path, url: r.url }] : [],
          ),
        )

      const compose = (scan: ScanResult, s: StylesState) =>
        Effect.gen(function* () {
          const threads = yield* comments.threads
          const caps = yield* captures.get
          const references = scan.project.references.map((g) => ({
            ...g,
            items: g.items.map((r) => {
              const c = caps.get(r.path)
              if (!r.url) return r
              const items = saved.filter((v) => v.path === r.path && v.url === r.url)
              const recordings = items.filter((v) => v.detail.motion)
              const details = items.filter((v) => !v.detail.motion)
              return {
                ...r,
                capture: c,
                ...(recordings.length ? { recordings } : {}),
                ...(details.length ? { details } : {}),
              }
            }),
          }))
          const stored = yield* studio.current
          return {
            ...scan.project,
            references,
            styles: s,
            comments: threads.map((t) => ({ ...t, anchor: currentTheme(t.anchor, references) })),
            studio: stored && {
              ...stored,
              feedback: stored.feedback.map((f) => ({
                ...f,
                anchor: currentTheme(f.anchor, references),
              })),
            },
          } satisfies Project
        })

      let versions: ReadonlyMap<string, FileVersion> = new Map()
      let lastScan = yield* scanProject(root, versions).pipe(Effect.orDie)
      versions = lastScan.versions
      yield* captures.sync(linksOf(lastScan))
      const ref = yield* SubscriptionRef.make<Project>(
        yield* compose(lastScan, yield* timedStyles("full", styles.full)),
      )
      const frameStates = yield* Ref.make<ReadonlyMap<string, FrameState>>(new Map())

      const republish = Effect.gen(function* () {
        const before = yield* SubscriptionRef.get(ref)
        yield* SubscriptionRef.set(ref, yield* compose(lastScan, before.styles))
      })

      const refresh = Effect.gen(function* () {
        const scan = yield* scanProject(root, versions)
        versions = scan.versions
        lastScan = scan
        for (const p of scan.changed) {
          const data = scan.changedContents.get(p)
          const version = versions.get(p)?.version ?? 0
          const snapshot =
            data && SNAPSHOT.test(p) ? yield* log.snapshot(p, version, data) : undefined
          yield* log.event(
            "fs.change",
            data ? { path: p, version, bytes: data.length, snapshot } : { path: p, removed: true },
          )
        }
        if (scan.changed.includes("comments.json")) yield* comments.reload
        yield* captures.sync(linksOf(scan))
        const cssChanged = scan.changed.some((p) => p.startsWith("system/") && p.endsWith(".css"))
        const htmlChanged = scan.changed
          .filter((p) => p.endsWith(".html"))
          .map((p) => path.join(design, p))
        const before = yield* SubscriptionRef.get(ref)
        const nextStyles = cssChanged
          ? yield* timedStyles("full", styles.full)
          : htmlChanged.length > 0
            ? yield* timedStyles("incremental", styles.incremental(htmlChanged), htmlChanged.length)
            : yield* styles.state
        if (
          scan.changed.length === 0 &&
          nextStyles.version === before.styles.version &&
          nextStyles.error === before.styles.error
        ) {
          return
        }
        yield* SubscriptionRef.set(ref, yield* compose(scan, nextStyles))
      }).pipe(
        Effect.catchCause((cause) =>
          log
            .event("rescan.failed", { cause: String(cause) })
            .pipe(
              Effect.andThen(
                Effect.logWarning("Rescan failed; will retry on the next change", cause),
              ),
            ),
        ),
        Effect.provideService(FileSystem.FileSystem, fs),
      )

      // design/ is watched recursively (nested files report nothing otherwise). Ignore .atelier/ and temp files.
      yield* fs.watch(design, { recursive: true }).pipe(
        Stream.filter((e) => {
          const rel = e.path.split(path.sep).join("/")
          return !isRuntimePath(rel) && !isTempFile(path.basename(rel))
        }),
        Stream.debounce(Duration.millis(100)),
        Stream.runForEach(() => lock.withPermit(refresh)),
        Effect.catchCause((cause) =>
          log
            .event("watcher.stopped", { cause: String(cause) })
            .pipe(Effect.andThen(Effect.logError("The design/ watcher stopped", cause))),
        ),
        Effect.forkScoped,
      )
      // Finished link captures are merged in without a rescan.
      yield* captures.updates.pipe(
        Stream.runForEach(() => lock.withPermit(republish)),
        Effect.forkScoped,
      )

      return ProjectState.of({
        current: SubscriptionRef.get(ref),
        changes: SubscriptionRef.changes(ref),
        setFrameState: (s) =>
          Ref.modify(frameStates, (m) => [m.get(s.path), new Map(m).set(s.path, s)] as const).pipe(
            Effect.flatMap((prev) =>
              prev && prev.height === s.height && prev.usesVh === s.usesVh
                ? Effect.void
                : log.event("frame.state", { ...s }),
            ),
          ),
        frameStates: Ref.get(frameStates),
        refresh: lock.withPermit(refresh),
        captureLink: (p) => lock.withPermit(captures.start(p).pipe(Effect.tap(() => republish))),
        editDetail: (change) =>
          lock.withPermit(
            Effect.gen(function* () {
              const project = yield* SubscriptionRef.get(ref)
              const index = saved.findIndex(
                (r) => r.path === change.path && r.detail.id === change.detail,
              )
              const current = saved[index]
              if (
                !current ||
                !project.references.some((g) =>
                  g.items.some((r) => r.path === current.path && r.url === current.url),
                )
              )
                return yield* new EditError({
                  message: "No saved capture matches this path and detail ID.",
                })
              const { next, message } = yield* editRecording(
                design,
                current,
                change,
                comments,
              ).pipe(
                Effect.provideService(FileSystem.FileSystem, fs),
                Effect.mapError((e) =>
                  e instanceof EditError
                    ? e
                    : new EditError({
                        message:
                          "Could not update this capture. Check the original recording and file permissions.",
                      }),
                ),
              )
              saved[index] = current.signals ? { ...next, signals: current.signals } : next
              yield* republish
              return message
            }),
          ),
        addDetail: (r) =>
          lock.withPermit(
            Effect.gen(function* () {
              saved.unshift(r)
              yield* republish
            }),
          ),
        republish: lock.withPermit(republish),
      })
    }),
  )
}
