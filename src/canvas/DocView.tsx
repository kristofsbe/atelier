import { useLiveFrame } from "./useLiveFrame.ts"

export interface DocViewProps {
  readonly src: string
  readonly width: number
  readonly maxHeight?: number
}

/** A rendered document (DESIGN.md or a note) in a script-less iframe, grown to fit. */
export const DocView = ({ src, width, maxHeight }: DocViewProps) => {
  const box = useLiveFrame({
    src,
    width,
    height: 120,
    checkVh: false,
    ...(maxHeight === undefined ? {} : { maxHeight }),
  })
  return <div ref={box} className="sheet doc" style={{ width }} />
}
