import { pagePath } from "../src/shared/browser.ts"
import type { PageMarker } from "../src/shared/contract.ts"
import {
  captureRate,
  RECORD_BYTES,
  RECORD_MS,
  recordingWarning,
  videoBitrate,
} from "../src/shared/quality.ts"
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
let options: Start,
  recorder: MediaRecorder,
  stage: Stage = "starting",
  began = 0,
  elapsed = 0,
  bytes = 0,
  timer = 0,
  error = ""
let endedBy = "manual"
let cancelled = false
let lostMic = false,
  markedUntil = 0
let away = false
const focus: { ms: number; away: boolean }[] = []
let handoff: ((result: { previous?: string; error?: string }) => void) | undefined
function recordFocus() {
  if (stage === "recording" && focus.length < 256 && (focus.at(-1)?.away ?? false) !== away)
    focus.push({ ms: clock(), away })
}
const chunks: Blob[] = []
const tracks: MediaStreamTrack[] = []
const marks: number[] = []
let sampleBytes = 0
const samples: (Hover & { ms: number })[] = []
const pages: PageMarker[] = []
let documentIndex = 1
function navigate(path: string, kind: PageMarker["kind"]) {
  if (stage !== "recording" || pages.length >= 128) return
  const ms = clock()
  const last = pages.at(-1)
  // Chrome can repeat a loading notification for one document. Keep
  // distinct routes, resumes and later visits to the same path.
  if (kind === "document" && last?.kind === kind && last.path === path && ms - last.ms <= 50) return
  if (kind === "document" && pages.length) documentIndex++
  pages.push({ ms, kind, path, document: documentIndex })
}
const pointer: { ms: number; x: number; y: number; buttons: number }[] = []
const scroll: { ms: number; x: number; y: number }[] = []
let frames: HTMLCanvasElement[] = []
let poster: HTMLCanvasElement | undefined
let stride = 400,
  last = -400
const clock = () =>
  Math.min(RECORD_MS, Math.round(elapsed + (stage === "recording" ? performance.now() - began : 0)))
const state = (): Session => ({
  stage,
  tabId: options?.tabId ?? -1,
  part: options?.part ?? 1,
  pointer: !!options?.pointer,
  away,
  ms: clock(),
  warning: recordingWarning(clock(), bytes),
  marks: marks.length,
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
      nearLimit: !!recordingWarning(clock(), bytes),
    })
    .catch(() => {})
