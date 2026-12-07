import { useLiveFrame } from "./useLiveFrame.ts"

export interface DocViewProps {
  /** Design-relative path of the document (selected as a whole item on click). */
  readonly path: string
  readonly src: string
  readonly width: number
  readonly maxHeight?: number
}

/** A rendered document (DESIGN.md or a note) in a script-less iframe, grown to fit. */
export const DocView = ({ path, src, width, maxHeight }: DocViewProps) => {
  const { box } = useLiveFrame({
    src,
    width,
    height: 120,
    path,
    select: "item",
    checkVh: false,
    ...(maxHeight === undefined ? {} : { maxHeight }),
  })
  return <div ref={box} className="sheet doc" style={{ width }} />
}
