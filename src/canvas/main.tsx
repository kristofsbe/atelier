import { RegistryContext } from "@effect/atom-react"
import { createRoot } from "react-dom/client"
import { App } from "./App.tsx"
import * as Log from "./log.ts"
import { registry } from "./state.ts"
import "./styles.css"

Log.start()

const root = document.getElementById("root")
if (root) {
  createRoot(root).render(
    <RegistryContext.Provider value={registry}>
      <App />
    </RegistryContext.Provider>,
  )
}
