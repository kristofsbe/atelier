import { useAtomValue } from "@effect/atom-react"
import { useLayoutEffect, useRef, useState } from "react"
import {
  detailAnchor,
  detailPath,
  type Project,
  type Reference,
  type RoundNote,
} from "../shared/contract.ts"
import { designUrl, referenceGroups, referenceLabel } from "../shared/paths.ts"
import { ownerNotes } from "../shared/rounds.ts"
import { addFiles, addLink } from "./drop.ts"
import { NoteGroup } from "./Notes.tsx"
import { activeReferenceAtom, pageMode, pageModesAtom, toast } from "./state.ts"
import { focusReference, save, visit } from "./studio.ts"
import { Themes } from "./Themes.tsx"

export const Brief = ({
  brief,
  edit,
  project,
  dirty,
}: {
  brief: string
  edit: (v: string) => void
  project: Project
  dirty: boolean
}) => {
  const groups = project.references
  const notes = ownerNotes(project.comments).reverse()
  const [link, setLink] = useState("")
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <h2>Project brief</h2>
      <p>What are you designing, for whom, and what should it feel like?</p>
      <textarea
        aria-label="Project brief"
        rows={6}
        placeholder="Describe the project, audience and constraints…"
        value={brief}
        onChange={(e) => edit(e.target.value)}
      />
      <div className="line spread">
        <small>{dirty ? "Unsaved changes" : brief ? "Saved locally" : "Stored in design/"}</small>
        <button
          className="soft"
          type="button"
          disabled={!dirty}
          onClick={async () => {
            if (await save({ action: "brief", brief })) toast("Brief saved.")
          }}
        >
          Save brief
        </button>
      </div>
      <h3>References · {groups.reduce((n, group) => n + group.items.length, 0)}</h3>
      <input
        type="file"
        multiple
        hidden
        ref={input}
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])], "upload")
          e.target.value = ""
        }}
      />
      <button type="button" className="upload" onClick={() => input.current?.click()}>
        <b>＋ Upload references</b>
        <small>Drop or paste images, GIFs or links</small>
      </button>
      <form
        className="line"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await addLink(link, "link")) setLink("")
        }}
      >
        <input
          type="url"
          aria-label="Website URL"
          placeholder="https://…"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          required
        />
        <button className="soft" type="submit">
          Capture
        </button>
      </form>
      {referenceGroups(groups).map((group) => (
        <section key={group.key}>
          <h4>{group.name}</h4>
          {group.items.map((item) => (
            <ReferenceEntry
              key={item.path}
              item={item}
              site={group.site}
              project={project}
              notes={notes.filter((n) => n.anchor.path === item.path)}
            />
          ))}
        </section>
      ))}
    </>
  )
}

const ReferenceEntry = ({
  item,
  site,
  project,
  notes,
}: {
  item: Reference
  site: boolean
  project: Project
  notes: RoundNote[]
}) => {
  const mode = pageMode(item, useAtomValue(pageModesAtom))
  const light = item.capture
  const active = useAtomValue(activeReferenceAtom)
  const row = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const rail = row.current?.closest(".rail")
    if (!rail || !row.current || active?.path !== item.path) return
    const bounds = rail.getBoundingClientRect()
    const r = (row.current.querySelector(".reference-entry") ?? row.current).getBoundingClientRect()
    rail.scrollTop +=
      Math.min(0, r.top - bounds.top - 8) + Math.max(0, r.bottom - bounds.bottom + 8)
  }, [active, item.path])
  const dark = light?.dark
  const capture = mode === "dark" ? dark : light
  const thumb = item.kind === "image" ? item.path : (capture?.original ?? capture?.png)
  const label = referenceLabel(item, site)
  return (
    <div className="reference-row" ref={row} data-active={active?.path === item.path}>
      <button
        type="button"
        className="reference-entry"
        title={item.url ?? item.path}
        aria-current={active?.path === item.path}
        onClick={() => focusReference(item.path)}
      >
        {thumb ? <img alt="" src={designUrl(thumb, item.version)} /> : null}
        <span>
          <b>{label}</b>
          {!dark ? <small>{capture?.error ?? capture?.status ?? item.kind}</small> : null}
        </span>
      </button>
      <Themes item={item} />
      <NoteGroup
        project={project}
        notes={notes.filter(
          ({ anchor: a }) =>
            a.kind === "item" &&
            !a.detail?.motion &&
            (!dark || mode === "compare" || (a.theme ?? "light") === mode),
        )}
      />
      {item.recordings?.map((recording) => (
        <div className="clip-row" key={recording.detail.id}>
          <button
            type="button"
            className="recording"
            title={new Date(recording.created).toLocaleString()}
            onClick={() => visit(detailAnchor(recording))}
          >
            <img alt="" src={designUrl(detailPath(recording.detail), 1)} />
            <span>
              <b>
                ▶ {recording.theme === "dark" ? "Dark" : "Light"} ·{" "}
                {Math.round((recording.detail.motion?.ms ?? 0) / 100) / 10}s
              </b>
              <small>
                {recording.detail.pagePath ? `${recording.detail.pagePath} · ` : ""}
                {recording.detail.element ||
                  (recording.detail.motion?.fromStart ? "First visit" : "Recording")}{" "}
                · {new Date(recording.created).toLocaleTimeString()}
              </small>
            </span>
          </button>
          <NoteGroup
            project={project}
            notes={notes.filter(
              ({ anchor: a }) =>
                a.kind === "item" &&
                a.detail?.id === recording.detail.id &&
                (a.theme ?? "light") === recording.theme,
            )}
          />
        </div>
      ))}
    </div>
  )
}
