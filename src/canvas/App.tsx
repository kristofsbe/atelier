import { useAtomValue } from "@effect/atom-react"
import { useEffect, useRef, useState } from "react"
import type { Project, Round, Studio } from "../shared/contract.ts"
import { previews, roundTitle, targets } from "../shared/rounds.ts"
import { Brief } from "./Brief.tsx"
import { Canvas } from "./Canvas.tsx"
import * as Camera from "./camera.ts"
import { allShown } from "./liveFrame.ts"
import { MotionControls } from "./MotionControls.tsx"
import { Review, ReviewBar } from "./Review.tsx"
import { Jobs, Plan } from "./RoundPanel.tsx"
import { useRoundDrafts } from "./roundDrafts.ts"
import { hasEdition } from "./SystemZone.tsx"
import { clear } from "./selection.ts"
import { openThreadAtom, projectAtom, registry, toast, toastsAtom } from "./state.ts"
import { focusPaths } from "./studio.ts"
import "./workspace.css"

const tabs = ["Brief", "Rounds", "Review", "System"] as const
type Tab = (typeof tabs)[number]
type Panel = Tab | "plan" | "synthesize"
const Mark = () => (
  <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#5548d8" d="M1 27 13 3h7L8 27zm10 0 10-20 4 8-6 12zm11 0 5-10 5 10z" />
  </svg>
)

const Empty = ({ waiting }: { waiting: boolean }) => (
  <div className="welcome">
    <svg width="216" height="144" viewBox="0 0 216 144" aria-hidden="true">
      <g transform="rotate(-16 78 90)">
        <rect x="28" y="24" width="86" height="106" rx="6" fill="#ffc48e" />
        <circle cx="60" cy="58" r="15" fill="#e9623c" />
        <path d="M28 105 85 60l28 52v13q0 5-5 5H34q-6 0-6-6z" fill="#ff9562" />
      </g>
      <g transform="rotate(13 143 80)">
        <rect x="100" y="15" width="88" height="108" rx="6" fill="#a69afb" />
        <path d="M112 30h62v62h-62z" fill="#5a46d2" />
        <circle cx="143" cy="61" r="29" fill="#d0cafa" />
        <path d="M112 106h37" stroke="#6351dd" strokeWidth="5" />
      </g>
      <rect x="66" y="32" width="86" height="106" rx="5" fill="#fff" stroke="#d7d6de" />
      <path d="M78 43h62v46H78z" fill="#eae8ff" />
      <path d="M80 89 108 44l28 45z" fill="#5147c6" />
      <path d="M79 101h42" stroke="#282637" strokeWidth="5" />
      <path d="M79 113h60m-60 8h46" stroke="#cfcedb" strokeWidth="3" />
    </svg>
    <h1>{waiting ? "Waiting for artwork" : "Start with a direction"}</h1>
    <p>
      {waiting
        ? "Send the instruction to T3. Each save appears here for review."
        : "Add a brief and references, then queue a round to compare different takes side by side."}
    </p>
  </div>
)

