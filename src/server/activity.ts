import { Schema } from "effect"
import type { CDPSession } from "playwright-core"
import { Activity, functionNamePattern, JS_WINDOW_MS, RECORD_MS } from "../shared/contract.ts"

const stop = (cdp: CDPSession) => cdp.send("Profiler.stop")
type Profile = Awaited<ReturnType<typeof stop>>["profile"]
type Call = { name: string; caller?: string; line: number; column: number; count: number }

// Keep a named HTTPS leaf and at most one named caller. The isolated world,
// Chrome internals and dynamically evaluated scripts have no HTTPS script URL.
export function summarize(profile: Profile, zeroUs: number, duration: number): Activity {
  const functions = new Map<number, Omit<Call, "count">>()
  const parents = new Map<number, number>()
  for (const { id, callFrame: f, children } of profile.nodes.slice(0, 50000)) {
    for (const child of children ?? []) if (parents.size < 50000) parents.set(child, id)
    if (
      !f.url.startsWith("https://") ||
      f.lineNumber < 0 ||
      f.columnNumber < 0 ||
      !functionNamePattern.test(f.functionName) ||
      /token|password|secret|api_?key|bearer/i.test(f.functionName)
    )
      continue
    functions.set(id, { name: f.functionName, line: f.lineNumber + 1, column: f.columnNumber + 1 })
  }
  for (const [id, call] of functions) {
    let parent = parents.get(id)
    for (let depth = 0; parent !== undefined && depth < 12; depth++) {
      const caller = functions.get(parent)
      if (caller) {
        call.caller = caller.name
        break
      }
      parent = parents.get(parent)
    }
  }
  const windows = new Map<number, Map<string, Call>>()
  const { samples = [], timeDeltas = [] } = profile
  let us = profile.startTime - zeroUs
  for (let i = 0; i < Math.min(100000, samples.length, timeDeltas.length); i++) {
    us += timeDeltas[i] ?? 0
    const ms = us / 1000
    if (ms < 0 || ms > duration || ms > RECORD_MS) continue
    const call = functions.get(samples[i] ?? -1)
    if (!call) continue
    const start = Math.floor(ms / JS_WINDOW_MS) * JS_WINDOW_MS
    let bucket = windows.get(start)
    if (!bucket) {
      bucket = new Map()
      windows.set(start, bucket)
    }
    const key = `${call.caller ?? ""}:${call.name}:${call.line}:${call.column}`
    const previous = bucket.get(key)
    if (previous) previous.count++
    else bucket.set(key, { ...call, count: 1 })
  }
  return Schema.decodeUnknownSync(Activity)(
    [...windows]
      .sort(([a], [b]) => a - b)
      .map(([ms, calls]) => ({
        ms,
        calls: [...calls.values()].sort((a, b) => b.count - a.count).slice(0, 6),
      })),
  )
}

const optional = async <A>(promise: Promise<A>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms)
      }),
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

// Renderer swaps at navigation can restart the profiler. Calibrate Chrome's monotonic clock
// to the recording clock, instead of assuming profile.startTime is the record gesture.
export const sampleActivity = async (cdp: CDPSession, now: () => number) => {
  const origin = await optional(
    (async () => {
      await cdp.send("Performance.enable")
      const before = now()
      const { metrics } = await cdp.send("Performance.getMetrics")
      const stamp = metrics.find((m) => m.name === "Timestamp")
      if (!stamp) return
      const origin = stamp.value * 1000000 - (before + now()) * 500
      await cdp.send("Profiler.enable")
      await cdp.send("Profiler.setSamplingInterval", { interval: 4000 })
      await cdp.send("Profiler.start")
      return origin
    })(),
    1000,
  )
  return (epoch: number, duration: number, offset: number) => {
    if (origin === undefined) return Promise.resolve(undefined)
    return optional(
      stop(cdp).then(({ profile }) =>
        summarize(profile, origin + (epoch + offset) * 1000, duration - offset),
      ),
      2000,
    )
  }
}
