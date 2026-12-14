import { type Destination, message, preferences, type Session, savedParts, time } from "./api.ts"
import { renderedTheme } from "./theme.ts"

const el = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector) as T
const destinations = el<HTMLSelectElement>("#project"),
  theme = el<HTMLSelectElement>("#theme"),
  mic = el<HTMLInputElement>("#mic"),
  pointer = el<HTMLInputElement>("#pointer")
const graphics = el<HTMLInputElement>("#graphics")
graphics.onchange = () => {
  el("#fresh-hint").textContent = graphics.checked
    ? "Fresh visit only · may affect timing · no microphone"
    : "Separate window · source history · no microphone"
}
const action = (cmd: string) => el<HTMLButtonElement>(`[data-action="${cmd}"]`)
const notice = (text: string, failed = false) => {
  el("#notice").textContent = text
  el("#notice").dataset.error = String(failed)
}
const send = async (command: string, data: object = {}) => {
  const result = await chrome.runtime.sendMessage({
    to: "worker",
    command,
    destination: destinations.value,
    ...data,
  })
  if (result?.error && !result.stage) throw Error(result.error)
  return result
}
let projects: Destination[] = [],
  tab: chrome.tabs.Tab | undefined,
  device = "",
  poll = 0,
  handoffError = ""
