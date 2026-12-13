import { useRef, useState } from "react"
import type { Reference } from "../shared/contract.ts"
import { designUrl } from "../shared/paths.ts"
import { addFiles, addLink } from "./drop.ts"
import { toast } from "./state.ts"
import { focusPaths, save } from "./studio.ts"

export const Brief = ({
  brief,
  edit,
  items,
  dirty,
}: {
  brief: string
  edit: (v: string) => void
  items: readonly Reference[]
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
      <h3>References · {items.length}</h3>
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
      {items.map((item) => {
        const thumb =
          item.kind === "image" ? item.path : (item.capture?.original ?? item.capture?.png)
        return (
          <button
            type="button"
            key={item.path}
            className="reference-entry"
            onClick={() => focusPaths([item.path])}
          >
            {thumb ? <img alt="" src={designUrl(thumb, item.version)} /> : null}
            <span>
              <b>{item.host ?? item.name}</b>
              <small>{item.capture?.error ?? item.capture?.status ?? item.kind}</small>
            </span>
          </button>
        )
      })}
    </>
  )
}
