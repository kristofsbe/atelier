import { pagePath, sensitiveLink } from "../src/shared/browser.ts"
import {
  api,
  discover,
  message,
  type Pair,
  type PickMode,
  paired,
  preferences,
  type Session,
  type Site,
  type Start,
  savedParts,
  upload,
} from "./api.ts"
import { follow } from "./follow.ts"
import { pick, preview } from "./pick.ts"
import { renderedTheme } from "./theme.ts"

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
    injectImmediately: true,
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

type Live = {
  pair: Pair
  part: number
  mic: string
  paused?: boolean
  tabId: number
  origin: string
  pointer: boolean
  id: string
}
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
  await chrome.scripting
    .executeScript({
      target: { tabId: r.tabId },
      injectImmediately: true,
      func: follow,
      args: [r.id],
    })
    .catch(() => {})
}
const start = async (
  tabId: number,
  site: Site,
  pair: Pair,
  mic: string,
  pointer: boolean,
  part = 1,
  previous?: string,
) => {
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
    const link = {
      pair,
      tabId,
      part,
      mic,
      origin: new URL(site.url).origin,
      pointer,
      id: crypto.randomUUID(),
    }
    await chrome.storage.session.set({ live: link })
    const settings: Start = {
      part,
      tabId,
      site,
      pair,
      mic,
      pointer,
      tab: { width, height, dpr },
      streamId,
      previous,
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
// Observe identity only. No history or tabs permission and no URL lookup for other tabs.
const checkFocus = async () => {
  const r = await live()
  if (!r) return
  const [recorded, focused] = await Promise.all([
    chrome.tabs.get(r.tabId),
    chrome.windows.getLastFocused(),
  ])
  await recorder(recorded.active && recorded.windowId === focused.id ? "back" : "away")
}
chrome.tabs.onActivated.addListener(() => void checkFocus().catch(() => {}))
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) void checkFocus().catch(() => {})
})
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!change.status && !change.url) return
  void (async () => {
    const r = await live()
    if (!r || r.tabId !== tabId) return
    if (!tab.url || new URL(tab.url).origin !== r.origin) {
      await recorder("navigation")
      return
    }
    if (r.paused) return
    if (change.status === "loading" || change.url) {
      await recorder("page", {
        path: pagePath(tab.url),
        kind: change.status === "loading" ? "document" : "route",
      })
    }
    // Chrome can combine a URL change and completion. Try early on slow
    // loads, then retry once the document is ready. follow is idempotent.
    if (change.status === "loading" || change.status === "complete") await listen(r)
    if (change.status === "complete") {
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
  graphics?: boolean
  id: string
  data: unknown
  text: string
  stage: string
  away: boolean
  marked?: boolean
}
function badgeText(m: Command) {
  if (m.stage === "paused") return "Ⅱ"
  if (m.stage === "failed") return "!"
  if (m.stage === "saving") return "…"
  if (m.marked) return "✓"
  return m.away ? "REC↗" : "REC"
}
// The popup can poll while the offscreen document is closing.
let closing: Promise<void> | undefined
let switching = false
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
    if (cmd === "part") {
      const r = await live()
      if (r?.pointer && !r.paused)
        await chrome.tabs.sendMessage(r.tabId, { part: r.id }, { frameId: 0 }).catch(() => {})
      return true
    }
    if (cmd === "lostMic") {
      await chrome.storage.session.remove(["microphone", "micEnabled"])
      return true
    }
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
      await notify(m.text, badgeText(m), m.away && m.stage === "recording" ? "#6946ba" : "#be382e")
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
    if (!session && !switching) await chrome.action.setBadgeText({ text: "" })
    return { session: (await exists()) ? session : undefined, notice, switching }
  }
  return runAction(m)
}
type Action = Pick<
  Command,
  "command" | "tabId" | "destination" | "site" | "mode" | "mic" | "pointer" | "graphics"
