import type { Box, StyleSample } from "../src/shared/contract.ts"
import type { PickMode, PickResult } from "./api.ts"

// Serialized by chrome.scripting into the isolated world. No project data or
// network access. Remove every listener and paint before capturing pixels.
export async function pick(mode: PickMode): Promise<PickResult | null> {
  const view = () => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })
  const result = (rect: Box): PickResult => ({
    tab: view(),
    left: Math.round(scrollX),
    top: Math.round(scrollY),
    box: { ...rect, x: Math.round(scrollX) + rect.x, y: Math.round(scrollY) + rect.y },
  })
  const pixel = { x: 0, y: 0, width: 1, height: 1 }
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
  const hex = (color: string) => {
    if (!ctx) return ""
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const rgba = ctx.getImageData(0, 0, 1, 1).data
    return (rgba[3] ?? 0) < 128
      ? ""
      : `#${Array.from(rgba.slice(0, 3), (v) => v.toString(16).padStart(2, "0")).join("")}`
  }
  const fields = "input,textarea,select,option,[contenteditable]"
  if (mode === "palette") {
    const colors = new Map<string, number>()
    const add = (value: string, n: number) => {
      const h = hex(value)
      if (h) colors.set(h, (colors.get(h) ?? 0) + n)
    }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
    for (let i = 0; i < 5000; i++) {
      const el = walk.nextNode() as Element | null
      if (!el) break
      if (
        el.closest(fields) ||
        !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.top + scrollY > 6000) continue
      const style = getComputedStyle(el)
      add(style.backgroundColor, Math.min(innerWidth, r.width) * Math.min(2000, r.height))
      if ([...el.childNodes].some((n) => n.nodeType === 3))
        add(style.color, Math.min(20000, r.width * r.height))
    }
    const bg =
      hex(getComputedStyle(document.body).backgroundColor) ||
      hex(getComputedStyle(document.documentElement).backgroundColor) ||
      "#ffffff"
    const ranked = [...colors].sort((a, b) => b[1] - a[1]).map(([color]) => color)
    return {
      ...result(pixel),
      sample: { kind: "palette", colors: [...new Set([bg, ...ranked])].slice(0, 9) },
    }
  }
  const host = document.createElement("div")
  host.style.cssText =
    "all:initial!important;pointer-events:none!important;position:fixed!important;inset:0!important;z-index:2147483647!important"
  const root = host.attachShadow({ mode: "closed" })
  const line = document.createElement("div")
  const hint = document.createElement("div")
  line.style.cssText =
    "position:fixed;outline:2px solid #6255fc;box-shadow:0 0 0 3px white;background:#7667ff12"
  hint.style.cssText =
    "position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#201f2b;color:white;padding:9px 14px;border-radius:10px;font:14px system-ui;box-shadow:0 2px 12px #0003"
  const instruction =
    mode === "area"
      ? "Drag an area"
      : mode === "font"
        ? "Click text"
        : mode === "colour"
          ? "Click a pixel"
          : "Click an element"
  hint.textContent = `${instruction} · Esc to cancel`
  root.append(line, hint)
  document.documentElement.append(host)
  const bounds = (x: number, y: number, right: number, bottom: number) => {
    x = Math.max(0, Math.floor(x))
    y = Math.max(0, Math.floor(y))
    return {
      x,
      y,
      width: Math.min(innerWidth, Math.ceil(right)) - x,
      height: Math.min(innerHeight, Math.ceil(bottom)) - y,
    }
  }
  const nodeAt = (x: number, y: number) => {
    let hit = document.elementFromPoint(x, y)
    if (mode !== "element") return hit
    let best = Infinity
    for (const g of document.querySelectorAll("svg g,svg")) {
      const r = g.getBoundingClientRect()
      if (
        !r.width ||
        !r.height ||
        x < r.left ||
        x > r.right ||
        y < r.top ||
        y > r.bottom ||
        !g.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        continue
      const area =
        r.width * r.height * (g.getAttributeNames().some((k) => k.startsWith("data-")) ? 0.01 : 1)
      if (area < best) {
        best = area
        hit = g
      }
    }
    return hit
  }
  const controller = new AbortController()
  const opts = { capture: true, signal: controller.signal }
  return new Promise((resolve) => {
    let start: { x: number; y: number } | undefined
    const timer = setTimeout(() => end(null), 60000)
    function end(value: PickResult | null) {
      clearTimeout(timer)
      controller.abort()
      host.remove()
      resolve(value)
    }
    const block = (e: Event) => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    for (const type of ["click", "mousedown", "mouseup", "dragstart", "contextmenu"])
      window.addEventListener(type, block, opts)
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.isTrusted && e.key === "Escape") {
          block(e)
          end(null)
        }
      },
      opts,
    )
    window.addEventListener("blur", () => end(null), { signal: controller.signal })
    window.addEventListener("pagehide", () => end(null), opts)
    window.addEventListener("pointercancel", () => end(null), opts)
    window.addEventListener(
      "pointerdown",
      (e) => {
        block(e)
        if (e.isTrusted && e.button === 0) start = { x: e.clientX, y: e.clientY }
      },
      opts,
    )
    const update = (e: PointerEvent) => {
      block(e)
      if (!e.isTrusted) return
      const x = Math.floor(e.clientX),
        y = Math.floor(e.clientY)
      const save = e.type === "pointerup"
      if (save && (!start || e.button !== 0)) return
      let rect: Box | undefined, element: string | undefined, sample: StyleSample | undefined
      if (mode === "area") {
        if (start)
          rect = bounds(
            Math.min(start.x, x),
            Math.min(start.y, y),
            Math.max(start.x, x),
            Math.max(start.y, y),
          )
      } else if (mode === "colour") {
        rect = { ...pixel, x, y }
      } else {
        const el = nodeAt(x, y)
        if (el && !el.closest(fields) && !el.querySelector(fields)) {
          const r = el.getBoundingClientRect()
          rect = bounds(r.left, r.top, r.right, r.bottom)
          element = el.localName.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)
          if (el instanceof SVGElement) {
            const name = el.getAttributeNames().find((n) => /^data-[a-z-]{1,32}$/.test(n))
            if (name) element += `[${name}]`
          }
          if (mode === "font") {
            const s = getComputedStyle(el)
            // Gradient text can have no opaque foreground. The specimen keeps
            // the actual paint, while the font sample requires a solid hex.
            const color = hex(s.color) || "#000000"
            const family = s.fontFamily.slice(0, 512)
            if (!family || /[<>;{}()\\/:\p{C}]/u.test(family)) rect = undefined
            else {
              const width = Math.min(rect.width, 640),
                height = Math.min(rect.height, 144)
              rect = {
                width,
                height,
                x: Math.max(
                  rect.x,
                  Math.min(x - Math.floor(width / 2), rect.x + rect.width - width),
                ),
                y: Math.max(
                  rect.y,
                  Math.min(y - Math.floor(height / 2), rect.y + rect.height - height),
                ),
              }
              sample = {
                kind: "font",
                hex: color,
                family,
                size: s.fontSize,
                weight: s.fontWeight,
                tracking: s.letterSpacing,
                lineHeight: s.lineHeight,
              }
            }
          }
        }
      }
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        line.hidden = true
        if (save) hint.textContent = "Choose a visible detail away from form fields · Esc to cancel"
        return
      }
      line.hidden = false
      const pad = mode === "colour" ? 6 : 0
      Object.assign(line.style, {
        left: `${rect.x - pad}px`,
        top: `${rect.y - pad}px`,
        width: `${rect.width + 2 * pad}px`,
        height: `${rect.height + 2 * pad}px`,
      })
      hint.textContent = `${element || instruction} · ${rect.width} × ${rect.height} · Esc to cancel`
      if (!save) return
      start = undefined
      const selected = result(rect)
      if (sample) selected.sample = sample
      if (element) selected.element = element
      // Swallow the trailing click on links, then wait for the outline to disappear.
      host.remove()
      requestAnimationFrame(() => requestAnimationFrame(() => end(selected)))
    }
    window.addEventListener("pointermove", update, opts)
    window.addEventListener("pointerup", update, opts)
  })
}

