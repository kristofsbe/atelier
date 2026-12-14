import { execFileSync, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { chapterAt, recordingSessions, stepTime } from "../src/canvas/sessions.ts"
import { initProject } from "../src/project/init.ts"
import { startServer } from "../src/server/main.ts"
import type { Recording } from "../src/shared/contract.ts"
import { frameColor, waitFor } from "./client.ts"

const box = { x: 0, y: 0, width: 400, height: 250 }
function clip(name: string, previous?: string): Recording {
  return {
    path: `references/${name}.url`,
    url: `https://${name}.test/`,
    theme: name === "b" ? "dark" : "light",
    created: name === "a" ? 5000 : 7700,
    detail: {
      id: name.repeat(32),
      previous: previous?.repeat(32),
      source: "still",
      tab: { width: 400, height: 250, dpr: 1 },
      box,
      motion: { box, ms: 2000, fromStart: false, microphone: name === "b" },
    },
  }
}

it("joins only linked parts in recorded time and keeps separate visits, missing parents and cycles safe", () => {
  const sessions = recordingSessions([
    clip("b", "a"),
    clip("a"),
    clip("c"),
    clip("d", "e"),
    clip("f", "f"),
  ])
  const first = sessions.get("a".repeat(32))
  if (!first) throw Error()
  expect(first.session.chapters.map(({ start, gap }) => [start, gap])).toEqual([
    [0, 0],
    [2000, 700],
  ])
  expect(first.session.duration).toBe(4000)
  expect(chapterAt(first.session, 2000)).toEqual({ clip: clip("b", "a"), ms: 0 })
  expect(chapterAt(first.session, 4000)?.ms).toBe(2000)
  expect(sessions.get("b".repeat(32))?.session).toBe(first.session)
  expect(sessions.get("c".repeat(32))?.session.duration).toBe(2000)
  expect(sessions.get("d".repeat(32))?.session.duration).toBe(2000)
  expect(sessions.has("f".repeat(32))).toBe(false)
  expect(stepTime([0, 31, 86, 99], 86, -1, 100)).toBe(31)
  expect(stepTime([0, 31, 86, 99], 86, 1, 100)).toBe(99)
  expect(stepTime([], 0, -1, 100)).toBe(0)
})

const encoders = spawnSync("ffmpeg", ["-encoders"], { encoding: "utf8" }).stdout
it.skipIf(!encoders?.includes("libvpx ") || !encoders.includes("libopus"))(
  "plays through linked WebMs, seeks, loops and annotates the local clock",
  async () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-session-")))
    const design = path.join(root, "design")
    const dir = path.join(design, ".atelier", "details")
    await Effect.runPromise(initProject(root).pipe(Effect.provide(NodeServices.layer)))
    mkdirSync(dir, { recursive: true })
    const browser = await chromium.launch({ channel: "chrome" })
    const start = () => Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
    let server: ReturnType<typeof start> | undefined
    try {
      for (const entry of [clip("a"), clip("b", "a")]) {
        const audio = entry.detail.motion?.microphone
        const media = path.join(dir, entry.detail.id)
        writeFileSync(path.join(design, entry.path), entry.url)
        writeFileSync(`${media}.json`, JSON.stringify(entry))
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=red:s=400x250:r=5:d=2,drawbox=w=400:h=250:c=blue:t=fill:enable='gte(t,1)'",
          ...(audio
            ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "libopus"]
            : []),
          "-c:v",
          "libvpx",
          "-g",
          "5",
          `${media}.webm`,
          "-frames:v",
          "1",
          `${media}.png`,
        ])
        writeFileSync(
          `${media}.trace.json`,
          JSON.stringify({
            frames: [0],
            marks: [350],
            samples: [],
            pointer: [
              { ms: 50, x: 20, y: 25, buttons: 0 },
              { ms: 250, x: 150, y: 50, buttons: 1 },
            ],
          }),
        )
      }
      server = start()
      const info = path.join(design, ".atelier/server.json")
      expect(await waitFor(() => existsSync(info), 10000)).toBe(true)
      const page = await browser.newPage({ viewport: { width: 1180, height: 800 } })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on("pageerror", (e) => errors.push(e.message))
      await page.goto(`http://127.0.0.1:${JSON.parse(readFileSync(info, "utf8")).port}`)
      const button = (name: string) => page.getByRole("button", { name, exact: true })
      const chapter = page.getByLabel("Session chapters")
      const slider = page.getByLabel("Replay time")
      const jump = async (ms: number) => {
        await slider.evaluate((node, v) => {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")?.set?.call(
            node,
            String(v),
          )
          node.dispatchEvent(new Event("input", { bubbles: true }))
        }, ms)
        await page.waitForFunction(`(()=>{
        const v=document.querySelector(".film video")
        return !v.seeking && v.paused && v.readyState>=2 && Math.abs(1000*v.currentTime-${ms % 2000})<5
      })()`)
      }
      await page.locator(".recording").filter({ hasText: "Part 1/2" }).click()
      await page.getByRole("button", { name: /Replay/ }).click()
      await jump(400)
      expect(await slider.getAttribute("max")).toBe("4000")
      await page.locator(".player-heading").filter({ hasText: "10 frames" }).waitFor()
      await button("Next frame").click()
      expect(await slider.inputValue()).toBe("600")
      await page.keyboard.press("ArrowLeft")
      expect(await slider.inputValue()).toBe("400")
      await page.waitForFunction('!document.querySelector(".film video").seeking')
      await button("Trail").click()
      await page.locator(".pointer-trail polyline").waitFor()
      await button("Before / after").click()
      await jump(1400)
      expect(await frameColor(page)).toBe("blue")
      expect(
        await page.evaluate(
          "document.querySelector('.before-pane canvas').getContext('2d').getImageData(10,10,1,1).data[0]",
        ),
      ).toBeGreaterThan(200)
      await button("Before / after").click()
      await button("Zoom in timeline").click()
      expect(
        Number(await slider.getAttribute("max")) - Number(await slider.getAttribute("min")),
      ).toBe(2000)
      await button("Zoom out timeline").click()
      await jump(2350)
      expect(await chapter.inputValue()).toBe("1")
      expect(await page.locator(".film video").count()).toBe(1)
      expect(await page.getByText("Track movement", { exact: true }).count()).toBe(1)
      await page.getByText("~0.7s gap before part").waitFor()
      await page.locator(".waveform").waitFor()
      await page.waitForFunction(
        "Number(document.querySelector('[aria-label=Filmstrip]').dataset.frames)>1",
      )
      await page.getByRole("button", { name: /Mark ·/ }).click()
      expect(await slider.inputValue()).toBe("2350")
      for (const n of [0.1, 0.25, 0.5, 1]) {
        await page.getByLabel("Playback speed").selectOption(String(n))
        expect(await page.evaluate('document.querySelector(".film video").playbackRate')).toBe(n)
      }
      await button("Mark start").click()
      await jump(2700)
      await button("Mark end").click()
      await button("Loop range").click()
      await button("Play").click()
      await page.waitForTimeout(950)
      expect(await page.evaluate('!document.querySelector(".film video").paused')).toBe(true)
      expect(Number(await slider.inputValue())).toBeLessThan(2750)
      await button("Pause").click()
      await page.getByPlaceholder("Comment on this moment").fill("Part two only")
      await button("Save note").click()
      await page.locator(".time-note").waitFor()
      const note = JSON.parse(readFileSync(path.join(design, "comments.json"), "utf8")).threads[0]
      expect(note.anchor).toMatchObject({
        path: "references/b.url",
        theme: "dark",
        detail: { id: "b".repeat(32), moment: { startMs: 350, endMs: 700 } },
      })
      await button("Sound").click()
      await page.getByLabel("Playback speed").selectOption("2")
      await button("Play session").click()
      await expect.poll(() => chapter.inputValue()).toBe("0")
      await expect.poll(() => chapter.inputValue(), { timeout: 5000 }).toBe("1")
      await page.waitForFunction(`(()=>{
      const v=document.querySelector(".film video")
      return !v.paused && v.currentTime>0 && v.playbackRate===2 && v.muted
    })()`)
      await page.waitForFunction('document.querySelector(".film video").ended')
      expect(await slider.inputValue()).toBe("4000")
      await button("Close").click()
      await page.reload()
      await button("Review").click()
      await page.locator(".entry").filter({ hasText: "Part two only" }).click()
      await page.waitForFunction(`document.querySelector(".film video")?.currentTime===.35`)
      expect(await slider.inputValue()).toBe("2350")
      expect(
        await page.evaluate(
          "document.querySelector('.replay').scrollWidth <= document.querySelector('.replay').clientWidth",
        ),
      ).toBe(true)
      expect(errors).toEqual([])
    } finally {
      await browser.close()
      if (server) await Effect.runPromise(Fiber.interrupt(server))
      rmSync(root, { recursive: true, force: true })
    }
  },
  30000,
)

it("groups only automatic saves on the same reference and preserves explicit switches", () => {
  const part = (
    id: string,
    previous: string | undefined,
    endedBy: "size" | "time" | "manual",
    page = "a",
  ) => {
    const raw = clip(id, previous)
    return {
      ...raw,
      path: clip(page).path,
      url: clip(page).url,
      detail: { ...raw.detail, motion: { box, ms: 2000, fromStart: false, endedBy } },
    }
  }
  const a = part("a", undefined, "size")
  const b = part("b", "a", "time")
  const c = part("c", "b", "manual")
  const d = part("d", "c", "size")
  const e = part("e", "d", "manual", "b")
  const index = recordingSessions([e, d, c, b, a])
  const first = index.get(a.detail.id)
  expect(first?.take.map((c) => c.clip)).toEqual([a, b, c])
  expect(first?.take.map((c) => c.gap)).toEqual([0, 0, 0])
  expect(index.get(c.detail.id)?.take).toBe(first?.take)
  expect(index.get(d.detail.id)?.take.map((c) => c.clip)).toEqual([d])
  expect(index.get(e.detail.id)?.take.map((c) => c.clip)).toEqual([e])
  expect(first?.session.duration).toBe(10000)
})
