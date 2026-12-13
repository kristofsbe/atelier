import { Schema } from "effect"
import type { CDPSession, Page } from "playwright-core"
import { type Box, StyleSample } from "../shared/contract.ts"
import { still } from "./motion.ts"

// Resolve the actual locked node in the isolated world. A selector can point to
// a different element after a site update. Retain family names only.
const renderedFonts = async (cdp: CDPSession, contextId: number | undefined) => {
  if (contextId === undefined) return
  const { result } = await cdp.send("Runtime.evaluate", {
    expression: "window.selectedElement",
    contextId,
  })
  const objectId = result.objectId
  if (!objectId) return
  try {
    await cdp.send("DOM.enable")
    await cdp.send("CSS.enable")
    await cdp.send("DOM.getDocument", { depth: 0 })
    const { nodeId } = await cdp.send("DOM.requestNode", { objectId })
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId })
    const names = new Set<string>()
    for (const { familyName, glyphCount } of fonts) {
      if (
        glyphCount &&
        familyName &&
        familyName.length <= 160 &&
        !/[<>;{}()\\/:\p{C}]/u.test(familyName)
      )
        names.add(familyName)
      if (names.size === 6) break
    }
    return names.size ? [...names] : undefined
  } finally {
    await cdp.send("Runtime.releaseObject", { objectId }).catch(() => {})
  }
}

export const sampleStyle = async (
  cdp: CDPSession,
  encoder: Page,
  box: Box,
  world: number | undefined,
  measured?: StyleSample,
) => {
  if (measured?.kind === "font") {
    const [png, rendered] = await Promise.all([
      still(cdp, encoder, box),
      renderedFonts(cdp, world).catch(() => undefined),
    ])
    return { png, sample: { ...measured, rendered } }
  }

  // Read only the clicked CSS pixel. The clean encoder normalizes native
  // display scale, then paints a full-size chip or strip for local previews.
  let sample: StyleSample | undefined = measured
  if (!sample) {
    if (box.width !== 1 || box.height !== 1) throw Error("Click a single pixel to sample it.")
    const pixel = await still(cdp, encoder, box)
    const hex = await encoder.evaluate<string>(`(async()=>{
      const img=new Image()
      img.src="data:image/png;base64,${pixel.toString("base64")}"
      await img.decode()
      const ctx=document.createElement("canvas").getContext("2d")
      ctx.drawImage(img,0,0)
      const bytes=ctx.getImageData(0,0,1,1).data
      return "#"+Array.from(bytes.slice(0,3),v=>v.toString(16).padStart(2,"0")).join("")
    })()`)
    sample = Schema.decodeUnknownSync(StyleSample)({ kind: "color", hex })
  }
  const colors = sample.kind === "palette" ? sample.colors : [sample.hex]
  const data = await encoder.evaluate<string>(`(()=>{
    const colors=${JSON.stringify(colors)}
    const canvas=document.createElement("canvas")
    canvas.width=colors.length*72
    canvas.height=72
    const ctx=canvas.getContext("2d")
    colors.forEach((value,i)=>{
      ctx.fillStyle=value
      ctx.fillRect(i*72,0,72,72)
    })
    return canvas.toDataURL().split(",")[1]
  })()`)
  return { png: Buffer.from(data, "base64"), sample }
}
