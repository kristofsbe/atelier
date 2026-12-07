// Swaps the injected Tailwind stylesheet <link> in a frame document without reloading it.
import { stylesheetHref } from "../shared/contract.ts"

const PREFIX = "/d/.atelier/styles.css"

const versionOf = (href: string) => {
  const v = Number(new URL(href, "http://x").searchParams.get("v"))
  return Number.isFinite(v) ? v : -1
}

/**
 * Points every injected stylesheet link at `version` if it's older. The new link is added next
 * to the old one, which is removed once the new one has loaded, so nothing flashes unstyled.
 * Resolves when all new sheets have loaded; `true` if anything changed.
 */
export const syncStylesheet = (doc: Document, version: number): Promise<boolean> => {
  const href = stylesheetHref(version)
  const stale = [...doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].filter(
    (link) => {
      const current = link.getAttribute("href") ?? ""
      return current.startsWith(PREFIX) && versionOf(current) < version
    },
  )
  if (stale.length === 0) return Promise.resolve(false)
  return Promise.all(
    stale.map(
      (old) =>
        new Promise<void>((resolve) => {
          const next = old.cloneNode() as HTMLLinkElement
          next.setAttribute("href", href)
          const done = () => {
            old.remove()
            resolve()
          }
          next.addEventListener("load", done, { once: true })
          next.addEventListener("error", done, { once: true })
          old.after(next)
        }),
    ),
  ).then(() => true)
}
