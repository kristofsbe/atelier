// S2 spike canvas: camera, gestures, grow-to-fit script-less frames, event forwarding,
// double-buffered reload, hover/select, drop. Plain JS, throwaway.
const viewport = document.getElementById("viewport")
const world = document.getElementById("world")
const hud = document.getElementById("hud")
const dropHint = document.getElementById("drop-hint")
const params = new URLSearchParams(location.search)
const N = Math.max(3, Number(params.get("n")) || 3)
let selection = null

// ---------- HUD ----------
const hudState = { zoom: "", fps: 0, worstFrameMs: 0, loaded: 0, allLoadedMs: null, swaps: 0, lastSwapMs: null, scripts: "?", log: [] }
const log = (msg) => {
  hudState.log.unshift(`${new Date().toLocaleTimeString()} ${msg}`)
  hudState.log.length = Math.min(hudState.log.length, 14)
  renderHud()
}
const renderHud = () => {
  const mem = performance.memory ? `${Math.round(performance.memory.usedJSHeapSize / 1e6)} MB JS heap` : "n/a"
  hud.innerHTML = [
    `<b>Atelier S2</b> frames: ${hudState.loaded}/${N}${hudState.allLoadedMs != null ? ` (all loaded in ${hudState.allLoadedMs} ms)` : ""}`,
    `zoom ${hudState.zoom} · fps ${hudState.fps} · worst frame ${hudState.worstFrameMs} ms · ${mem}`,
    `scripts: ${hudState.scripts} · swaps: ${hudState.swaps}${hudState.lastSwapMs != null ? ` (last ${hudState.lastSwapMs} ms change→swap)` : ""}`,
    `selection: ${selection ? selection.name : "none"}`,
    ...hudState.log,
  ].join("<br>")
}

