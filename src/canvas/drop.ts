// Dropping files and links into references/. Plain TS: listeners on the canvas and (forwarded)
// on every frame document. Bare domains use HTTPS.
import { Schema } from "effect"
import { sensitiveLink } from "../shared/browser.ts"
import { DropResult, Routes } from "../shared/contract.ts"
import { websiteAddress } from "../shared/paths.ts"
import { canvasFetch } from "./instance.ts"
import { log } from "./log.ts"
import { addedLinkAtom, registry, toast } from "./state.ts"

const decodeResult = Schema.decodeUnknownSync(DropResult)

let viewport: HTMLElement | null = null
let highlightTimer: number | undefined

const accepts = (dt: DataTransfer | null) =>
  !!dt &&
  (dt.types.includes("Files") ||
    dt.types.includes("text/uri-list") ||
    dt.types.includes("text/plain"))

// dragleave is unreliable across iframes: the highlight goes away when dragover stops coming.
const highlight = () => {
  viewport?.classList.add("dropping")
  window.clearTimeout(highlightTimer)
  highlightTimer = window.setTimeout(unhighlight, 200)
}

const unhighlight = () => {
  window.clearTimeout(highlightTimer)
  viewport?.classList.remove("dropping")
}

const readResult = async (res: Response) => {
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return decodeResult(await res.json())
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const sendFile = (file: File) =>
  canvasFetch(Routes.dropFile, {
    method: "POST",
    headers: { "x-file-name": encodeURIComponent(file.name) },
    body: file,
  }).then(readResult)

const sendLink = (url: string) =>
  canvasFetch(Routes.dropLink, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  }).then(readResult)

const firstUri = (dt: DataTransfer) =>
  dt
    .getData("text/uri-list")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "" && !line.startsWith("#")) ?? null

const settle = async <A>(work: Promise<A>) => {
  try {
    return { ok: true as const, value: await work }
  } catch (error) {
    return { ok: false as const, error: message(error) }
  }
}

export const addFiles = async (files: File[], target: string) => {
  if (files.length > 0) {
    const results = await Promise.all(files.map((file) => settle(sendFile(file))))
    results.forEach((r, i) => {
      toast(r.ok ? `Saved ${r.value.path}` : `Drop failed: ${files[i]?.name}: ${r.error}`)
    })
    log("drop", {
      target,
      files: files.map((f) => ({ name: f.name, size: f.size, type: f.type })),
      results: results.map((r) => (r.ok ? { path: r.value.path } : { error: r.error })),
    })
    return
  }
}

const nativeText = (event: Event, dt: DataTransfer | null) =>
  !dt?.types.includes("Files") &&
  event.target instanceof HTMLElement &&
  !!event.target.closest("textarea,input,[contenteditable]")

export const addLink = async (text: string, target: string) => {
  const address = websiteAddress(text)
  if (!address || sensitiveLink(address)) {
    toast("Use a public link without passwords, access tokens or sign-in codes.")
    return false
  }
  const url = address.href
  const r = await settle(sendLink(url))
  if (r.ok) registry.set(addedLinkAtom, r.value.path)
  else toast(`Drop failed: ${r.error}`)
  log("drop", { target, link: url, result: r.ok ? { path: r.value.path } : { error: r.error } })
  return r.ok
}

const transfer = (dt: DataTransfer, target: string) => {
  unhighlight()
  if (dt.files.length) {
    void addFiles([...dt.files], target)
    return
  }
  const url = firstUri(dt) ?? dt.getData("text/plain").trim()
  if (websiteAddress(url)) void addLink(url, target)
}
const paste = (event: ClipboardEvent) => {
  const dt = event.clipboardData
  if (!dt) return
  if (nativeText(event, dt)) return
  if (!dt.files.length && !websiteAddress(firstUri(dt) ?? dt.getData("text/plain"))) return
  event.preventDefault()
  transfer(dt, "paste")
}

/** Listens for drags on a document or element; `target` names it in the log. */
export const listen = (el: Document | HTMLElement, target: string, capture = false) => {
  const opts = { capture, passive: false } as const
  const over = (e: Event) => {
    const dt = (e as DragEvent).dataTransfer
    if (nativeText(e, dt)) return
    // Outside text inputs, prevent navigation: an unhandled file drop would make the browser open the file.
    e.preventDefault()
    if (accepts(dt)) highlight()
    else if (dt) dt.dropEffect = "none"
  }
  const drop = (e: Event) => {
    const dt = (e as DragEvent).dataTransfer
    if (nativeText(e, dt)) return
    e.preventDefault()
    e.stopPropagation()
    if (dt) transfer(dt, target)
  }
  el.addEventListener("paste", paste as EventListener, opts)
  el.addEventListener("dragenter", over, opts)
  el.addEventListener("dragover", over, opts)
  el.addEventListener("drop", drop, opts)
  return () => {
    el.removeEventListener("paste", paste as EventListener, opts)
    el.removeEventListener("dragenter", over, opts)
    el.removeEventListener("dragover", over, opts)
    el.removeEventListener("drop", drop, opts)
  }
}

/** Installs drop handling on the canvas. Returns a cleanup function. */
export const install = (viewportEl: HTMLElement) => {
  viewport = viewportEl
  const stop = listen(document, "canvas")
  return () => {
    stop()
    unhighlight()
    viewport = null
  }
}
