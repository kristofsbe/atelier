import { RECORD_MS } from "./quality.ts"

// Chrome's MediaRecorder writes a streaming WebM. Read only the metadata and
// block headers needed for frame stepping. Never scan compressed payloads for
// byte patterns, decode media here, or guess missing frames from a nominal fps.
export function webmTiming(bytes: Uint8Array) {
  let remaining = 120000
  const integer = (at: number, end: number) => {
    if (at >= end || end - at > 6) throw Error()
    let n = 0
    for (let i = at; i < end; i++) n = n * 256 + (bytes[i] ?? 0)
    return n
  }
  const vint = (at: number, end: number, id = false) => {
    const first = bytes[at] ?? 0
    const width = Math.clz32(first) - 23
    if (!first || (id && width > 4) || at + width > end) throw Error()
    let value = id ? first : first & (255 >> width)
    let unknown = !id && value === 255 >> width
    for (let i = 1; i < width; i++) {
      const n = bytes[at + i] ?? 0
      unknown &&= n === 255
      value = value * 256 + n
    }
    if (!unknown && !Number.isSafeInteger(value)) throw Error()
    return { value: unknown ? -1 : value, next: at + width }
  }
  type Visit = (id: number, at: number, end: number) => void
  const scan = (from: number, to: number, visit: Visit) => {
    let pos = from
    while (pos < to) {
      if (--remaining < 0) throw Error()
      const id = vint(pos, to, true)
      const size = vint(id.next, to)
      const at = size.next
      let end = at + size.value
      // An unknown-length Cluster ends at the next Cluster header; flatten its
      // children into the Segment iteration. Segment itself can run to EOF.
      if (size.value === -1) {
        if (id.value === 0x1f43b675) end = at
        else if (id.value === 0x18538067) end = to
        else throw Error()
      }
      if (end > to) throw Error()
      visit(id.value, at, end)
      pos = end
    }
  }
  let track = 0,
    width = 0,
    height = 0,
    cluster = -1,
    scale = 1_000_000
  const times: number[] = []
  const block: Visit = (id, at, end) => {
    if (id !== 0xa3 && id !== 0xa1) return
    const t = vint(at, end)
    if (!track || t.value !== track) return
    if (cluster < 0 || t.next + 3 >= end) throw Error()
    const flags = bytes[t.next + 2] ?? 0
    // Laced blocks have more than one frame and are unsupported. Ignore
    // invisible reference frames, which aren't displayed during playback.
    if (flags & 6) throw Error()
    if (flags & 8) return
    const offset = (integer(t.next, t.next + 2) << 16) >> 16
    const ms = Math.round(((cluster + offset) * scale) / 1_000_000)
    // MediaRecorder can flush a few more frames after the six-minute stop.
    // Keep the usable index within the Replay clock and Trace schema.
    if (ms < 0 || ms > RECORD_MS + 5000 || ms < (times.at(-1) ?? 0) || times.length >= 24000)
      throw Error()
    if (ms <= RECORD_MS) times.push(ms)
  }
  const packet: Visit = (id, at, end) => {
    if (id === 0xe7) cluster = integer(at, end)
    else if (id === 0xa0) scan(at, end, block)
    else block(id, at, end)
  }
  const entry: Visit = (id, at, end) => {
    if (id !== 0xae || track) return
    let number = 0,
      type = 0
    scan(at, end, (field, start, stop) => {
      if (field === 0xd7) number = integer(start, stop)
      if (field === 0x83) type = integer(start, stop)
      if (field === 0xe0)
        scan(start, stop, (key, i, j) => {
          if (key === 0xb0) width = integer(i, j)
          if (key === 0xba) height = integer(i, j)
        })
    })
    if (type === 1) track = number
  }
  try {
    if (integer(0, 4) !== 0x1a45dfa3) return
    scan(0, bytes.length, (root, from, to) => {
      if (root !== 0x18538067) return
      scan(from, to, (id, at, end) => {
        if (id === 0x1549a966)
          scan(at, end, (key, i, j) => {
            if (key === 0x2ad7b1) scale = integer(i, j)
          })
        else if (id === 0x1654ae6b) scan(at, end, entry)
        else if (id === 0x1f43b675) {
          cluster = -1
          scan(at, end, packet)
        } else packet(id, at, end)
      })
    })
    if (width > 0 && height > 0 && width <= 8192 && height <= 8192 && scale > 0 && times.length)
      return { width, height, times }
  } catch {
    // Invalid or unfamiliar files still play with the ordinary time slider.
  }
  return undefined
}

export function videoStats(bytes: Uint8Array, duration: number) {
  if (duration <= 0) return
  const timing = webmTiming(bytes)
  if (!timing) return
  return { ...timing, bitrate: Math.round((8000 * bytes.length) / duration) }
}