// ---------- Camera ----------
const savedCam = JSON.parse(localStorage.getItem("s2-cam") ?? "null")
const cam = savedCam ?? { x: 40, y: 80, z: 0.25 }
const applyCam = () => {
  world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`
  hudState.zoom = `${Math.round(cam.z * 100)}%`
  localStorage.setItem("s2-cam", JSON.stringify(cam))
  renderHud()
}
const zoomAt = (px, py, factor) => {
  const z = Math.min(4, Math.max(0.03, cam.z * factor))
  const wx = (px - cam.x) / cam.z
  const wy = (py - cam.y) / cam.z
  cam.x = px - wx * z
  cam.y = py - wy * z
  cam.z = z
  applyCam()
}
const fitRect = (r, pad = 60) => {
  const vw = viewport.clientWidth
  const vh = viewport.clientHeight
  cam.z = Math.min(4, (vw - pad * 2) / r.w, (vh - pad * 2) / r.h)
  cam.x = (vw - r.w * cam.z) / 2 - r.x * cam.z
  cam.y = (vh - r.h * cam.z) / 2 - r.y * cam.z
  applyCam()
}

// Wheel: two-finger scroll pans; pinch (ctrlKey) or ⌘ + scroll zooms around the pointer.
const onWheel = (e, px, py, source) => {
  e.preventDefault()
  const scale = e.deltaMode === 1 ? 16 : 1
  if (e.ctrlKey || e.metaKey) {
    const k = e.ctrlKey ? 0.01 : 0.004
    zoomAt(px, py, Math.exp(-e.deltaY * scale * k))
    noteEvent(`${e.ctrlKey ? "pinch/ctrl" : "⌘"}+wheel zoom`, source)
  } else {
    cam.x -= e.deltaX * scale
    cam.y -= e.deltaY * scale
    applyCam()
    noteEvent("wheel pan", source)
  }
}
let lastNoted = ""
const noteEvent = (what, source) => {
  const key = `${what} from ${source}`
  if (key !== lastNoted) log(key)
  lastNoted = key
}

// Space + drag pans.
let spaceDown = false
let pan = null
const panStart = (px, py) => {
  pan = { px, py, x: cam.x, y: cam.y }
  viewport.classList.add("panning")
}
const panMove = (px, py) => {
  if (!pan) return false
  cam.x = pan.x + (px - pan.px)
  cam.y = pan.y + (py - pan.py)
  applyCam()
  return true
}
const panEnd = () => {
  pan = null
  viewport.classList.remove("panning")
}

// ---------- Layout ----------
const GAP = 80
const zones = { references: { x: 0, y: 0 }, system: { x: 520, y: 0 }, boards: { x: 1100, y: 0 } }
const items = [] // { kind, el, x, y, w, h }
const frames = [] // frame records (also in items)
const addTitle = (text, x, y) => {
  const t = document.createElement("div")
  t.className = "zone-title"
  t.textContent = text
  t.style.left = `${x}px`
  t.style.top = `${y}px`
  world.append(t)
  return t
}
addTitle("References", zones.references.x, -90)
addTitle("Design system (empty in this spike)", zones.system.x, -90)
addTitle("Boards", zones.boards.x, -90)

const rows = []
const layout = () => {
  let y = 0
  for (const row of rows) {
    row.title.style.top = `${y}px`
    let x = zones.boards.x
    let h = 0
    for (const f of row.frames) {
      f.x = x
      f.y = y + 60
      f.el.style.left = `${f.x}px`
      f.el.style.top = `${f.y}px`
      x += f.w + GAP
      h = Math.max(h, f.h)
    }
    y += 60 + h + 140
  }
  updateSelectionOutline()
}

// ---------- References ----------
const ref = document.createElement("div")
ref.className = "item ref"
ref.style.left = "0px"
ref.style.top = "40px"
ref.innerHTML = `<div style="font-size:16px;margin-bottom:8px;color:#555">moodboard/</div><img src="/d/references/moodboard/canary.png" alt="">`
world.append(ref)
items.push({ kind: "ref", el: ref, x: 0, y: 40, w: 320, h: 240 })
ref.addEventListener("click", (e) => {
  e.stopPropagation()
  select({ kind: "ref", name: "references/moodboard/canary.png", el: ref })
})

// ---------- Frames ----------
const sources = [
  { path: "boards/01-home/opus.html", agent: "opus", w: 1440, vh: 900 },
  { path: "boards/01-home/gemini.html", agent: "gemini", w: 402, vh: 874 },
  { path: "boards/01-home/sol.html", agent: "sol", w: 1440, vh: 900 },
]
const t0 = performance.now()
for (let r = 0; r < Math.ceil(N / 3); r++) {
  const title = addTitle(r === 0 ? "01-home" : `01-home (copy ${r})`, zones.boards.x, 0)
  title.style.fontSize = "20px"
  const row = { title, frames: [] }
  rows.push(row)
  for (const s of sources) {
    if (frames.length >= N) break
    const el = document.createElement("div")
    el.className = "item"
    const label = document.createElement("div")
    label.className = "label"
    label.innerHTML = `<span class="agent">${s.agent}</span><span class="title">…</span> <span class="ago"></span><span class="vh"></span>`
    el.append(label)
    world.append(el)
    const f = { ...s, copy: r, el, label, iframe: null, x: 0, y: 0, h: s.vh, changedAt: Date.now(), loadedOnce: false, version: 0 }
    label.addEventListener("click", async (e) => {
      e.stopPropagation()
      try {
        await navigator.clipboard.writeText(f.path)
        log(`copied ${f.path}`)
      } catch (err) {
        log(`clipboard failed: ${err.name}`)
      }
    })
    row.frames.push(f)
    frames.push(f)
    items.push(f)
    loadFrame(f, null)
  }
}
layout()

function loadFrame(f, changeAt) {
  const iframe = document.createElement("iframe")
  iframe.setAttribute("sandbox", "allow-same-origin")
  iframe.width = String(f.w)
  iframe.style.width = `${f.w}px`
  iframe.style.height = `${f.vh}px`
  const isUpdate = f.iframe != null
  if (isUpdate) iframe.className = "buffer"
  iframe.src = `/d/${f.path}?v=${++f.version}${f.copy ? `&copy=${f.copy}` : ""}`
  iframe.addEventListener("load", async () => {
    const doc = iframe.contentDocument
    if (!doc) return log(`cannot read ${f.path}: no contentDocument`)
    await doc.fonts.ready
    const h1 = doc.documentElement.scrollHeight
    iframe.style.height = `${h1}px`
    attachForwarding(f, iframe, doc)
    // Swap the buffer in.
    if (isUpdate) {
      const old = f.iframe
      iframe.className = ""
      old.remove()
    }
    f.iframe = iframe
    f.h = h1
    f.label.querySelector(".title").textContent = doc.title || f.path.split("/").pop()
    hudState.scripts = doc.documentElement.dataset.scriptRan === "yes" || doc.title === "SCRIPT RAN" ? "<b>SCRIPT RAN!</b>" : "blocked ✓"
    if (!f.loadedOnce) {
      f.loadedOnce = true
      hudState.loaded++
      if (hudState.loaded === N) {
        hudState.allLoadedMs = Math.round(performance.now() - t0)
        if (!savedCam) queueMicrotask(fitAll) // first visit: fit everything once
      }
    }
    if (isUpdate) {
      hudState.swaps++
      if (changeAt) hudState.lastSwapMs = Math.round(Date.now() - changeAt)
      f.changedAt = Date.now()
      f.label.classList.remove("pulse")
      void f.label.offsetWidth
      f.label.classList.add("pulse")
    }
    layout()
    // vh check: did the page grow because the frame got taller? Measure once more, don't loop.
    // The frame's own layout updates a frame later, so wait two animation frames.
    void iframe.offsetHeight
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const h2 = doc.documentElement.scrollHeight
      const grew = h2 > h1 + 1
      f.label.querySelector(".vh").textContent = grew ? "uses vh?" : ""
      if (grew) log(`${f.path}: grew ${h1}→${h2} after display (uses vh?)`)
      renderHud()
    }))
  })
  f.el.append(iframe)
}

// Forward events from a frame document to the canvas (they don't bubble out of iframes).
function attachForwarding(f, iframe, doc) {
  const src = `frame:${f.agent}${f.copy ? `#${f.copy}` : ""}`
  const toParent = (e) => {
    const r = iframe.getBoundingClientRect()
    return [r.left + e.clientX * cam.z, r.top + e.clientY * cam.z]
  }
  const opts = { capture: true, passive: false }
  doc.addEventListener("wheel", (e) => onWheel(e, ...toParent(e), src), opts)
  doc.addEventListener("keydown", (e) => onKey(e, src), opts)
  doc.addEventListener("keyup", (e) => onKeyUp(e), opts)
  doc.addEventListener("pointerdown", (e) => {
    if (spaceDown || e.button === 1) {
      e.preventDefault()
      panStart(...toParent(e))
    }
  }, opts)
  doc.addEventListener("pointermove", (e) => {
    if (panMove(...toParent(e))) return
    hover(f, e.target)
  }, opts)
  doc.addEventListener("pointerup", panEnd, opts)
  doc.addEventListener("pointerleave", () => hover(null, null), opts)
  doc.addEventListener("mousedown", (e) => e.preventDefault(), opts) // no focus, no text selection
  doc.addEventListener("click", (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (e.detail > 1) return
    const el = e.target
    select({ kind: "element", frame: f, el, name: `${f.agent}: ${nameOf(el)}` })
    log(`click → select ${nameOf(el)} in ${src} (navigation prevented: ${e.defaultPrevented})`)
  }, opts)
  doc.addEventListener("auxclick", (e) => e.preventDefault(), opts)
  doc.addEventListener("submit", (e) => e.preventDefault(), opts)
  doc.addEventListener("dblclick", (e) => {
    e.preventDefault()
    fitRect({ x: f.x, y: f.y, w: f.w, h: f.h }, 30)
    log(`double-click → zoom to ${src}`)
  }, opts)
  doc.addEventListener("dragenter", (e) => { e.preventDefault(); dropHint.style.display = "block" }, opts)
  doc.addEventListener("dragover", (e) => { e.preventDefault(); dropHint.style.display = "block" }, opts)
  doc.addEventListener("dragleave", () => (dropHint.style.display = "none"), opts)
  doc.addEventListener("drop", (e) => { e.preventDefault(); handleDrop(e.dataTransfer, src) }, opts)
}

// ---------- Hover + selection ----------
const nameOf = (el) => el?.dataset?.name || (el?.id ? `#${el.id}` : el?.tagName?.toLowerCase() ?? "?")
const hoverBox = document.createElement("div")
hoverBox.className = "outline"
hoverBox.append(document.createElement("span"))
const selBox = document.createElement("div")
selBox.className = "outline selected"
selBox.append(document.createElement("span"))
const placeBox = (box, f, el) => {
  if (!f || !el || !el.getBoundingClientRect) return box.remove()
  const r = el.getBoundingClientRect()
  box.style.left = `${f.x + r.left}px`
  box.style.top = `${f.y + r.top}px`
  box.style.width = `${r.width}px`
  box.style.height = `${r.height}px`
  box.style.borderWidth = `${Math.max(1, 1 / cam.z)}px`
  box.firstChild.style.transform = `scale(${1 / cam.z})`
  box.firstChild.style.transformOrigin = "0 100%"
  box.firstChild.textContent = nameOf(el)
  world.append(box)
}
const hover = (f, el) => placeBox(hoverBox, f, el)
const select = (s) => {
  ref.classList.remove("selected")
  selBox.remove()
  selection = s
  if (s?.kind === "ref") ref.classList.add("selected")
  updateSelectionOutline()
  renderHud()
}
function updateSelectionOutline() {
  if (selection?.kind === "element" && selection.el.isConnected) placeBox(selBox, selection.frame, selection.el)
  else if (selection?.kind === "element") selBox.remove()
}

// ---------- Keys ----------
function onKey(e, source) {
  if (e.key === " ") {
    e.preventDefault()
    if (!spaceDown) log(`space down from ${source}`)
    spaceDown = true
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const k = e.key.toLowerCase()
  const handled = {
    f: () => fitAll(),
    1: () => fitRect({ x: zones.references.x, y: -100, w: 400, h: 400 }),
    2: () => fitRect({ x: zones.system.x, y: -100, w: 500, h: 400 }),
    3: () => fitBoards(),
    c: () => log(selection ? `C → would open comment box for ${selection.name}` : "C → nothing selected"),
    enter: () => log(selection ? `Enter → would open comment box for ${selection.name}` : "Enter → nothing selected"),
    escape: () => select(null),
  }[k]
  if (handled) {
    e.preventDefault()
    handled()
    log(`key "${e.key}" from ${source}`)
  }
}
function onKeyUp(e) {
  if (e.key === " ") {
    spaceDown = false
    panEnd()
  }
}
const bounds = (list) => {
  const xs = list.map((i) => i.x), ys = list.map((i) => i.y)
  const x2 = list.map((i) => i.x + i.w), y2 = list.map((i) => i.y + i.h)
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, w: Math.max(...x2) - x, h: Math.max(...y2) - y }
}
const fitAll = () => fitRect(bounds(items))
const fitBoards = () => fitRect(bounds(frames))

window.addEventListener("keydown", (e) => onKey(e, "canvas"))
window.addEventListener("keyup", onKeyUp)
viewport.addEventListener("wheel", (e) => onWheel(e, e.clientX, e.clientY, "canvas"), { passive: false })
viewport.addEventListener("pointerdown", (e) => {
  if (spaceDown || e.button === 1) {
    e.preventDefault()
    viewport.setPointerCapture(e.pointerId)
    panStart(e.clientX, e.clientY)
  }
})
viewport.addEventListener("pointermove", (e) => panMove(e.clientX, e.clientY))
viewport.addEventListener("pointerup", panEnd)
viewport.addEventListener("click", (e) => {
  if (e.target === viewport || e.target === world) select(null)
})
// Stop Safari/Chrome gesture zoom of the whole page where supported.
for (const t of ["gesturestart", "gesturechange"]) document.addEventListener(t, (e) => e.preventDefault())

// ---------- Drop ----------
viewport.addEventListener("dragenter", (e) => { e.preventDefault(); dropHint.style.display = "block" })
viewport.addEventListener("dragover", (e) => { e.preventDefault(); dropHint.style.display = "block" })
viewport.addEventListener("dragleave", (e) => { if (e.target === viewport) dropHint.style.display = "none" })
viewport.addEventListener("drop", (e) => { e.preventDefault(); handleDrop(e.dataTransfer, "canvas") })
async function handleDrop(dt, target) {
  dropHint.style.display = "none"
  log(`drop on ${target}: types=[${[...dt.types].join(", ")}] files=${dt.files.length}`)
  const post = (body, kind, name) =>
    fetch("/drop", { method: "POST", body, headers: { "x-name": encodeURIComponent(name), "x-kind": kind, "x-target": target } })
      .then((r) => r.json())
      .then((j) => log(`server got ${kind} ${j.name} (${j.size} bytes)`))
  if (dt.files.length > 0) {
    for (const file of dt.files) await post(file, "file", file.name)
    return
  }
  const uri = dt.getData("text/uri-list") || ""
  const first = uri.split("\n").find((l) => l && !l.startsWith("#"))
  if (first) await post(first, "link", first)
  else log("drop ignored (no file, no link)")
}

// ---------- Live updates ----------
const es = new EventSource("/events")
es.addEventListener("change", (e) => {
  const { path, at } = JSON.parse(e.data)
  for (const f of frames) if (f.path === path) loadFrame(f, at)
})
setInterval(() => {
  const now = Date.now()
  for (const f of frames) f.label.querySelector(".ago").textContent = `changed ${Math.round((now - f.changedAt) / 1000)} s ago`
}, 1000)

// ---------- FPS ----------
let frameCount = 0, last = performance.now(), worst = 0, prev = performance.now()
const tick = (t) => {
  frameCount++
  worst = Math.max(worst, t - prev)
  prev = t
  if (t - last >= 1000) {
    hudState.fps = frameCount
    hudState.worstFrameMs = Math.round(worst)
    frameCount = 0
    worst = 0
    last = t
    renderHud()
  }
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)
applyCam()
window.__s2 = { cam, frames, hudState, get selection() { return selection } }
