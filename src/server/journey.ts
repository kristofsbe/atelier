import type { Box, PageMarker, Trace } from "../shared/contract.ts"
import { pagePath } from "./navigation.ts"

export const clock = () => performance.timeOrigin + performance.now()
type Segment = { wall: number; document: number; paused: boolean; epoch: number }
type Track = NonNullable<Trace["tracks"]>[number]
type Origin = NonNullable<Trace["scroll"]>[number]

// Active time stops with MediaRecorder. Document starts and resume events
// establish the mapping from Chrome profiler wall times to the same clock.
export class Journey {
  private segments: Segment[] = []
  private pausedAt = 0
  private eventSize = 0
  private trackSize = 0
  private lastUrl = ""
  epoch = 0
  document = 1
  limited = false
  partial = false
  documentMs: number | undefined
  pickedNode: number | undefined
  readonly pages: PageMarker[] = []
  readonly scroll: Origin[] = []
  readonly tracks: Track[] = []
  readonly pointer: Trace["pointer"][number][] = []
  readonly samples: Trace["samples"][number][] = []
  readonly events: unknown[] = []
  readonly viewport: Box
  readonly area: Box
  constructor(viewport: Box, area: Box) {
    this.viewport = viewport
    this.area = area
  }
  get paused() {
    return this.pausedAt !== 0
  }
  now = () => (this.epoch ? Math.max(0, Math.round((this.pausedAt || clock()) - this.epoch)) : 0)
  map = (wall: number) => {
    const segment = this.segments.findLast((s) => s.wall <= wall)
    if (!segment || segment.paused) return
    return { ms: wall - segment.epoch, document: segment.document }
  }
  private split(wall: number) {
    this.segments.push({ wall, document: this.document, paused: this.paused, epoch: this.epoch })
  }
  start(epoch: number, url: string) {
    this.epoch = epoch
    this.split(epoch)
    this.mark("document", url, 0)
    this.position(0, this.viewport.x, this.viewport.y)
  }
  pause() {
    this.pausedAt = clock()
    this.split(this.pausedAt)
  }
  resume(url: string) {
    const wall = clock()
    this.epoch += wall - this.pausedAt
    this.pausedAt = 0
    this.split(wall)
    this.mark("resume", url)
  }
  advance() {
    this.document++
    this.split(clock())
  }
  mark(kind: PageMarker["kind"], url: string, ms = this.now()) {
    if (this.paused || !url.startsWith("https:")) return
    if (kind === "route" && this.lastUrl === url) return
    this.lastUrl = url
    if (this.pages.length >= 512) {
      this.limited = true
      return
    }
    this.pages.push({ ms, document: this.document, kind, path: pagePath(url) })
  }
  position(ms: number, left: number, top: number) {
    const x = left + this.area.x - this.viewport.x
    const y = top + this.area.y - this.viewport.y
    const prev = this.scroll.at(-1)
    if (prev?.x === x && prev.y === y) return
    if (this.scroll.length >= 16000) {
      this.limited = true
      return
    }
    this.scroll.push({ ms, x, y })
  }
  // Take one snapshot per document, before releasing the next response. The
  // live renderer has its own bounds; also enforce budgets across the clip.
  append(raw: Trace & { events: unknown[]; partial: boolean }, leaving: boolean) {
    this.partial ||= raw.partial
    this.limited ||= !!raw.limited
    if (this.document === 1) {
      this.documentMs = raw.documentMs
      this.pickedNode = raw.pickedNode
      this.samples.push(...raw.samples)
    }
    for (const p of raw.pointer) {
      if (this.pointer.length >= 8000) {
        this.limited = true
        break
      }
      this.pointer.push(p)
    }
    for (const e of raw.events) {
      this.eventSize += JSON.stringify(e).length
      if (this.events.length >= 80000 || this.eventSize > 10000000) {
        this.partial = true
        break
      }
      this.events.push(e)
    }
    const end = this.now()
    for (const t of raw.tracks ?? []) {
      const track = {
        ...t,
        id: (this.document - 1) * 128 + t.id,
        changes: leaving ? [...t.changes, { ms: end, box: null }] : t.changes,
      }
      const size = JSON.stringify(track).length
      if (size > 4000000) {
        this.limited = true
        continue
      }
      const canvas = track.name.startsWith("canvas")
      const category = this.tracks.filter((t) => t.name.startsWith("canvas") === canvas)
      // Give later documents a share of the track budget even on busy pages.
      if (category.length >= (canvas ? 8 : 96)) {
        this.limited = true
        // Evict from the most represented document. A busy second page
        // should not replace every selectable element from the first.
        const byDocument = Map.groupBy(category, (t) => Math.floor(t.id / 128))
        const first = [...byDocument.values()].sort((a, b) => b.length - a.length)[0]?.[0]
        if (first) {
          this.trackSize -= JSON.stringify(first).length
          this.tracks.splice(this.tracks.indexOf(first), 1)
        }
      }
      while (this.trackSize + size > 4000000 && this.tracks.length) {
        this.limited = true
        this.trackSize -= JSON.stringify(this.tracks.shift()).length
      }
      this.tracks.push(track)
      this.trackSize += size
    }
  }
}
