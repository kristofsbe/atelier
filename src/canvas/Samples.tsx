import type { ReactNode } from "react"
import { detailAnchor, detailPath, type Recording, type StyleSample } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { sampleLabel } from "../shared/rounds.ts"
import { toast } from "./state.ts"
import { visit } from "./studio.ts"

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    toast("Copied.")
  } catch {
    toast("Clipboard unavailable.")
  }
}

const CopySample = ({ sample, compact = false }: { sample: StyleSample; compact?: boolean }) => {
  const title =
    sample.kind === "font" ? "Copy CSS" : sample.kind === "palette" ? "Copy palette" : "Copy hex"
  const text =
    sample.kind === "font"
      ? `font-family: ${sample.family};\nfont-size: ${sample.size};\nfont-weight: ${sample.weight};\nline-height: ${sample.lineHeight};\nletter-spacing: ${sample.tracking};\ncolor: ${sample.hex};`
      : sample.kind === "palette"
        ? sample.colors.join(", ")
        : sample.hex
  return (
    <button
      className="copy-sample"
      type="button"
      aria-label={title}
      title={title}
      onClick={() => copy(text)}
    >
      {compact ? (
        <svg
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <rect x="5" y="5" width="9" height="9" rx="2" />
          <path d="M3 11H2.5a1 1 0 0 1-1-1V3a1.5 1.5 0 0 1 1.5-1.5h7a1 1 0 0 1 1 1V3" />
        </svg>
      ) : (
        title
      )}
    </button>
  )
}

export const SampleRow = ({
  saved,
  current,
  children,
}: {
  saved: Recording
  current: boolean
  children: ReactNode
}) => {
  const { detail, theme } = saved
  const { sample } = detail
  const title = sample ? sampleLabel(sample) : detail.element || "Still"
  return (
    <div className="sample-row" data-kind={sample?.kind ?? "still"}>
      <button
        type="button"
        className="saved-detail"
        aria-current={current}
        onClick={() => visit(detailAnchor(saved))}
      >
        <img src={designUrl(detailPath(detail), 1)} alt="" />
        <span>
          <b title={title}>{title}</b>
          <small title={detail.pagePath}>
            {theme === "dark" ? "Dark" : "Light"}
            {detail.pagePath ? ` · ${detail.pagePath}` : ""}
          </small>
        </span>
      </button>
      {sample ? <CopySample sample={sample} compact /> : null}
      {children}
    </div>
  )
}

export const SamplePreview = ({
  sample,
  theme,
  path,
}: {
  sample: StyleSample
  theme: string
  path?: string | undefined
}) => {
  const caption = [theme, sample.kind === "font" ? "Type" : sampleLabel(sample), path]
    .filter(Boolean)
    .join(" · ")
  const rendered = sample.kind === "font" && sample.rendered?.join(", ")
  return (
    <>
      <div className="detail-meta sample-meta">
        <b title={caption}>{caption}</b>
        {sample.kind === "font" ? (
          <>
            {rendered ? <small title={rendered}>Rendered · {rendered}</small> : null}
            <small title={sample.family}>CSS · {sample.family}</small>
            <small>
              {sample.size} · {sample.weight} · Line {sample.lineHeight} · Tracking{" "}
              {sample.tracking}
            </small>
            <small>{sample.hex}</small>
          </>
        ) : sample.kind === "palette" ? (
          <div className="swatches">
            {sample.colors.map((hex) => (
              <button
                key={hex}
                type="button"
                style={{ backgroundColor: hex }}
                aria-label={`Copy ${hex}`}
                title={hex}
                onClick={() => copy(hex)}
              />
            ))}
          </div>
        ) : null}
      </div>
      <CopySample sample={sample} />
    </>
  )
}
