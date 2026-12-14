import { pagePath, sensitiveLink } from "../src/shared/browser.ts"
import {
  api,
  discover,
  message,
  type Pair,
  type PickMode,
  paired,
  type Session,
  type Site,
  type Start,
  upload,
} from "./api.ts"
import { pick, preview } from "./pick.ts"

const recorder = (command: string, data?: unknown) =>
  chrome.runtime.sendMessage({ to: "recorder", command, data })
const exists = () => chrome.offscreen.hasDocument()
const notify = async (text: string, badge = "", color = "#5c4dcb") => {
  await Promise.all([
    chrome.storage.session.set({ notice: text }),
    chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setBadgeText({ text: badge }),
    chrome.action.setTitle({ title: text || "Collect in Atelier" }),
  ])
}
const report = (e: unknown) => notify(message(e), "!", "#ae312d")
const active = async (tabId: number, url: string) => {
  const t = await chrome.tabs.get(tabId)
  if (!t.active || t.url !== url || t.incognito)
    throw Error("Keep the original page active and try again.")
  return t
}
const viewport = async (tabId: number, documentId?: string) => {
  const [frame] = await chrome.scripting.executeScript({
    target: documentId ? { tabId, documentIds: [documentId] } : { tabId },
    func: () => ({
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      left: Math.round(scrollX),
      top: Math.round(scrollY),
      pinch: visualViewport?.scale ?? 1,
    }),
  })
  const v = frame?.result
  if (v?.pinch !== 1 || v.width > 8192 || v.height > 8192)
    throw Error("Reset pinch zoom or reduce the window size and try again.")
  return v
}
let lastShot = 0
const savePick = async (mode: PickMode, tabId: number, site: Site, pair: Pair) => {
  await notify("Pick a detail · Esc to cancel", "Pick")
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId },
    func: pick,
    args: [mode],
  })
  const picked = frame?.result
  if (!picked) return notify("Selection cancelled.")
  const check = async () => {
    const v = await viewport(tabId, frame.documentId)
    if (
      v.width !== picked.tab.width ||
      v.height !== picked.tab.height ||
      v.left !== picked.left ||
      v.top !== picked.top ||
      v.dpr !== picked.tab.dpr
    )
      throw Error("The view moved. Pick again.")
    return active(tabId, site.url)
  }
  // captureVisibleTab is rate-limited to two requests per second.
  if (mode !== "palette") {
    const wait = lastShot + 530 - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastShot = Date.now()
  }
  const tab = await check()
  const data =
    mode === "palette"
      ? undefined
      : await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" })
  await check()
  const png = await preview(picked, data, mode)
  const { tab: view, box, element, sample } = picked
  await upload(pair, { ...site, action: "still", tab: view, box, element, sample }, png)
  await notify(`Saved to ${pair.project}`, "✓")
}

