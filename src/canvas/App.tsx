import { useAtomValue } from "@effect/atom-react"
import { useEffect } from "react"
import { Canvas } from "./Canvas.tsx"
import { projectAtom } from "./state.ts"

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
    </>
  )
}
