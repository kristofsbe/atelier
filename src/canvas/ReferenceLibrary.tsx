import { useAtomValue } from "@effect/atom-react"
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { detailAnchor, type Project } from "../shared/contract.ts"
import {
  concise,
  type LibraryRow,
  library,
  matches,
  measurements,
  mediaFacts,
  sampleText,
} from "../shared/library.ts"
import { type Category, categories } from "../shared/librarySchema.ts"
import { referenceGroups, siteName } from "../shared/paths.ts"
import { timecode } from "../shared/timeline.ts"
import { activeReferenceAtom, toast } from "./state.ts"
import { save, visit } from "./studio.ts"
import "./library.css"

export function useReferenceLibrary(project: Project) {
  const rows = useMemo(() => library(project), [project])
  const index = new Map(rows.map((row) => [row.item.path, row]))
  const [query, search] = useState("")
  const [filter, choose] = useState("")
  const collections = [...new Set(rows.flatMap((r) => r.entry.collections))].sort()
  const groups = referenceGroups(project.references)
  const sites = [
    ...new Set(rows.flatMap((r) => (r.item.host ? [siteName(r.item.host)] : []))),
  ].sort()
  const site = filter.startsWith("site/") ? filter.slice(5) : undefined
  const category = filter.startsWith("tag/") ? filter.slice(4) : undefined
  const collection = filter.startsWith("collection/") ? filter.slice(11) : undefined
  const visible = new Set(
    rows
      .filter(
        (row) =>
          matches(row, {
            query,
            category,
            site,
            collection,
            liked: filter === "liked" ? true : undefined,
          }) &&
          (filter !== "notes" || row.notes.length),
      )
      .map((r) => r.item.path),
  )
  const filtered = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => visible.has(i.path)) }))
    .filter((g) => g.items.length)
  const count = filtered.reduce((n, g) => n + g.items.length, 0)
  const active = useAtomValue(activeReferenceAtom)
  const previous = useRef(active)
  const clear = () => {
    search("")
    choose("")
  }
  useLayoutEffect(() => {
    // Canvas clicks must reveal the destination even after a sidebar search.
    if (
      active &&
      previous.current !== active &&
      !filtered.some((g) => g.items.some((i) => i.path === active.path))
    )
      clear()
    previous.current = active
    if ((collection && !collections.includes(collection)) || (site && !sites.includes(site)))
      choose("")
  })
  const controls = rows.length ? (
    <div className="library-filter">
      <input
        type="search"
        aria-label="Search references"
        placeholder="Search notes, fonts, colours…"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <select
        aria-label="Filter references"
        value={filter}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="">All references</option>
        <option value="liked">Liked</option>
        <option value="notes">With notes</option>
        {collections.length ? (
          <optgroup label="Collections">
            {collections.map((c) => (
              <option key={c} value={`collection/${c}`}>
                {c}
              </option>
            ))}
          </optgroup>
        ) : null}
        <optgroup label="Categories">
          {categories.map((c) => (
            <option key={c} value={`tag/${c}`}>
              {c} · {rows.filter((r) => r.tags.includes(c)).length}
            </option>
          ))}
        </optgroup>
        {sites.length ? (
          <optgroup label="Websites">
            {sites.map((host) => (
              <option key={host} value={`site/${host}`}>
                {host}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
      {filter || query ? (
        <div className="line spread">
          <small role="status">
            {count ? `${count} of ${rows.length} references` : "No matching references"}
          </small>
          <button type="button" onClick={clear}>
            Clear filters
          </button>
        </div>
      ) : null}
    </div>
  ) : null
  return { groups: filtered, index, collections, controls }
}

export function ReferenceInfo({ row, collections }: { row: LibraryRow; collections: string[] }) {
  const { item, entry, tags, automatic } = row
  const [draft, setDraft] = useState<string>()
  const [open, setOpen] = useState(false)
  const list = useId()
  const [busy, wait] = useState(false)
  const update = async (changes: Partial<typeof entry>) => {
    wait(true)
    const ok = await save({ action: "organize", entry: { ...entry, ...changes } })
    wait(false)
    return ok
  }
  const toggle = (tag: Category) => {
    const include = entry.include.filter((t) => t !== tag)
    const exclude = entry.exclude.filter((t) => t !== tag)
    if (!tags.includes(tag) && !automatic.has(tag)) include.push(tag)
    if (tags.includes(tag) && automatic.has(tag)) exclude.push(tag)
    void update({ include, exclude })
  }
  return (
    <details className="library-info" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        Summary & collections{entry.collections.length ? ` · ${entry.collections.join(", ")}` : ""}
      </summary>
      {open ? (
        <>
          {row.notes.slice(-2).map((n) => (
            <button
              type="button"
              className="observed-time"
              key={n.id}
              onClick={() => visit(n.anchor)}
            >
              #{n.number} · {concise(n.text, 120)}
            </button>
          ))}
          {row.feedback.some((f) => f.verdict === "like") ? <small>Liked</small> : null}
          {measurements(item).map((text) => (
            <small key={text}>{text}</small>
          ))}
          {item.details
            ?.filter((c) => c.detail.sample)
            .slice(0, 3)
            .map((c) =>
              c.detail.sample ? (
                <button
                  type="button"
                  className="observed-time"
                  key={c.detail.id}
                  onClick={() => visit(detailAnchor(c))}
                >
                  {c.theme} · {concise(sampleText(c.detail.sample), 140)}
                </button>
              ) : null,
            )}
          {item.recordings?.slice(0, 3).map((c) => {
            const facts = mediaFacts(c)
            const timings = c.signals?.timings ?? []
            if (c.detail.motion?.microphone) facts.push("Microphone")
            if (c.studies?.length)
              facts.push(
                c.studies.length === 1 ? "1 pixel study" : `${c.studies.length} pixel studies`,
              )
            return (
              <div key={c.detail.id}>
                <small>
                  {c.theme} · {timecode(c.detail.motion?.ms ?? 0)}
                  {facts.length ? ` · ${facts.join(" · ")}` : ""}
                </small>
                {[...new Set(c.signals?.marks)].map((startMs) => (
                  <button
                    type="button"
                    className="observed-time"
                    key={`mark-${startMs}`}
                    title="Open Replay at your mark"
                    onClick={() =>
                      visit(detailAnchor({ ...c, detail: { ...c.detail, moment: { startMs } } }))
                    }
                  >
                    ◆ {timecode(startMs)}
                  </button>
                ))}
                {timings.map(({ timing, startMs }) => (
                  <button
                    type="button"
                    className="observed-time"
                    key={timing}
                    title="Open Replay at the observed time"
                    onClick={() =>
                      visit(detailAnchor({ ...c, detail: { ...c.detail, moment: { startMs } } }))
                    }
                  >
                    ▶ {timecode(startMs)} · {timing}
                  </button>
                ))}
              </div>
            )
          })}
          {(item.recordings?.length ?? 0) > 3 ||
          row.notes.length > 2 ||
          (item.details?.filter((c) => c.detail.sample).length ?? 0) > 3 ? (
            <small>Latest highlights. All notes and captures appear below.</small>
          ) : null}
          <div className="line spread">
            <b>Categories</b>
            {entry.include.length || entry.exclude.length ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => update({ include: [], exclude: [] })}
              >
                Reset to auto
              </button>
            ) : (
              <small>Automatic</small>
            )}
          </div>
          <div className="library-tags">
            {categories.map((tag) => (
              <button
                key={tag}
                type="button"
                disabled={busy}
                aria-pressed={tags.includes(tag)}
                onClick={() => toggle(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const names = (draft ?? "")
                .split(",")
                .map((c) => c.trim())
                .filter(Boolean)
              if (names.length > 12 || names.some((n) => n.length > 48)) {
                toast("Use up to 12 collections of 48 characters each.")
                return
              }
              if (await update({ collections: names })) setDraft(undefined)
            }}
          >
            <label htmlFor={`${list}-input`}>Collections</label>
            <div className="line">
              <input
                id={`${list}-input`}
                list={list}
                placeholder="Separate with commas"
                value={draft ?? entry.collections.join(", ")}
                disabled={busy}
                onChange={(e) => setDraft(e.target.value)}
              />
              <datalist id={list}>
                {collections
                  .filter((c) => !entry.collections.includes(c))
                  .map((c) => (
                    <option key={c} value={[...entry.collections, c].join(", ")} />
                  ))}
              </datalist>
              <button type="submit" className="soft" disabled={busy || draft === undefined}>
                Save
              </button>
            </div>
          </form>
        </>
      ) : null}
    </details>
  )
}
