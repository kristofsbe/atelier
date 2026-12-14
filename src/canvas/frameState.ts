import { type FrameState, Routes } from "../shared/contract.ts"
import { canvasFetch } from "./instance.ts"

/** Reports a measured frame to the server (same origin, JSON). */
export const postFrameState = (state: FrameState) => {
  canvasFetch(Routes.frameState, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(state),
  }).catch((error: unknown) => console.warn("[atelier] frame-state POST failed", error))
}
