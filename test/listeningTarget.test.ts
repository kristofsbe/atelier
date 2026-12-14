import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { expect, it, vi } from "vitest"
import { launchThread, listeningInfo } from "../src/server/listening.ts"

it("uses the displayed local listening target and rejects partial or unsafe overrides", async () => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-target-")))
  const bin = path.join(home, ".local/bin")
  const root = path.join(home, "Test project")
  const args = async () => JSON.parse(await launchThread(root, "Title", "brief"))
  try {
    mkdirSync(bin, { recursive: true })
    writeFileSync(
      path.join(bin, "t3"),
      `#!${process.execPath}
require('node:fs').readFileSync(0)
console.log(JSON.stringify(process.argv.slice(2)))`,
      { mode: 0o700 },
    )
    vi.stubEnv("HOME", home)
    vi.stubEnv("PATH", bin)
    expect(homedir()).toBe(home)
    const configure = (provider?: string, model?: string) => {
      vi.stubEnv("ATELIER_LISTEN_PROVIDER", provider)
      vi.stubEnv("ATELIER_LISTEN_MODEL", model)
      return listeningInfo()
    }
    const prefix = ["thread", "start", "--title", "Title"]
    const suffix = ["--json", root, "-"]
    expect(configure()).toEqual({ target: "Codex (Astra 6.3 high)" })
    expect(await args()).toEqual([
      ...prefix,
      "--provider",
      "codex",
      "--model",
      "gpt-6.3-astra",
      "--option",
      "reasoningEffort=high",
      ...suffix,
    ])
    expect(configure("local-2", "voice.v2")).toEqual({ target: "local-2 (voice.v2)" })
    expect(await args()).toEqual([
      ...prefix,
      "--provider",
      "local-2",
      "--model",
      "voice.v2",
      ...suffix,
    ])
    expect(configure("", "")).toEqual({ target: "the T3 project default" })
    expect(await args()).toEqual([...prefix, ...suffix])
    for (const [provider, model] of [
      ["codex"],
      ["--wait", "voice"],
      ["codex", "/private/token"],
      ["test", "foo --wait"],
    ]) {
      const info = configure(provider, model)
      expect(info).toHaveProperty("error")
      expect(JSON.stringify(info)).not.toContain("/private/token")
      await expect(args()).rejects.toMatchObject({ category: "configuration" })
    }
    configure()
    writeFileSync(
      path.join(bin, "t3"),
      `#!${process.execPath}
const diagnostic = require('node:fs').readFileSync(0, 'utf8')
console.error(diagnostic, '/private/secret', process.cwd())
process.exitCode = 9`,
    )
    for (const [diagnostic, category] of [
      ["Please sign in to your provider", "auth"],
      ["Unknown model", "model"],
      ["Project not found", "project"],
      ["Unexpected CLI failure", "unconfirmed"],
    ] as const) {
      const request = launchThread(root, "Title", diagnostic)
      await expect(request).rejects.toMatchObject({ category, exitCode: 9 })
      await expect(request).rejects.not.toThrow(/secret|Unexpected CLI failure|Unknown model/)
    }
  } finally {
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  }
})
