import { useAtomValue } from "@effect/atom-react"
import type { Reference } from "../shared/contract.ts"
import { referenceLabel } from "../shared/paths.ts"
import { activateReference, pageMode, pageModesAtom } from "./state.ts"
import { switchPage } from "./studio.ts"

export const Themes = ({ item, canvas = false }: { item: Reference; canvas?: boolean }) => {
  const mode = pageMode(item, useAtomValue(pageModesAtom))
  const light = item.capture
  const dark = light?.dark
  if (!dark || !light) return null
  return (
    <fieldset className="themes" aria-label={referenceLabel(item)}>
      {(["light", "dark", "compare"] as const).map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={mode === key}
          disabled={
            (key !== "dark" && light.status !== "ok") || (key !== "light" && dark.status !== "ok")
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (mode !== key) switchPage(item.path, key)
            else activateReference(item.path)
          }}
        >
          {key === "light" ? "Light" : key === "dark" ? "Dark" : "Compare"}
        </button>
      ))}
      {!canvas &&
        [light, dark].map((variant, i) =>
          variant.status === "ok" ? null : (
            <small key={i === 0 ? "light" : "dark"} title={variant.error}>
              {i === 0 ? "Light" : "Dark"}{" "}
              {variant.status === "failed" ? "capture failed" : "capturing…"}
            </small>
          ),
        )}
    </fieldset>
  )
}
