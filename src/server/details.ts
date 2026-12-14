import path from "node:path"
import { Effect, FileSystem, Schema } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import {
  detailPath,
  motionPath,
  Recording,
  sheetPath,
  sourcePath,
  Trace,
  tracePath,
} from "../shared/contract.ts"
import { videoStats } from "../shared/webm.ts"
import { clipSignals } from "./clipSignals.ts"
import type { Inspection } from "./inspect.ts"
import type { SourceHistory } from "./source.ts"

// Publish the manifest last. Stills, style samples and recordings all survive without a note.
export const saveDetail = Effect.fn("saveDetail")(function* (
  design: string,
  recording: Recording,
  result: Inspection<SourceHistory | undefined>,
) {
  const fs = yield* FileSystem.FileSystem
  const runtime = path.join(design, ".atelier")
  if ((yield* fs.realPath(runtime)) !== runtime)
    return yield* Effect.fail(new Error("Invalid runtime folder."))
  const dir = path.join(runtime, "details")
  yield* fs.makeDirectory(dir, { recursive: true })
  if ((yield* fs.realPath(dir)) !== dir)
    return yield* Effect.fail(new Error("Invalid details folder."))
  const save = (rel: string, data: string | Uint8Array) => writeAtomic(path.join(design, rel), data)
  const { detail, png, clip } = result
  yield* save(detailPath(detail), png)
  if (clip?.source) {
    const privateDir = path.join(runtime, "source")
    yield* fs.makeDirectory(privateDir, { recursive: true })
    if ((yield* fs.realPath(privateDir)) !== privateDir)
      return yield* Effect.fail(new Error("Invalid source folder."))
    yield* writeAtomic(
      path.join(design, sourcePath(detail)),
      JSON.stringify(clip.source, null, 2),
      { mode: 0o600 },
    )
  }
  if (clip) {
    yield* save(motionPath(detail), clip.video)
    yield* save(sheetPath(detail), clip.sheet)
    const trace = { ...clip.trace, video: videoStats(clip.video, detail.motion?.ms ?? 0) }
    yield* save(tracePath(detail), JSON.stringify(trace))
    recording = { ...recording, signals: clipSignals(trace, detail.motion?.ms ?? 0) }
  }
  yield* save(`.atelier/details/${detail.id}.json`, JSON.stringify(recording))
  return recording
})

export const detailsIn = (design: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = path.join(design, ".atelier", "details")
    const list: Recording[] = []
    if ((yield* fs.realPath(dir)) !== dir) return list
    for (const name of yield* fs.readDirectory(dir)) {
      if (!/^[a-f0-9]{32}\.json$/.test(name)) continue
      const file = path.join(dir, name)
      yield* Effect.gen(function* () {
        if ((yield* fs.realPath(file)) !== file) return
        const r = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Recording))(
          yield* fs.readFileString(file),
        )
        if (r.detail.source !== "still" || name !== `${r.detail.id}.json`) return
        // Build a bounded in-memory index for pre-library captures. Never
        // rewrite their files or hide a usable clip if its trace went missing.
        const motion = r.detail.motion
        if (motion && !r.signals) {
          const signals = yield* Effect.gen(function* () {
            const trace = path.join(design, tracePath(r.detail))
            if ((yield* fs.realPath(trace)) !== trace) return
            const stat = yield* fs.stat(trace)
            if (stat.type !== "File" || stat.size > 20_000_000n) return
            const t = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Trace))(
              yield* fs.readFileString(trace),
            )
            return clipSignals(t, motion.ms)
          }).pipe(Effect.orElseSucceed(() => undefined))
          if (signals) {
            list.push({ ...r, signals })
            return
          }
        }
        list.push(r)
      }).pipe(Effect.ignore)
    }
    return list.sort((a, b) => b.created - a.created)
  }).pipe(Effect.orElseSucceed(() => [] as Recording[]))
