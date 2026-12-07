// Logs every distinct save of design/boards/00-s1/*.html (S1 item 5: does the child write in steps?).
// Usage: node spikes/s1-mcp/watch-saves.ts <repo-root>
import { createHash } from "node:crypto"
import { appendFileSync, existsSync, mkdirSync, readFileSync, watch } from "node:fs"
import path from "node:path"

const root = process.argv[2] ?? process.cwd()
const dir = path.join(root, "design", "boards", "00-s1")
mkdirSync(dir, { recursive: true })
const out = path.join(import.meta.dirname, "out", "saves.ndjson")
mkdirSync(path.dirname(out), { recursive: true })
const last = new Map<string, string>()
watch(dir, (_e, name) => {
  if (!name?.endsWith(".html")) return
  const file = path.join(dir, name)
  if (!existsSync(file)) return
  const html = readFileSync(file, "utf8")
  const hash = createHash("sha1").update(html).digest("hex").slice(0, 10)
  if (last.get(name) === hash) return
  last.set(name, hash)
  const entry = { at: new Date().toISOString(), file: name, bytes: html.length, sections: (html.match(/<section\b/g) ?? []).length, filled: (html.match(/<section\b[^>]*>\s*<[^/]/g) ?? []).length, hash }
  appendFileSync(out, `${JSON.stringify(entry)}\n`)
  console.log(JSON.stringify(entry))
})
console.log(`watching ${dir}`)
