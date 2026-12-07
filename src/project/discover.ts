// Find the project: walk up from `start` looking for design/atelier.json (SPEC §2, §4).

import path from "node:path"
import { Effect, FileSystem, Option } from "effect"
import { DESIGN_DIR } from "./paths.ts"

export const markerPath = (root: string) => path.join(root, DESIGN_DIR, "atelier.json")

export const findProjectRoot = Effect.fn("findProjectRoot")(function* (start: string) {
  const fs = yield* FileSystem.FileSystem
  let dir = path.resolve(start)
  for (;;) {
    if (yield* fs.exists(markerPath(dir)).pipe(Effect.orElseSucceed(() => false))) {
      return Option.some(yield* fs.realPath(dir).pipe(Effect.orElseSucceed(() => dir)))
    }
    const parent = path.dirname(dir)
    if (parent === dir) return Option.none<string>()
    dir = parent
  }
})
