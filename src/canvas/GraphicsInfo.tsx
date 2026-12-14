import { useMemo } from "react"
import type { Recording, Trace } from "../shared/contract.ts"
import { graphicsSummary } from "../shared/graphicsSummary.ts"
import { atTime, replayMs, tabCanvasTracks, timelines } from "../shared/timeline.ts"
import { linkedMoment } from "./RecordingNotes.tsx"
import "./graphics.css"

export function GraphicsInfo({
  trace,
  ms,
  related,
  pause,
  seek,
}: {
  trace: Trace
  ms: number
  related: Recording | undefined
  pause: () => void
  seek: (ms: number) => void
}) {
  const surfaces = useMemo(() => {
    const tracks = trace.tracks?.filter((t) => t.name.startsWith("canvas"))
    if (!tracks?.length) return tabCanvasTracks(trace)
    return timelines({ ...trace, tracks, samples: [] })
  }, [trace])
  const graphics = trace.graphics
  const overview = useMemo(() => {
    if (!graphics) return
    const draws = graphics.windows.reduce((sum, w) => sum + w.draws, 0)
    const changes = graphics.windows.reduce((sum, w) => sum + w.changed, 0)
    return { draws, changes, version: graphics.windows.find((w) => w.draws)?.version }
  }, [graphics])
  const first = graphics?.windows.find((w) => w.draws)
  const lines = surfaces.flatMap((track) => {
    const css = atTime(track, ms)?.css
    if (!css?.backingSize) return []
    return [
      [
        `Canvas #${track.id}`,
        track.nodeId && `source node ${track.nodeId}`,
        css.displaySize,
        `${css.backingSize} backing`,
        css.devicePixelRatio && `${css.devicePixelRatio} DPR`,
        css.declaredEngine && `declares ${css.declaredEngine}`,
      ]
        .filter(Boolean)
        .join(" · "),
    ]
  })
  return (
    <section className="graphics-info">
      <b>
        {overview
          ? overview.version
            ? `WebGL ${overview.version} observed`
            : "WebGL enabled · no draws observed"
          : "WebGL tracking was off"}
      </b>
      {overview ? (
        <p>
          Whole recording · {overview.draws} draw calls · {overview.changes} changes to shader
          inputs
          {graphics?.limited ? " · partial coverage" : ""}
        </p>
      ) : (
        <>
          <p>
            {surfaces.length ? "This clip has canvas layout measurements. " : ""}WebGL tracking
            starts before the page loads. Select Include WebGL, then Record fresh visit in Chrome or
            Record page load in Atelier. This saves a separate, silent recording.
          </p>
          {related?.signals?.webgl && (
            <button
              type="button"
              onClick={() => {
                pause()
                linkedMoment(related)
              }}
            >
              Open separate WebGL {related.signals.webgl} recording ·{" "}
              {((related.detail.motion?.ms ?? 0) / 1000).toFixed(1)}s
            </button>
          )}
        </>
      )}
      {first && (
        <button
          type="button"
          onClick={() => seek(replayMs(trace, Math.floor((first.ms + first.endMs) / 2)))}
        >
          Jump to first WebGL activity
        </button>
      )}
      {surfaces.length ? <small>Canvas · {lines.length} in view at this time</small> : null}
      {lines.length ? <pre>{lines.slice(0, 8).join("\n")}</pre> : null}
      {graphics && <pre>{graphicsSummary(trace, ms).join("\n")}</pre>}
    </section>
  )
}