// Installed only in the explicitly recorded main frame. Pointer geometry
// never includes a selector, page text, input value or keystroke.
function follow(id: string) {
  const events = new AbortController()
  const opts = { capture: true, passive: true, signal: events.signal }
  let last = 0
  let measured = -200
  function measure(target: EventTarget | null, now: number) {
    if (!(target instanceof Element) || now - measured < 160) return
    measured = now
    const r = target.getBoundingClientRect()
    const x = Math.max(0, Math.floor(r.x)),
      y = Math.max(0, Math.floor(r.y))
    const width = Math.min(innerWidth, Math.ceil(r.right)) - x,
      height = Math.min(innerHeight, Math.ceil(r.bottom)) - y
    if (width <= 0 || height <= 0) return
    const style = getComputedStyle(target)
    const css = {
      tag: target.localName,
      color: style.color,
      backgroundColor: style.backgroundColor,
      opacity: style.opacity,
      transform: style.transform,
      transitionDuration: style.transitionDuration,
    }
    if (Object.values(css).some((value) => !/^[a-zA-Z0-9.,%() +/-]{1,180}$/.test(value))) return
    return { box: { x, y, width, height }, css }
  }
  const send = (event: Event) => {
    if (!event.isTrusted) return
    if (
      event instanceof PointerEvent &&
      event.target instanceof Element &&
      event.target.closest("input,textarea,select,[contenteditable]")
    )
      return
    const now = performance.now()
    if (now - last < 50 && (event.type === "pointermove" || event.type === "scroll")) return
    last = now
    const point =
      event instanceof PointerEvent
        ? {
            x: Math.round(event.clientX),
            y: Math.round(event.clientY),
            buttons: event.buttons,
            hover: measure(event.target, now),
          }
        : {}
    void chrome.runtime
      .sendMessage({
        to: "worker",
        command: "point",
        id,
        data: { ...point, left: Math.round(scrollX), top: Math.round(scrollY) },
      })
      .then((ok) => {
        if (!ok) stop()
      }, stop)
  }
  function stop() {
    events.abort()
    chrome.runtime.onMessage.removeListener(cleanup)
    clearTimeout(timer)
  }
  function cleanup(m: { stop: string }) {
    if (m.stop === id) stop()
  }
  const timer = setTimeout(stop, 30 * 60_000)
  chrome.runtime.onMessage.addListener(cleanup)
  for (const type of ["pointermove", "pointerdown", "pointerup", "scroll"])
    window.addEventListener(type, send, opts)
  window.addEventListener("pagehide", stop, opts)
}
type Live = { paused?: boolean; tabId: number; origin: string; pointer: boolean; id: string }
const live = async () => (await chrome.storage.session.get("live")).live as Live | undefined
const unlisten = async (recording?: Live) => {
  if (recording?.pointer)
    await chrome.tabs.sendMessage(recording.tabId, { stop: recording.id }).catch(() => {})
}
const clear = async () => {
  const recording = await live()
  await chrome.storage.session.remove("live")
  await unlisten(recording)
}
const listen = async (r: Live) => {
  if (!r.pointer || r.paused) return
  await unlisten(r)
  await chrome.scripting
    .executeScript({ target: { tabId: r.tabId }, func: follow, args: [r.id] })
    .catch(() => {})
}
const start = async (tabId: number, site: Site, pair: Pair, mic: string, pointer: boolean) => {
  if (await exists()) throw Error("Finish the other recording first.")
  const { width, height, dpr, left, top } = await viewport(tabId)
  await chrome.offscreen.createDocument({
    url: "recorder.html",
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: "Keep your chosen tab recording while the popup is closed.",
  })
  try {
    await active(tabId, site.url)
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId })
    const link = { tabId, origin: new URL(site.url).origin, pointer, id: crypto.randomUUID() }
    await chrome.storage.session.set({ live: link })
    const settings: Start = {
      tabId,
      site,
      pair,
      mic,
      pointer,
      tab: { width, height, dpr },
      streamId,
      left,
      top,
    }
    const result = await recorder("start", settings)
    if (result?.error) throw Error(result.error)
    await listen(link)
  } catch (e) {
    await clear()
    await chrome.offscreen.closeDocument().catch(() => {})
    throw e
  }
}
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!change.status && !change.url) return
  void (async () => {
    const r = await live()
    if (!r || r.tabId !== tabId) return
    if (!tab.url || new URL(tab.url).origin !== r.origin) {
      await recorder("navigation")
    } else if (r.paused) return
    else if (change.status === "loading" || change.url) {
      await recorder("page", {
        path: pagePath(tab.url),
        kind: change.status === "loading" ? "document" : "route",
      })
    } else if (change.status === "complete") {
      await listen(r)
      const v = await viewport(tabId)
      await recorder("point", { left: v.left, top: v.top })
    }
  })().catch(() => {})
})
chrome.tabs.onRemoved.addListener((id) => {
  void live()
    .then((r) => (r?.tabId === id ? recorder("closed") : null))
    .catch(() => {})
})

