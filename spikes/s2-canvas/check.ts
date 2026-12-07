// Automated part of S2 (headless system Chrome, not T3's panel). Needs server.ts running on 4799.
// Usage: node spikes/s2-canvas/check.ts [n]
import { chromium } from "playwright-core"

const n = Number(process.argv[2]) || 3
const base = "http://127.0.0.1:4799"
const browser = await chromium.launch({ channel: "chrome" })
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const errors: string[] = []
page.on("pageerror", (e) => errors.push(String(e)))
// "Blocked script execution … sandboxed" console errors are the expected proof that scripts are blocked.
const blockedScripts: string[] = []
page.on("console", (m) => {
  if (m.type() !== "error") return
  if (m.text().startsWith("Blocked script execution")) blockedScripts.push(m.text())
  else errors.push(m.text())
})
const check = (label: string, ok: boolean, detail = "") => console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`)

await page.goto(`${base}/?n=${n}`)
await page.evaluate(() => localStorage.clear())
await page.goto(`${base}/?n=${n}`)
await page.waitForFunction((n) => (window as any).__s2?.hudState.loaded === n, n, { timeout: 30000 })
const s = () => page.evaluate(() => {
  const w = (window as any).__s2
  return { cam: { ...w.cam }, hud: { ...w.hudState, log: [...w.hudState.log] }, frames: w.frames.map((f: any) => ({ path: f.path, h: f.h, vh: f.label.querySelector(".vh").textContent, title: f.label.querySelector(".title").textContent })), sel: w.selection?.name ?? null }
})
await page.waitForTimeout(300) // let the two-frame "uses vh?" re-measure run
let st = await s()
console.log(`all ${n} frames loaded in ${st.hud.allLoadedMs} ms`)
check("scripts blocked in frames", st.hud.scripts.includes("blocked"), st.hud.scripts)
const scriptRan = await page.evaluate(() => [...document.querySelectorAll("iframe")].some((i) => (i as HTMLIFrameElement).contentDocument?.documentElement.dataset.scriptRan === "yes"))
check("no frame has data-script-ran", !scriptRan)
const opus = st.frames.find((f: any) => f.path.endsWith("opus.html"))
const gemini = st.frames.find((f: any) => f.path.endsWith("gemini.html"))
check("opus frame grows to fit (> 900 px)", opus.h > 900, `h=${opus.h}`)
check("gemini (100vh) flagged 'uses vh?'", gemini.vh === "uses vh?", `h=${gemini.h} label="${gemini.vh}"`)
check("titles read from <title>", opus.title === "Home (opus)", opus.title)

// Wheel over a frame pans the canvas (forwarded from the frame document).
await page.keyboard.press("3")
await page.waitForTimeout(100)
const box = await page.locator("iframe").first().boundingBox()
if (!box) throw new Error("no iframe box")
const cx = box.x + Math.min(box.width, 400) / 2
const cy = box.y + Math.min(box.height, 300) / 2
st = await s()
const before = st.cam
await page.mouse.move(cx, cy)
await page.mouse.wheel(0, 120)
await page.waitForTimeout(100)
st = await s()
check("wheel over frame pans the canvas", Math.abs(st.cam.y - (before.y - 120)) < 1, `y ${Math.round(before.y)}→${Math.round(st.cam.y)}`)
check("…and it was forwarded from the frame", st.hud.log.some((l: string) => l.includes("wheel pan from frame:")))

// Ctrl+wheel (what Chrome sends for a trackpad pinch) over a frame zooms around the pointer.
const z0 = st.cam.z
await page.keyboard.down("Control")
await page.mouse.wheel(0, -50)
await page.keyboard.up("Control")
await page.waitForTimeout(100)
st = await s()
check("ctrl+wheel over frame zooms in", st.cam.z > z0, `z ${z0.toFixed(3)}→${st.cam.z.toFixed(3)}`)
const z1 = st.cam.z
await page.keyboard.down("Meta")
await page.mouse.wheel(0, 100)
await page.keyboard.up("Meta")
await page.waitForTimeout(100)
st = await s()
check("⌘+wheel over frame zooms out", st.cam.z < z1, `z ${z1.toFixed(3)}→${st.cam.z.toFixed(3)}`)

// Click inside the frame: selects, does not navigate, does not focus inputs; then a single-key shortcut works.
await page.keyboard.press("3")
await page.waitForTimeout(100)
const frame = page.frameLocator("iframe").first()
await frame.locator("[data-name=cta]").click()
await page.waitForTimeout(100)
st = await s()
check("click on link in frame selects it", st.sel === "opus: cta", String(st.sel))
check("link did not navigate", page.url().startsWith(base) && (await page.locator("iframe").first().evaluate((i: HTMLIFrameElement) => i.contentWindow?.location.href.includes("/d/") ?? false)))
await frame.locator("#email").click()
const focused = await page.locator("iframe").first().evaluate((i: HTMLIFrameElement) => i.contentDocument?.activeElement?.id ?? "")
check("click on input does not focus it", focused !== "email", `active="${focused}"`)
let zBefore = (await s()).cam.z
await page.keyboard.press("f")
await page.waitForTimeout(100)
st = await s()
check("'F' after clicking inside a frame fits all", st.cam.z !== zBefore, st.hud.log[0])
check("…focus stayed in the canvas (mousedown prevented)", st.hud.log[0].includes('key "f" from canvas'))
// Force focus into the frame document and check the keydown is forwarded.
await page.keyboard.press("3")
await page.locator("iframe").first().evaluate((i: HTMLIFrameElement) => i.contentWindow?.focus())
zBefore = (await s()).cam.z
await page.keyboard.press("f")
await page.waitForTimeout(100)
st = await s()
check("'F' with focus inside a frame is forwarded and fits all", st.cam.z !== zBefore && st.hud.log[0].includes('key "f" from frame:'), st.hud.log[0])
await page.keyboard.press("Escape")
await page.waitForTimeout(50)
check("Esc from frame clears selection", (await s()).sel === null)

// Double-buffered swap: wait for the churning sol.html to swap a couple of times.
const swaps0 = (await s()).hud.swaps
const flicker = await page.evaluate(async () => {
  // Sample every animation frame for 9 s: count frames where a sol iframe is missing or 0 high.
  const w = (window as any).__s2
  const sols = w.frames.filter((f: any) => f.path.endsWith("sol.html"))
  let bad = 0, samples = 0
  const end = performance.now() + 9000
  await new Promise<void>((resolve) => {
    const loop = () => {
      samples++
      for (const f of sols) {
        const visible = [...f.el.querySelectorAll("iframe")].filter((i: any) => !i.classList.contains("buffer"))
        if (visible.length !== 1 || visible[0].getBoundingClientRect().height < 10) bad++
      }
      if (performance.now() < end) requestAnimationFrame(loop)
      else resolve()
    }
    requestAnimationFrame(loop)
  })
  return { bad, samples }
})
st = await s()
check("sol.html swapped at least twice in 9 s", st.hud.swaps - swaps0 >= 2 * Math.ceil(n / 3), `swaps ${st.hud.swaps - swaps0}, last change→swap ${st.hud.lastSwapMs} ms`)
check("no animation frame without a visible sol frame", flicker.bad === 0, `${flicker.bad} bad of ${flicker.samples} samples`)

// Panning smoothness (headless, so only a rough number).
const fps = await page.evaluate(async () => {
  const w = (window as any).__s2
  let frames = 0, worst = 0, prev = performance.now()
  const end = prev + 2000
  await new Promise<void>((resolve) => {
    const loop = (t: number) => {
      frames++
      worst = Math.max(worst, t - prev)
      prev = t
      w.cam.x -= 5
      document.getElementById("world")!.style.transform = `translate(${w.cam.x}px, ${w.cam.y}px) scale(${w.cam.z})`
      if (t < end) requestAnimationFrame(loop)
      else resolve()
    }
    requestAnimationFrame(loop)
  })
  return { fps: frames / 2, worst: Math.round(worst) }
})
console.log(`pan animation (headless): ${fps.fps} fps, worst frame ${fps.worst} ms`)
check("Chrome reported blocked script execution for every frame load", blockedScripts.length >= n, `${blockedScripts.length} reports`)
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "))
await browser.close()
