import type { Session } from "../shared/sessions.ts"

export {
  type Chapter,
  projectSessions,
  recordingSessions,
  type Session,
  siteOf,
} from "../shared/sessions.ts"

export function chapterAt(session: Session, time: number) {
  const chapter = session.chapters.findLast((c) => c.start <= time) ?? session.chapters[0]
  if (!chapter) return
  return { clip: chapter.clip, ms: Math.max(0, Math.min(time - chapter.start, chapter.duration)) }
}

export function stepTime(
  times: readonly number[],
  ms: number,
  direction: number,
  duration: number,
) {
  const target =
    times.length < 2
      ? ms + direction * 33
      : direction > 0
        ? (times.find((t) => t > ms) ?? duration)
        : (times.findLast((t) => t < ms) ?? 0)
  return Math.max(0, Math.min(target, duration))
}
