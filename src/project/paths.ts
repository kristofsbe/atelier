// Path rules (SPEC §2): every path is relative to design/, uses "/", and a leading "design/" is stripped.
import path from "node:path"

export const DESIGN_DIR = "design"

/** Normalise a user/agent-supplied path to a clean design-relative path, or undefined if it escapes design/. */
export const normalizeDesignPath = (input: string): string | undefined => {
  let p = input.trim().replaceAll("\\", "/")
  if (p.startsWith("/")) return undefined
  p = p.replace(/^\.\//, "")
  if (p === DESIGN_DIR || p.startsWith(`${DESIGN_DIR}/`)) p = p.slice(DESIGN_DIR.length + 1)
  const normalized = path.posix.normalize(p)
  if (
    normalized === "." ||
    normalized === "" ||
    normalized.startsWith("../") ||
    normalized === ".."
  )
    return undefined
  return normalized
}

/** True if `child` (a realpath) is inside `parent` (a realpath). */
export const isInside = (parent: string, child: string): boolean => {
  const rel = path.relative(parent, child)
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)
}

/** Agent label: the file name before the first "-" or "." ("opus-v2.html" → "opus"). */
export const agentLabel = (fileName: string): string => fileName.split(/[-.]/)[0] ?? fileName

/** Atelier's own temp files (atomic writes). */
export const isTempFile = (fileName: string): boolean => fileName.startsWith(".atl-tmp-")

/** Runtime folder, ignored by the watcher and never shown. */
export const isRuntimePath = (designPath: string): boolean =>
  designPath === ".atelier" || designPath.startsWith(".atelier/")
