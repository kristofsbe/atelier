import { useRef, useState } from "react"
import type { Reference, ReferenceGroup } from "../shared/contract.ts"
import { designUrl, referenceGroups, referenceLabel } from "../shared/paths.ts"
import { addFiles, addLink } from "./drop.ts"
import { toast } from "./state.ts"
import { focusPaths, save } from "./studio.ts"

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
  const thumb = item.kind === "image" ? item.path : (item.capture?.original ?? item.capture?.png)
  return (
    <button
      type="button"
      className="reference-entry"
      title={item.url ?? item.path}
      onClick={() => focusPaths([item.path])}
    >
      {thumb ? <img alt="" src={designUrl(thumb, item.version)} /> : null}
      <span>
        <b>{referenceLabel(item, site)}</b>
        <small>{item.capture?.error ?? item.capture?.status ?? item.kind}</small>
      </span>
    </button>
  )
}
