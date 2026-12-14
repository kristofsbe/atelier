import { type ClientRequest, createServer, request, type Server } from "node:http"
import { collectorOrigin } from "./extension.ts"

// One running Atelier process owns this loopback rendezvous. Other instances
// hold a registration connection open. No files, port scanning or OS queries.
// The registry carries only public, per-run identifiers and listening ports.
const host = "127.0.0.1"
const port = 4718
const authority = `${host}:${port}`
export function advertise(projectPort: number, id: string) {
  const members = new Map<number, string>([[projectPort, id]])
  let stopped = false,
    server: Server | undefined,
    client: ClientRequest | undefined,
    retry: NodeJS.Timeout | undefined
  function join() {
    if (stopped) return
    const req = request({
      host,
      port,
      agent: false,
      path: "/_atelier/member",
      headers: { "x-atelier-port": String(projectPort), "x-atelier-instance": id },
    })
    client = req
    req.on("response", (res) => {
      if (res.statusCode !== 200 || res.headers["x-atelier-directory"] !== "1") req.destroy()
      else res.resume()
    })
    req.on("error", () => {})
    req.on("close", () => {
      if (!stopped) retry = setTimeout(elect, 500)
    })
    req.end()
  }
  function elect() {
    if (stopped) return
    server = createServer((req, res) => {
      const h = req.headers
      if (h.host !== authority) return res.writeHead(403).end()
      if (
        req.method === "POST" &&
        req.url === "/_atelier/projects" &&
        h.origin === collectorOrigin
      ) {
        res.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "x-atelier-directory": "1",
        })
        return res.end(JSON.stringify([...members].map(([port, id]) => ({ port, id }))))
      }
      const n = Number(h["x-atelier-port"]),
        run = h["x-atelier-instance"]
      if (
        req.method !== "GET" ||
        req.url !== "/_atelier/member" ||
        h.origin ||
        h["sec-fetch-site"] ||
        !Number.isInteger(n) ||
        n < 4719 ||
        n >= 4919 ||
        n === projectPort ||
        typeof run !== "string" ||
        !/^[a-f0-9]{32}$/.test(run)
      )
        return res.writeHead(403).end()
      members.set(n, run)
      res.on("close", () => {
        if (members.get(n) === run) members.delete(n)
      })
      res.writeHead(200, { "x-atelier-directory": "1" })
      res.flushHeaders()
    })
    server.once("error", join)
    server.listen(port, host)
  }
  elect()
  return () => {
    stopped = true
    clearTimeout(retry)
    client?.destroy()
    server?.close()
    server?.closeAllConnections()
  }
}
