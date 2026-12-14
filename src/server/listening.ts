import { type ExecFileException, execFile } from "node:child_process"
import { access, constants, realpath } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { Effect, FileSystem, Schema } from "effect"
import { isInside } from "../project/paths.ts"
import { motionPath, type Project, tracePath } from "../shared/contract.ts"
import {
  type ListeningInfo,
  type ListeningRequest,
  listeningBrief,
  type Receipt,
} from "../shared/listen.ts"
import { projectSessions } from "../shared/sessions.ts"
import { SessionLog } from "./SessionLog.ts"

export class ListenError extends Schema.TaggedError<ListenError>()("ListenError", {
  message: Schema.String,
  category: Schema.String,
  exitCode: Schema.optional(Schema.Int),
}) {}
const problem = (message: string) => new ListenError({ message, category: "selection" })
const failures = {
  configuration:
    "Set ATELIER_LISTEN_PROVIDER and ATELIER_LISTEN_MODEL together to valid IDs, or unset both and restart Atelier.",
  missing: "Install the T3 CLI and open this project in T3 Code, or copy the listening request.",
  timeout: "T3 took too long to respond. Check for the thread in T3 Code before retrying.",
  quota: "Check your provider’s usage limits in T3 Code or try again later.",
  auth: "Check your provider sign-in in T3 Code and try again.",
  model:
    "Check that the provider and model are available in T3 Code, or copy the listening request.",
  project: "Open this project in T3 Code and try again.",
  unconfirmed: "Could not confirm a T3 launch. Check T3 Code for the thread before retrying.",
}
const failed = (category: keyof typeof failures, exitCode?: number) =>
  new ListenError({ category, message: failures[category], exitCode })
const titleFor = (id: string) => `Atelier · Spoken notes · ${id.slice(0, 8)}`

// Only the server environment selects a target. T3 requires a provider/model
// pair, and reasoning options are specific to the model.
function listeningTarget() {
  const provider = process.env.ATELIER_LISTEN_PROVIDER
  const model = process.env.ATELIER_LISTEN_MODEL
  if (provider === undefined && model === undefined)
    return {
      label: "Codex (Astra 6.3 high)",
      args: ["--provider", "codex", "--model", "gpt-6.3-astra", "--option", "reasoningEffort=high"],
    }
  if (provider === "" && model === "") return { label: "the T3 project default", args: [] }
  const id = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/
  if (!provider || !model || !id.test(provider) || !id.test(model)) return
  return { label: `${provider} (${model})`, args: ["--provider", provider, "--model", model] }
}

export function listeningInfo(): ListeningInfo {
  const target = listeningTarget()
  return target ? { target: target.label } : { error: failures.configuration }
}

// Neither the CLI's stderr nor Node's error message (which includes the
// command and project path) should reach the response or session log.
function launchFailure(error: ExecFileException, stderr: string) {
  if (error.code === "ENOENT" || error.code === "EACCES") return failed("missing")
  if (error.killed) return failed("timeout")
  const code = typeof error.code === "number" ? error.code : undefined
  if (/quota|rate.?limit|usage limit|insufficient credits|\b429\b/i.test(stderr))
    return failed("quota", code)
  if (/unauthori[sz]ed|authenticat|sign[ -]?in|log[ -]?in|\b401\b/i.test(stderr))
    return failed("auth", code)
  if (/\bproject (?:not found|is missing)|(?:unknown|no matching|find) project/i.test(stderr))
    return failed("project", code)
  if (/\b(?:model|provider|reasoningEffort)\b/i.test(stderr)) return failed("model", code)
  return failed("unconfirmed", code)
}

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
  throw failed("missing")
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
  const target = listeningTarget()
  if (!target) throw failed("configuration")
  const cli = await findT3(root)
  return new Promise<string>((resolve, reject) => {
    let writeFailed = false
    const child = execFile(
      cli,
      ["thread", "start", "--title", title, ...target.args, "--json", root, "-"],
      { cwd: homedir(), timeout: 20000, maxBuffer: 128 * 1024, encoding: "utf8", shell: false },
      (error, stdout, stderr) => {
        if (error) reject(launchFailure(error, stderr))
        else if (writeFailed) reject(failed("unconfirmed", 0))
        else resolve(stdout)
      },
    )
    // Let the exit callback classify an early CLI failure even on EPIPE.
    child.stdin?.on("error", () => {
      writeFailed = true
    })
    child.stdin?.end(prompt)
  })
}

// Per running project. Collapse rapid repeated submissions even across tabs.
export function listening(launch = launchThread) {
  const pending = new Set<string>()
  const recent = new Map<string, { time: number; receipt: Receipt }>()
  return Effect.fn("listening")(function* (project: Project, input: ListeningRequest) {
    const fs = yield* FileSystem.FileSystem
    const log = yield* SessionLog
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
    const meta = { detail: input.detail, scope: input.scope, count: clips.length }
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        for (const id of input.parts) pending.add(id)
      }),
      () =>
        log.event("listening.start", meta).pipe(
          Effect.andThen(
            Effect.tryPromise({
              try: () => launch(project.root, title, prompt),
              catch: (e) => (e instanceof ListenError ? e : failed("unconfirmed")),
            }),
          ),
          Effect.tapError(({ category, exitCode }) =>
            log.event("listening.error", { ...meta, category, exitCode }),
          ),
          Effect.tap(() => log.event("listening.exit", { ...meta, exitCode: 0 })),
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
