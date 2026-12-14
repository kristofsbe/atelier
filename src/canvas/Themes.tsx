import { useAtomValue } from "@effect/atom-react"
import { PAGE_HEIGHT_LIMIT, type Reference, Routes } from "../shared/contract.ts"
import { referenceLabel } from "../shared/paths.ts"
import { canvasFetch } from "./instance.ts"
import { activateReference, pageMode, pageModesAtom, toast } from "./state.ts"
import { switchPage } from "./studio.ts"

export async function captureWebsite(path: string, refresh = false) {
  try {
    const response = await canvasFetch(Routes.capture, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, refresh }),
    })
    if (!response.ok) throw Error((await response.json()).error ?? "Could not capture this link.")
  } catch (error) {
    toast(error instanceof Error ? error.message : "Could not capture this link.")
  }
}

export const Themes = ({ item, canvas = false }: { item: Reference; canvas?: boolean }) => {
  const mode = pageMode(item, useAtomValue(pageModesAtom))
  const light = item.capture
  const dark = light?.dark
  if (!dark || (!light.png && !dark.png)) return null
  const actions =
    light.png && dark.png ? (["light", "dark", "compare"] as const) : (["light", "dark"] as const)
  return (
    <fieldset className="themes" aria-label={referenceLabel(item)}>
      {actions.map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={mode === key}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (mode !== key) switchPage(item.path, key)
            else activateReference(item.path)
          }}
        >
          {key === "light" ? "Light" : key === "dark" ? "Dark" : "Compare"}
        </button>
      ))}
      {!canvas && light.png && dark.png && (
        <button
          type="button"
          disabled={light.status === "pending" || dark.status === "pending"}
          title="Replace both screenshots. Page changes can move content under existing pins."
          onClick={() => captureWebsite(item.path, true)}
        >
          Recapture
        </button>
      )}
      {!canvas && (light.clipped || dark.clipped) && (
        <small>First {PAGE_HEIGHT_LIMIT.toLocaleString("en-US")} px only</small>
      )}
      {!canvas && [light, dark].some((v) => v.png && v.error) && (
        <small>Refresh failed. Previous screenshot kept.</small>
      )}
      {!canvas &&
        [light, dark].map((variant, i) =>
          variant.status === "ok" || variant.status === "idle" ? null : (
            <small key={i === 0 ? "light" : "dark"} title={variant.error}>
              {i === 0 ? "Light" : "Dark"}{" "}
              {variant.status === "failed" ? "capture failed" : "capturing…"}
            </small>
          ),
        )}
    </fieldset>
  )
}
