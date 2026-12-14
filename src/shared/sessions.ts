import type { Project, Recording } from "./contract.ts"

export type Chapter = {
  clip: Recording
  start: number
  duration: number
  gap: number
}
export type Session = { chapters: Chapter[]; duration: number }
export const siteOf = (clip: Recording) =>
  URL.canParse(clip.url) ? new URL(clip.url).host : clip.path

// Links, never adjacent save times, determine membership. Don't silently pick
// a branch or replay a cycle if a project has hand-edited manifests.
export function recordingSessions(clips: readonly Recording[]) {
  const byId = new Map(clips.map((clip) => [clip.detail.id, clip]))
  const next = new Map<string, Recording | undefined>()
  for (const clip of clips) {
    const previous = clip.detail.previous
    if (previous && byId.has(previous)) next.set(previous, next.has(previous) ? undefined : clip)
  }
  const index = new Map<string, { session: Session; part: number }>()
  for (const root of clips) {
    if (root.detail.previous && next.get(root.detail.previous) === root) continue
    const session: Session = { chapters: [], duration: 0 }
    let clip: Recording | undefined = root
    while (clip && !index.has(clip.detail.id)) {
      const duration = clip.detail.motion?.ms ?? 0
      const previous = session.chapters.at(-1)?.clip
      // Saved times can include pauses and processing. The playable clock
      // skips these intervals and remains exact in every original clip.
      const gap = previous ? Math.max(0, clip.created - previous.created - duration) : 0
      index.set(clip.detail.id, { session, part: session.chapters.length })
      session.chapters.push({ clip, duration, gap, start: session.duration })
      session.duration += duration
      clip = next.get(clip.detail.id)
    }
  }
  return index
}

export const projectSessions = (project: Project | null | undefined) =>
  recordingSessions(
    project?.references.flatMap((g) => g.items.flatMap((item) => item.recordings ?? [])) ?? [],
  )
