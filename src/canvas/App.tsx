import { useAtomValue } from "@effect/atom-react"
import { useEffect, useRef } from "react"
import { Canvas } from "./Canvas.tsx"
import { projectAtom, selectionAtom, toast, toastsAtom } from "./state.ts"

const Toasts = ({ empty }: { empty: boolean }) => {
  const selected = useAtomValue(selectionAtom)
  const wasEmpty = useRef(empty)
  useEffect(() => {
    if (wasEmpty.current && !empty)
      toast("First frame ready. Press 3 for Boards, then double-click a frame to zoom in.")
    wasEmpty.current = empty
  }, [empty])
  const toasts = useAtomValue(toastsAtom)
  const hint = empty && !selected && toasts.length === 0
  if (!hint && toasts.length === 0) return null
  return (
    <div className="toasts">
      {hint ? (
        <div className="toast">
          Drop references here. Ask your agent to call <code>guide</code> and create{" "}
          <code>design/boards/01-home/ink.html</code>.
        </div>
      ) : null}
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          {t.text}
        </div>
      ))}
    </div>
  )
}

export const App = () => {
  const project = useAtomValue(projectAtom)
  const name = project?.name
  useEffect(() => {
    document.title = name ? `${name} · Atelier` : "Atelier"
  }, [name])
  if (!project) return null
  return (
    <>
      <Canvas project={project} />
      {project.styles.error ? <pre className="banner">{project.styles.error}</pre> : null}
      <Toasts empty={project.boards.length === 0} />
    </>
  )
}
