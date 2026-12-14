// Security defaults (SPEC §8): 127.0.0.1 only, Host check, Origin check on state-changing routes,
// bearer token for the tool API, script-blocking CSP on design content.
import { timingSafeEqual } from "node:crypto"

export const CSP = "script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
export const designHeaders = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
} as const

export const allowedHosts = (port: number) => new Set([`127.0.0.1:${port}`, `localhost:${port}`])

export const hostAllowed = (host: string | undefined, port: number) =>
  host !== undefined && allowedHosts(port).has(host.toLowerCase())

/** State-changing routes need Origin to equal the server's own origin. */
export const originAllowed = (origin: string | undefined, port: number) =>
  origin !== undefined &&
  (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`)

export const bearerAllowed = (authorization: string | undefined, token: string) => {
  const m = authorization?.match(/^Bearer\s+(\S+)$/i)
  if (!m?.[1]) return false
  const a = Buffer.from(m[1])
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}
