// The same function runs in the canvas and via Playwright in a scriptless frame.
// Keep it self-contained and use only the DOM surface available to both builds.
interface StudyAnimation {
  timeline: unknown
  effect: {
    getComputedTiming(): { endTime?: unknown; duration?: unknown; delay?: number }
  } | null
  pause(): void
  currentTime: unknown
}

interface Stage {
  getAnimations(options: { subtree: boolean }): StudyAnimation[]
}

export function motionClock<E extends Stage>(
  doc: {
    querySelector(selector: string): E | null
    body: E
    documentElement: { toggleAttribute(name: string, force: boolean): boolean }
    timeline: unknown
  },
  specimen: boolean,
  reduced: boolean,
) {
  const region = doc.querySelector('[data-name="motion"]') ?? (specimen ? null : doc.body)
  if (!region) return
  doc.documentElement.toggleAttribute("data-atelier-reduced", reduced)
  const tracks: Array<{ animation: StudyAnimation; ms: number }> = []
  let duration = 0
  for (const animation of region.getAnimations({ subtree: true })) {
    if (!("animationName" in animation) || animation.timeline !== doc.timeline) continue
    const t = animation.effect?.getComputedTiming()
    if (!t) continue
    // One cycle for a looping study. Scroll timelines have no millisecond clock.
    const end =
      t.endTime === Infinity && typeof t.duration === "number"
        ? t.duration + (t.delay ?? 0)
        : t.endTime
    if (typeof end !== "number" || !Number.isFinite(end) || end <= 0) continue
    const ms = Math.ceil(end)
    animation.pause()
    tracks.push({ animation, ms })
    duration = Math.max(duration, ms)
  }
  const seek = (time: number) => {
    for (const { animation, ms } of tracks)
      animation.currentTime = reduced ? ms : Math.min(time, ms)
  }
  return { region, duration, seek }
}
