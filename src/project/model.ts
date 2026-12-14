// Build the Project model from the files in design/ (SPEC §2–3). Folders and file names are the model (V-9).

import { createHash } from "node:crypto"
import { lstat, readdir } from "node:fs/promises"
import path from "node:path"
import { Effect, FileSystem, Stream } from "effect"
import type {
  Board,
  Frame,
  FrameSize,
  Project,
  Reference,
  ReferenceGroup,
  ReferenceKind,
} from "../shared/contract.ts"
import { agentLabel, DESIGN_DIR } from "./paths.ts"

export const DEFAULT_SIZE: FrameSize = { width: 1440, height: 900 }

// ---------- HTML facts ----------

const attr = (tag: string, name: string): string | undefined => {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"))
  return m ? (m[2] ?? m[3] ?? m[4]) : undefined
}

/** <meta name="atelier:size" content="1440x900"> → { width, height }; default 1440x900. */
export const parseSize = (html: string): FrameSize => {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (attr(tag, "name")?.toLowerCase() !== "atelier:size") continue
    const m = attr(tag, "content")?.match(/^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*$/i)
    if (m) return { width: Number(m[1]), height: Number(m[2]) }
  }
  return DEFAULT_SIZE
}

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")

export const parseTitle = (html: string, fallback: string): string => {
  const m = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
  const t = m?.[1] ? decodeEntities(m[1].replace(/\s+/g, " ").trim()) : ""
  return t || fallback
}

// ---------- References ----------

const KINDS: Record<string, ReferenceKind> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  avif: "image",
  svg: "image",
  gif: "image",
  mp4: "video",
  webm: "video",
  webloc: "link",
  url: "link",
  md: "note",
  txt: "note",
}
export const referenceKind = (file: string): ReferenceKind =>
  KINDS[path.extname(file).slice(1).toLowerCase()] ?? "file"

/** URL from a .webloc (plist) or .url (a plain URL line, or [InternetShortcut] URL=…). */
export const parseLinkFile = (content: string): string | undefined => {
  const plist = content.match(/<key>\s*URL\s*<\/key>\s*<string>([^<]+)<\/string>/i)
  const candidate =
    plist?.[1] ?? content.match(/^\s*URL\s*=\s*(\S+)/im)?.[1] ?? content.trim().split(/\s+/)[0]
  if (!candidate) return undefined
  try {
    const url = new URL(decodeEntities(candidate))
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined
  } catch {
    return undefined
  }
}

// ---------- Versions (content hashes) ----------

export interface FileVersion {
  readonly hash: string
  readonly stamp: string
  readonly bytes: number
  readonly title?: string
  readonly size?: FrameSize
  readonly url?: string
  readonly name?: string
  readonly version: number
  readonly changedAt: number
}
export type Versions = ReadonlyMap<string, FileVersion>

// Do not descend into runtime logs, captures, hidden folders or symlinks.
const designFiles = async (design: string) => {
  const files: string[] = []
  const pending = [""]
  for (const dir of pending) {
    for (const entry of await readdir(path.join(design, dir), { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) pending.push(rel)
      else if (entry.isFile()) files.push(rel)
    }
  }
  return files.sort(byName)
}

// ---------- Scan ----------

export interface ScanResult {
  readonly project: Omit<Project, "styles" | "comments" | "studio">
  readonly versions: Versions
  /** Paths whose content changed (or appeared/disappeared) since the previous versions. */
  readonly changed: ReadonlyArray<string>
  /** Every .html file (for the Tailwind scanner). */
  readonly htmlFiles: ReadonlyArray<string>
  /** Only changed artwork needed for session log snapshots. */
  readonly changedContents: ReadonlyMap<string, Uint8Array>
}

const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true })
const stem = (p: string) => path.basename(p, path.extname(p))
/** Frames on a board: by file name without extension, so opus.html comes before opus-v2.html. */
export const byFrameName = (a: string, b: string) => byName(stem(a), stem(b)) || byName(a, b)

/** The project name from atelier.json, or the folder name. */
export const parseProjectName = (json: string | undefined, folder: string): string => {
  try {
    const n = (JSON.parse(json ?? "") as { name?: unknown }).name
    return typeof n === "string" && n.trim() ? n.trim() : folder
  } catch {
    return folder
  }
}
const SYSTEM_FIRST = ["specimen.html", "components.html"]

