import { useAtomValue } from "@effect/atom-react"
import { useLayoutEffect, useRef, useState } from "react"
import {
  detailAnchor,
  detailPath,
  type Project,
  type Reference,
  type RoundNote,
  Routes,
} from "../shared/contract.ts"
import { designUrl, referenceLabel } from "../shared/paths.ts"
import { ownerNotes } from "../shared/rounds.ts"
import { addFiles, addLink } from "./drop.ts"
import { canvasFetch } from "./instance.ts"
import { NoteGroup } from "./Notes.tsx"
import { ReferenceInfo, useReferenceLibrary } from "./ReferenceLibrary.tsx"
import { SampleRow } from "./Samples.tsx"
import { projectSessions } from "./sessions.ts"
import { activeReferenceAtom, pageMode, pageModesAtom, selectionAtom, toast } from "./state.ts"
import { focusReference, save, visit } from "./studio.ts"
import { Themes } from "./Themes.tsx"

const ChromePairing = ({ name, connected }: { name: string; connected: boolean }) => {
  const [approval, setApproval] = useState(
    () => /^#chrome-([0-9a-f]{32})$/.exec(location.hash)?.[1],
  )
  const update = async (action: "approve" | "revoke") => {
    try {
      const response = await canvasFetch(Routes.pairing, {
        method: "POST",
        headers: { "x-atelier-action": action, "x-atelier-approval": approval ?? "" },
      })
      if (!response.ok) throw Error()
      setApproval(undefined)
      history.replaceState(null, "", location.pathname)
      toast(action === "approve" ? "Connected. Reopen Atelier in Chrome." : "Chrome disconnected.")
    } catch {
      toast("Connection expired. Click Connect again in Chrome.")
    }
  }
  if (!approval && !connected)
    return <small>Open the Atelier extension in Chrome, choose {name} and click Connect.</small>
  if (!approval)
    return (
      <button className="soft" type="button" onClick={() => update("revoke")}>
        Revoke Chrome access
      </button>
    )
  return (
    <section className="pair-chrome">
      <b>Connect Chrome to {name}?</b>
      <p>
        Allow Chrome to save references and request captures for this project until the server
        restarts. Approve only if you just clicked Connect.
      </p>
      <div className="line">
        <button className="primary" type="button" onClick={() => update("approve")}>
          Allow Chrome
        </button>
        <button className="soft" type="button" onClick={() => update("revoke")}>
          Decline
        </button>
      </div>
    </section>
  )
}
export const Brief = ({
  brief,
  edit,
  saved,
  project,
  dirty,
}: {
  brief: string
  edit: (v: string) => void
  saved: () => void
  project: Project
  dirty: boolean
}) => {
  const groups = project.references
  const library = useReferenceLibrary(project)
  const sessions = projectSessions(project)
  const notes = ownerNotes(project.comments).reverse()
  const [link, setLink] = useState("")
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      {location.hash.startsWith("#chrome-") ? (
        <ChromePairing name={project.name} connected={!!project.chromeConnected} />
      ) : null}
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
            if (await save({ action: "brief", brief })) {
              saved()
              toast("Brief saved.")
            }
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
          type="text"
          inputMode="url"
          aria-label="Website URL"
          placeholder="example.com"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          required
        />
        <button className="soft" type="submit">
          Add
        </button>
      </form>
      {!location.hash.startsWith("#chrome-") ? (
        <details className="pair-chrome">
          <summary>
            Chrome extension · {project.chromeConnected ? "Connected" : "Not connected"}
          </summary>
          <ChromePairing name={project.name} connected={!!project.chromeConnected} />
        </details>
      ) : null}
      {library.controls}
      {library.groups.map((group) => (
        <section key={group.key}>
          <h4>{group.name}</h4>
          {group.items.map((item) => (
            <ReferenceEntry
              key={item.path}
              item={item}
              sessions={sessions}
              site={group.site}
              library={library}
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
  library,
  project,
  notes,
  sessions,
}: {
  item: Reference
  site: boolean
  library: ReturnType<typeof useReferenceLibrary>
  project: Project
  notes: RoundNote[]
  sessions: ReturnType<typeof projectSessions>
}) => {
  const mode = pageMode(item, useAtomValue(pageModesAtom))
  const light = item.capture
  const active = useAtomValue(activeReferenceAtom)
  const selected = useAtomValue(selectionAtom)?.anchor
  const detail =
    selected?.kind === "item" && selected.path === item.path ? selected.detail?.id : undefined
  const row = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const rail = row.current?.closest(".rail")
    if (!rail || !row.current || active?.path !== item.path) return
    const bounds = rail.getBoundingClientRect()
    const target = detail
      ? row.current.querySelector(
          '.saved-detail[aria-current="true"],.recording[aria-current="true"]',
        )
      : null
    const r = (
      target ??
      row.current.querySelector(".reference-entry") ??
      row.current
    ).getBoundingClientRect()
    rail.scrollTop +=
      Math.min(0, r.top - bounds.top - 8) + Math.max(0, r.bottom - bounds.bottom + 8)
  }, [active, item.path, detail])
  const dark = light?.dark
  const uncaptured = dark && !light.png && !dark.png
  const capture = mode === "dark" ? dark : light
  const thumb = item.kind === "image" ? item.path : (capture?.original ?? capture?.png)
  const label = referenceLabel(item, site)
  const summary = library.index.get(item.path)
  return (
    <div className="reference-row" ref={row} data-active={active?.path === item.path}>
      <button
        type="button"
        className="reference-entry"
        title={item.url ?? item.path}
        aria-current={active?.path === item.path}
        onClick={() => focusReference(item.path)}
      >
        {thumb ? (
          <img alt="" src={designUrl(thumb, capture?.capturedAt ?? item.version)} />
        ) : dark ? (
          <svg
            className="link-icon"
            width="44"
            height="44"
            viewBox="0 0 44 44"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <circle cx="22" cy="22" r="10" />
            <ellipse cx="22" cy="22" rx="4" ry="10" />
            <path d="M12 22h20" />
          </svg>
        ) : null}
        <span>
          <b>{label}</b>
          {uncaptured ? (
            <small>
              {light.status === "pending" || dark.status === "pending"
                ? "Capturing…"
                : light.status === "failed" || dark.status === "failed"
                  ? "Capture failed"
                  : "Saved link"}
            </small>
          ) : null}
          {!dark ? <small>{capture?.error ?? capture?.status ?? item.kind}</small> : null}
        </span>
      </button>
      <Themes item={item} />
      {summary ? <ReferenceInfo row={summary} collections={library.collections} /> : null}
      <NoteGroup
        project={project}
        notes={notes.filter(
          ({ anchor: a }) =>
            a.kind === "item" &&
            !a.detail?.motion &&
            !item.details?.some((d) => d.detail.id === a.detail?.id) &&
            (!dark || uncaptured || mode === "compare" || (a.theme ?? "light") === mode),
        )}
      />
      {item.details?.map((saved) => (
        <SampleRow key={saved.detail.id} saved={saved} current={detail === saved.detail.id}>
          <NoteGroup
            project={project}
            notes={notes.filter(
              ({ anchor: a }) =>
                a.kind === "item" &&
                a.detail?.id === saved.detail.id &&
                (a.theme ?? "light") === saved.theme,
            )}
          />
        </SampleRow>
      ))}
      {item.recordings?.map((recording) => {
        const entry = sessions.get(recording.detail.id)
        if (entry && entry.take[0]?.clip.detail.id !== recording.detail.id) return null
        const parts = entry?.take.map((c) => c.clip) ?? [recording]
        const duration = parts.reduce((total, c) => total + (c.detail.motion?.ms ?? 0), 0)
        const drafts = parts.reduce((total, c) => total + (c.drafts?.length ?? 0), 0)
        const ids = new Map(parts.map((c) => [c.detail.id, c.theme]))
        return (
          <div className="clip-row" key={recording.detail.id}>
            <button
              type="button"
              className="recording"
              aria-current={!!detail && ids.has(detail)}
              title={new Date(recording.created).toLocaleString()}
              onClick={() => visit(detailAnchor(recording))}
            >
              <img alt="" src={designUrl(detailPath(recording.detail), 1)} />
              <span>
                <b>
                  ▶ {recording.theme === "dark" ? "Dark" : "Light"} ·{" "}
                  {Math.round(duration / 100) / 10}s
                </b>
                {entry && entry.session.chapters.length > parts.length && (
                  <small className="session-caption">
                    Session ·{" "}
                    {parts.length === 1
                      ? `Part ${entry.part + 1}`
                      : `Parts ${entry.part + 1}–${entry.part + parts.length}`}
                    /{entry.session.chapters.length} · {Math.round(entry.session.duration / 1000)}s
                    total
                  </small>
                )}
                <small>
                  {drafts ? `${drafts} proposed · ` : ""}
                  {recording.signals?.webgl
                    ? `WebGL ${recording.signals.webgl} · `
                    : recording.signals?.canvas
                      ? "Canvas · "
                      : ""}
                  {recording.signals?.engine ? `${recording.signals.engine} · ` : ""}
                  {recording.detail.previous ? "Continued · " : ""}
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
                  a.kind === "item" && !!a.detail && ids.get(a.detail.id) === (a.theme ?? "light"),
              )}
            />
          </div>
        )
      })}
    </div>
  )
}
