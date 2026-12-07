// The session log: canvas events, batched and posted to the server (design/.atelier/log/).
// Plain TS. Keep events coarse: nothing per pointermove.
import { type LogBatch, Routes } from "../shared/contract.ts"

type LogEvent = LogBatch["events"][number]

const FLUSH_MS = 2000
let pending: Array<LogEvent> = []
let started = false

/** Queues one event; it's sent with the next batch. */
export const log = (type: string, data?: Record<string, unknown>) => {
  pending.push(data === undefined ? { type, at: Date.now() } : { type, at: Date.now(), data })
}

const take = (): string | null => {
  if (pending.length === 0) return null
  const batch: LogBatch = { events: pending }
  pending = []
  return JSON.stringify(batch)
}

const flush = () => {
  const body = take()
  if (body === null) return
  fetch(Routes.log, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  }).catch((error: unknown) => console.warn("[atelier] log POST failed", error))
}

const errorData = (error: unknown) =>
  error instanceof Error
    ? { message: error.message, stack: error.stack ?? null }
    : { message: String(error), stack: null }

/** Starts batching, logs the app start, and records window errors and unhandled rejections. */
export const start = () => {
  if (started) return
  started = true
  log("app.start", {
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio,
    },
    userAgent: navigator.userAgent,
  })
  window.addEventListener("error", (e) =>
    log("error", {
      ...errorData(e.error ?? e.message),
      source: e.filename || null,
      line: e.lineno || null,
    }),
  )
  window.addEventListener("unhandledrejection", (e) =>
    log("error", { ...errorData(e.reason), unhandledRejection: true }),
  )
  window.setInterval(flush, FLUSH_MS)
  window.addEventListener("pagehide", () => {
    const body = take()
    if (body !== null)
      navigator.sendBeacon(Routes.log, new Blob([body], { type: "application/json" }))
  })
}
