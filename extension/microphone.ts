import { preferences } from "./api.ts"

const devices = document.querySelector("select") as HTMLSelectElement
const allow = document.querySelector("#allow") as HTMLButtonElement
const choose = document.querySelector("#choose") as HTMLButtonElement
const permission = document.querySelector("#permission") as HTMLElement
const status = document.querySelector('[role="status"]') as HTMLElement

async function list() {
  const { microphone } = await preferences()
  devices.replaceChildren()
  for (const d of await navigator.mediaDevices.enumerateDevices()) {
    if (d.kind === "audioinput" && d.deviceId)
      devices.add(
        new Option(
          d.label || "Default microphone",
          d.deviceId,
          false,
          d.deviceId === microphone?.device,
        ),
      )
  }
  if (!devices.length) throw Error()
  permission.hidden = allow.hidden = true
  devices.hidden = choose.hidden = false
  status.textContent = ""
}
function promptForAccess() {
  permission.hidden = allow.hidden = false
}
allow.onclick = async () => {
  allow.disabled = true
  try {
    // Chrome exposes device names only after permission. Immediately release
    // this permission stream, never preview or connect it to the recorder.
    const audio = await navigator.mediaDevices.getUserMedia({ audio: true })
    for (const t of audio.getTracks()) t.stop()
    await list()
  } catch {
    status.textContent = "Check your mic and allow access in Chrome and macOS, then try again."
  } finally {
    allow.disabled = false
  }
}
choose.onclick = async () => {
  if (!devices.value) return
  await chrome.storage.session.set({
    microphone: { device: devices.value, name: devices.selectedOptions[0]?.textContent },
    micEnabled: true,
  })
  close()
}
void navigator.permissions
  .query({ name: "microphone" as PermissionName })
  .then((p) => (p.state === "granted" ? list() : promptForAccess()))
  .catch(promptForAccess)
