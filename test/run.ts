import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { build } from "vite"

// A test run must never replace a connected user's loaded extension or canvas.
const dir = mkdtempSync(path.join(tmpdir(), "atelier-test-build-"))
try {
  for (const [folder, name] of [
    ["extension", "extension"],
    ["src/canvas", "canvas"],
  ] as const)
    await build({
      configFile: path.resolve(folder, "vite.config.ts"),
      build: { outDir: path.join(dir, name) },
      logLevel: "warn",
    })
  const run = spawnSync(
    process.execPath,
    [path.resolve("node_modules/vitest/vitest.mjs"), "run", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: { ...process.env, ATELIER_TEST_DIST: dir },
    },
  )
  if (run.error) throw run.error
  process.exitCode = run.status ?? 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
