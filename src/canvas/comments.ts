// Comment requests: start a thread, reply, resolve or reopen. Same-origin JSON POSTs; the server
// answers with the Thread and also broadcasts it in the next project event.
import { Schema } from "effect"
import { Routes, Thread } from "../shared/contract.ts"
import { canvasFetch } from "./instance.ts"
import { log } from "./log.ts"
import * as Selection from "./selection.ts"
import { toast } from "./state.ts"

const decodeThread = Schema.decodeUnknownSync(Thread)

const post = async (route: string, body: unknown): Promise<Thread> => {
  const res = await canvasFetch(route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return decodeThread(await res.json())
}

const failed = (what: string, error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  toast(`${what} failed: ${message}`)
  log("error", { message: `${what} failed: ${message}` })
  return null
}

/** Starts a thread on the current selection. Resolves null on failure (after a toast). */
export const create = async (text: string, anchor = Selection.anchorNow()) => {
  if (!anchor) return null
  try {
    const thread = await post(Routes.comments, { anchor, text })
    log("comment.create", {
      id: thread.id,
      number: thread.number,
      path: anchor.path,
      kind: anchor.kind,
      ...(anchor.kind === "element" ? { selector: anchor.selector } : {}),
      chars: text.length,
    })
    return thread
  } catch (error) {
    return failed("Comment", error)
  }
}

export const reply = async (id: string, text: string) => {
  try {
    const thread = await post(Routes.commentReply, { id, text })
    log("comment.reply", { id, number: thread.number, chars: text.length })
    return thread
  } catch (error) {
    return failed("Reply", error)
  }
}

export const setStatus = async (id: string, status: "open" | "resolved") => {
  try {
    const thread = await post(Routes.commentStatus, { id, status })
    log("comment.status", { id, number: thread.number, status })
    return thread
  } catch (error) {
    return failed(status === "resolved" ? "Resolve" : "Reopen", error)
  }
}
