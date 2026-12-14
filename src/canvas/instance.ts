// Bind the page at document load, before EventSource can reconnect to a reused port.
export const instance = () =>
  document.querySelector<HTMLMetaElement>('meta[name="atelier-instance"]')?.content

export function staleCanvas() {
  if (document.querySelector("#stale-canvas")) return
  const dialog = document.createElement("dialog")
  dialog.id = "stale-canvas"
  dialog.className = "ui replay"
  const title = document.createElement("h2")
  title.textContent = "This Atelier session ended"
  const message = document.createElement("p")
  message.textContent =
    "Saving is paused. This address may now belong to a different project. Reload and check the project name before continuing."
  const reload = document.createElement("button")
  reload.className = "primary"
  reload.textContent = "Reload Atelier"
  reload.onclick = () => location.reload()
  dialog.append(title, message, reload)
  dialog.addEventListener("cancel", (e) => e.preventDefault())
  document.body.append(dialog)
  dialog.showModal()
}

export const canvasFetch = async (path: string, init: RequestInit) => {
  const headers = new Headers(init.headers)
  headers.set("x-atelier-instance", instance() ?? "")
  const res = await fetch(path, { ...init, headers })
  if (res.status === 409 && res.headers.get("x-atelier-stale") === "1") staleCanvas()
  return res
}
