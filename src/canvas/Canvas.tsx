import { useAtomValue } from "@effect/atom-react"
import { useEffect, useLayoutEffect, useRef } from "react"
import type { Project } from "../shared/contract.ts"
import { previews } from "../shared/rounds.ts"
import { Boards } from "./Boards.tsx"
import * as Camera from "./camera.ts"
import * as Input from "./input.ts"
import { allShown, setStylesVersion } from "./liveFrame.ts"
import { log } from "./log.ts"
import { References } from "./References.tsx"
import { hasEdition, SystemZone } from "./SystemZone.tsx"
import * as Selection from "./selection.ts"
import {
  addedLinkAtom,
  composingAtom,
  openThreadAtom,
  projectEventAt,
  registry,
  selectionAtom,
  showResolvedAtom,
} from "./state.ts"
import { focusReference } from "./studio.ts"

/** Screen space above a zone for its title, board names and frame labels. */
const ZONE_LABELS = 80

const actions = {
  escape: () => {
    if (registry.get(openThreadAtom) !== null) registry.set(openThreadAtom, null)
    else Selection.clear()
  },
  comment: () => {
    if (registry.get(selectionAtom) === null) return
    registry.set(openThreadAtom, null)
    registry.set(composingAtom, true)
  },
  toggleResolved: () => {
    const show = !registry.get(showResolvedAtom)
    registry.set(showResolvedAtom, show)
    log("comments.showResolved", { show })
  },
  clickBlank: () => {
    registry.set(openThreadAtom, null)
    Selection.clear()
  },
}

const imagesLoaded = (root: HTMLElement) =>
  Promise.all([...root.querySelectorAll("img")].map((img) => img.decode().catch(() => {})))

/** The infinite canvas: References | Design system | Boards, left to right. */
export const Canvas = ({ project }: { project: Project }) => {
  const viewport = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const zones = useRef<Array<HTMLElement | null>>([null, null, null])
  const fitAllRef = useRef(() => {})
  const { root } = project
  const added = useAtomValue(addedLinkAtom)
  useEffect(() => {
    if (!added || !project.references.some((g) => g.items.some((r) => r.path === added))) return
    const frame = requestAnimationFrame(() => {
      registry.set(addedLinkAtom, null)
      window.dispatchEvent(new Event("atelier:reference"))
      focusReference(added)
    })
    return () => cancelAnimationFrame(frame)
  }, [added, project.references])

  useLayoutEffect(() => {
    const vp = viewport.current
    const w = world.current
    if (!vp || !w) return
    Camera.attach(vp, w, `atelier.camera:${root}`)
    const rectOf = (el: HTMLElement | null) => (el ? [Camera.rectOf(el)] : [])
    const fitAll = () => {
      const all = Camera.union(zones.current.flatMap(rectOf))
      if (all) Camera.fit(all, 60, ZONE_LABELS)
    }
    const uninstall = Input.install(vp, {
      ...actions,
      fitAll,
      zone: (n) => {
        const zone = Camera.union(rectOf(zones.current[n - 1] ?? null))
        if (zone) Camera.fit(zone, 60, ZONE_LABELS)
      },
    })
    fitAllRef.current = fitAll
    return uninstall
  }, [root])

  // First visit: fit everything once, after every frame and image has loaded. A passive effect,
  // so the frames (started in their own effects, which run first) are counted.
  useEffect(() => {
    let cancelled = false
    allShown()
      .then(() => (world.current ? imagesLoaded(world.current) : undefined))
      .then(() => {
        if (!cancelled && !Camera.hasSaved()) fitAllRef.current()
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const version = project.styles.version
    const since = projectEventAt()
    void setStylesVersion(version).then((frames) => {
      if (frames > 0) log("styles.swap", { version, frames, ms: Date.now() - since })
    })
  }, [project.styles.version])

  const zone = (n: 0 | 1 | 2) => (el: HTMLElement | null) => {
    zones.current[n] = el
  }

  return (
    <div ref={viewport} className="viewport" tabIndex={-1}>
      <div ref={world} className="world">
        <section ref={zone(0)} className="zone references">
          <h2 className="zone-title tag">References</h2>
          <References groups={project.references} />
        </section>
        <section ref={zone(1)} className="zone system">
          <h2 className="zone-title tag">Design system</h2>
          <div className="rows">
            {project.studio?.rounds
              .filter((r) => r.kind === "system")
              .map((r) => {
                const paths = previews(r)
                const pages = project.system.filter((f) => paths.includes(f.path))
                const doc = project.systemDocs.find((d) => paths.includes(d.path))
                return pages.length || doc ? (
                  <div className="board edition" key={r.number}>
                    <div className="board-name tag">System · Round {r.number}</div>
                    <SystemZone system={pages} designMd={doc ?? null} />
                  </div>
                ) : null
              })}
            <SystemZone
              starter={hasEdition(project)}
              system={project.system.filter((f) => f.board === "system")}
              designMd={project.designMd}
            />
          </div>
        </section>
        <section ref={zone(2)} className="zone boards">
          <h2 className="zone-title tag">Boards</h2>
          <Boards boards={project.boards} studio={project.studio} />
        </section>
      </div>
    </div>
  )
}
