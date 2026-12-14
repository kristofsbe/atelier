import { execFile } from "node:child_process"
import { access, constants, realpath } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { Effect, FileSystem, Schema } from "effect"
import { isInside } from "../project/paths.ts"
import { motionPath, type Project, tracePath } from "../shared/contract.ts"
import { type ListeningRequest, listeningBrief, type Receipt } from "../shared/listen.ts"
import { projectSessions } from "../shared/sessions.ts"

export class ListenError extends Schema.TaggedError<ListenError>()("ListenError", {
  message: Schema.String,
}) {}
const problem = (message: string) => new ListenError({ message })
const unavailable =
  "Could not confirm a T3 launch. Check T3 Code for the thread before retrying. You can also copy the listening request."
const titleFor = (id: string) => `Atelier · Spoken notes · ${id.slice(0, 8)}`

// Ignore relative PATH entries and project-local binaries. A reference, a
// design file and the HTTP caller must never decide what program is run.
async function findT3(root: string) {
  const home = homedir()
  const folders = [
    path.join(home, ".local/bin"),
    path.join(home, ".t3/bin"),
    ...(process.env.PATH ?? "").split(path.delimiter),
  ]
  for (const folder of new Set(folders)) {
    if (!path.isAbsolute(folder)) continue
    try {
      const file = await realpath(path.join(folder, "t3"))
      if (isInside(root, file) || file.includes(`${path.sep}node_modules${path.sep}`)) continue
      await access(file, constants.X_OK)
      return file
    } catch {
      /* Try the next installation. */
    }
  }
  throw problem(
    "Install the T3 CLI and open this project in T3 Code, or copy the listening request.",
  )
}

export function threadLink(output: string) {
  try {
    const data = JSON.parse(output)
    const raw = data.link ?? data.thread?.link
    if (typeof raw !== "string") return
    const url = new URL(raw)
    if (
      !url.username &&
      !url.password &&
      ((url.origin === "https://app.t3.codes" && url.pathname.startsWith("/threads/")) ||
        (url.protocol === "t3-thread:" && url.host === "v2"))
    )
      return url.href
  } catch {
    /* Older CLIs may print only the id. */
  }
}

export const launchThread = async (root: string, title: string, prompt: string) => {
  const cli = await findT3(root)
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      cli,
      [
        "thread",
        "start",
        "--title",
        title,
        "--provider",
        "codex",
        "--model",
        "gpt-6.3-astra",
        "--option",
        "reasoningEffort=high",
        "--json",
        root,
        "-",
      ],
      { cwd: homedir(), timeout: 20000, maxBuffer: 128 * 1024, encoding: "utf8", shell: false },
      (error, stdout) => (error ? reject(problem(unavailable)) : resolve(stdout)),
    )
    child.stdin?.on("error", () => reject(problem(unavailable)))
    child.stdin?.end(prompt)
  })
}

// Per running project. Collapse rapid repeated submissions even across tabs.
export function listening(launch = launchThread) {
  const pending = new Set<string>()
  const recent = new Map<string, { time: number; receipt: Receipt }>()
  return Effect.fn("listening")(function* (project: Project, input: ListeningRequest) {
    const fs = yield* FileSystem.FileSystem
    const entry = projectSessions(project).get(input.detail)
    const clip = entry?.session.chapters[entry.part]?.clip
    if (!entry || !clip?.detail.motion?.microphone)
      return yield* problem("Choose a saved recording with narration.")
    const clips =
      input.scope === "clip"
        ? [clip]
        : entry.session.chapters.map((c) => c.clip).filter((c) => c.detail.motion?.microphone)
    if (clips.length !== input.parts.length || clips.some((c, i) => c.detail.id !== input.parts[i]))
      return yield* problem("The selected recording changed. Reopen Replay and check the parts.")
    for (const c of clips)
      for (const relative of [motionPath(c.detail), tracePath(c.detail)]) {
        const file = path.join(project.root, "design", relative)
        const ok = yield* Effect.gen(function* () {
          if ((yield* fs.realPath(file)) !== file) return false
          const info = yield* fs.stat(file)
          return info.type === "File" && info.size > 0
        }).pipe(Effect.orElseSucceed(() => false))
        if (!ok)
          return yield* problem(
            "The recording or trace is missing or moved. Check your saved files.",
          )
      }
    const now = Date.now()
    for (const [id, item] of recent) if (now - item.time > 120000) recent.delete(id)
    const key = input.parts.join(",")
    const prior = recent.get(key)
    if (prior) return prior.receipt
    if (input.parts.some((id) => pending.has(id)))
      return yield* problem("A listening request is already starting for this clip.")
    const title = titleFor(input.detail)
    const prompt = listeningBrief(project.root, clips)
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        for (const id of input.parts) pending.add(id)
      }),
      () =>
        Effect.tryPromise({
          try: () => launch(project.root, title, prompt),
          catch: (e) => (e instanceof ListenError ? e : problem(unavailable)),
        }).pipe(
          Effect.map((output) => {
            const link = threadLink(output)
            const receipt: Receipt = { title, count: clips.length, ...(link ? { link } : {}) }
            recent.set(key, { time: Date.now(), receipt })
            return receipt
          }),
        ),
      () =>
        Effect.sync(() => {
          for (const id of input.parts) pending.delete(id)
        }),
    )
  })
}
