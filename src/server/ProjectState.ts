// Watcher → project model → live updates (SPEC §3 "Updates", §9 FileSystem.watch traps).
// Every debounced batch rescans design/ and reconciles by content hash, so event order doesn't matter.
// The CSS is rebuilt BEFORE the new project is published.

import path from "node:path"
import { Context, Duration, Effect, FileSystem, Layer, Ref, Stream, SubscriptionRef } from "effect"
import { type FileVersion, scanProject } from "../project/model.ts"
import { DESIGN_DIR, isRuntimePath, isTempFile } from "../project/paths.ts"
import type { FrameState, Project } from "../shared/contract.ts"
import { ProjectRoot } from "./ProjectRoot.ts"
import { Styles } from "./Styles.ts"

export class ProjectState extends Context.Service<
  ProjectState,
  {
    readonly current: Effect.Effect<Project>
    /** The current project, then every change. */
    readonly changes: Stream.Stream<Project>
    readonly setFrameState: (state: FrameState) => Effect.Effect<void>
    readonly frameStates: Effect.Effect<ReadonlyMap<string, FrameState>>
    /** Rescan now (also used by tests). */
    readonly refresh: Effect.Effect<void>
  }
>()("atelier/server/ProjectState") {
  static readonly layer = Layer.effect(
    ProjectState,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* ProjectRoot
      const styles = yield* Styles
      const design = path.join(root, DESIGN_DIR)
      const name = yield* fs.readFileString(path.join(design, "atelier.json")).pipe(
        Effect.map((s) => {
          try {
            const n = (JSON.parse(s) as { name?: unknown }).name
            return typeof n === "string" && n ? n : path.basename(root)
          } catch {
            return path.basename(root)
          }
        }),
        Effect.orElseSucceed(() => path.basename(root)),
      )

      let versions: ReadonlyMap<string, FileVersion> = new Map()
      const first = yield* scanProject(root, name, versions).pipe(Effect.orDie)
      versions = first.versions
      const firstStyles = yield* styles.full
      const ref = yield* SubscriptionRef.make<Project>({ ...first.project, styles: firstStyles })
      const frameStates = yield* Ref.make<ReadonlyMap<string, FrameState>>(new Map())

      const refresh = Effect.gen(function* () {
        const scan = yield* scanProject(root, name, versions)
        versions = scan.versions
        const cssChanged = scan.changed.some((p) => p.startsWith("system/") && p.endsWith(".css"))
        const htmlChanged = scan.changed
          .filter((p) => p.endsWith(".html"))
          .map((p) => path.join(design, p))
        const before = yield* SubscriptionRef.get(ref)
        const nextStyles = cssChanged
          ? yield* styles.full
          : htmlChanged.length > 0
            ? yield* styles.incremental(htmlChanged)
            : yield* styles.state
        if (
          scan.changed.length === 0 &&
          nextStyles.version === before.styles.version &&
          nextStyles.error === before.styles.error
        )
          return
        yield* SubscriptionRef.set(ref, { ...scan.project, styles: nextStyles })
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Rescan failed; will retry on the next change", cause),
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
        Stream.runForEach(() => refresh),
        Effect.catchCause((cause) => Effect.logError("The design/ watcher stopped", cause)),
        Effect.forkScoped,
      )

      return ProjectState.of({
        current: SubscriptionRef.get(ref),
        changes: SubscriptionRef.changes(ref),
        setFrameState: (s) => Ref.update(frameStates, (m) => new Map(m).set(s.path, s)),
        frameStates: Ref.get(frameStates),
        refresh,
      })
    }),
  )
}
