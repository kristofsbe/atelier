import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"

describe("toolchain", () => {
  it.effect("runs Effect tests", () =>
    Effect.gen(function* () {
      const n = yield* Effect.succeed(1 + 1)
      expect(n).toBe(2)
    }),
  )
})
