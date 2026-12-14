import { randomBytes } from "node:crypto"
import { Schema } from "effect"
import { sensitiveLink } from "../shared/browser.ts"
import {
  type Detail,
  FilmRegion,
  Milliseconds,
  RECORD_BYTES,
  StyleSample,
  TabView,
  Theme,
  type Trace,
} from "../shared/contract.ts"
import { websiteAddress } from "../shared/paths.ts"
import { pagePath, publicSite } from "./navigation.ts"
import { bearerAllowed } from "./security.ts"

// The unpacked extension has a stable public manifest key. Its origin is an
// additional check, never the secret. All grants die with the server process.
export const collectorOrigin = "chrome-extension://akhemcdcbohflgenaoapfdceffgmmfkl"
export const pairing = () => {
  let pending: { id: string; key: string; until: number } | undefined
  let key: string | undefined
  return {
    id: randomBytes(16).toString("hex"),
    request(authorization: string | undefined) {
      const secret = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? "")?.[1]
      if (!secret) return
      pending = { id: randomBytes(16).toString("hex"), key: secret, until: Date.now() + 120000 }
      return pending.id
    },
    approve(id: string | undefined) {
      if (!pending || pending.id !== id || Date.now() >= pending.until) return false
      key = pending.key
      pending = undefined
      return true
    },
    authorized(origin: string | undefined, authorization: string | undefined) {
      return origin === collectorOrigin && !!key && bearerAllowed(authorization, key)
    },
    revoke() {
      pending = undefined
      key = undefined
    },
  }
}
const address = { url: Schema.String.check(Schema.isMaxLength(8192)), theme: Theme }
const point = { ms: Milliseconds, x: Schema.Int, y: Schema.Int }
const property = Schema.String.check(
  Schema.isMaxLength(180),
  Schema.isPattern(/^[a-zA-Z0-9.,%() +/-]+$/),
)
const request = Schema.Union([
  Schema.Struct({ ...address, action: Schema.Literals(["save", "capture", "fresh", "validate"]) }),
  Schema.Struct({
    ...address,
    action: Schema.Literal("still"),
    tab: TabView,
    box: FilmRegion,
    sample: Schema.optional(StyleSample),
    element: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9._[\]-]{1,100}$/))),
  }),
  Schema.Struct({
    ...address,
    action: Schema.Literal("clip"),
    tab: TabView,
    ms: Milliseconds,
    microphone: Schema.Boolean,
    endedBy: Schema.Literals(["manual", "size", "time", "navigation", "closed"]),
    samples: Schema.Array(
      Schema.Struct({
        ms: Milliseconds,
        box: FilmRegion,
        css: Schema.Struct({
          tag: property,
          color: property,
          backgroundColor: property,
          opacity: property,
          transform: property,
          transitionDuration: property,
        }),
      }),
    ).check(Schema.isMaxLength(1000)),
    pages: Schema.Array(
      Schema.Struct({
        ms: Milliseconds,
        path: Schema.String.check(Schema.isMaxLength(400), Schema.isPattern(/^\/[a-zA-Z._/…-]*$/)),
        kind: Schema.Literals(["document", "route", "resume"]),
        document: Schema.Int,
      }),
    ).check(Schema.isMaxLength(128)),
    marks: Schema.Array(Milliseconds).check(Schema.isMaxLength(256)),
    pointer: Schema.Array(Schema.Struct({ ...point, buttons: Schema.Int })).check(
      Schema.isMaxLength(8000),
    ),
    scroll: Schema.Array(Schema.Struct(point)).check(Schema.isMaxLength(16000)),
  }),
])
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(request), {
  onExcessProperty: "error",
})
const isPng = (b: Buffer) =>
  b.length >= 33 &&
  b.length <= 20000000 &&
  b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
  b.toString("ascii", 12, 16) === "IHDR" &&
  b.readUInt32BE(16) > 0 &&
  b.readUInt32BE(16) <= 8192 &&
  b.readUInt32BE(20) > 0 &&
  b.readUInt32BE(20) <= 8192 &&
  b.toString("ascii", b.length - 8, b.length - 4) === "IEND"

// Three big-endian lengths, bounded metadata, poster, optional sheet and
// original WebM. No multipart filenames, paths, source HTML or arbitrary trace.
export const maxUpload = RECORD_BYTES + 44000000
export function readCollection(body: Buffer) {
  if (body.length < 12 || body.length > maxUpload) return
  const length = body.readUInt32BE(0),
    pngLength = body.readUInt32BE(4),
    sheetLength = body.readUInt32BE(8)
  const start = 12 + length,
    sheetAt = start + pngLength,
    videoAt = sheetAt + sheetLength
  if (length > 4000000 || videoAt > body.length) return
  const data = decode(body.toString("utf8", 12, start))
  const url = websiteAddress(data.url)
  if (!url || !publicSite(url) || sensitiveLink(url) || url.href !== data.url) return
  const base = { url, theme: data.theme, action: data.action }
  if (data.action !== "still" && data.action !== "clip")
    return start === body.length ? { ...base, result: undefined } : undefined
  const png = body.subarray(start, sheetAt)
  if (!isPng(png)) return
  const { tab } = data
  const common = {
    id: randomBytes(16).toString("hex"),
    source: "still" as const,
    tab,
    pagePath: pagePath(url.href),
  }
  if (data.action === "still") {
    if (sheetAt !== body.length || data.box.width > tab.width || data.box.height > tab.height)
      return
    const detail: Detail = { ...common, box: data.box, sample: data.sample, element: data.element }
    return { ...base, result: { png, detail } }
  }
  const sheet = body.subarray(sheetAt, videoAt),
    video = body.subarray(videoAt)
  if (
    !data.ms ||
    !isPng(sheet) ||
    video.length < 64 ||
    video.length > RECORD_BYTES + 2000000 ||
    video.readUInt32BE(0) !== 0x1a45dfa3 ||
    !video.subarray(0, 64).includes("webm")
  )
    return
  const { ms, microphone, endedBy, marks, scroll, pointer } = data
  if (
    data.samples.some(
      (s) => s.ms > ms || s.box.x + s.box.width > tab.width || s.box.y + s.box.height > tab.height,
    ) ||
    data.pages.some((p) => p.ms > ms || p.document < 1) ||
    marks.some((t) => t > ms) ||
    pointer.some((p) => p.ms > ms || p.x < 0 || p.y < 0 || p.x > tab.width || p.y > tab.height) ||
    scroll.some((p) => p.ms > ms)
  )
    return
  const box = { x: 0, y: 0, width: tab.width, height: tab.height }
  const detail: Detail = {
    ...common,
    box,
    motion: { box, ms, microphone, endedBy, fromStart: false },
  }
  const trace: Trace = {
    samples: data.samples.map((s) => ({ ...s, svg: [] })),
    pages: data.pages,
    frames: [0],
    marks,
    scroll,
    pointer,
    limited:
      data.samples.length >= 1000 ||
      pointer.length >= 8000 ||
      scroll.length >= 16000 ||
      data.pages.length >= 128,
  }
  return { ...base, result: { png, detail, clip: { video, sheet, trace, source: undefined } } }
}
