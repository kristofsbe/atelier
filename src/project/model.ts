// Build the Project model from the files in design/ (SPEC §2–3). Folders and file names are the model (V-9).

import { createHash } from "node:crypto"
import path from "node:path"
import { Effect, FileSystem } from "effect"
import type {
  Board,
  Frame,
  FrameSize,
  Project,
  Reference,
  ReferenceGroup,
  ReferenceKind,
} from "../shared/contract.ts"
import { agentLabel, DESIGN_DIR, isRuntimePath, isTempFile } from "./paths.ts"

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
  readonly version: number
  readonly changedAt: number
}
export type Versions = ReadonlyMap<string, FileVersion>

const hashOf = (data: Uint8Array) => createHash("sha1").update(data).digest("hex")

// ---------- Scan ----------

export interface ScanResult {
  readonly project: Omit<Project, "styles" | "comments" | "studio">
  readonly versions: Versions
  /** Paths whose content changed (or appeared/disappeared) since the previous versions. */
  readonly changed: ReadonlyArray<string>
  /** Every .html file (for the Tailwind scanner). */
  readonly htmlFiles: ReadonlyArray<string>
  /** Contents of the changed files that still exist (for the session log snapshots). */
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
  const entries = (yield* fs.readDirectory(design, { recursive: true }))
    .map((p) => p.split(path.sep).join("/"))
    .filter(
      (p) =>
        !isRuntimePath(p) &&
        !p.split("/").some((seg) => seg.startsWith(".")) &&
        !isTempFile(path.basename(p)),
    )
    .sort(byName)

  const versions = new Map<string, FileVersion>()
  const changed: Array<string> = []
  const now = Date.now()
  const contents = new Map<string, Uint8Array>()

  const track = Effect.fn(function* (rel: string) {
    const data = yield* fs.readFile(path.join(design, rel))
    contents.set(rel, data)
    const hash = hashOf(data)
    const prev = previous.get(rel)
    if (prev && prev.hash === hash) {
      versions.set(rel, prev)
      return prev
    }
    const v: FileVersion = { hash, version: (prev?.version ?? 0) + 1, changedAt: now }
    versions.set(rel, v)
    changed.push(rel)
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
    const info = yield* fs.stat(path.join(design, rel)).pipe(Effect.option)
    if (info._tag === "None" || info.value.type !== "File") continue
    const parts = rel.split("/")
    const file = parts[parts.length - 1] ?? rel
    const isHtml = file.toLowerCase().endsWith(".html")
    if (isHtml) htmlFiles.push(path.join(design, rel))

    const htmlFrame = (board: string, agent: string, v: FileVersion): Frame => {
      const html = new TextDecoder().decode(contents.get(rel))
      return {
        path: rel,
        board,
        agent,
        title: parseTitle(html, file),
        size: parseSize(html),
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
        const url = parseLinkFile(new TextDecoder().decode(contents.get(rel)))
        if (url) ref = { ...ref, url, host: new URL(url).host }
      }
      const list = groups.get(group) ?? []
      list.push(ref)
      groups.set(group, list)
    } else if (rel === "atelier.json") {
      yield* track(rel) // the project name; an edit renames the project live
      name = parseProjectName(new TextDecoder().decode(contents.get(rel)), path.basename(root))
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
    changedContents: new Map(
      changed.filter((p) => contents.has(p)).map((p) => [p, contents.get(p) ?? new Uint8Array()]),
    ),
  } satisfies ScanResult
})
