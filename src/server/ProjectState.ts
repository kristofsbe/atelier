// Watcher → project model → live updates (SPEC §3 "Updates", §9 FileSystem.watch traps).
// Every debounced batch rescans design/ and reconciles by content hash, so event order doesn't matter.
// The CSS is rebuilt BEFORE the new project is published. Comments and link captures are merged in.

import path from "node:path"
import {
  Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Ref,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect"
import { type ScanResult, scanProject } from "../project/model.ts"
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

// A close without an error also leaves us blind. Reconcile *after* subscription to
// include saves during startup, backoff and failed rescans, even with no later event.
export const watchDesign = (
  fs: FileSystem.FileSystem,
  design: string,
  refresh: Effect.Effect<void, unknown>,
  log: Pick<SessionLog["Service"], "event">,
) =>
  Effect.gen(function* () {
    let delay = 250
    while (true) {
      const ready = yield* Deferred.make<void>()
      const started = Date.now()
      const result = yield* Effect.suspend(() =>
        fs
          .watch(design, {
            recursive: true,
            onReady: () => Deferred.doneUnsafe(ready, Effect.void),
          })
          .pipe(
            Stream.filter((e) => {
              const rel = e.path.split(path.sep).join("/")
              return !isRuntimePath(rel) && !isTempFile(path.basename(rel))
            }),
            Stream.debounce(Duration.millis(100)),
            Stream.mergeEffect(Deferred.await(ready).pipe(Effect.andThen(refresh))),
            Stream.runForEach(() => refresh),
          ),
      ).pipe(Effect.exit)
      if (result._tag === "Failure" && Cause.hasInterruptsOnly(result.cause)) return
      if (Date.now() - started >= 30_000) delay = 250
      const cause = result._tag === "Failure" ? String(result.cause) : "Stream closed"
      yield* log.event("watcher.stopped", { cause, retryMs: delay })
      yield* Effect.logWarning(`The design/ watcher stopped. Retrying in ${delay} ms.`, cause)
      yield* Effect.sleep(delay)
      delay = Math.min(delay * 2, 10_000)
    }
  })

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
    readonly captureLink: (path: string, refresh?: boolean) => Effect.Effect<boolean>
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

      const linksOf = (project: ScanResult["project"]) =>
        project.references.flatMap((g) =>
          g.items.flatMap((r) =>
            r.kind === "link" && r.url ? [{ path: r.path, url: r.url }] : [],
          ),
        )

      const compose = (project: ScanResult["project"], s: StylesState) =>
        Effect.gen(function* () {
          const { threads, error: commentsError } = yield* comments.current
          const caps = yield* captures.get
          const references = project.references.map((g) => ({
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
            ...project,
            references,
            styles: s,
            comments: threads.map((t) => ({ ...t, anchor: currentTheme(t.anchor, references) })),
            commentsError,
            studio: stored && {
              ...stored,
              feedback: stored.feedback.map((f) => ({
                ...f,
                anchor: currentTheme(f.anchor, references),
              })),
            },
          } satisfies Project
        })

      let { project: lastScan, versions } = yield* scanProject(root, new Map()).pipe(
        Effect.retry({ times: 2, delay: 100 }),
        Effect.orDie,
      )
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
        if (scan.changed.length === 0) {
          versions = scan.versions
          return
        }
        for (const p of scan.changed) {
          const data = scan.changedContents.get(p)
          const file = scan.versions.get(p)
          const snapshot = data && file ? yield* log.snapshot(p, file.version, data) : undefined
          yield* log.event(
            "fs.change",
            file
              ? { path: p, version: file.version, bytes: file.bytes, snapshot }
              : { path: p, removed: true },
          )
        }
        if (scan.changed.includes("comments.json")) yield* comments.reload
        if (scan.changed.some((p) => p.startsWith("references/")))
          yield* captures.sync(linksOf(scan.project))
        const cssChanged = scan.changed.some((p) => p.startsWith("system/") && p.endsWith(".css"))
        const htmlChanged = scan.changed
          .filter((p) => p.endsWith(".html"))
          .map((p) => path.join(design, p))
        const nextStyles = cssChanged
          ? yield* timedStyles("full", styles.full)
          : htmlChanged.length > 0
            ? yield* timedStyles("incremental", styles.incremental(htmlChanged), htmlChanged.length)
            : yield* styles.state
        const next = yield* compose(scan.project, nextStyles)
        yield* SubscriptionRef.set(ref, next)
        versions = scan.versions
        lastScan = scan.project
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs), lock.withPermit)

      yield* watchDesign(fs, design, refresh, log).pipe(Effect.forkScoped)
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
        refresh: refresh.pipe(
          Effect.catchCause((cause) => log.event("rescan.failed", { cause: String(cause) })),
        ),
        captureLink: (p, refresh) =>
          lock.withPermit(captures.start(p, refresh).pipe(Effect.tap(() => republish))),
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
