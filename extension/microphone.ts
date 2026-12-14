const devices = document.querySelector("select") as HTMLSelectElement
const allow = document.querySelector("#allow") as HTMLButtonElement
const choose = document.querySelector("#choose") as HTMLButtonElement
allow.onclick = async () => {
  try {
    const audio = await navigator.mediaDevices.getUserMedia({ audio: true })
    for (const t of audio.getTracks()) t.stop()
    devices.replaceChildren()
    for (const device of await navigator.mediaDevices.enumerateDevices()) {
      if (device.kind === "audioinput" && device.deviceId)
        devices.add(new Option(device.label, device.deviceId))
    }
    if (!devices.length) throw Error()
    allow.hidden = true
    devices.hidden = choose.hidden = false
  } catch {
    ;(document.querySelector('[role="status"]') as HTMLElement).textContent =
      "Allow microphone access in Chrome and macOS, then try again."
  }
}
choose.onclick = async () => {
  await chrome.storage.session.set({
    microphone: { device: devices.value, name: devices.selectedOptions[0]?.textContent },
  })
  close()
}
