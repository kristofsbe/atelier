import { pagePath } from "../src/shared/browser.ts"
import type { PageMarker } from "../src/shared/contract.ts"
import { captureRate, RECORD_MS, segmentLimit, videoBitrate } from "../src/shared/quality.ts"
import {
  type Hover,
  message,
  type Point,
  type Session,
  type Stage,
  type Start,
  savedParts,
  time,
  upload,
} from "./api.ts"

const video = document.createElement("video")
video.muted = true
// Each encoder owns its final dataavailable and stop events, even after
// another encoder has started writing the same live tab and audio tracks.
class Segment {
  readonly recorder: MediaRecorder
  readonly ready: Promise<void>
  chunks: Blob[] = []
  bytes = 0
  ms = 0
  endedBy = "manual"
  focus: { ms: number; away: boolean }[] = []
  marks: number[] = []
  sampleBytes = 0
  samples: (Hover & { ms: number })[] = []
  pages: PageMarker[] = []
  pointer: { ms: number; x: number; y: number; buttons: number }[] = []
  scroll: { ms: number; x: number; y: number }[] = []
  frames: HTMLCanvasElement[] = []
  poster?: HTMLCanvasElement
  stride = 400
  last = -400

  constructor(stream: MediaStream, settings: MediaRecorderOptions) {
    const recorder = new MediaRecorder(stream, settings)
    this.recorder = recorder
    this.ready = new Promise((resolve) => {
      recorder.onstop = () => {
        resolve()
        if (current === this) finish("closed")
      }
    })
    recorder.onerror = () => {
      if (current === this) finish("closed")
    }
    recorder.ondataavailable = ({ data }) => {
      if (data.size) {
        this.chunks.push(data)
        this.bytes += data.size
      }
      if (current === this && recorder.state === "recording") rotateIfNeeded()
    }
    recorder.start(500)
  }

  original() {
    return new Blob(this.chunks, { type: "video/webm" })
  }
}

let options: Start,
  current: Segment,
  settings: MediaRecorderOptions,
  stage: Stage = "starting",
  began = 0,
  elapsed = 0,
  priorMs = 0,
  priorMarks = 0,
  saved = 0,
  timer = 0,
  error = ""
let cancelled = false
let lostMic = false,
  markedUntil = 0
let away = false
let handoff: ((result: { previous?: string; part?: number; error?: string }) => void) | undefined
const tracks: MediaStreamTrack[] = []
const queue: Segment[] = []
let draining = false
let stopNotice = ""
function recordFocus() {
  const focus = current?.focus
  if (stage === "recording" && focus.length < 256 && (focus.at(-1)?.away ?? false) !== away)
    focus.push({ ms: clock(), away })
}
let documentIndex = 1
function navigate(path: string, kind: PageMarker["kind"]) {
  const pages = current?.pages
  if (stage !== "recording" || pages.length >= 128) return
  const ms = clock()
  const last = pages.at(-1)
  // Chrome can repeat a loading notification for one document. Keep
  // distinct routes, resumes and later visits to the same path.
  if (kind === "document" && last?.kind === kind && last.path === path && ms - last.ms <= 50) return
  if (kind === "document" && pages.length) documentIndex++
  pages.push({ ms, kind, path, document: documentIndex })
}
const clock = () =>
  Math.min(RECORD_MS, Math.round(elapsed + (stage === "recording" ? performance.now() - began : 0)))
const state = (): Session => ({
  stage,
  tabId: options?.tabId ?? -1,
  part: options?.part ?? 1,
  saved,
  pending: queue.length,
  pointer: !!options?.pointer,
  away,
  ms: priorMs + clock(),
  marks: priorMarks + (current?.marks.length ?? 0),
  markLimit: current?.marks.length === 256,
  site: options
    ? `${new URL(options.site.url).host} → ${options.pair.project} · ${options.pair.port}`
    : "",
  mic: !!options?.mic,
  error,
})
const tell = (command: string, text: string) =>
  chrome.runtime
    .sendMessage({
      to: "worker",
      command,
      text,
      stage,
      away,
      marked: performance.now() < markedUntil,
    })
    .catch(() => {})