export const scanProject = Effect.fn("scanProject")(function* (root: string, previous: Versions) {
  const fs = yield* FileSystem.FileSystem
  const design = path.join(root, DESIGN_DIR)
  const entries = yield* Effect.tryPromise(() => designFiles(design))
  const versions = new Map<string, FileVersion>()
  const changed: Array<string> = []
  const changedContents = new Map<string, Uint8Array>()
  const decoder = new TextDecoder()

  const track = Effect.fn(function* (rel: string) {
    const file = path.join(design, rel)
    // Effect File.Info lacks ctime and rounds mtime to milliseconds. An atomic replacement
    // can preserve both size and mtime, and an in-place edit can restore the old mtime.
    const stat = yield* Effect.tryPromise(() => lstat(file, { bigint: true }))
    if (!stat.isFile()) return yield* Effect.fail(new Error("Design file changed during scan."))
    const stamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
    const prev = previous.get(rel)
    if (prev?.stamp === stamp) {
      versions.set(rel, prev)
      return prev
    }

    const snapshot = /^(boards|system)\/.*\.(html|css|md)$/i.test(rel)
    const link = rel.startsWith("references/") && referenceKind(rel) === "link"
    const data = snapshot || link || rel === "atelier.json" ? yield* fs.readFile(file) : undefined
    const digest = createHash("sha1")
    if (data) digest.update(data)
    else
      yield* fs.stream(file, { chunkSize: 1024 * 1024 }).pipe(
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            digest.update(chunk)
          }),
        ),
      )
    const hash = digest.digest("hex")
    if (prev?.hash === hash) {
      const current = { ...prev, stamp }
      versions.set(rel, current)
      return current
    }

    const html = data && snapshot && /\.html$/i.test(rel) ? decoder.decode(data) : undefined
    const url = link ? parseLinkFile(decoder.decode(data)) : undefined
    const v: FileVersion = {
      hash,
      stamp,
      bytes: Number(stat.size),
      version: (prev?.version ?? 0) + 1,
      changedAt: prev ? Date.now() : Number(stat.mtimeMs),
      ...(html !== undefined
        ? { title: parseTitle(html, path.basename(rel)), size: parseSize(html) }
        : {}),
      ...(url ? { url } : {}),
      ...(rel === "atelier.json"
        ? { name: parseProjectName(decoder.decode(data), path.basename(root)) }
        : {}),
    }
    versions.set(rel, v)
    changed.push(rel)
    if (data && snapshot) changedContents.set(rel, data)
    return v
  })

  const boards = new Map<string, Array<Frame>>()
  const system: Array<Frame> = []
  const systemDocs: Array<Reference> = []
  let designMd: Reference | null = null
  const groups = new Map<string, Array<Reference>>()
  const htmlFiles: Array<string> = []
  let name = path.basename(root)

  for (const rel of entries) {
    const parts = rel.split("/")
    const file = parts[parts.length - 1] ?? rel
    const isHtml = file.toLowerCase().endsWith(".html")
    if (isHtml) htmlFiles.push(path.join(design, rel))

    const htmlFrame = (board: string, agent: string, v: FileVersion): Frame => {
      return {
        path: rel,
        board,
        agent,
        title: v.title ?? file,
        size: v.size ?? DEFAULT_SIZE,
        version: v.version,
        changedAt: v.changedAt,
      }
    }

    if (parts[0] === "boards" && parts.length === 3 && isHtml) {
      const board = parts[1] ?? ""
      const v = yield* track(rel)
      const list = boards.get(board) ?? []
      list.push(htmlFrame(board, agentLabel(file), v))
      boards.set(board, list)
    } else if (
      parts[0] === "system" &&
      (parts.length === 2 || (parts.length === 3 && parts[1]?.startsWith("round-"))) &&
      isHtml
    ) {
      system.push(
        htmlFrame(parts.length === 2 ? "system" : (parts[1] ?? "system"), "", yield* track(rel)),
      )
    } else if (/^system\/round-[^/]+\/DESIGN\.md$/.test(rel)) {
      const v = yield* track(rel)
      systemDocs.push({
        path: rel,
        name: file,
        kind: "note",
        version: v.version,
        changedAt: v.changedAt,
      })
    } else if (rel === "system/DESIGN.md") {
      const v = yield* track(rel)
      designMd = { path: rel, name: file, kind: "note", version: v.version, changedAt: v.changedAt }
    } else if (parts[0] === "references" && parts.length >= 2) {
      const v = yield* track(rel)
      const kind = referenceKind(file)
      const group = parts.length > 2 ? parts.slice(1, -1).join("/") : "Loose"
      let ref: Reference = {
        path: rel,
        name: file,
        kind,
        version: v.version,
        changedAt: v.changedAt,
      }
      if (kind === "link") {
        const url = v.url
        if (url) ref = { ...ref, url, host: new URL(url).host }
      }
      const list = groups.get(group) ?? []
      list.push(ref)
      groups.set(group, list)
    } else if (rel === "atelier.json") {
      name = (yield* track(rel)).name ?? name
    } else if (rel === "comments.json" || rel === "rounds.json") {
      yield* track(rel) // written by the server; an outside edit triggers a reload
    } else if (rel.startsWith("system/") && rel.endsWith(".css")) {
      yield* track(rel) // theme.css and its relative imports: tracked for the styles rebuild
    }
  }

  for (const rel of previous.keys()) if (!versions.has(rel)) changed.push(rel)

  // An edition links its own CSS. Reload its pages when only that CSS changes.
  for (const [i, f] of system.entries()) {
    if (f.board === "system") continue
    const theme = versions.get(`system/${f.board}/theme.css`)
    if (theme)
      system[i] = {
        ...f,
        version: f.version + theme.version,
        changedAt: Math.max(f.changedAt, theme.changedAt),
      }
  }
  system.sort((a, b) => {
    const ia = SYSTEM_FIRST.indexOf(path.basename(a.path))
    const ib = SYSTEM_FIRST.indexOf(path.basename(b.path))
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || byName(a.path, b.path)
  })
  const boardList: Array<Board> = [...boards.keys()].sort(byName).map((b) => ({
    name: b,
    frames: (boards.get(b) ?? []).sort((x, y) => byFrameName(x.path, y.path)),
  }))
  const refGroups: Array<ReferenceGroup> = [...groups.keys()]
    .sort((a, b) => (a === "Loose" ? 1 : b === "Loose" ? -1 : byName(a, b)))
    .map((g) => ({ name: g, items: groups.get(g) ?? [] }))

  return {
    project: { name, root, boards: boardList, system, systemDocs, designMd, references: refGroups },
    versions,
    changed,
    htmlFiles,
    changedContents,
  } satisfies ScanResult
})
