// S2 spike: throwaway canvas server. node spikes/s2-canvas/server.ts [--port 4799] [--no-churn]
// Serves the canvas page, script-less design files under /d/* with the SPEC §2 CSP, SSE change events,
// and a drop endpoint that only logs. Throwaway code: the real server is built in M1 with effect/http.
import { copyFileSync, createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs"
import http from "node:http"
import path from "node:path"
import { frames, growFrame } from "./frames.ts"

const args = process.argv.slice(2)
const port = Number(args[args.indexOf("--port") + 1]) || 4799
const churn = !args.includes("--no-churn")
const here = import.meta.dirname
const design = path.join(here, "out", "design")

// Generate the fixture design/ folder.
rmSync(design, { recursive: true, force: true })
mkdirSync(path.join(design, "boards", "01-home"), { recursive: true })
mkdirSync(path.join(design, "references", "moodboard"), { recursive: true })
for (const [file, html] of Object.entries(frames)) writeFileSync(path.join(design, "boards", "01-home", file), html)
copyFileSync(path.join(here, "..", "s1-mcp", "canary.png"), path.join(design, "references", "moodboard", "canary.png"))

const atomicWrite = (file: string, content: string) => {
  const tmp = path.join(path.dirname(file), `.atl-tmp-${process.pid}-${Date.now()}`)
  writeFileSync(tmp, content)
  renameSync(tmp, file)
}

// SSE clients + a debounced recursive watcher (ignores temp files).
const clients = new Set<http.ServerResponse>()
const pendingChanges = new Set<string>()
let timer: NodeJS.Timeout | undefined
watch(design, { recursive: true }, (_event, name) => {
  if (!name || path.basename(name).startsWith(".atl-tmp-")) return
  pendingChanges.add(name.split(path.sep).join("/"))
  clearTimeout(timer)
  timer = setTimeout(() => {
    for (const p of pendingChanges) {
      if (!existsSync(path.join(design, p))) continue
      for (const c of clients) c.write(`event: change\ndata: ${JSON.stringify({ path: p, at: Date.now() })}\n\n`)
    }
    pendingChanges.clear()
  }, 100)
})

if (churn) {
  let n = 1
  setInterval(() => {
    n = (n % 6) + 1
    atomicWrite(path.join(design, "boards", "01-home", "sol.html"), growFrame(n))
  }, 4000)
}

const CSP = "script-src 'none'; object-src 'none'; base-uri 'none'"
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
}
const sendFile = (res: http.ServerResponse, file: string, headers: Record<string, string> = {}) => {
  res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store", ...headers })
  createReadStream(file).pipe(res)
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`)
  if (url.pathname === "/") return sendFile(res, path.join(here, "index.html"))
  if (url.pathname === "/canvas.js") return sendFile(res, path.join(here, "canvas.js"))
  if (url.pathname === "/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" })
    res.write(": hi\n\n")
    clients.add(res)
    req.on("close", () => clients.delete(res))
    return
  }
  if (url.pathname === "/drop" && req.method === "POST") {
    let size = 0
    req.on("data", (d: Buffer) => (size += d.length))
    req.on("end", () => {
      const name = decodeURIComponent(String(req.headers["x-name"] ?? "?"))
      console.log(`[drop] ${req.headers["x-kind"]} ${name} ${size} bytes (on ${req.headers["x-target"]})`)
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, name, size }))
    })
    return
  }
  if (url.pathname.startsWith("/d/")) {
    const file = path.resolve(design, decodeURIComponent(url.pathname.slice(3)))
    const headers = { "content-security-policy": CSP, "x-content-type-options": "nosniff" }
    if (!file.startsWith(design + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, headers).end("not found")
      return
    }
    return sendFile(res, file, headers)
  }
  res.writeHead(404).end("not found")
})
server.listen(port, "127.0.0.1", () => console.log(`S2 canvas: http://127.0.0.1:${port}/  (30 frames: /?n=30)`))
