import type { Page } from "playwright-core"
import { RECORD_BYTES, RECORD_MS, recordingLimits } from "../shared/contract.ts"

// A browser-owned floating window survives document changes. Its opener lives in
// a separate, offline context. Neither window can reach the recording or the site.
const controls = `<!doctype html><meta charset=utf-8><title>Atelier recording</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#201f2c;color:#fff;font:14px system-ui;display:grid;align-content:center;min-height:100vh;padding:10px 12px;gap:7px}
div{display:flex;align-items:center;gap:8px}strong{font-variant-numeric:tabular-nums;margin-right:auto}
strong:before{content:"";display:inline-block;width:10px;height:10px;background:#ff655c;border-radius:50%;margin-right:7px}
.paused strong:before{background:#ffbf59}
button{color:white;background:#434154;border:0;border-radius:7px;font:600 14px system-ui;padding:9px 13px;cursor:pointer}
#save{background:#f7f6ff;color:#232132}button:hover{box-shadow:inset 0 0 0 2px #958af3}
small{color:#d8d6e5}small.warn{color:#ffcb6b}
</style>
<div><strong>0:00</strong><button id="pause">Pause</button><button id="save">Stop &amp; save</button></div>
<small>Space saves · Auto-save at ${recordingLimits}</small>`

const clock = (ms: number) =>
  `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`

export async function recordingControls(live: Page) {
  const browser = live.context().browser()
  if (!browser) throw Error("Open the recorder in Chrome.")
  const context = await browser.newContext({
    viewport: null,
    serviceWorkers: "block",
    acceptDownloads: false,
  })
  try {
    const home = "https://atelier.invalid/"
    await context.route("**/*", (route) =>
      route.request().url() === home
        ? route.fulfill({
            contentType: "text/html",
            body: "<title>Atelier</title>Recording controls are open. Keep this window open while recording.",
          })
        : route.abort(),
    )
    const opener = await context.newPage()
    await opener.goto(home)
    const panel = context.waitForEvent("page", { timeout: 5000 })
    await opener.evaluate(`(async()=>{
      try { await documentPictureInPicture.requestWindow({width:378,height:94}) }
      catch { window.open("about:blank","_blank","popup,width=378,height=94") }
    })()`)
    const surface = await panel
    await surface.setContent(controls)
    await surface.evaluate(`(()=>{
      let paused=false,stopped=false,elapsed=0,sync=performance.now()
      // Keep time visible while the main document waits for response headers.
      const tick=()=>{
        const s=Math.floor((elapsed+(paused?0:performance.now()-sync))/1000)
        document.querySelector('strong').textContent=(paused?'Paused · ':'')+Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
      }
      setInterval(tick,200)
      const pause=document.querySelector('#pause')
      const save=()=>{stopped=true;document.querySelector('#save').textContent="Saving…"}
      document.querySelector('#save').onclick=save
      document.onkeydown=e=>{if(e.key===' '){e.preventDefault();save()}}
      pause.onclick=()=>{
        if(!paused)elapsed+=performance.now()-sync
        sync=performance.now()
        paused=!paused
        tick()
        document.body.classList.toggle('paused',paused)
        pause.textContent=paused?'Resume':'Pause'
      }
      window.read=(ms,hint,warn)=>{
        elapsed=ms
        sync=performance.now()
        tick()
        const msg=document.querySelector('small')
        msg.textContent=hint
        msg.classList.toggle('warn',warn)
        return {paused,stopped}
      }
    })()`)
    await live.bringToFront()
    let last = 0,
      blockedUntil = 0
    let state = { paused: false, stopped: false }
    return {
      async read(ms: number, bytes: number, blocked: boolean) {
        const now = performance.now()
        if (blocked) blockedUntil = now + 3500
        if (now - last < 70) return state
        last = now
        const mb = Math.ceil((RECORD_BYTES - bytes) / 1000000)
        const warn = mb <= 12 || RECORD_MS - ms <= 60000
        const hint =
          mb <= 12
            ? `${mb} MB left`
            : warn
              ? `${clock(RECORD_MS - ms)} left`
              : now < blockedUntil
                ? "Other site · save as a separate reference"
                : `Auto-save at ${recordingLimits}`
        // Closing the controls should save work even when Chrome is paused.
        state = await surface
          .evaluate<typeof state>(`window.read(${ms},"Space saves · ${hint}",${warn})`)
          .catch(() => ({ paused: state.paused, stopped: true }))
        return state
      },
      close: () => context.close().catch(() => {}),
    }
  } catch (error) {
    await context.close().catch(() => {})
    throw error
  }
}