export async function preview(result: PickResult, data: string | undefined, mode: PickMode) {
  const bitmap = data
    ? await createImageBitmap(
        new Blob([
          Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (c) => c.charCodeAt(0)),
        ]),
      )
    : null
  try {
    const { box, tab } = result
    const sx = (bitmap?.width ?? 0) / tab.width,
      sy = (bitmap?.height ?? 0) / tab.height
    const x = (box.x - result.left) * sx,
      y = (box.y - result.top) * sy
    if (bitmap && mode === "colour") {
      const ctx = new OffscreenCanvas(1, 1).getContext("2d")
      if (!ctx) throw Error("Could not read the colour.")
      ctx.drawImage(bitmap, Math.floor(x + sx / 2), Math.floor(y + sy / 2), 1, 1, 0, 0, 1, 1)
      result.sample = {
        kind: "color",
        hex:
          "#" +
          Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) =>
            v.toString(16).padStart(2, "0"),
          ).join(""),
      }
    }
    const s = result.sample
    const colors = s?.kind === "palette" ? s.colors : s?.kind === "color" ? [s.hex] : null
    const scale = Math.min(1, 2400 / (box.width * sx), 2400 / (box.height * sy))
    const canvas = colors
      ? new OffscreenCanvas(72 * colors.length, 72)
      : new OffscreenCanvas(
          Math.max(1, Math.round(box.width * sx * scale)),
          Math.max(1, Math.round(box.height * sy * scale)),
        )
    const ctx = canvas.getContext("2d")
    if (!ctx) throw Error("Could not draw the capture.")
    if (colors)
      colors.forEach((value, i) => {
        ctx.fillStyle = value
        ctx.fillRect(i * 72, 0, 72, 72)
      })
    else if (bitmap)
      ctx.drawImage(
        bitmap,
        x,
        y,
        box.width * sx,
        box.height * sy,
        0,
        0,
        canvas.width,
        canvas.height,
      )
    return canvas.convertToBlob()
  } finally {
    bitmap?.close()
  }
}
