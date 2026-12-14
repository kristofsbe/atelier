import { type Reference, type ReferenceGroup, Routes } from "./contract.ts"

/** Local parsing only. DNS and numeric address checks stay on the server. */
export const websiteAddress = (raw: string) => {
  const text = raw.trim()
  const explicit = /^https:\/\//i.test(text)
  const address = explicit ? text.slice(8) : text
  if (!address || /^[/?#]/.test(address) || /[\s\\]/.test(address) || /^[^/?#]*@/.test(address))
    return
  const url = URL.parse(`https://${address}`)
  if (!url || url.username || url.password) return
  const host = url.hostname.replace(/\.$/, "")
  if (host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host)) return explicit ? url : undefined
  if (
    host.length > 253 ||
    !host.includes(".") ||
    /\.(localhost|local|internal|lan|home|arpa)$/.test(host) ||
    !host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return
  return url
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/")

/** A design file, cache-busted by its version: /d/<path>?v=<version>. */
export const designUrl = (path: string, version: number) =>
  `${Routes.designPrefix}${encodePath(path)}?v=${version}`

/** A markdown file rendered by the server as a script-less page. */
export const markdownUrl = (path: string, version: number) =>
  `${Routes.markdownPrefix}${encodePath(path)}?v=${version}`

export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1)

export const siteName = (host: string) => host.replace(/^www\./i, "")

/** Present loose pages by site without changing file paths, round order or the project model. */
export const referenceGroups = (groups: readonly ReferenceGroup[]) => {
  const folders = new Map<string, Reference[]>()
  const sites = new Map<string, Reference[]>()
  const loose: Reference[] = []
  for (const group of groups) {
    for (const item of group.items) {
      // An actual folder can itself be named Loose or match a hostname.
      if (item.path.split("/").length > 2) {
        const items = folders.get(group.name) ?? []
        items.push(item)
        folders.set(group.name, items)
      } else if (item.url && !item.capture?.original) {
        const host = siteName(new URL(item.url).hostname)
        const items = sites.get(host) ?? []
        items.push(item)
        sites.set(host, items)
      } else loose.push(item)
    }
  }
  return [
    ...Array.from(folders, ([name, items]) => ({
      key: `folder/${name}`,
      name,
      items,
      site: false,
    })),
    ...Array.from(sites, ([name, items]) => ({
      key: `site/${name}`,
      name,
      site: true,
      items: items.sort((a, b) => (a.url ?? "").localeCompare(b.url ?? "")),
    })),
    ...(loose.length ? [{ key: "loose", name: "Loose", items: loose, site: false }] : []),
  ]
}

export const referenceLabel = (item: Reference, underHost = false) => {
  if (!item.url) return item.name
  const { host, pathname, search, hash } = new URL(item.url)
  const page = pathname === "/" ? "Home" : pathname
  return `${underHost ? "" : `${host} · `}${page}${search}${hash}`
}
