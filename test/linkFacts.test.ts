// Link capture facts (SPEC §5 view): colours come back as opaque #rrggbb, whatever CSS colour
// space the page uses; near-transparent overlays are not reported as palette colours.
import { chromium } from "playwright-core"
import { describe, expect, it } from "vitest"
import { originalImage } from "../src/server/Capture.ts"
import { LINK_FACTS_SCRIPT } from "../src/server/linkFacts.ts"
import type { LinkFacts } from "../src/shared/contract.ts"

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
