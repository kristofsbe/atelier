// Create design/ with the starter files (SPEC §2, §6). Never overwrites existing files.

import path from "node:path"
import { Effect, FileSystem, Schema } from "effect"
import { templatesDir } from "../root.ts"
import { writeAtomic } from "./atomic.ts"
import { markerPath } from "./discover.ts"
import { DESIGN_DIR } from "./paths.ts"

class InitError extends Schema.TaggedError<InitError>()("InitError", { message: Schema.String }) {}

const localDirectory = Effect.fn(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(dir, { recursive: true })
  if ((yield* fs.lstat(dir)).type !== "Directory")
    return yield* new InitError({ message: `Expected a local directory at ${dir}.` })
})

/** Before claiming the project, create only the two directories needed for the lock. */
export const prepareRuntimeDir = Effect.fn(function* (root: string) {
  const design = path.join(root, DESIGN_DIR)
  const runtime = path.join(design, ".atelier")
  yield* localDirectory(design)
  yield* localDirectory(runtime)
  return runtime
})

// A dangling symlink is still an existing entry. Never replace one with a starter file.
const missing = Effect.fn(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.lstat(file).pipe(
    Effect.as(false),
    Effect.catchIf(
      (e) => e.reason._tag === "NotFound",
      () => Effect.succeed(true),
    ),
  )
})

export const initProject = Effect.fn("initProject")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const design = path.join(root, DESIGN_DIR)
  yield* ensureRuntimeDir(root)
  for (const folder of ["references", "system", "assets", "boards"])
    yield* localDirectory(path.join(design, folder))

  // Copy the starter design files (system/*), skipping any that already exist.
  const source = path.join(templatesDir, "design")
  const files = yield* fs.readDirectory(source, { recursive: true })
  for (const rel of files) {
    const from = path.join(source, rel)
    if ((yield* fs.stat(from)).type !== "File") continue
    const to = path.join(design, rel)
    if (!(yield* missing(to))) continue
    yield* localDirectory(path.dirname(to))
    yield* writeAtomic(to, yield* fs.readFile(from))
  }
  if (yield* missing(markerPath(root))) {
    yield* writeAtomic(
      markerPath(root),
      `${JSON.stringify({ name: path.basename(root) }, null, 2)}\n`,
    )
  }
})

/** design/.atelier/ ignores itself through its own .gitignore (V-18). */
export const ensureRuntimeDir = Effect.fn("ensureRuntimeDir")(function* (root: string) {
  const dir = yield* prepareRuntimeDir(root)
  const ignore = path.join(dir, ".gitignore")
  if (yield* missing(ignore)) yield* writeAtomic(ignore, "*\n")
})
