import { type Destination, message, type Session, time } from "./api.ts"

const el = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector) as T
const destinations = el<HTMLSelectElement>("#project"),
  theme = el<HTMLSelectElement>("#theme"),
  mic = el<HTMLInputElement>("#mic")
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
  poll = 0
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
async function refresh() {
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
  el("#timer").textContent = `${s.stage} · ${time(s.ms)}`
  el("#recording").textContent =
    `${s.site} · ${s.mic ? "Mic on" : "Mic off"} · ${s.marks} ${s.marks === 1 ? "mark" : "marks"}`
  el("#controls").hidden = !paused && s.stage !== "recording"
  el("#retry").hidden = s.stage !== "failed"
  action("pause").hidden = paused
  action("resume").hidden = !paused
  action("mark").disabled = paused || s.marks >= 256
  action("discard").hidden = s.stage === "saving" || s.stage === "starting"
  notice(s.error || "Auto-save at 6 min or about 120 MB.", !!s.error)
}
async function status() {
  const { session, notice: text } = await send("status")
  if (session) {
    recording(session)
    if (!poll) poll = window.setInterval(() => void status().catch(() => {}), 500)
  } else {
    clearInterval(poll)
    poll = 0
    el("#live").hidden = true
    await refresh()
    if (text && chosen()?.connected) notice(text)
  }
}
const fail = (e: unknown) => notice(message(e), true)
destinations.onchange = () => {
  void chrome.storage.session.set({ selected: destinations.value })
  void render().catch(fail)
}
el("#refresh").onclick = () => void refresh().catch(fail)
el("#open").onclick = () => {
  const d = chosen()
  if (d) void chrome.tabs.create({ url: `http://127.0.0.1:${d.port}/` })
}
el("#setup").onclick = () =>
  void chrome.tabs.create({ url: chrome.runtime.getURL("microphone.html") })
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
        pointer: el<HTMLInputElement>("#pointer").checked,
      }
      if (cmd === "pick") {
        void send(cmd, data).catch(fail)
        close()
        return
      }
      if (cmd === "discard" && b.textContent === "Discard") {
        b.textContent = "Confirm discard"
        return
      }
      if (cmd === "start") notice("Starting…")
      const result = await send(cmd, data)
      if (cmd === "start") mic.checked = false
      if (cmd === "download" && result?.url) {
        const link = document.createElement("a")
        link.download = "atelier-recording.webm"
        link.href = result.url
        link.click()
      }
      await status()
    } catch (e) {
      fail(e)
    } finally {
      b.disabled = false
    }
  }
}
async function init() {
  ;[tab] = await chrome.tabs.query({ currentWindow: true, active: true })
  el("#host").textContent = tab?.url?.startsWith("https://") ? new URL(tab.url).host : ""
  theme.value = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  const { microphone } = (await chrome.storage.session.get("microphone")) as {
    microphone?: { device: string; name: string }
  }
  if (microphone) {
    mic.disabled = false
    device = microphone.device
    el("#setup").textContent = microphone.name
  }
  await status()
}
void init().catch(fail)
