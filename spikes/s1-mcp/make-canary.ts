// Renders the canary PNG the S1 stub returns. Run once: node spikes/s1-mcp/make-canary.ts
import path from "node:path"
import { chromium } from "playwright-core"

const t0 = performance.now()
const browser = await chromium.launch({ channel: "chrome" })
const launched = performance.now()
const page = await browser.newPage({ viewport: { width: 640, height: 400 } })
await page.setContent(`<body style="margin:0;background:#12305a;display:grid;place-items:center;height:400px;font-family:Helvetica">
  <div style="display:flex;align-items:center;gap:40px">
    <div style="width:160px;height:160px;border-radius:50%;background:#ff7a1a"></div>
    <div style="color:#fff;font-size:64px;font-weight:700;letter-spacing:2px">PELICAN 7</div>
  </div></body>`)
const out = path.join(import.meta.dirname, "canary.png")
await page.screenshot({ path: out })
const shot = performance.now()
await browser.close()
console.log(`wrote ${out}; launch ${Math.round(launched - t0)} ms, page+shot ${Math.round(shot - launched)} ms`)
