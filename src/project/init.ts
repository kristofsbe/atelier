// Create design/ with the starter files (SPEC §2, §6). Never overwrites existing files.

import path from "node:path"
import { Effect, FileSystem } from "effect"
import { templatesDir } from "../root.ts"
import { writeAtomic } from "./atomic.ts"
import { markerPath } from "./discover.ts"
import { DESIGN_DIR } from "./paths.ts"

const FOLDERS = ["references", "system", "assets", "boards", ".atelier"] as const

export const initProject = Effect.fn("initProject")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const design = path.join(root, DESIGN_DIR)
  for (const folder of FOLDERS)
    yield* fs.makeDirectory(path.join(design, folder), { recursive: true })

  // Copy the starter design files (system/*), skipping any that already exist.
  const source = path.join(templatesDir, "design")
  const files = yield* fs.readDirectory(source, { recursive: true })
  for (const rel of files) {
    const from = path.join(source, rel)
    if ((yield* fs.stat(from)).type !== "File") continue
    const to = path.join(design, rel)
    if (yield* fs.exists(to)) continue
    yield* fs.makeDirectory(path.dirname(to), { recursive: true })
    yield* writeAtomic(to, yield* fs.readFile(from))
  }
  yield* ensureRuntimeDir(root)
  if (!(yield* fs.exists(markerPath(root)))) {
    yield* writeAtomic(
      markerPath(root),
      `${JSON.stringify({ name: path.basename(root) }, null, 2)}\n`,
    )
  }
})

/** design/.atelier/ ignores itself through its own .gitignore (V-18). */
export const ensureRuntimeDir = Effect.fn("ensureRuntimeDir")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const dir = path.join(root, DESIGN_DIR, ".atelier")
  yield* fs.makeDirectory(dir, { recursive: true })
  const ignore = path.join(dir, ".gitignore")
  if (!(yield* fs.exists(ignore))) yield* writeAtomic(ignore, "*\n")
})
