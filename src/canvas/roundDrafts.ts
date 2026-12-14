import { Schema } from "effect"
import { useEffect, useRef, useState } from "react"
import { toast } from "./state.ts"

const directions = Schema.Array(Schema.String).check(Schema.isBetweenLength(4, 4))
const Plan = Schema.Struct({
  focus: Schema.optional(Schema.String),
  count: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
  motion: Schema.optional(Schema.Boolean),
  studies: Schema.optional(directions),
  broad: Schema.optional(Schema.Boolean),
  explore: Schema.optional(directions),
  refine: Schema.optional(directions),
  noteIds: Schema.optional(Schema.Array(Schema.String)),
  excludeNoteIds: Schema.optional(Schema.Array(Schema.String)),
  collections: Schema.optional(Schema.Array(Schema.String)),
  liked: Schema.optional(Schema.Boolean),
})
export type PlanDraft = typeof Plan.Type

// Write on input, including the last keystroke before a reload. Each editor owns its
// own key so queuing one round can't erase the other plan.
function useDraft<A>(root: string, name: string, schema: Schema.Codec<A, A>) {
  const key = `atelier.draft.${name}:${root}`
  const [draft, setDraft] = useState<{ value: A; raw: string } | undefined>(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw !== null) return { value: Schema.decodeUnknownSync(schema)(JSON.parse(raw)), raw }
    } catch {
      return undefined
    }
  })
  const current = useRef(draft)
  const warned = useRef(false)
  const update = (value: A | undefined) => {
    const next = value === undefined ? undefined : { value, raw: JSON.stringify(value) }
    current.current = next
    setDraft(next)
    try {
      if (next) localStorage.setItem(key, next.raw)
      // A newer edit in a second tab must survive. Decoding can reorder properties.
      else if (localStorage.getItem(key) === draft?.raw) localStorage.removeItem(key)
    } catch {
      if (!warned.current)
        toast("Browser storage unavailable. Draft changes may be lost on reload.")
      warned.current = true
    }
  }
  return {
    value: draft?.value,
    update,
    clear: () => {
      if (draft && current.current === draft) update(undefined)
    },
  }
}

export function useRoundDrafts(root: string, saved: string) {
  const brief = useDraft(root, "brief", Schema.String)
  const plan = useDraft(root, "mockups", Plan)
  const synthesize = useDraft(root, "system", Plan)
  useEffect(() => {
    if (brief.value === saved) brief.clear()
  }, [brief, saved])
  return { brief, plan, synthesize }
}