>
const runAction = async (m: Action) => {
  const cmd = m.command
  if (switching) throw Error("Finishing the tab change.")
  if (cmd === "continue") {
    switching = true
    try {
      const r = await live()
      if (!r || m.tabId === r.tabId) throw Error("Choose another tab and reopen Atelier.")
      const url = new URL(m.site.url)
      if (url.protocol !== "https:" || url.href.length > 8192 || sensitiveLink(url))
        throw Error("Choose a public HTTPS page without private tokens.")
      await active(m.tabId, url.href)
      await viewport(m.tabId)
      await upload(r.pair, { action: "validate", theme: m.site.theme, url: `${url.origin}/` })
      await active(m.tabId, url.href)
      const saved = await recorder("handoff")
      if (saved?.error) throw Error(saved.error)
      await clear()
      await chrome.offscreen.closeDocument()
      try {
        if (!/^[a-f0-9]{32}$/.test(saved?.previous))
          throw Error("Update the project server before continuing.")
        await api(r.pair, "status")
        await active(m.tabId, url.href)
        await start(m.tabId, m.site, r.pair, r.mic, r.pointer, saved.part + 1, saved.previous)
      } catch (e) {
        throw Error(
          `Stopped. ${savedParts(saved.part ?? r.part)} to ${r.pair.project}. Next part did not start. ${message(e)}`,
        )
      }
      return {}
    } finally {
      switching = false
    }
  }
  const pair = m.destination ? await paired(m.destination) : undefined
  if (cmd === "disconnect") {
    if (pair) await api(pair, "disconnect").catch(() => {})
    await chrome.storage.session.remove(m.destination)
    await notify("")
    return {}
  }
  if (
    ["pause", "resume", "mark", "stop", "discard", "retry", "download", "downloadNext"].includes(
      cmd,
    )
  )
    return control(cmd)
  if (!pair) throw Error("Connect a project first.")
  if (cmd === "check") return api(pair, "status")
  const { site, tabId } = m
  const url = new URL(site.url)
  if (sensitiveLink(url)) throw Error("Remove credentials and private tokens from the URL first.")
  if (url.protocol !== "https:") throw Error("Open a public HTTPS page.")
  await active(tabId, url.href)
  if (cmd === "pick" || cmd === "start") {
    if (picking || (await exists())) throw Error("Finish the current capture first.")
    // A canceled picker or recording should never send the page path.
    await upload(pair, { url: `${url.origin}/`, theme: site.theme, action: "validate" })
    await active(tabId, site.url)
  }
  if (cmd === "pick") {
    try {
      picking = true
      await savePick(m.mode, tabId, site, pair)
    } finally {
      picking = false
    }
  } else if (cmd === "start") await start(tabId, site, pair, m.mic, m.pointer)
  else if (["save", "capture", "fresh"].includes(cmd)) {
    const webgl = cmd === "fresh" && m.graphics
    await upload(pair, { ...site, action: webgl ? "fresh-webgl" : cmd })
    await notify(
      cmd === "save"
        ? `Link saved to ${pair.project}`
        : cmd === "fresh"
          ? `${webgl ? "WebGL enabled. " : ""}Use the separate Chrome window to stop and save.`
          : "Capture requested. Check Brief for both themes.",
    )
  }
  return {}
}
async function control(cmd: string) {
  if (switching) return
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
  if (["mark", "stop", "discard", "retry", "download", "downloadNext"].includes(cmd))
    return recorder(cmd)
}
// Only Chrome's trusted command event can enter here. Use the same approved
// destination, activeTab checks and explicit session choices as the popup.
let picking = false,
  shortcutBusy = false
function restrictedTab(): never {
  throw Error("Chrome blocked access to this page. Try another public HTTPS tab.")
}
async function shortcut(command: string, tab?: chrome.tabs.Tab) {
  const hasRecorder = await exists()
  if (hasRecorder) {
    const session: Session | undefined = await recorder("status")
    if (!session || (session.stage !== "paused" && session.stage !== "recording")) return
    if (command === "record") await control("stop")
    else if (command === "pause") await control(session.stage === "paused" ? "resume" : "pause")
    else if (command === "mark") await control("mark")
    return
  }
  if (command !== "pick" && command !== "record") return
  const activeTab = tab?.id
    ? await chrome.tabs.get(tab.id)
    : (await chrome.tabs.query({ currentWindow: true, active: true }))[0]
  if (!activeTab?.id || activeTab.incognito || !activeTab.url?.startsWith("https://"))
    throw Error("Choose a public HTTPS tab and reopen Atelier.")
  const { selected } = await chrome.storage.session.get("selected")
  if (typeof selected !== "string" || !(await paired(selected)))
    throw Error("Open Atelier and connect a project first.")
  const { microphone, micEnabled, pointerEnabled } = await preferences()
  if (command === "record" && micEnabled && !microphone?.device)
    throw Error("Set up your microphone in Atelier first.")
  const target = { tabId: activeTab.id }
  const [detected] = await chrome.scripting
    .executeScript({
      target,
      injectImmediately: true,
      func: renderedTheme,
    })
    .catch(restrictedTab)
  const theme =
    detected?.result ??
    (
      await chrome.scripting
        .executeScript({
          target,
          func: () =>
            matchMedia("(prefers-color-scheme: dark)").matches
              ? ("dark" as const)
              : ("light" as const),
        })
        .catch(restrictedTab)
    )[0]?.result ??
    "light"
  await runAction({
    command: command === "record" ? "start" : "pick",
    destination: selected,
    tabId: activeTab.id,
    site: { url: activeTab.url, theme },
    mode: "element",
    mic: micEnabled ? (microphone?.device ?? "") : "",
    pointer: pointerEnabled === true,
  })
}
chrome.commands.onCommand.addListener((name, tab) => {
  if (switching || closing || shortcutBusy || picking) return
  shortcutBusy = true
  void shortcut(name, tab)
    .catch(async (e) => {
      if (!(await exists())) await report(e)
    })
    .finally(() => {
      shortcutBusy = false
    })
})
chrome.runtime.onMessage.addListener((m: Command, sender, reply) => {
  if (m.to !== "worker" || sender.id !== chrome.runtime.id) return
  void run(m, sender).then(reply, async (e) => {
    if (m.command !== "point" && m.command !== "check" && !(await exists())) await report(e)
    reply({ error: message(e) })
  })
  return true
})
