// Link capture facts (SPEC §5 view): colours come back as opaque #rrggbb, whatever CSS colour
// space the page uses; near-transparent overlays are not reported as palette colours.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { chromium } from "playwright-core"
import { describe, expect, it, vi } from "vitest"
import { Capture, originalImage } from "../src/server/Capture.ts"
import { LinkCaptures } from "../src/server/LinkCaptures.ts"
import { LINK_FACTS_SCRIPT } from "../src/server/linkFacts.ts"
import { ProjectRoot } from "../src/server/ProjectRoot.ts"
import { SessionLog } from "../src/server/SessionLog.ts"
import { type LinkFacts, PAGE_HEIGHT_LIMIT } from "../src/shared/contract.ts"

describe("link facts", () => {
  it("keeps both frames of a GIF served from an extensionless link", async () => {
    const browser = await chromium.launch({ channel: "chrome", headless: true })
    try {
      const page = await browser.newPage()
      const animation = Buffer.from(
        "R0lGODlhAgACAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAACAoRRACH5BAAUAAAALAAAAAACAAIAgAAA/wAAAAIChFEAOw==",
        "base64",
      )
      const url = "https://example.test/animation"
      await page.route(url, (route) => route.fulfill({ contentType: "image/gif", body: animation }))
      const response = await page.goto(url)
      if (!response) throw new Error("Missing image response")
      expect(await originalImage(response)).toEqual({ format: "gif", bytes: animation })
    } finally {
      await browser.close()
    }
  })
  it("reports colours as hex and skips translucent ones", async () => {
    const browser = await chromium.launch({ channel: "chrome", headless: true })
    try {
      const page = await browser.newPage()
      await page.setContent(`<body style="margin:0;background:oklch(1 0 0);color:#444444">
        <div style="height:300px;background:oklch(0.205 0 0);color:lab(90 0 0)">Dark band text</div>
        <div style="height:300px;background:rgb(0 0 0 / 0.05)">Overlay</div>
        <p style="color:rgba(17, 34, 51, 1)">Body copy in rgba</p>
      </body>`)
      const facts = (await page.evaluate(LINK_FACTS_SCRIPT)) as LinkFacts
      expect(facts.background).toBe("#ffffff")
      expect(facts.colors.length).toBeGreaterThan(0)
      for (const c of facts.colors) expect(c.color).toMatch(/^#[0-9a-f]{6}$/)
      const colors = facts.colors.map((c) => c.color)
      expect(colors).toContain("#171717") // oklch(0.205 0 0)
      expect(colors).toContain("#112233")
      expect(colors).not.toContain("#000000") // the 5% overlay
    } finally {
      await browser.close()
    }
  }, 30_000)
})

it("paints deferred footer graphics without revealing hidden content or changing the viewport", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const decoder = await browser.newPage()
    const context = browser.newContext.bind(browser)
    vi.spyOn(browser, "newContext").mockImplementation(async (options) => {
      const ctx = await context(options)
      await ctx.route("**/*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><style>
          body{margin:0} main{height:500vh}
          aside{height:100px;content-visibility:hidden;background:lime}
          aside div{height:100px;background:red}
          footer{content-visibility:auto!important;contain-intrinsic-size:100px}
          footer div{height:733px;background:red}
          @media(prefers-color-scheme:dark){footer div{height:1800px}}
          .loaded footer div{background:blue}
          .away aside{background:red}
        </style>
        <main></main><aside><div></div></aside><footer><div></div></footer>
        <script>
          new IntersectionObserver(([e])=>{
            if(e.isIntersecting)document.body.classList.add("loaded")
          }).observe(document.querySelector("footer"))
          onscroll=()=>document.body.classList.toggle("away",scrollY!==0)
        </script>`,
        }),
      )
      return ctx
    })
    vi.spyOn(chromium, "launch").mockResolvedValue(browser)
    await Effect.runPromise(
      Effect.gen(function* () {
        const capture = yield* Capture
        for (const theme of ["light", "dark"] as const) {
          const { png } = yield* capture.link("https://example.test/long", theme)
          const pixels = yield* Effect.promise(() =>
            decoder.evaluate(`(async()=>{
              const img=new Image()
              img.src="data:image/png;base64,${Buffer.from(png).toString("base64")}"
              await img.decode()
              const ctx=document.createElement("canvas").getContext("2d")
              const at=y=>{
                ctx.drawImage(img,10,y,1,1,0,0,1,1)
                return Array.from(ctx.getImageData(0,0,1,1).data)
              }
              return [img.width,img.height,at(4520),at(img.height-1)]
            })()`),
          )
          expect(pixels).toEqual([
            1440,
            theme === "light" ? 5333 : 6400,
            [0, 255, 0, 255],
            [0, 0, 255, 255],
          ])
        }
      }).pipe(Effect.provide(Capture.layer)),
    )
  } finally {
    vi.restoreAllMocks()
    await browser.close()
  }
}, 20000)

it("backfills only missing website themes with real Chrome preferences and isolates failures", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-themes-")))
  const cache = path.join(root, "design/.atelier/captures")
  mkdirSync(cache, { recursive: true })
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const links = ["legacy", "adaptive", "same", "partial", "media"].map((name) => ({
      path: `references/${name}.url`,
      url: `https://example.test/${name}`,
    }))
    const page = await browser.newPage()
    const original = await page.screenshot()
    await page.close()
    const legacy = path.join(cache, "legacy.url")
    const metadata = JSON.stringify({ url: links[0]?.url, status: "ok" })
    writeFileSync(`${legacy}.json`, metadata)
    writeFileSync(`${legacy}.png`, original)
    // Intercept navigation only. Atelier creates the contexts and measures the CSS.
    const requests: string[] = []
    const newContext = browser.newContext.bind(browser)
    vi.spyOn(browser, "newContext").mockImplementation(async (options) => {
      const ctx = await newContext(options)
      await ctx.route("**/*", (route) => {
        const slug = new URL(route.request().url()).pathname
        requests.push(`${slug} ${options?.colorScheme}`)
        if (slug === "/partial" && options?.colorScheme === "light")
          return route.fulfill({ status: 503 })
        if (slug === "/media") return route.fulfill({ contentType: "image/png", body: original })
        const style =
          slug === "/same" ? "" : "@media(prefers-color-scheme:dark){body{background:#121212}}"
        return route.fulfill({
          contentType: "text/html",
          body: `<style>body{height:2000px;background:#fff}${style}</style>
            <body onscroll="document.body.style.background='red'">Study</body>`,
        })
      })
      return ctx
    })
    vi.spyOn(chromium, "launch").mockResolvedValue(browser)
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* LinkCaptures
        yield* service.sync(links)
        yield* service.sync(links)
        const initial = yield* service.get
        for (const { path } of links.slice(1)) {
          expect(initial.get(path)).toEqual({ status: "idle", dark: { status: "idle" } })
          expect(yield* service.start(path)).toBe(true)
          expect(yield* service.start(path)).toBe(true)
        }
        return yield* Effect.sleep(50).pipe(
          Effect.andThen(service.get),
          Effect.repeat({
            times: 400,
            until: (entries) =>
              [...entries.values()].every(
                (c) => c.status !== "pending" && c.dark?.status !== "pending",
              ),
          }),
        )
      }).pipe(
        Effect.provide(
          LinkCaptures.layer.pipe(
            Layer.provide(Capture.layer),
            Layer.provide(SessionLog.layer),
            Layer.provide(ProjectRoot.layer(root)),
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
    )
    expect(result.size).toBe(5)
    expect(requests).toEqual([
      "/legacy dark",
      "/adaptive light",
      "/adaptive dark",
      "/same light",
      "/same dark",
      "/partial light",
      "/partial dark",
      "/media light",
    ])
    expect(readFileSync(`${legacy}.png`)).toEqual(original)
    expect(readFileSync(`${legacy}.json`, "utf8")).toBe(metadata)
    expect(result.get("references/legacy.url")?.dark?.facts?.background).toBe("#121212")
    const adaptive = result.get("references/adaptive.url")
    expect(adaptive?.facts?.background).toBe("#ffffff")
    expect(adaptive?.dark?.facts?.background).toBe("#121212")
    expect(readFileSync(path.join(cache, "same.url.dark.png"))).toEqual(
      readFileSync(path.join(cache, "same.url.png")),
    )
    expect(result.get("references/partial.url")).toMatchObject({
      status: "failed",
      dark: { status: "ok" },
    })
    expect(result.get("references/media.url")?.original).toContain(".source.png")
    expect(result.get("references/media.url")?.dark).toBeUndefined()
  } finally {
    vi.restoreAllMocks()
    await browser.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)

it("loads intersection-driven artwork without content-visibility, exposes the page limit and keeps a good capture after a failed refresh", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-scroll-")))
  const browser = await chromium.launch({ channel: "chrome" })
  const url = "https://example.test/long"
  const ref = "references/long.url"
  let fail = false
  let visits = 0
  try {
    const page = await browser.newPage()
    const make = browser.newContext.bind(browser)
    vi.spyOn(browser, "newContext").mockImplementation(async (options) => {
      const ctx = await make(options)
      await ctx.route("**/*", (route) => {
        visits++
        return route.fulfill({
          contentType: "text/html",
          status: fail ? 503 : 200,
          body: `<!doctype html>
        <style>body{margin:0;height:${options?.colorScheme === "dark" ? 17000 : 7850}px}
        div{position:absolute;top:7200px;width:100%;height:160px;background:red}</style>
        <div></div><script>
        new IntersectionObserver(([entry])=>{
          if(entry.isIntersecting) entry.target.style.background="blue"
        }).observe(document.querySelector("div"))
        </script>`,
        })
      })
      return ctx
    })
    vi.spyOn(chromium, "launch").mockResolvedValue(browser)
    await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* LinkCaptures
        yield* service.sync([{ path: ref, url }])
        const ready = Effect.sleep(50).pipe(
          Effect.andThen(service.get),
          Effect.repeat({
            times: 360,
            until: (m) => m.get(ref)?.dark?.status !== "pending",
          }),
        )
        yield* service.start(ref)
        const captured = (yield* ready).get(ref)
        expect(captured?.clipped).toBe(false)
        expect(captured?.dark?.clipped).toBe(true)
        const file = (suffix: string) =>
          path.join(root, `design/.atelier/captures/long.url${suffix}`)
        const image = readFileSync(file(".png"))
        expect(image.readUInt32BE(20)).toBe(7850)
        expect(readFileSync(file(".dark.png")).readUInt32BE(20)).toBe(PAGE_HEIGHT_LIMIT)
        const pixel = yield* Effect.promise(() =>
          page.evaluate(`(async()=>{
        const img=new Image()
        img.src="data:image/png;base64,${image.toString("base64")}"
        await img.decode()
        const ctx=document.createElement("canvas").getContext("2d")
        ctx.drawImage(img,10,7250,1,1,0,0,1,1)
        return Array.from(ctx.getImageData(0,0,1,1).data)
      })()`),
        )
        expect(pixel).toEqual([0, 0, 255, 255])
        fail = true
        yield* service.start(ref, true)
        const retried = (yield* ready).get(ref)
        expect(visits).toBe(4)
        expect(retried?.status).toBe("ok")
        expect(retried?.error).toContain("503")
        expect(readFileSync(file(".png"))).toEqual(image)
        expect(JSON.parse(readFileSync(file(".json"), "utf8")).status).toBe("ok")
      }).pipe(
        Effect.provide(
          LinkCaptures.layer.pipe(
            Layer.provide(Capture.layer),
            Layer.provide(SessionLog.layer),
            Layer.provide(ProjectRoot.layer(root)),
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
    )
  } finally {
    vi.restoreAllMocks()
    await browser.close()
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
