import type { Box, StyleSample, Theme } from "../src/shared/contract.ts"

export type Run = { port: number; id: string }
export type Destination = Run & { project: string; connected: boolean }
export type Pair = Run & { key: string; project: string }
export type Site = { url: string; theme: Theme }
export type View = { width: number; height: number; dpr: number }
export type PickMode = "element" | "area" | "colour" | "palette" | "font"
export type PickResult = {
  tab: View
  box: Box
  left: number
  top: number
  sample?: StyleSample
  element?: string
}
export type Stage = "starting" | "recording" | "paused" | "saving" | "failed"
export type Preferences = {
  microphone?: { device: string; name: string }
  micEnabled?: boolean
  pointerEnabled?: boolean
}
export const preferences = async () =>
  (await chrome.storage.session.get(["microphone", "micEnabled", "pointerEnabled"])) as Preferences
export const savedParts = (count: number) => (count === 1 ? "1 part saved" : `${count} parts saved`)
export type Session = {
  part: number
  pointer: boolean
  tabId: number
  away: boolean
  stage: Stage
  ms: number
  saved: number
  pending: number
  markLimit: boolean
  marks: number
  site: string
  mic: boolean
  error?: string
}
export type Start = {
  part: number
  tabId: number
  site: Site
  pair: Pair
  previous?: string | undefined
  streamId: string
  tab: View
  mic: string
  pointer: boolean
  left: number
  top: number
}
export type Hover = {
  box: Box
  css: Record<string, string>
  svg?: { node: string; transform: string; d: string }[]
}
export type Point = {
  hover?: Hover | undefined
  x: number
  y: number
  buttons: number
  left: number
  top: number
}
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Could not finish. Try again."
export const api = async (
  { port, id, key }: Run & { key: string },
  action: string,
  body?: Blob,
) => {
  if (!Number.isInteger(port) || port < 4719 || port >= 4919 || !/^([a-f0-9]{32})$/.test(id))
    throw Error("Refresh projects.")
  const res = await fetch(`http://127.0.0.1:${port}/_atelier/api/collect`, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    headers: {
      "x-atelier-instance": id,
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      "x-atelier-action": action,
    },
    body: body ?? null,
    signal: AbortSignal.timeout(body ? 60000 : 5000),
  }).catch(() => {
    throw Error("Start Atelier and refresh projects.")
  })
  const result = await res.json().catch(() => null)
  if (!res.ok || !result) throw Error(result?.error || "Refresh projects.")
  return result
}
export const paired = async (id: string) =>
  (await chrome.storage.session.get(id))[id] as Pair | undefined
const directory = async (): Promise<Run[]> => {
  const res = await fetch("http://127.0.0.1:4718/_atelier/projects", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(2000),
  })
  if (!res.ok || res.headers.get("x-atelier-directory") !== "1")
    throw Error("Start Atelier to connect.")
  return res.json()
}
export const discover = async (): Promise<Destination[]> => {
  const runs = await directory()
  const items = await Promise.all(
    runs.slice(0, 200).map(async ({ port, id }) => {
      if (!Number.isInteger(port) || !/^[a-f0-9]{32}$/.test(id)) return
      const saved = await paired(id)
      const result = await api(
        { port, id, key: saved?.port === port ? saved.key : "" },
        "discover",
      ).catch(() => null)
      if (typeof result?.project === "string")
        return { port, id, project: result.project, connected: !!result.connected }
    }),
  )
  return items.filter((v): v is Destination => !!v).sort((a, b) => a.port - b.port)
}
export const upload = async (
  pair: Pair,
  metadata: Site & { action: string; [key: string]: unknown },
  png = new Blob(),
  sheet = new Blob(),
  video = new Blob(),
) => {
  const json = new TextEncoder().encode(JSON.stringify(metadata))
  const header = new DataView(new ArrayBuffer(12))
  header.setUint32(0, json.length)
  header.setUint32(4, png.size)
  header.setUint32(8, sheet.size)
  // Never send pixels to a replacement service on a previously approved port.
  const runs = await directory().catch(() => [])
  if (!runs.some((r) => r.id === pair.id && r.port === pair.port))
    throw Error(
      "The original project is unavailable. Retry if it returns, or download the recording.",
    )
  const status = await api(pair, "status")
  if (status.project !== pair.project) throw Error("The destination changed. Refresh projects.")
  return api(
    pair,
    "collect",
    new Blob([header, json, png, sheet, video], { type: "application/octet-stream" }),
  )
}
export const time = (ms: number) =>
  `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`
