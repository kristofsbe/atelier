import { useState } from "react"
import type { Project, Round, Studio } from "../shared/contract.ts"
import { anchorTheme, directions, previews, roundTitle, targets } from "../shared/rounds.ts"
import { toast } from "./state.ts"
import { dispatch, focusPaths, save, visit } from "./studio.ts"

export const Plan = ({
  system,
  brief,
  created,
  studio,
}: {
  system: boolean
  brief: string
  created: () => void
  studio: Studio
}) => {
  const [count, setCount] = useState(2)
  const [ideas, setIdeas] = useState(directions)
  const [focus, setFocus] = useState("")
  const [busy, setBusy] = useState(false)
  const picks = studio.feedback.filter((f) => f.picked)
  const create = async () => {
    setBusy(true)
    const ok = await save({
      action: "round",
      kind: system ? "system" : "mockups",
      brief,
      focus,
      directions: ideas.slice(0, count),
    })
    setBusy(false)
    if (ok) created()
  }
  return (
    <>
      <h2>{system ? "Design system" : `Round ${studio.rounds.length + 1}`}</h2>
      <p className="brief-copy">{brief}</p>
      <label>
        What should change?
        <textarea
          rows={3}
          value={focus}
          onChange={(e) => setFocus(e.target.value)}
          placeholder={
            system ? "Priorities for this edition…" : "Optional constraints or ideas to explore…"
          }
        />
      </label>
      {system ? (
        <p>
          One agent will turn {picks.length} picks into tokens, type, spacing, reusable components,
          states, usage and sources, with a working specimen. Each edition has its own files.
        </p>
      ) : (
        <>
          <h3>Agents</h3>
          <div className="numbers">
            {[1, 2, 3, 4].map((n) => (
              <button type="button" key={n} aria-pressed={count === n} onClick={() => setCount(n)}>
                {n}
              </button>
            ))}
          </div>
          {ideas.slice(0, count).map((idea, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed slots A through D
            <label key={i}>
              Direction {String.fromCharCode(65 + i)}
              <textarea
                rows={3}
                value={idea}
                onChange={(e) => setIdeas(ideas.map((v, k) => (k === i ? e.target.value : v)))}
              />
            </label>
          ))}
        </>
      )}
      <p>
        Every agent gets the brief, references, earlier work and feedback, including resolved notes.
      </p>
      <div className="queue-button">
        <button
          className="primary full"
          type="button"
          disabled={busy}
          onClick={() => void create()}
        >
          {system ? "Queue system" : "Queue round"}
        </button>
        <p>Next, copy a ready-to-send instruction for T3.</p>
      </div>
    </>
  )
}

export const Jobs = ({ project, round }: { project: Project; round: Round }) => {
  const [fallback, setFallback] = useState("")
  const copy = async (id?: string) => {
    const text = dispatch(project.root, round, id)
    try {
      await navigator.clipboard.writeText(text)
      toast("Copied. Paste into T3 in this project.")
    } catch {
      setFallback(text)
    }
  }
  const available = round.jobs.filter((j) => !j.agent).length
  const files = targets(project).map((f) => f.path)
  return (
    <>
      <div className="line spread">
        <h2>{roundTitle(round)}</h2>
        <button
          type="button"
          className="soft"
          onClick={() => focusPaths(previews(round), true) || toast("Waiting for files.")}
        >
          Compare
        </button>
      </div>
      <p className="brief-copy">{round.focus || round.brief}</p>
      <details>
        <summary>Brief &amp; sources</summary>
        <p>{round.brief}</p>
        {round.references.map((p) => (
          <button className="path" type="button" key={p} onClick={() => focusPaths([p])}>
            {p}
          </button>
        ))}
        {round.feedback.map((f) => (
          <button
            className="path"
            type="button"
            key={JSON.stringify(f.anchor)}
            onClick={() => visit(f.anchor)}
          >
            {f.picked ? "★ " : ""}
            {f.verdict} {f.anchor.path}{" "}
            {f.anchor.kind === "element" ? f.anchor.selector : anchorTheme(f.anchor, project)}
          </button>
        ))}
      </details>
      {available ? (
        <div className="handoff">
          <b>Send to T3 Code</b>
          <p>
            Paste into a thread in this project with Atelier MCP enabled. Only queued jobs are
            included.
          </p>
          <button className="primary full" type="button" onClick={() => void copy()}>
            {available > 1 ? "Copy coordinator instruction" : "Copy agent instruction"}
          </button>
          <details className="setup">
            <summary>Connect Atelier MCP</summary>
            <p>
              In T3 Settings → Tools, add a stdio server named <code>atelier</code>. Use the
              absolute path to Atelier’s built <code>dist/cli.js</code> as the command and{" "}
              <code>mcp</code> as the only argument. Keep this project’s server running.
            </p>
            <p>
              To choose providers yourself, paste each job into a separate thread in this checkout.
            </p>
          </details>
          {fallback ? (
            <textarea
              aria-label="Instruction"
              value={fallback}
              readOnly
              onFocus={(e) => e.target.select()}
            />
          ) : null}
        </div>
      ) : null}
      <h3>Assignments · {round.jobs.length}</h3>
      {round.jobs.map((j) => (
        <div className="job" key={j.id}>
          <div className="line spread">
            <b>
              {j.id} {j.agent ? `· ${j.agent}` : ""}
            </b>
            <span className={j.finished ? "status done" : "status"}>
              {j.finished ? "Finished" : j.agent ? "Claimed" : "Queued"}
            </span>
          </div>
          <p>{j.direction}</p>
          {j.outputs.map((p) =>
            p.endsWith(".css") ? (
              <small key={p}>{p}</small>
            ) : (
              <button
                type="button"
                className="path"
                key={p}
                disabled={!files.includes(p)}
                onClick={() => focusPaths([p])}
              >
                {files.includes(p) ? "↗ " : ""}
                {p}
              </button>
            ),
          )}
          {!j.agent ? (
            <button type="button" className="soft" onClick={() => void copy(j.id)}>
              Copy job {j.id}
            </button>
          ) : !j.finished ? (
            <button
              type="button"
              className="soft"
              onClick={() => {
                if (
                  j.agent &&
                  window.confirm(
                    "Stop the worker in T3 first. Return this job to the queue? Existing files will stay in place.",
                  )
                )
                  void save({ action: "release", job: j.id, agent: j.agent })
              }}
            >
              Release claim
            </button>
          ) : null}
        </div>
      ))}
    </>
  )
}
