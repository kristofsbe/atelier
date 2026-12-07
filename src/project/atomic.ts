// Atelier's own writes are atomic: a temp file in the same folder + rename (AGENTS.md).

import { randomBytes } from "node:crypto"
import path from "node:path"
import { Effect, FileSystem } from "effect"

export const writeAtomic = Effect.fn("writeAtomic")(function* (
  file: string,
  data: string | Uint8Array,
  options?: { readonly mode?: number },
) {
  const fs = yield* FileSystem.FileSystem
  const tmp = path.join(path.dirname(file), `.atl-tmp-${randomBytes(6).toString("hex")}`)
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data
  yield* fs.writeFile(tmp, bytes, options?.mode === undefined ? undefined : { mode: options.mode })
  yield* fs.rename(tmp, file).pipe(Effect.onError(() => fs.remove(tmp).pipe(Effect.ignore)))
})