const badge = () =>
  tell(
    "badge",
    error ||
      `${away && stage === "recording" ? "Recording another tab" : stage} · ${options.mic ? (stage === "paused" ? "Mic paused" : stage === "recording" ? "Mic on" : "Mic stopped") : "Mic off"} · Part ${options.part} · ${time(priorMs + clock())} · ${state().site}`.trim(),
  )
const release = () => {
  clearInterval(timer)
  for (const t of tracks) t.stop()
  video.srcObject = null
}

function image(maxWidth: number, maxHeight: number) {
  const c = document.createElement("canvas")
  const scale = Math.min(maxWidth / video.videoWidth, maxHeight / video.videoHeight, 1)
  c.width = Math.max(1, Math.round(video.videoWidth * scale))
  c.height = Math.max(1, Math.round(video.videoHeight * scale))
  c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height)
  return c
}
function snapshot() {
  if (!video.videoWidth || video.readyState < 2) return
  const { last, stride, frames } = current
  if (!current.poster) current.poster = image(1440, 1080)
  if (clock() - last < stride) return
  current.last = clock()
  frames.push(image(480, 320))
  if (frames.length > 12) {
    current.frames = frames.filter((_, i) => !(i % 2))
    current.stride *= 2
  }
}
function sheet(frames: HTMLCanvasElement[]) {
  const first = frames[0]
  if (!first) throw Error("No frames received. Download the original if available.")
  const output = document.createElement("canvas")
  const columns = Math.min(3, frames.length)
  output.width = columns * first.width
  output.height = Math.ceil(frames.length / columns) * first.height
  const ctx = output.getContext("2d")
  frames.forEach((frame, i) => {
    ctx?.drawImage(
      frame,
      (i % columns) * first.width,
      Math.floor(i / columns) * first.height,
      first.width,
      first.height,
    )
  })
  return output
}
const png = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(Error("Could not encode the preview.")),
    ),
  )
async function save(part: Segment) {
  if (!part.poster || !part.chunks.length)
    throw Error("No video frames. Try recording a little longer.")
  const { pair, site, tab, mic } = options
  const result = await upload(
    pair,
    {
      ...site,
      action: "clip",
      previous: options.previous,
      focus: part.focus,
      tab,
      microphone: !!mic,
      ms: Math.max(1, part.ms),
      endedBy: part.endedBy,
      pages: part.pages,
      samples: part.samples,
      limited: part.sampleBytes > 1800000,
      marks: part.marks,
      scroll: part.scroll,
      pointer: part.pointer,
    },
    await png(part.poster),
    await png(sheet(part.frames)),
    part.original(),
  )
  if (!/^[a-f0-9]{32}$/.test(result.id)) throw Error("Update the project server before continuing.")
  options.previous = result.id
  saved++
}