const chosen = () => projects.find((p) => p.id === destinations.value)
const render = async () => {
  const d = chosen()
  const supported = !!tab?.url?.startsWith("https://") && !tab.incognito
  el("#approval").hidden = !d || d.connected
  el("#tools").hidden = !d?.connected || !supported
  el("footer").hidden = !d?.connected
  if (!projects.length) notice("Start Atelier in your project and refresh.")
  else if (!d) notice("Choose where to save.")
  else if (!supported) notice("Open a public HTTPS page to collect references.")
  else notice("")
  if (d?.connected) {
    const status = await send("check")
    if (chosen() === d) el("#fresh").textContent = status.fresh
  }
}
async function loadPreferences() {
  const { microphone, micEnabled, pointerEnabled } = await preferences()
  device = microphone?.device ?? ""
  mic.checked = !!device && micEnabled === true
  pointer.checked = pointerEnabled === true
  el("#setup").textContent = microphone?.name || "Set up mic"
}
async function refresh() {
  await loadPreferences()
  el("#collect").hidden = false
  action("discard").textContent = "Discard"
  const { selected } = (await chrome.storage.session.get("selected")) as { selected?: string }
  projects = (await send("projects").catch(() => ({ projects: [] }))).projects
  destinations.replaceChildren()
  destinations.add(new Option(projects.length ? "Choose project" : "No projects running", ""))
  for (const d of projects)
    destinations.add(new Option(`${d.project} · ${d.port}${d.connected ? " ✓" : ""}`, d.id))
  destinations.value =
    selected && projects.some((p) => p.id === selected)
      ? selected
      : !selected && projects.length === 1
        ? (projects[0]?.id ?? "")
        : ""
  await render()
}
function recording(s: Session) {
  el("#collect").hidden = true
  el("#live").hidden = false
  const paused = s.stage === "paused"
  const elsewhere = s.tabId !== tab?.id
  el("#handoff").hidden = !elsewhere || !tab?.url?.startsWith("https://") || !!tab.incognito
  el("#next").textContent = el("#host").textContent
  action("stop").classList.toggle("primary", !!el("#handoff").hidden)
  const running = paused || s.stage === "recording"
  el("#binding").textContent = [
    s.saved ? `${savedParts(s.saved)}.` : "",
    running && s.pending ? "Saving in the background." : "",
    s.stage === "failed" && s.pending > 1
      ? "Two parts need saving. Retry both or download each one."
      : "",
    s.stage === "recording"
      ? elsewhere
        ? "Recording another tab only."
        : "Recording this tab only."
      : "",
    running ? "You can stop from any tab." : "",
  ]
    .filter(Boolean)
    .join(" ")
  const stage = {
    recording: "Recording",
    paused: "Paused",
    starting: "Starting",
    saving: "Saving",
    failed: "Save failed",
  }
  el("#timer").textContent = `${stage[s.stage]} · Part ${s.part} · ${time(s.ms)}`
  const micLabel = {
    paused: "Mic paused",
    recording: "Mic on",
    starting: "Starting mic",
    failed: "Mic stopped",
    saving: "Mic stopped",
  }
  el("#recording").textContent = s.site
    ? `${s.site} · ${s.mic ? micLabel[s.stage] : "Mic off"} · Pointer ${s.pointer ? "on" : "off"}${s.marks ? ` · ${s.marks} ${s.marks === 1 ? "mark" : "marks"}` : ""}`
    : ""
  el("#controls").hidden = !paused && s.stage !== "recording"
  el("#retry").hidden = s.stage !== "failed"
  action("pause").hidden = paused
  action("resume").hidden = !paused
  action("mark").disabled = paused || s.markLimit
  action("discard").hidden = s.stage === "saving" || s.stage === "starting"
  action("discard").disabled = running && s.pending > 0
  action("downloadNext").hidden = s.pending < 2
  action("download").textContent = s.pending > 1 ? "Download first WebM" : "Download WebM"
  notice(s.error || handoffError || "", !!s.error || !!handoffError)
}
async function status() {
  const { session, notice: text, switching } = await send("status")
  if (switching) {
    if (session) recording(session)
    else {
      el("#collect").hidden = true
      el("#live").hidden = true
    }
    el("#controls").hidden = true
    action("discard").hidden = true
    notice(session?.stage === "saving" ? "Saving before switching tabs…" : "Switching tabs…")
    if (!poll) poll = window.setInterval(() => void status().catch(() => {}), 500)
    return
  }
  if (session) {
    recording(session)
    if (!poll) poll = window.setInterval(() => void status().catch(() => {}), 500)
  } else {
    clearInterval(poll)
    poll = 0
    handoffError = ""
    el("#live").hidden = true
    if (text?.startsWith("Stopped.")) notice(text)
    await refresh()
    if (text && (chosen()?.connected || text.startsWith("Stopped."))) notice(text)
  }
}
const fail = (e: unknown) => notice(message(e), true)
destinations.onchange = () => {
  void chrome.storage.session.set({ selected: destinations.value })
  void render().catch(fail)
}
el("#shortcuts").onclick = () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" })
el("#refresh").onclick = () => void refresh().catch(fail)
el("#open").onclick = () => {
  const d = chosen()
  if (d) void chrome.tabs.create({ url: `http://127.0.0.1:${d.port}/` })
}
const setup = () => void chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") })
el("#setup").onclick = setup
mic.onchange = () => {
  if (mic.checked && !device) {
    mic.checked = false
    setup()
    return
  }
  void chrome.storage.session.set({ micEnabled: mic.checked }).catch(fail)
}
pointer.onchange = () =>
  void chrome.storage.session.set({ pointerEnabled: pointer.checked }).catch(fail)
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-action],[data-pick]")) {
  b.onclick = async () => {
    b.disabled = true
    try {
      const cmd = b.dataset.action ?? "pick"
      const data = {
        tabId: tab?.id,
        site: { url: tab?.url, theme: theme.value },
        mode: b.dataset.pick,
        mic: mic.checked ? device : "",
        pointer: pointer.checked,
        graphics: cmd === "fresh" && graphics.checked,
      }
      if (cmd === "continue") {
        handoffError = ""
        data.site.theme = el<HTMLSelectElement>("#next-theme").value
        el("#controls").hidden = true
        action("discard").hidden = true
        notice("Saving before switching tabs…")
      }
      if (cmd === "pick") {
        void send(cmd, data).catch(fail)
        close()
        return
      }
      if (cmd === "discard" && b.textContent === "Discard") {
        b.textContent = "Discard unsaved parts?"
        return
      }
      if (cmd === "start") {
        el("#collect").hidden = true
        notice(data.mic ? "Starting with microphone…" : "Starting without microphone…")
      }
      const result = await send(cmd, data)
      if (cmd === "fresh") {
        graphics.checked = false
        graphics.dispatchEvent(new Event("change"))
      }
      if (cmd === "continue") {
        action("discard").textContent = "Discard"
      }
      if ((cmd === "download" || cmd === "downloadNext") && result?.url) {
        const link = document.createElement("a")
        link.download =
          cmd === "downloadNext" ? "atelier-recording-next.webm" : "atelier-recording.webm"
        link.href = result.url
        link.click()
      }
      await status()
    } catch (e) {
      if (b.dataset.action === "continue") handoffError = message(e)
      if (b.dataset.action === "start" || b.dataset.action === "continue")
        await status().catch(() => {})
      fail(e)
    } finally {
      b.disabled = false
    }
  }
}
async function init() {
  // Show the actual binding including any reassignment or browser conflict.
  for (const command of await chrome.commands.getAll()) {
    for (const key of document.querySelectorAll<HTMLElement>("[data-key]")) {
      if (key.dataset.key !== command.name) continue
      key.textContent = command.shortcut || "Unassigned"
    }
  }
  ;[tab] = await chrome.tabs.query({ currentWindow: true, active: true })
  el("#host").textContent = tab?.url?.startsWith("https://") ? new URL(tab.url).host : ""
  const detected =
    tab?.id && tab.url?.startsWith("https://") && !tab.incognito
      ? (
          await chrome.scripting
            .executeScript({
              target: { tabId: tab.id },
              injectImmediately: true,
              func: renderedTheme,
            })
            .catch(() => [])
        )[0]?.result
      : null
  theme.value = detected ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
  el("#hint").textContent = detected ? "Detected" : "Check theme"
  theme.onchange = () => {
    el("#hint").textContent = "Manual"
  }
  el<HTMLSelectElement>("#next-theme").value = theme.value
  await status()
}
void init().catch(fail)