const badge = () =>
  tell(
    "badge",
    error ||
      `${recordingWarning(clock(), bytes)} ${away && stage === "recording" ? "Recording another tab" : stage} · ${options.mic ? (stage === "paused" ? "Mic paused" : stage === "recording" ? "Mic on" : "Mic stopped") : "Mic off"} · Part ${options.part} · ${time(clock())} · ${state().site}`.trim(),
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
  if (!poster) poster = image(1440, 1080)
  if (clock() - last < stride) return
  last = clock()
  frames.push(image(480, 320))
  if (frames.length > 12) {
    frames = frames.filter((_, i) => !(i % 2))
    stride *= 2
  }
}
function sheet() {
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
const original = () => new Blob(chunks, { type: "video/webm" })
async function save() {
  stage = "saving"
  error = ""
  void badge()
  try {
    if (!poster || !chunks.length) throw Error("No video frames. Try recording a little longer.")
    const { pair, site, tab, mic } = options
    const result = await upload(
      pair,
      {
        ...site,
        action: "clip",
        previous: options.previous,
        focus,
        tab,
        microphone: !!mic,
        ms: Math.max(1, clock()),
        endedBy,
        pages,
        samples,
        limited: sampleBytes > 1800000,
        marks,
        scroll,
        pointer,
      },
      await png(poster),
      await png(sheet()),
      original(),
    )
    if (handoff) {
      handoff({ previous: result.id })
      handoff = undefined
      return
    }
    const reason = lostMic
      ? " Microphone disconnected. Set it up again."
      : endedBy === "navigation"
        ? " Tab left the site."
        : endedBy === "closed"
          ? " Tab capture ended."
          : endedBy === "manual"
            ? ""
            : ` Reached the ${endedBy} limit.`
    await tell("done", `Stopped. ${savedParts(options.part)} to ${pair.project}.${reason}`)
  } catch (e) {
    await tell("release", "")
    stage = "failed"
    error = message(e)
    await badge()
    handoff?.({ error })
    handoff = undefined
  }
}
function finish(reason: string) {
  if (stage !== "recording" && stage !== "paused") return
  if (stage === "recording") snapshot()
  elapsed = clock()
  endedBy = reason
  stage = "saving"
  clearInterval(timer)
  if (recorder.state !== "inactive") recorder.stop()
  release()
}
function point(p: Point) {
  if (stage !== "recording") return
  const ms = clock()
  if (
    options.pointer &&
    p.hover &&
    p.hover.box.x + p.hover.box.width <= options.tab.width &&
    p.hover.box.y + p.hover.box.height <= options.tab.height &&
    sampleBytes <= 1800000 &&
    samples.length < 1000
  ) {
    sampleBytes += JSON.stringify(p.hover).length + 24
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
  scroll.push({ ms: 0, x: left, y: top })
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
  recorder = new MediaRecorder(new MediaStream(tracks), {
    mimeType: mic ? "video/webm;codecs=vp8,opus" : "video/webm;codecs=vp8",
    videoBitsPerSecond: videoBitrate(
      video.videoWidth,
      video.videoHeight,
      stream.getVideoTracks()[0]?.getSettings().frameRate ?? maxFrameRate,
    ),
  })
  recorder.ondataavailable = ({ data }) => {
    if (data.size) {
      chunks.push(data)
      bytes += data.size
    }
    if (bytes >= RECORD_BYTES - 1_000_000) finish("size")
  }
  recorder.onstop = () => {
    finish("closed")
    release()
    if (endedBy !== "discard") void save()
  }
  recorder.onerror = () => finish("closed")
  for (const track of tracks)
    track.onended = () => {
      if (track.kind === "audio") {
        lostMic = true
        void tell("lostMic", "")
      }
      finish("closed")
    }
  recorder.start(500)
  stage = "recording"
  began = performance.now()
  recordFocus()
  pages.push({ ms: 0, kind: "document", path: pagePath(input.site.url), document: 1 })
  snapshot()
  void badge()
  timer = window.setInterval(() => {
    if (stage !== "recording") return
    snapshot()
    if (clock() >= RECORD_MS) finish("time")
    else if (clock() % 1000 < 250) void badge()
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
  else if (cmd === "mark" && stage === "recording" && marks.length < 256) {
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
    recorder.pause()
    for (const track of tracks) if (track.kind === "audio") track.enabled = false
    elapsed = clock()
    stage = "paused"
    void badge()
  } else if (cmd === "resume" && stage === "paused") {
    for (const track of tracks) if (track.kind === "audio") track.enabled = true
    recorder.resume()
    began = performance.now()
    stage = "recording"
    recordFocus()
    navigate(data.path, "resume")
    point(data)
    void badge()
  } else if (cmd === "stop" || cmd === "navigation" || cmd === "closed") {
    if (stage === "starting") cancelled = true
    finish(cmd === "stop" ? "manual" : cmd)
  } else if (cmd === "discard" && stage !== "saving") {
    stage = "saving"
    endedBy = "discard"
    if (recorder?.state !== "inactive") recorder.stop()
    release()
    void tell(
      "done",
      options.part > 1
        ? `Stopped. Part ${options.part} discarded. ${savedParts(options.part - 1)} to ${options.pair.project}.`
        : "Recording discarded.",
    )
  } else if (cmd === "retry" && stage === "failed") void save()
  else if (cmd === "download" && stage === "failed") {
    const url = URL.createObjectURL(original())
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
