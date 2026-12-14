import { useMemo } from "react"
import type { Trace } from "../shared/contract.ts"
import { graphicsSummary } from "../shared/graphicsSummary.ts"
import { atTime, tabCanvasTracks, timelines } from "../shared/timeline.ts"
import "./graphics.css"

export function GraphicsInfo({ trace, ms }: { trace: Trace; ms: number }) {
  const surfaces = useMemo(() => {
    const tracks = trace.tracks?.filter((t) => t.name.startsWith("canvas"))
    if (!tracks?.length) return tabCanvasTracks(trace)
    return timelines({ ...trace, tracks, samples: [] })
  }, [trace])
  if (!surfaces.length && !trace.graphics) return null
  const lines = surfaces.flatMap((track) => {
    const css = atTime(track, ms)?.css
    if (!css?.backingSize) return []
    return [
      `Canvas #${track.id}${track.nodeId ? ` · source node ${track.nodeId}` : ""} · ${css.displaySize} · ${css.backingSize} backing · ${css.devicePixelRatio} DPR${css.declaredEngine ? ` · declares ${css.declaredEngine}` : ""}`,
    ]
  })
  return (
    <details className="graphics-info">
      <summary>
        {trace.graphics ? "Canvas & WebGL" : "Canvas"} · {lines.length} in view
      </summary>
      {lines.length ? <pre>{lines.slice(0, 8).join("\n")}</pre> : null}
      {trace.graphics ? (
        <pre>{graphicsSummary(trace, ms).join("\n")}</pre>
      ) : (
        <p>
          These are layout measurements. Engine labels are page claims. Use WebGL with Record page
          load for draw calls in fresh Chrome.
        </p>
      )}
    </details>
  )
}