type Command = {
  command: string
  to: string
  destination: string
  tabId: number
  site: Site
  mode: PickMode
  mic: string
  pointer: boolean
  id: string
  data: unknown
  text: string
  stage: string
}
// The popup can poll while the offscreen document is closing.
let closing: Promise<void> | undefined
const run = async (m: Command, sender: chrome.runtime.MessageSender) => {
  const cmd = m.command
  if (cmd === "point") {
    const r = await live()
    if (
      !r?.pointer ||
      r.paused ||
      m.id !== r.id ||
      sender.tab?.id !== r.tabId ||
      sender.frameId !== 0 ||
      sender.origin !== r.origin
    )
      return false
    await recorder("point", m.data)
    return true
  }
  if (sender.url === chrome.runtime.getURL("recorder.html")) {
    if (cmd === "release") {
      await clear()
      return true
    }
    if (cmd === "done") {
      closing = (async () => {
        await clear()
        await notify(m.text, m.text.includes("saved") ? "✓" : "")
        await chrome.offscreen.closeDocument()
      })()
      try {
        await closing
      } finally {
        closing = undefined
      }
    } else if (cmd === "badge") {
      await notify(
        m.text,
        m.stage === "paused"
          ? "Ⅱ"
          : m.stage === "failed"
            ? "!"
            : m.stage === "saving"
              ? "…"
              : "REC",
        "#be382e",
      )
    }
    return true
  }
  if (sender.url !== chrome.runtime.getURL("popup.html")) throw Error("Open the Atelier popup.")
  if (cmd === "projects") return { projects: await discover() }
  if (cmd === "connect") {
    const selected = (await discover()).find((p) => p.id === m.destination)
    if (!selected) throw Error("Refresh projects and try again.")
    const { id, port, project } = selected
    const pair: Pair = {
      id,
      port,
      project,
      key: (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", ""),
    }
    const { approval } = await api(pair, "connect")
    if (!/^[a-f0-9]{32}$/.test(approval)) throw Error("Refresh projects.")
    await chrome.storage.session.set({ [id]: pair, selected: id })
    await chrome.tabs.create({ url: `http://127.0.0.1:${port}/#chrome-${approval}` })
    return {}
  }
  if (cmd === "status") {
    const session: Session | undefined = (await exists())
      ? await recorder("status").catch(() => undefined)
      : undefined
    await closing
    const { notice } = await chrome.storage.session.get("notice")
    if (!session) await chrome.action.setBadgeText({ text: "" })
    return { session: (await exists()) ? session : undefined, notice }
  }
  const pair = m.destination ? await paired(m.destination) : undefined
  if (cmd === "disconnect") {
    if (pair) await api(pair, "disconnect").catch(() => {})
    await chrome.storage.session.remove(m.destination)
    await notify("")
    return {}
  }
  if (cmd === "pause") {
    const r = await live()
    if (!r) return
    await recorder("pause")
    await chrome.storage.session.set({ live: { ...r, paused: true } })
    await unlisten(r)
    return {}
  }
  if (cmd === "resume") {
    const r = await live()
    if (!r) return
    const tab = await chrome.tabs.get(r.tabId)
    if (!tab.url || new URL(tab.url).origin !== r.origin) return recorder("navigation")
    const v = await viewport(r.tabId)
    await recorder("resume", { path: pagePath(tab.url), left: v.left, top: v.top })
    const next = { ...r, paused: false }
    await chrome.storage.session.set({ live: next })
    await listen(next)
    return {}
  }
  if (["mark", "stop", "discard", "retry", "download"].includes(cmd)) return recorder(cmd)
  if (!pair) throw Error("Connect a project first.")
  if (cmd === "check") return api(pair, "status")
  const { site, tabId } = m
  const url = new URL(site.url)
  if (sensitiveLink(url)) throw Error("Remove credentials and private tokens from the URL first.")
  if (url.protocol !== "https:") throw Error("Open a public HTTPS page.")
  await active(tabId, url.href)
  if (cmd === "pick" || cmd === "start") {
    // A canceled picker or recording should never send the page path.
    await upload(pair, { url: `${url.origin}/`, theme: site.theme, action: "validate" })
    await active(tabId, site.url)
  }
  if (cmd === "pick") await savePick(m.mode, tabId, site, pair)
  else if (cmd === "start") await start(tabId, site, pair, m.mic, m.pointer)
  else if (["save", "capture", "fresh"].includes(cmd)) {
    await upload(pair, { ...site, action: cmd })
    await notify(
      cmd === "save"
        ? `Link saved to ${pair.project}`
        : cmd === "fresh"
          ? "Use the separate Chrome window to stop and save."
          : "Capture requested. Check Brief for both themes.",
    )
  }
  return {}
}
chrome.runtime.onMessage.addListener((m: Command, sender, reply) => {
  if (m.to !== "worker" || sender.id !== chrome.runtime.id) return
  void run(m, sender).then(reply, async (e) => {
    if (m.command !== "point" && m.command !== "check") await report(e)
    reply({ error: message(e) })
  })
  return true
})
