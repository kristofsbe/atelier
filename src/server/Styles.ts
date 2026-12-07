// Tailwind v4 + Basecoat compile of design/system/theme.css → design/.atelier/styles.css (SPEC §6, V-20).

import { createRequire } from "node:module"
import path from "node:path"
import { compile } from "@tailwindcss/node"
import { Scanner } from "@tailwindcss/oxide"
import { Context, Effect, FileSystem, Layer, Ref } from "effect"
import { writeAtomic } from "../project/atomic.ts"
import { DESIGN_DIR } from "../project/paths.ts"
import type { Styles as StylesState } from "../shared/contract.ts"
import { ProjectRoot } from "./ProjectRoot.ts"

const require = createRequire(import.meta.url)

/** Resolve `tailwindcss` and `basecoat-css` from Atelier's own install: the project has no node_modules. */
export const cssResolver = async (id: string): Promise<string | undefined> => {
  if (id === "tailwindcss") return require.resolve("tailwindcss/index.css")
  if (id.startsWith("tailwindcss/")) return require.resolve(id.endsWith(".css") ? id : `${id}.css`)
  if (id === "basecoat-css") return require.resolve("basecoat-css")
  return undefined
}

type Compiler = Awaited<ReturnType<typeof compile>>

const message = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).split("\n")[0] ?? "unknown error"

export class Styles extends Context.Service<
  Styles,
  {
    /** Full rebuild (theme or its imports changed). Never fails: errors land in the state. */
    readonly full: Effect.Effect<StylesState>
    /** Incremental: rescan these .html files for new classes. */
    readonly incremental: (htmlFiles: ReadonlyArray<string>) => Effect.Effect<StylesState>
    readonly state: Effect.Effect<StylesState>
  }
>()("atelier/server/Styles") {
  static readonly layer = Layer.effect(
    Styles,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const root = yield* ProjectRoot
      const design = path.join(root, DESIGN_DIR)
      const themeFile = path.join(design, "system", "theme.css")
      const outFile = path.join(design, ".atelier", "styles.css")

      const state = yield* Ref.make<StylesState>({ version: 0, error: null })
      let compiler: Compiler | undefined
      let scanner: Scanner | undefined
      const candidates = new Set<string>()
      let lastCss = ""

      const emit = Effect.fn(function* (css: string) {
        if (css !== lastCss) {
          yield* writeAtomic(outFile, css).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.orDie,
          )
          lastCss = css
          return yield* Ref.updateAndGet(state, (s) => ({ version: s.version + 1, error: null }))
        }
        return yield* Ref.updateAndGet(state, (s) => ({ ...s, error: null }))
      })
      const fail = (error: string) => Ref.updateAndGet(state, (s) => ({ ...s, error }))

      const full = Effect.gen(function* () {
        const exists = yield* fs.exists(themeFile)
        if (!exists)
          return yield* fail(
            "design/system/theme.css is missing. Create it (it holds the Tailwind theme).",
          )
        const css = yield* fs.readFileString(themeFile)
        const next = yield* Effect.tryPromise({
          try: () =>
            compile(css, {
              base: path.dirname(themeFile),
              onDependency: () => {},
              customCssResolver: cssResolver,
            }),
          catch: message,
        })
        compiler = next
        scanner = new Scanner({ sources: [{ base: design, pattern: "**/*.html", negated: false }] })
        candidates.clear()
        for (const c of scanner.scan()) candidates.add(c)
        const out = yield* Effect.try({ try: () => next.build([...candidates]), catch: message })
        return yield* emit(out)
      }).pipe(
        Effect.catch((error: unknown) =>
          fail(`Tailwind: ${typeof error === "string" ? error : message(error)}`),
        ),
        Effect.orDie,
      )

      const incremental = (htmlFiles: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          if (!compiler || !scanner) return yield* full
          const before = candidates.size
          for (const c of scanner.scanFiles(htmlFiles.map((file) => ({ file, extension: "html" }))))
            candidates.add(c)
          if (candidates.size === before) return yield* Ref.get(state)
          const c = compiler
          const out = yield* Effect.try({ try: () => c.build([...candidates]), catch: message })
          return yield* emit(out)
        }).pipe(
          Effect.catch((error: unknown) =>
            fail(`Tailwind: ${typeof error === "string" ? error : message(error)}`),
          ),
          Effect.orDie,
        )

      return Styles.of({ full, incremental, state: Ref.get(state) })
    }),
  )
}
