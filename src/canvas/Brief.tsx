import { useAtomValue } from "@effect/atom-react"
import { useRef, useState } from "react"
import type { Reference, ReferenceGroup } from "../shared/contract.ts"
import { designUrl, referenceGroups, referenceLabel } from "../shared/paths.ts"
import { addFiles, addLink } from "./drop.ts"
import { pageMode, pageModesAtom, toast } from "./state.ts"
import { focusPaths, save, switchPage } from "./studio.ts"

export const Brief = ({
  brief,
  edit,
  groups,
  dirty,
}: {
  brief: string
  edit: (v: string) => void
  groups: readonly ReferenceGroup[]
  dirty: boolean
}) => {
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
            <ReferenceEntry key={item.path} item={item} site={group.site} />
          ))}
        </section>
      ))}
    </>
  )
}

const ReferenceEntry = ({ item, site }: { item: Reference; site: boolean }) => {
  const mode = pageMode(item, useAtomValue(pageModesAtom))
  const light = item.capture
  const dark = light?.dark
  const capture = mode === "dark" ? dark : light
  const thumb = item.kind === "image" ? item.path : (capture?.original ?? capture?.png)
  const label = referenceLabel(item, site)
  return (
    <div className="reference-row">
      <button
        type="button"
        className="reference-entry"
        title={item.url ?? item.path}
        onClick={() => focusPaths([item.path])}
      >
        {thumb ? <img alt="" src={designUrl(thumb, item.version)} /> : null}
        <span>
          <b>{label}</b>
          {!dark ? <small>{capture?.error ?? capture?.status ?? item.kind}</small> : null}
        </span>
      </button>
      {dark && light ? (
        <fieldset className="themes" aria-label={referenceLabel(item)}>
          {(["light", "dark", "compare"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={mode === key}
              disabled={
                (key !== "dark" && light.status !== "ok") ||
                (key !== "light" && dark.status !== "ok")
              }
              onClick={() => {
                if (mode !== key) switchPage(item.path, key)
              }}
            >
              {key === "light" ? "Light" : key === "dark" ? "Dark" : "Compare"}
            </button>
          ))}
          {[light, dark].map((variant, i) =>
            variant.status === "ok" ? null : (
              <small key={i === 0 ? "light" : "dark"} title={variant.error}>
                {i === 0 ? "Light" : "Dark"}{" "}
                {variant.status === "failed" ? "capture failed" : "capturing…"}
              </small>
            ),
          )}
        </fieldset>
      ) : null}
    </div>
  )
}
