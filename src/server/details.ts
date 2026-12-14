import path from "node:path"
import { Effect, FileSystem, Schema } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import {
  detailPath,
  motionPath,
  Recording,
  sheetPath,
  sourcePath,
  tracePath,
} from "../shared/contract.ts"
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
    yield* save(tracePath(detail), JSON.stringify(clip.trace))
  }
  yield* save(`.atelier/details/${detail.id}.json`, JSON.stringify(recording))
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
        if (r.detail.source === "still" && name === `${r.detail.id}.json`) list.push(r)
      }).pipe(Effect.ignore)
    }
    return list.sort((a, b) => b.created - a.created)
  }).pipe(Effect.orElseSucceed(() => [] as Recording[]))
