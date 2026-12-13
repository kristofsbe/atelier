import { Schema } from "effect"
import type { CDPSession } from "playwright-core"
import { Activity, functionNamePattern, JS_WINDOW_MS, RECORD_MS } from "../shared/contract.ts"

const stop = (cdp: CDPSession) => cdp.send("Profiler.stop")
type Profile = Awaited<ReturnType<typeof stop>>["profile"]
type Call = { name: string; caller?: string; line: number; column: number; count: number }
type Sample = { wall: number; call: Omit<Call, "count"> }
type ClockMap = (wall: number) => { ms: number; document: number } | undefined
const budget = () => ({ nodes: 50000, samples: 100000 })

// Keep a named HTTPS leaf and at most one named caller. The isolated world,
// Chrome internals and dynamically evaluated scripts have no HTTPS script URL.
function collect(
  profile: Profile,
  zeroUs: number,
  remaining: ReturnType<typeof budget>,
  out: Sample[],
) {
  const functions = new Map<number, Omit<Call, "count">>()
  const parents = new Map<number, number>()
  for (const { id, callFrame: f, children } of profile.nodes.slice(0, remaining.nodes)) {
    remaining.nodes--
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
  const { samples = [], timeDeltas = [] } = profile
  let us = profile.startTime - zeroUs
  const size = Math.min(remaining.samples, samples.length, timeDeltas.length)
  remaining.samples -= size
  for (let i = 0; i < size; i++) {
    us += timeDeltas[i] ?? 0
    const call = functions.get(samples[i] ?? -1)
    if (call) out.push({ wall: us / 1000, call })
  }
}

// A document can change inside a 250ms window. Keep separate stacks even
// when both pages use the same function and line numbers.
function aggregate(
  samples: Sample[],
  epoch: number,
  duration: number,
  offset: number,
  map?: ClockMap,
): Activity {
  const windows = new Map<
    string,
    { ms: number; document: number | undefined; calls: Map<string, Call> }
  >()
  for (const { wall, call } of samples) {
    const mapped = map ? map(wall) : { ms: wall - epoch, document: undefined }
    if (!mapped) continue
    const ms = mapped.ms - offset
    if (ms < 0 || ms > duration - offset || ms > RECORD_MS) continue
    const start = Math.floor(ms / JS_WINDOW_MS) * JS_WINDOW_MS
    const key = `${mapped.document}:${start}`
    let window = windows.get(key)
    if (!window) {
      window = { ms: start, document: mapped.document, calls: new Map() }
      windows.set(key, window)
    }
    const label = `${call.caller ?? ""}:${call.name}:${call.line}:${call.column}`
    const previous = window.calls.get(label)
    if (previous) previous.count++
    else window.calls.set(label, { ...call, count: 1 })
  }
  return Schema.decodeUnknownSync(Activity)(
    [...windows.values()]
      .sort((a, b) => a.ms - b.ms)
      .map(({ ms, document, calls }) => ({
        ms,
        document,
        calls: [...calls.values()].sort((a, b) => b.count - a.count).slice(0, 6),
      })),
  )
}

export function summarize(
  profile: Profile,
  zeroUs: number,
  duration: number,
  map?: ClockMap,
): Activity {
  const samples: Sample[] = []
  collect(profile, zeroUs, budget(), samples)
  return aggregate(samples, 0, duration, 0, map)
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
  // Checkpoint before a renderer swap and stop sampling for pauses. Only
  // sanitized calls survive a checkpoint. Bound the total work across segments.
  const remaining = budget()
  const samples: Sample[] = []
  let running = origin !== undefined
  let queue = Promise.resolve()
  const run = (task: () => Promise<void>) => {
    queue = queue.then(task)
    return queue
  }
  const pause = async () => {
    if (!running || origin === undefined) return
    running = false
    const result = await optional(stop(cdp), 2000)
    if (result) collect(result.profile, origin, remaining, samples)
  }
  const resume = async () => {
    if (running || origin === undefined || !remaining.nodes || !remaining.samples) return
    running = !!(await optional(
      cdp.send("Profiler.start").then(() => true),
      1000,
    ))
  }
  const finish = async (epoch: number, duration: number, offset: number, map?: ClockMap) => {
    await run(pause)
    if (origin === undefined) return
    return aggregate(samples, epoch, duration, offset, map)
  }
  return Object.assign(finish, {
    pause: () => run(pause),
    resume: () => run(resume),
    checkpoint: () =>
      run(async () => {
        if (!running) return
        await pause()
        await resume()
      }),
  })
}
