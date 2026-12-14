import { execFileSync, spawnSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { chromium } from "playwright-core"
import { expect, it, vi } from "vitest"
import { initProject } from "../src/project/init.ts"
import { startServer } from "../src/server/main.ts"
import { eventsFile } from "../src/server/SessionLog.ts"
import type { Recording } from "../src/shared/contract.ts"
import { DrawStats } from "../src/shared/graphics.ts"
import { listeningBrief } from "../src/shared/listen.ts"
import { scrub, waitFor } from "./client.ts"

const box = { x: 0, y: 0, width: 320, height: 200 }
const clips: Recording[] = ["a", "b", "c"].map((name, i, names) => ({
  path: `references/${name}.url`,
  url: `https://${name}.test/`,
  created: (i + 1) * 2000,
  theme: "light",
  detail: {
    id: name.repeat(32),
    previous: names[i - 1]?.repeat(32),
    source: "still",
    box,
    tab: { width: box.width, height: box.height, dpr: 1 },
    motion: { box, ms: 2000, fromStart: false, microphone: i !== 1 },
  },
}))

function recordings(root: string) {
  const design = path.join(root, "design")
  const dir = path.join(design, ".atelier/details")
  mkdirSync(dir, { recursive: true })
  const video = path.join(root, "sample.webm")
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=320x200:r=5:d=2",
    "-c:v",
    "libvpx",
    video,
  ])
  const webglId = "d".repeat(32)
  const webgl = path.join(dir, webglId)
  writeFileSync(
    `${webgl}.json`,
    JSON.stringify({
      ...clips[0],
      created: 9000,
      detail: {
        id: webglId,
        source: "still",
        box,
        motion: { box, ms: 2000, fromStart: true, endedBy: "manual" },
      },
      signals: { canvas: true, svg: false, webgl: 2, timings: [], colors: [] },
    }),
  )
  copyFileSync(video, `${webgl}.webm`)
  writeFileSync(
    `${webgl}.trace.json`,
    JSON.stringify({
      frames: [0],
      pointer: [],
      samples: [],
      graphics: {
        limited: false,
        windows: [
          {
            ...Object.fromEntries(Object.keys(DrawStats.fields).map((k) => [k, 0])),
            ms: 900,
            endMs: 1100,
            nodeId: 7,
            document: 1,
            version: 2,
            draws: 30,
            changed: 15,
          },
        ],
      },
    }),
  )
  for (const clip of clips) {
    const file = path.join(dir, clip.detail.id)
    writeFileSync(path.join(design, clip.path), clip.url)
    writeFileSync(`${file}.json`, JSON.stringify(clip))
    copyFileSync(video, `${file}.webm`)
    writeFileSync(
      `${file}.trace.json`,
      JSON.stringify({
        frames: [0],
        pointer: [],
        samples: [],
        marks: [400],
        focus: [
          { ms: 800, away: true },
          { ms: 1400, away: false },
        ],
        tracks: [
          { id: 7, name: "canvas", changes: [{ ms: 0, box, css: { backingSize: "320x200" } }] },
        ],
      }),
    )
  }
}

