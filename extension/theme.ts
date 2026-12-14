// Runs only on popup invocation in the active tab. Return just a theme hint.
export function renderedTheme() {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
  if (!ctx) return null
  const luminance = (value: string) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = value
    ctx.fillRect(0, 0, 1, 1)
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data
    return a < 210 ? undefined : (r * 0.213 + g * 0.715 + b * 0.072) / 255
  }
  let votes = 0
  for (const x of [0.15, 0.5, 0.85])
    for (const y of [0.15, 0.5, 0.85]) {
      const el = document.elementFromPoint(innerWidth * x, innerHeight * y)
      if (!el) continue
      const foreground = luminance(getComputedStyle(el).color)
      if (el.matches("img,video,canvas,iframe")) continue
      let background: number | undefined,
        image = false
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node)
        if (style.backgroundImage !== "none") {
          image = true
          break
        }
        background = luminance(style.backgroundColor)
        if (background !== undefined) break
      }
      if (image) continue
      // A fully transparent document normally paints on Chrome's default canvas.
      if (background === undefined && document.body) {
        const body = getComputedStyle(document.body),
          root = getComputedStyle(document.documentElement)
        background = luminance(body.backgroundColor) ?? luminance(root.backgroundColor)
        if (background === undefined && foreground !== undefined) {
          if (foreground < 0.32) background = 1
          else if (foreground > 0.75 && root.colorScheme.includes("dark")) background = 0
        }
      }
      if (background === undefined) continue
      if (background > 0.68 || (background > 0.52 && foreground !== undefined && foreground < 0.22))
        votes++
      else if (
        background < 0.32 ||
        (background < 0.48 && foreground !== undefined && foreground > 0.8)
      )
        votes--
    }
  return votes >= 5 ? "light" : votes <= -5 ? "dark" : null
}