const Workspace = ({ project, studio }: { project: Project; studio: Studio }) => {
  const rounds = studio.rounds
  const latest = rounds.at(-1)
  const [panel, setPanel] = useState<Panel>(
    location.hash.startsWith("#chrome-")
      ? "Brief"
      : latest?.kind === "system"
        ? "System"
        : latest
          ? "Rounds"
          : "Brief",
  )
  const [number, select] = useState<number | undefined>()
  const drafts = useRoundDrafts(project.root, studio.brief)
  const [collapsed, toggle] = useState(false)
  const [tutorial, setTutorial] = useState(true)
  const brief = drafts.brief.value ?? studio.brief
  const refs = project.references.flatMap((g) => g.items)
  const picks = studio.feedback.filter((f) => f.picked)
  const systems = rounds.filter((r) => r.kind === "system")
  const mockups = rounds.filter((r) => r.kind === "mockups")
  const list = panel === "System" ? systems : mockups
  const current = list.find((r) => r.number === number) ?? list.at(-1)
  const visible = panel === "System" || panel === "Rounds" ? current : undefined
  const paths = visible ? previews(visible) : []
  const present = targets(project).map((f) => f.path)
  const ready = paths.filter((p) => present.includes(p))
  const waiting = visible && ready.length === 0
  const empty = !refs.length && !project.boards.length && !project.systemDocs.length
  const hint =
    tutorial && (waiting || (!visible && empty && panel !== "System" && panel !== "Review"))
  const title = visible ? roundTitle(visible) : panel
  const wasEmpty = useRef(!project.boards.length)
  const keepCamera = useRef(false)
  const pendingFit = useRef(0)
  const zoom = (factor: number) => {
    pendingFit.current++
    const rect = document.querySelector(".viewport")?.getBoundingClientRect()
    if (rect) Camera.zoomAt(rect.x + rect.width / 2, rect.y + rect.height / 2, factor)
  }
  useEffect(() => {
    document.title = `${project.name} · Atelier`
    const dismiss = () => {
      // An explicit camera move takes precedence over a delayed layout fit.
      pendingFit.current++
      setTutorial(false)
    }
    const revealReference = () =>
      setPanel((current) => {
        if (current === "plan" || current === "synthesize") return current
        if (current !== "Brief") keepCamera.current = true
        return "Brief"
      })
    window.addEventListener("atelier:reference", revealReference)
    window.addEventListener("atelier:show", dismiss)
    window.addEventListener("atelier:gesture", dismiss)
    return () => {
      window.removeEventListener("atelier:reference", revealReference)
      window.removeEventListener("atelier:show", dismiss)
      window.removeEventListener("atelier:gesture", dismiss)
    }
  }, [project.name])
  useEffect(() => {
    if (wasEmpty.current && project.boards.length)
      toast("First frame ready. Press 3 for Boards, then double-click a frame to zoom in.")
    wasEmpty.current = !project.boards.length
  }, [project.boards.length])
  const visitPanel = (next: Panel, r?: Round) => {
    setPanel(next)
    select(r?.number)
    toggle(false)
    setTutorial(true)
    registry.set(openThreadAtom, null)
    clear()
  }
  const plan = (system: boolean) => {
    if (!brief.trim()) {
      visitPanel("Brief")
      toast("Write a project brief first.")
      return
    }
    visitPanel(system ? "synthesize" : "plan")
  }
  const created = () => {
    drafts.brief.clear()
    if (panel === "plan" || panel === "synthesize") drafts[panel].clear()
    visitPanel(panel === "synthesize" ? "System" : "Rounds")
  }
  const fit = () => {
    if (panel === "plan" || panel === "synthesize") return
    if (visible) {
      focusPaths(paths, true)
      return
    }
    if (panel === "Brief" && refs.length) {
      const el = document.querySelector(".references")
      if (el) Camera.fit(Camera.rectOf(el), 40, 80)
    } else if (panel === "System" && project.system.length)
      focusPaths(project.system.slice(0, 1).map((f) => f.path))
    else if (project.boards.length)
      focusPaths(project.boards.at(-1)?.frames.map((f) => f.path) ?? [], true)
  }
  // Fit on navigation or arrival of another draft, never on a text edit or a comment.
  const layout = [
    panel,
    collapsed,
    visible?.number,
    ...ready,
    panel === "Brief" ? refs.length : 0,
    visible ? 0 : project.boards.length,
  ].join("/")
  const latestFit = useRef(fit)
  latestFit.current = fit
  // biome-ignore lint/correctness/useExhaustiveDependencies: layout identifies the active comparison
  useEffect(() => {
    if (keepCamera.current) {
      keepCamera.current = false
      return
    }
    if (panel === "Review") return
    let request = ++pendingFit.current
    const align = () => {
      if (request !== pendingFit.current) return
      latestFit.current()
      // focusPaths announces its own camera move. Keep following only this fit.
      request = pendingFit.current
    }
    void allShown().then(() => {
      if (request !== pendingFit.current) return
      align()
      window.addEventListener("atelier:frame-resize", align)
    })
    return () => {
      window.removeEventListener("atelier:frame-resize", align)
      pendingFit.current++
    }
  }, [layout, panel])
  return (
    <main className={collapsed ? "workspace collapsed" : "workspace"}>
      <header className="ui">
        <div className="brand">
          <Mark />
          Atelier<span>{project.name}</span>
        </div>
        <nav>
          {tabs.map((tab) => (
            <button
              type="button"
              key={tab}
              aria-pressed={
                tab === panel ||
                (tab === "Rounds" && panel === "plan") ||
                (tab === "System" && panel === "synthesize")
              }
              onClick={() => visitPanel(tab)}
            >
              {tab}
              {tab === "Review" && picks.length ? <em>{picks.length}</em> : null}
            </button>
          ))}
        </nav>
        {collapsed ? (
          <button type="button" className="primary" onClick={() => plan(false)}>
            {rounds.length ? "Next round" : "Plan first round"} →
          </button>
        ) : null}
      </header>
      {!collapsed ? (
        <aside className="ui">
          <div className="rail" key={title}>
            {panel === "Brief" ? (
              <Brief
                brief={brief}
                edit={drafts.brief.update}
                saved={drafts.brief.clear}
                project={project}
                dirty={brief.trim() !== studio.brief}
              />
            ) : null}
            {panel === "plan" || panel === "synthesize" ? (
              <Plan
                project={project}
                draft={drafts[panel].value ?? {}}
                update={drafts[panel].update}
                studio={studio}
                brief={brief}
                system={panel === "synthesize"}
                created={created}
              />
            ) : null}
            {panel === "Review" ? <Review studio={studio} project={project} /> : null}
            {panel === "System" || panel === "Rounds" ? (
              <>
                {list.length > 1 ? (
                  <select
                    aria-label="Round history"
                    value={current?.number}
                    onChange={(e) =>
                      visitPanel(
                        panel,
                        list.find((r) => r.number === Number(e.target.value)),
                      )
                    }
                  >
                    {[...list].reverse().map((r) => (
                      <option value={r.number} key={r.number}>
                        {roundTitle(r)} · {r.focus || r.brief}
                      </option>
                    ))}
                  </select>
                ) : null}
                {current ? (
                  <Jobs project={project} round={current} />
                ) : (
                  <>
                    <h2>{panel === "System" ? "Design system" : "No rounds yet"}</h2>
                    <p>
                      {panel === "System"
                        ? "Pick a frame or mix elements from several drafts. One agent will build the tokens, rules, specimen and component library."
                        : "Start a round to give each agent a different direction and a place to write."}
                    </p>
                  </>
                )}
                {panel === "Rounds"
                  ? project.boards
                      .filter(
                        (b) =>
                          !rounds.some((r) =>
                            previews(r).some((p) => b.frames.some((f) => f.path === p)),
                          ),
                      )
                      .map((b) => (
                        <button
                          className="entry"
                          type="button"
                          key={b.name}
                          onClick={() =>
                            focusPaths(
                              b.frames.map((f) => f.path),
                              true,
                            )
                          }
                        >
                          ↗ {b.name}
                        </button>
                      ))
                  : null}
                {panel === "System" ? (
                  <>
                    {!current ? <MotionControls paths={["system/specimen.html"]} specimen /> : null}
                    <details className="starter-files" open={!hasEdition(project)}>
                      <summary>Shared starter files</summary>
                      {[
                        ...project.system.filter((f) => f.board === "system"),
                        ...(project.designMd ? [project.designMd] : []),
                      ].map((f) => (
                        <button
                          type="button"
                          key={f.path}
                          className="path"
                          onClick={() => {
                            setTutorial(false)
                            focusPaths([f.path])
                          }}
                        >
                          ↗ {f.path}
                        </button>
                      ))}
                    </details>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
          {panel === "plan" || panel === "synthesize" ? null : (
            <footer>
              {panel === "System" || panel === "Review" ? (
                <button
                  type="button"
                  className="primary full"
                  disabled={!picks.length}
                  onClick={() => plan(true)}
                >
                  {systems.length ? "Revise system" : "Create system"} · {picks.length} picked
                </button>
              ) : null}
              <button
                type="button"
                className={panel === "System" || panel === "Review" ? "soft full" : "primary full"}
                onClick={() => plan(false)}
              >
                {rounds.length ? "Next round" : "Plan first round"} →
              </button>
            </footer>
          )}
        </aside>
      ) : null}
      <Canvas project={project} />
      <div className="tools ui">
        <button type="button" aria-label="Toggle sidebar" onClick={() => toggle(!collapsed)}>
          ◫
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoom(0.8)}>
          −
        </button>
        <button type="button" onClick={fit}>
          Fit
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}>
          +
        </button>
        <button
          type="button"
          title="Fit all · F"
          onClick={() => {
            setTutorial(false)
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }))
          }}
        >
          All
        </button>
      </div>
      {hint ? <Empty waiting={!!waiting} /> : null}
      <ReviewBar studio={studio} project={project} />
      <Warnings project={project} />
    </main>
  )
}

const Warnings = ({ project }: { project: Project }) => {
  const messages = [
    project.commentsError,
    !project.studio &&
      "Check design/rounds.json and its permissions. Changes are disabled until it can be read.",
    project.styles.error,
  ].filter(Boolean)
  return messages.length ? (
    <pre className="banner" role="alert">
      {messages.join("\n")}
    </pre>
  ) : null
}

export const App = () => {
  const project = useAtomValue(projectAtom)
  const toasts = useAtomValue(toastsAtom)
  if (!project) return null
  return (
    <>
      {project.studio ? (
        <Workspace key={project.root} project={project} studio={project.studio} />
      ) : (
        <>
          <Canvas project={project} />
          <Warnings project={project} />
        </>
      )}
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            {t.text}
          </div>
        ))}
      </div>
    </>
  )
}
