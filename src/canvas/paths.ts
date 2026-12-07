import { Routes } from "../shared/contract.ts"

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/")

/** A design file, cache-busted by its version: /d/<path>?v=<version>. */
export const designUrl = (path: string, version: number) =>
  `${Routes.designPrefix}${encodePath(path)}?v=${version}`

/** A markdown file rendered by the server as a script-less page. */
export const markdownUrl = (path: string, version: number) =>
  `${Routes.markdownPrefix}${encodePath(path)}?v=${version}`

export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1)