const encoders = spawnSync("ffmpeg", ["-encoders"], { encoding: "utf8" }).stdout
it.skipIf(!encoders?.includes("libvpx "))(
  "keeps Replay selections on marker jumps and copies the same narrated parts the CLI receives",
  async () => {
    const home = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-replay-review-")))
    const root = path.join(home, "Trial")
    const bin = path.join(home, ".local/bin")
    const browser = await chromium.launch({ channel: "chrome" })
    const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
    let server: ReturnType<typeof start> | undefined
    try {
      await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
      recordings(root)
      mkdirSync(bin, { recursive: true })
      vi.stubEnv("HOME", home)
      vi.stubEnv("PATH", bin)
      vi.stubEnv("ATELIER_LISTEN_PROVIDER", "test-provider")
      vi.stubEnv("ATELIER_LISTEN_MODEL", "voice.v2")
      expect(homedir()).toBe(home)
      server = start()
      const info = path.join(root, "design/.atelier/server.json")
      expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
      const page = await browser.newPage()
      page.setDefaultTimeout(5000)
      // Keep requests off the system clipboard and exercise the manual fallback.
      await page.addInitScript(`Object.defineProperty(navigator, 'clipboard', {value: {
      writeText: async text => { if (window.copied) throw Error(); window.copied = text }
    }})`)
      await page.goto(`http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`)
      await page.locator(".recording").filter({ hasText: "Part 1/3" }).click()
      await page.getByRole("button", { name: /Replay/ }).click()
      const dialog = page.locator("dialog.replay[open]")
      const button = (name: string) => dialog.getByRole("button", { name, exact: true })
      await scrub(page, 200)
      await button("Mark start").click()
      await scrub(page, 1200)
      await button("Mark end").click()
      await button("Zoom in").click()
      const target = dialog.getByLabel("Tracked element")
      await target.selectOption("7")
      await button("Mark area").click()
      const film = dialog.locator(".film")
      await film.scrollIntoViewIfNeeded()
      const bounds = await film.boundingBox()
      if (!bounds) throw Error("No Replay film")
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      await page.mouse.down()
      await page.mouse.move(bounds.x + bounds.width * 0.6, bounds.y + bounds.height * 0.6)
      await page.mouse.up()
      const region = dialog.locator(".marked-area")
      await region.waitFor()
      const area = await region.getAttribute("style")
      const evidence = dialog.getByText("Technical evidence", { exact: true })
      const panels = dialog.locator(".technical-evidence > :is(details, .graphics-info)")
      expect(await panels.count()).toBe(3)
      expect(await panels.first().isVisible()).toBe(false)
      await evidence.click()
      expect(await panels.first().isVisible()).toBe(true)
      await dialog.getByText("WebGL tracking was off").waitFor()
      await dialog.getByText(/Open separate WebGL 2 recording/).waitFor()
      await evidence.click()
      await button("Loop range").click()
      await button("Play").click()
      for (const [label, ms] of [
        ["Mark", 400],
        ["Away", 800],
        ["Returned", 1400],
      ] as const) {
        await dialog.getByRole("button", { name: new RegExp(`^${label} ·`) }).click()
        expect(await dialog.getByLabel("Replay time").inputValue()).toBe(String(ms))
        expect(await target.inputValue()).toBe("7")
        expect(await dialog.locator(".film-tools span").first().textContent()).toBe("200%")
        expect(await button("Loop range").getAttribute("aria-pressed")).toBe("true")
        expect(await region.getAttribute("style")).toBe(area)
        expect(await page.evaluate("document.querySelector('.film video').paused")).toBe(true)
      }
      await button("Generate annotations").click()
      const panel = dialog.getByLabel("Generate spoken annotations")
      await panel.getByText(/test-provider \(voice.v2\)/).waitFor()
      await button("Copy listening request").click()
      await panel.getByRole("status").waitFor()
      expect(await page.evaluate("window.copied")).toBe(listeningBrief(root, clips.slice(0, 1)))
      await panel.getByLabel("Recordings to analyse").selectOption("session")
      await button("Start in T3").click()
      await panel.getByText(/Install the T3 CLI/).waitFor()
      await button("Copy listening request").click()
      const brief = await panel.getByLabel("Listening request", { exact: true }).inputValue()
      expect(brief).toBe(
        listeningBrief(
          root,
          clips.filter((c) => c.detail.motion?.microphone),
        ),
      )
      const cli = path.join(bin, "t3")
      writeFileSync(
        cli,
        `#!${process.execPath}
const fs = require('node:fs')
const prompt = fs.readFileSync(0,'utf8')
if (!fs.existsSync('request')) {
  fs.writeFileSync('request',prompt)
  console.error('quota exceeded /private/secret',process.cwd())
  process.exit(17)
}
console.log('{}')`,
        { mode: 0o700 },
      )
      await button("Start in T3").click()
      await panel.getByText(/usage limits/).waitFor()
      expect(await panel.textContent()).not.toContain("/private/secret")
      expect(readFileSync(path.join(home, "request"), "utf8")).toBe(brief)
      await button("Start in T3").click()
      await dialog.getByText(/Started in T3/).waitFor()
      const events = readFileSync(eventsFile(root), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((e) => e.type.startsWith("listening."))
      expect(events.map((e) => e.type)).toEqual([
        "listening.start",
        "listening.error",
        "listening.start",
        "listening.error",
        "listening.start",
        "listening.exit",
      ])
      expect(events[1]).toMatchObject({ category: "missing", count: 2 })
      expect(events[3]).toMatchObject({ category: "quota", exitCode: 17 })
      expect(events[5]).toMatchObject({ exitCode: 0 })
      expect(JSON.stringify(events)).not.toContain(home)
      expect(JSON.stringify(events)).not.toMatch(/secret|references|propose|webm/)
      await evidence.click()
      await dialog.getByText(/Open separate WebGL 2 recording/).click()
      await dialog
        .getByText(/First visit/)
        .first()
        .waitFor()
      await evidence.click()
      await dialog.getByText("WebGL 2 observed").waitFor()
      await dialog.getByText(/Whole recording · 30 draw calls/).waitFor()
      await button("Jump to first WebGL activity").click()
      await expect.poll(() => dialog.getByLabel("Replay time").inputValue()).toBe("1000")
    } finally {
      if (server) await Effect.runPromise(Fiber.interrupt(server))
      vi.unstubAllEnvs()
      await browser.close()
      rmSync(home, { recursive: true, force: true })
    }
  },
  30000,
)