// At most one background save and one live (or final) part. Stop and
// handoff close the tracks immediately, then wait for every acknowledgement.
async function drain() {
  if (draining) return
  draining = true
  try {
    while (queue.length) {
      const part = queue[0]
      if (!part) break
      await part.ready
      if (part === current && priorMs && !part.bytes) {
        stopNotice = "Chrome emitted no frames for the final part."
      } else {
        await save(part)
      }
      queue.shift()
    }
    if (stage !== "saving") return
    if (handoff && options.previous) {
      handoff({ previous: options.previous, part: saved })
      handoff = undefined
      return
    }
    const reason = lostMic
      ? "Microphone disconnected. Set it up again."
      : current.endedBy === "navigation"
        ? "Tab left the site."
        : current.endedBy === "closed"
          ? "Tab capture ended."
          : ""
    await tell(
      "done",
      [`Stopped. ${savedParts(saved)} to ${options.pair.project}.`, reason, stopNotice]
        .filter(Boolean)
        .join(" "),
    )
  } catch (e) {
    finish("closed")
    await Promise.all(queue.map((part) => part.ready))
    await tell("release", "")
    stage = "failed"
    error = message(e)
    await badge()
    handoff?.({ error })
    handoff = undefined
  } finally {
    draining = false
  }
}
function seal(part: Segment, reason: string, ms: number) {
  part.ms = ms
  part.endedBy = reason
  queue.push(part)
  if (part.recorder.state !== "inactive") part.recorder.stop()
}
function rotateIfNeeded() {
  if (stage !== "recording") return
  const reason = segmentLimit(clock(), current.bytes)
  if (!reason) return
  if (queue.length) {
    stopNotice = "Recording stopped because the previous part was still saving."
    finish(reason)
    return
  }
  const old = current
  let next: Segment
  try {
    next = new Segment(old.recorder.stream, settings)
  } catch {
    stopNotice = "Chrome could not start the next part."
    finish(reason)
    return
  }
  const ms = clock()
  current = next
  began = performance.now()
  elapsed = 0
  priorMs += ms
  priorMarks += old.marks.length
  options.part++
  seal(old, reason, ms)
  documentIndex = 1
  next.pages.push({
    ms: 0,
    kind: "document",
    path: old.pages.at(-1)?.path ?? pagePath(options.site.url),
    document: 1,
  })
  const scroll = old.scroll.at(-1)
  if (scroll) next.scroll.push({ ...scroll, ms: 0 })
  const pointer = old.pointer.at(-1)
  if (pointer && pointer.ms >= (old.pages.at(-1)?.ms ?? 0))
    next.pointer.push({ ...pointer, buttons: 0, ms: 0 })
  if (away) next.focus.push({ ms: 0, away })
  if (options.pointer) void tell("part", "")
  snapshot()
  void badge()
  void drain()
}
function finish(reason: string) {
  if (stage !== "recording" && stage !== "paused") return
  if (stage === "recording") snapshot()
  elapsed = clock()
  stage = "saving"
  seal(current, reason, elapsed)
  release()
  void badge()
  void drain()
}
function point(p: Point) {
  if (stage !== "recording") return
  const ms = clock()
  const { scroll, pointer, samples } = current
  if (
    options.pointer &&
    p.hover &&
    p.hover.box.x + p.hover.box.width <= options.tab.width &&
    p.hover.box.y + p.hover.box.height <= options.tab.height &&
    current.sampleBytes <= 1800000 &&
    samples.length < 1000
  ) {
    current.sampleBytes += JSON.stringify(p.hover).length + 24
    samples.push({ ms, ...p.hover })
  }
  const prev = scroll.at(-1)
  if ((prev?.x !== p.left || prev?.y !== p.top) && scroll.length < 16000)
    scroll.push({ ms, x: p.left, y: p.top })
  if (
    options.pointer &&
    p.x >= 0 &&
    p.y >= 0 &&
    p.x <= options.tab.width &&
    p.y <= options.tab.height &&
    pointer.length < 8000
  )
    pointer.push({ ms, x: p.x, y: p.y, buttons: p.buttons })
}
async function start(input: Start) {
  options = input
  const { tab, mic, streamId, left, top } = options
  saved = options.part - 1
  const maxWidth = Math.max(1, Math.min(2560, Math.round(tab.width * tab.dpr)))
  const maxHeight = Math.max(1, Math.min(1600, Math.round(tab.height * tab.dpr)))
  let smooth: boolean | undefined
  try {
    const capability = await navigator.mediaCapabilities.encodingInfo({
      type: "record",
      video: {
        contentType: 'video/webm;codecs="vp8"',
        width: maxWidth,
        height: maxHeight,
        framerate: 60,
        bitrate: videoBitrate(maxWidth, maxHeight, 60),
      },
    })
    if (capability.supported) smooth = capability.smooth
  } catch {
    // Older builds may reject the encodingInfo query, even for working VP8.
  }
  const maxFrameRate = captureRate(navigator.hardwareConcurrency, smooth)
  const constraints = {
    mandatory: {
      chromeMediaSource: "tab",
      chromeMediaSourceId: streamId,
      maxFrameRate,
      maxWidth,
      maxHeight,
    },
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: constraints as MediaTrackConstraints,
    audio: false,
  })
  tracks.push(...stream.getVideoTracks())
  if (mic) {
    try {
      const permission = await navigator.permissions.query({ name: "microphone" as PermissionName })
      if (permission.state !== "granted") throw Error()
      const audio = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: mic } },
        video: false,
      })
      tracks.push(...audio.getAudioTracks())
    } catch {
      await tell("lostMic", "")
      throw Error("Microphone unavailable. Set up your mic again or record with it off.")
    }
  }
  video.srcObject = stream
  await Promise.race([
    video.play(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(Error("No tab video received. Keep the tab visible and try again.")),
        10000,
      ),
    ),
  ])
  if (cancelled || tracks.some((track) => track.readyState === "ended"))
    throw Error("The tab or device changed before recording began.")
  settings = {
    mimeType: mic ? "video/webm;codecs=vp8,opus" : "video/webm;codecs=vp8",
    videoBitsPerSecond: videoBitrate(
      video.videoWidth,
      video.videoHeight,
      stream.getVideoTracks()[0]?.getSettings().frameRate ?? maxFrameRate,
    ),
  }
  current = new Segment(new MediaStream(tracks), settings)
  current.scroll.push({ ms: 0, x: left, y: top })
  for (const track of tracks)
    track.onended = () => {
      if (track.kind === "audio") {
        lostMic = true
        void tell("lostMic", "")
      }
      finish("closed")
    }
  stage = "recording"
  began = performance.now()
  recordFocus()
  current.pages.push({ ms: 0, kind: "document", path: pagePath(input.site.url), document: 1 })
  snapshot()
  void badge()
  timer = window.setInterval(() => {
    if (stage !== "recording") return
    snapshot()
    rotateIfNeeded()
    if (clock() % 1000 < 250) void badge()
  }, 250)
}
async function command(
  cmd: string,
  data: Start & Point & { path: string; kind: PageMarker["kind"] },
) {
  if (cmd === "start") {
    try {
      await start(data)
    } catch (e) {
      release()
      throw e
    }
  } else if (cmd === "handoff") {
    if (stage !== "recording" && stage !== "paused") throw Error("Recording already ended.")
    return new Promise((resolve) => {
      handoff = resolve
      finish("manual")
    })
  } else if (cmd === "away" || cmd === "back") {
    away = cmd === "away"
    recordFocus()
    if (stage === "recording" || stage === "paused") void badge()
  } else if (cmd === "status") return state()
  else if (cmd === "page") navigate(data.path, data.kind)
  else if (cmd === "point") point(data)
  else if (cmd === "mark" && stage === "recording" && current.marks.length < 256) {
    const { marks } = current
    const ms = clock()
    if (marks.at(-1) !== ms) {
      marks.push(ms)
      markedUntil = performance.now() + 650
      void badge()
      window.setTimeout(() => {
        if (stage === "recording") void badge()
      }, 700)
    }
  } else if (cmd === "pause" && stage === "recording") {
    current.recorder.pause()
    for (const track of tracks) if (track.kind === "audio") track.enabled = false
    elapsed = clock()
    stage = "paused"
    void badge()
  } else if (cmd === "resume" && stage === "paused") {
    for (const track of tracks) if (track.kind === "audio") track.enabled = true
    current.recorder.resume()
    began = performance.now()
    stage = "recording"
    recordFocus()
    navigate(data.path, "resume")
    point(data)
    void badge()
  } else if (cmd === "stop" || cmd === "navigation" || cmd === "closed") {
    if (stage === "starting") cancelled = true
    finish(cmd === "stop" ? "manual" : cmd)
  } else if (
    cmd === "discard" &&
    (stage === "recording" || stage === "paused" || stage === "failed")
  ) {
    if (draining) throw Error("Wait for the background save to finish.")
    stage = "saving"
    if (current.recorder.state !== "inactive") current.recorder.stop()
    release()
    void tell(
      "done",
      saved
        ? `Stopped. Unsaved parts discarded. ${savedParts(saved)} to ${options.pair.project}.`
        : "Recording discarded.",
    )
  } else if (cmd === "retry" && stage === "failed") {
    stage = "saving"
    error = ""
    void badge()
    void drain()
  } else if ((cmd === "download" || cmd === "downloadNext") && stage === "failed") {
    const part = queue[cmd === "download" ? 0 : 1]
    if (!part) throw Error("No recording here.")
    const url = URL.createObjectURL(part.original())
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    return { url }
  }
  return {}
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.to !== "recorder" || sender.url !== chrome.runtime.getURL("worker.js")) return
  void command(m.command, m.data).then(reply, (e) => reply({ error: message(e) }))
  return true
})
