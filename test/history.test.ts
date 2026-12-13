import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { sampleActivity, summarize } from "../src/server/activity.ts"
import { collectSource, SOURCE } from "../src/server/source.ts"

it("keeps activity windows separate across pages and skips the paused wall interval", () => {
  const profile = {
    startTime: 0,
    endTime: 1000000,
    nodes: ["start", "hidden", "next"].map((functionName, i) => ({
      id: i + 1,
      callFrame: {
        functionName,
        url: "https://fixture.test/",
        scriptId: "1",
        lineNumber: 2,
        columnNumber: 0,
      },
    })),
    samples: [1, 2, 3],
    timeDeltas: [20000, 200000, 700000],
  }
  const windows = summarize(profile, 0, 180, (wall) =>
    wall < 100
      ? { ms: wall, document: 1 }
      : wall < 900
        ? undefined
        : { ms: wall - 800, document: 2 },
  )
  expect(windows.map((w) => [w.ms, w.document, w.calls[0]?.name])).toEqual([
    [0, 1, "start"],
    [0, 2, "next"],
  ])
})

it("archives only active top-level source and sampled stacks across isolated documents", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage()
    const encoder = await browser.newPage()
    const cdp = await page.context().newCDPSession(page)
    let doc = 0,
      paused = false
    const clock = () => performance.timeOrigin + performance.now()
    const epoch = clock()
    const now = () => Math.round(clock() - epoch)
    await page.route("**/*", (route) => {
      const name = new URL(route.request().url()).pathname.slice(1)
      return route.fulfill({
        contentType: "text/html",
        body: `<style>.${name}{color:red}</style><main class="${name}" data-private="never-log-this">${name}</main><input value="never-log-this"><script>function ${name}Work(){const until=performance.now()+90;while(performance.now()<until){}}</script>`,
      })
    })
    await cdp.send("Page.enable")
    const finish = await collectSource(
      cdp,
      encoder,
      true,
      now,
      () => doc,
      () => paused,
    )
    const activity = await sampleActivity(cdp, clock)
    const starts: number[] = []
    await cdp.send("Fetch.enable", {
      patterns: [{ resourceType: "Document", requestStage: "Response" }],
    })
    cdp.on("Fetch.requestPaused", ({ requestId }) => {
      starts.push(clock())
      doc++
      void cdp.send("Fetch.continueRequest", { requestId })
    })
    const load = async (name: string) => {
      await page.goto(`https://fixture.test/${name}`)
      await page.evaluate(`${SOURCE}
        window.elapsed=()=>Math.round(performance.timeOrigin+performance.now()-${epoch})
        window.docIndex=${doc}
        window.paused=${paused}
        window.watchSource()
        ${name}Work()`)
    }
    await load("first")
    const first = await page.evaluate<unknown[]>("window.sourceEvents")
    await activity.checkpoint()
    await load("second")
    await activity.pause()
    paused = true
    await page.evaluate(
      `window.paused=true;document.querySelector("main").textContent="paused-only";document.querySelector("style").textContent=".paused-only{}"`,
    )
    await page.waitForTimeout(100)
    await page.evaluate(
      `document.querySelector("main").textContent="after";document.querySelector("style").textContent=".after{color:blue}"`,
    )
    paused = false
    await activity.resume()
    finish.resume()
    await page.evaluate("window.paused=false;window.resumeSource()")
    const second = await page.evaluate<unknown[]>("window.sourceEvents")
    await activity.pause()
    paused = true
    await load("omitted")
    const skipped = await page.evaluate<unknown[]>("window.sourceEvents")
    expect(skipped).toEqual([])
    const history = await finish([...first, ...second], false, now(), 0)
    expect(history.html).toContain("first")
    expect(history.documents?.find((d) => d.document === 2)?.html).toContain("second")
    expect(history.documents?.find((d) => d.document === 3)).toMatchObject({ paused: true })
    expect(history.styles.some((s) => s.document === 1 && s.text.includes(".first"))).toBe(true)
    expect(history.styles.some((s) => s.document === 2 && s.text.includes(".second"))).toBe(true)
    expect(history.events.some((e) => e.document === 2 && e.op === "resume")).toBe(true)
    expect(
      history.events.some((e) => e.document === 2 && e.value === "after" && e.id > 1000000),
    ).toBe(true)
    expect(JSON.stringify(history)).not.toMatch(/paused-only|omitted|never-log-this/)
    const result = await activity(epoch, now(), 0, (wall) => ({
      ms: wall - epoch,
      document: starts.filter((s) => s <= wall).length,
    }))
    expect(
      result?.some((w) => w.document === 1 && w.calls.some((c) => c.name === "firstWork")),
    ).toBe(true)
    expect(
      result?.some((w) => w.document === 2 && w.calls.some((c) => c.name === "secondWork")),
    ).toBe(true)
    expect(JSON.stringify(result)).not.toContain("omittedWork")
  } finally {
    await browser.close()
  }
}, 15000)
