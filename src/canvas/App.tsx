import { useAtomValue } from "@effect/atom-react"
import { useEffect } from "react"
import { Canvas } from "./Canvas.tsx"
import { projectAtom, toastsAtom } from "./state.ts"

const Toasts = () => {
  const toasts = useAtomValue(toastsAtom)
  if (toasts.length === 0) return null
  return (
    <div className="toasts">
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
      <Toasts />
    </>
  )
}
