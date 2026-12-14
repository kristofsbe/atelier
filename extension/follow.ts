import type { Hover } from "./api.ts"

// Injected in the recorded main frame only, with explicit pointer consent.
// Never send selectors, text, animation names, custom properties or URLs.
export function follow(id: string) {
  // Repeated tab updates can race in the worker. Claim this document
  // synchronously in the extension's isolated world.
  const scope = globalThis as typeof globalThis & {
    atelierFollow?: { id: string; stop: () => void }
  }
  if (scope.atelierFollow?.id === id) return
  scope.atelierFollow?.stop()
  scope.atelierFollow = { id, stop }
  const events = new AbortController()
  const opts = { capture: true, passive: true, signal: events.signal }
  const sensitive = "input,textarea,select,option,[contenteditable],[role=textbox]"
  const emitted = new WeakMap<Element, string>()
  let last = -100,
    frame = 0,
    until = 0,
    measured = -100
  let target: Element | undefined
  const send = (point: object) => {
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
  // Small decorative SVGs frequently ignore pointer events. Test geometry
  // near the pointer, without walking a whole document or reading attributes.
  function hit(el: Element, x: number, y: number) {
    const inside = (node: Element) => {
      const r = node.getBoundingClientRect()
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom
    }
    const art = el.closest("svg")
    const roots = document.getElementsByTagName("svg")
    for (let i = 0; i < Math.min(40, roots.length); i++) {
      const svg = art ?? roots[i]
      if (!svg || !inside(svg)) continue
      const groups = svg.getElementsByTagName("g")
      for (let j = 0; j < Math.min(48, groups.length); j++) {
        const g = groups[j]
        if (
          g &&
          inside(g) &&
          !g.closest(`${sensitive},defs,clipPath,mask,symbol`) &&
          g.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        )
          return g
      }
      break
    }
    // A link or button often animates while its text is the event target.
    for (let node: Element | null = el, n = 0; node && n < 4; node = node.parentElement, n++) {
      if (node.getAnimations().length) return node
    }
    return el
  }
  function measure(node: Element, initial = false) {
    if (!node.isConnected || node.closest(sensitive)) return
    const r = node.getBoundingClientRect()
    const x = Math.max(0, Math.floor(r.x)),
      y = Math.max(0, Math.floor(r.y))
    const width = Math.min(innerWidth, Math.ceil(r.right)) - x,
      height = Math.min(innerHeight, Math.ceil(r.bottom)) - y
    if (width <= 0 || height <= 0) return
    const style = getComputedStyle(node)
    if (style.visibility !== "visible") return
    const css: Record<string, string> = {
      tag: /^(?:a|div|span|button|p|h[1-6]|li|img|section|nav|main|body|svg|g|circle|rect|path|canvas)$/.test(
        node.localName,
      )
        ? node.localName
        : "element",
      color: style.color,
      backgroundColor: style.backgroundColor,
      opacity: style.opacity,
      transform: style.transform,
      transitionDuration:
        style.transitionDuration.length <= 180 ? style.transitionDuration : "multiple",
    }
    for (const key of [
      "translate",
      "scale",
      "rotate",
      "transformOrigin",
      "transitionDelay",
      "transitionTimingFunction",
      "transitionProperty",
      "animationDuration",
      "animationTimingFunction",
      "animationDelay",
      "fill",
      "stroke",
      "strokeDashoffset",
    ] as const) {
      const value = style[key]
      if (
        !value ||
        value === "none" ||
        value === "0s" ||
        (key.startsWith("transition") && style.transitionDuration === "0s") ||
        (key.startsWith("animation") && style.animationDuration === "0s") ||
        /url\(|--/i.test(value)
      )
        continue
      if (
        key === "transitionProperty" &&
        !/^(?:(?:opacity|color|background-color|transform|translate|scale|rotate|fill|stroke|stroke-dashoffset|width|height|filter|clip-path|all)(?:, |$))+$/.test(
          value,
        )
      )
        continue
      if (/^[a-zA-Z0-9.,%() +/-]{1,180}$/.test(value)) css[key] = value
    }
    const timing = node
      .getAnimations()
      .slice(0, 2)
      .flatMap((a) => {
        const t = a.effect?.getComputedTiming()
        if (!t || typeof t.duration !== "number") return []
        return [`${t.duration}ms delay ${t.delay}ms ${t.easing}`]
      })
      .join(", ")
    if (/^[a-zA-Z0-9.,%() +/-]{1,180}$/.test(timing)) css.activeTiming = timing
    if (Object.values(css).some((v) => !/^[a-zA-Z0-9.,%() +/-]{1,180}$/.test(v))) return
    const svg: NonNullable<Hover["svg"]> = []
    if (node instanceof SVGElement) {
      const paths = node.getElementsByTagName("path")
      for (const part of [node, paths[0], paths[1]]) {
        if (
          !part ||
          !["g", "svg", "path", "rect", "circle"].includes(part.localName) ||
          part.closest("defs,mask,clipPath,symbol") ||
          !part.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        )
          continue
        const transform = getComputedStyle(part).transform
        const d = part.localName === "path" ? (part.getAttribute("d") ?? "") : ""
        svg.push({
          node: part.localName,
          transform: /^(?:none|matrix(?:3d)?\([0-9eE+., -]{1,168}\))$/.test(transform)
            ? transform
            : "",
          d: /^[mMzZhHvVcCsSqQtTaAlL0-9eE+., -]{1,360}$/.test(d) ? d : "",
        })
      }
    }
    const hover = { box: { x, y, width, height }, css, svg }
    const signature = JSON.stringify(hover)
    if (!initial && emitted.get(node) === signature) return
    emitted.set(node, signature)
    send({ hover })
  }
  function burst(now: number) {
    frame = 0
    if (!target || events.signal.aborted) return
    if (now - measured >= 32) {
      measured = now
      measure(target)
    }
    if (now < until) frame = requestAnimationFrame(burst)
  }
  function observe(event: Event) {
    if (!event.isTrusted) return
    const now = performance.now()
    if (now - last < 50 && (event.type === "pointermove" || event.type === "scroll")) return
    last = now
    if (!(event instanceof PointerEvent)) {
      send({})
      return
    }
    const el = event.target
    if (!(el instanceof Element) || el.closest(sensitive)) {
      target = undefined
      return
    }
    const x = Math.round(event.clientX),
      y = Math.round(event.clientY)
    send({ x, y, buttons: event.buttons })
    const next = hit(el, x, y)
    const changed = target !== next
    target = next
    until = now + 1200
    measure(next, changed)
    if (!frame) frame = requestAnimationFrame(burst)
  }
  function stop() {
    if (scope.atelierFollow?.stop === stop) delete scope.atelierFollow
    events.abort()
    cancelAnimationFrame(frame)
    chrome.runtime.onMessage.removeListener(cleanup)
    clearTimeout(timer)
  }
  function cleanup(m: { stop: string }) {
    if (m.stop === id) stop()
  }
  const timer = setTimeout(stop, 30 * 60_000)
  chrome.runtime.onMessage.addListener(cleanup)
  for (const type of ["pointermove", "pointerdown", "pointerup", "scroll"])
    window.addEventListener(type, observe, opts)
  window.addEventListener("pagehide", stop, opts)
}
