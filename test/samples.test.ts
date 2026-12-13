import { Schema } from "effect"
import { chromium, type Page } from "playwright-core"
import { expect, it } from "vitest"
import { inspectPage } from "../src/server/inspect.ts"
import { Detail } from "../src/shared/contract.ts"
import { press } from "./client.ts"

const url = "https://sample.test/"
const ready = (page: Page) =>
  page.waitForFunction("document.documentElement.lastElementChild?.tagName==='DIV'")
const fixture = `<!doctype html>
<style>
  body{margin:0;height:2500px;background:#ffffff}
  @media(prefers-color-scheme:dark){body{background:#101820}}
  h1{position:absolute;left:40px;top:80px;margin:0;width:900px;color:#eedd99;
    font:600 36px/48px 'Not-Installed-Accent', Georgia, serif;letter-spacing:-.25px}
  a{background:#80c8ff;color:#003344}
  canvas{position:absolute;left:1100px;top:1250px}
  input{position:absolute;left:50px;top:155px;background:#badbad}
</style>
<a href="/article?token=never-log-this">Story</a>
<h1 data-hero="never-log-this">Morning light</h1>
<input value="never-log-this">
<canvas width="100" height="100"></canvas>
<script>
  const ctx=document.querySelector('canvas').getContext('2d')
  ctx.fillStyle='#ff0000'
  ctx.fillRect(0,0,100,100)
  ctx.fillStyle='#3175ef'
  ctx.fillRect(61,56,1,1)
  window.clicks=0
  addEventListener('click',()=>window.clicks++,true)
</script>`

it("saves live CSS colours, rendered font evidence and a single scrolled Retina pixel without recording", async () => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const encoder = await browser.newPage()
    for (const action of ["Palette", "Save font", "Text colour", "Colour"]) {
      const live = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        colorScheme: "dark",
        deviceScaleFactor: 2,
      })
      live.setDefaultTimeout(5000)
      const visits: string[] = []
      await live.route("**/*", (route) => {
        visits.push(new URL(route.request().url()).pathname)
        return route.fulfill({ contentType: "text/html", body: fixture })
      })
      const pending = inspectPage(live, encoder, url)
      await live.waitForURL(url)
      await ready(live)
      await live.getByText("Story").click()
      await live.waitForURL("**/article?*")
      await ready(live)
      if (action === "Colour") {
        await live.evaluate("scrollTo(0,1000)")
        await live.waitForFunction("scrollY===1000")
        await press(live, action)
        await live.mouse.click(1161, 306)
      } else {
        if (action !== "Palette") {
          await press(live, "Select")
          await live.mouse.click(120, 100)
        }
        await press(live, action)
      }
      const result = await pending
      if (!result) throw Error("Missing sample")
      expect(visits).toEqual(["/", "/article"])
      expect(result.clip).toBeUndefined()
      expect(await live.evaluate("window.clicks")).toBe(0)
      expect(await encoder.evaluate("typeof window.appendFrame")).toBe("undefined")
      const detail = Schema.decodeUnknownSync(Detail)(result.detail)
      expect(detail.pagePath).toBe("/article")
      expect(detail.source).toBe("still")
      expect(JSON.stringify(detail)).not.toMatch(/never-log-this|Morning light|<h1/)
      const sample = detail.sample
      if (action === "Palette") {
        if (sample?.kind !== "palette") throw Error("Missing palette")
        expect(sample.colors[0]).toBe("#101820")
        expect(sample.colors).toContain("#eedd99")
        expect(sample.colors).toContain("#80c8ff")
        expect(sample.colors).not.toContain("#badbad")
        expect(new Set(sample.colors).size).toBe(sample.colors.length)
        expect(result.png.readUInt32BE(16)).toBe(72 * sample.colors.length)
      } else if (action === "Save font") {
        if (sample?.kind !== "font") throw Error("Missing font")
        expect(sample.family).toContain("Not-Installed-Accent")
        expect(sample.family).toContain("Georgia")
        expect(sample.rendered?.length).toBeGreaterThan(0)
        expect(sample.rendered?.join(" ")).not.toContain("Not-Installed-Accent")
        expect(sample).toMatchObject({
          hex: "#eedd99",
          size: "36px",
          weight: "600",
          tracking: "-0.25px",
          lineHeight: "48px",
        })
        expect(detail.box).toEqual({ x: 40, y: 80, width: 640, height: 48 })
        expect(result.png.readUInt32BE(16)).toBe(640)
        expect(result.png.readUInt32BE(20)).toBe(48)
      } else {
        const pixel = action === "Colour"
        expect(sample).toEqual({ kind: "color", hex: pixel ? "#3175ef" : "#eedd99" })
        if (pixel) expect(detail.box).toEqual({ x: 1161, y: 1306, width: 1, height: 1 })
        expect(result.png.readUInt32BE(16)).toBe(72)
        expect(result.png.readUInt32BE(20)).toBe(72)
      }
      await live.close()
    }
  } finally {
    await browser.close()
  }
}, 30000)
