import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"
import type { CDPSession, Page } from "playwright-core"

const privateHosts = new BlockList()
for (const [ip, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  privateHosts.addSubnet(ip, prefix)
const globalV6 = new BlockList()
globalV6.addSubnet("2000::", 3, "ipv6")
const publicIP = (ip: string) =>
  isIP(ip) === 6 ? globalV6.check(ip, "ipv6") : !privateHosts.check(ip)

export const publicSite = (url: URL) => {
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "")
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    (isIP(host)
      ? publicIP(host)
      : host.includes(".") && !/\.(localhost|local|internal|lan|home|arpa)$/i.test(host))
  )
}

// Show route names without forwarding searches, fragments, credentials or opaque IDs.
export const pagePath = (url: string) =>
  new URL(url).pathname
    .split("/")
    .slice(0, 12)
    .map((part) =>
      /^[a-zA-Z][a-zA-Z._-]{0,31}$/.test(part) &&
      !/token|secret|password|bearer|api_?key/i.test(part)
        ? part
        : part
          ? "…"
          : "",
    )
    .join("/")

const requestUrl = (value: string) => value.split("#")[0]

const responseFailure = (status: number) => {
  if (!status) return "Chrome could not load the site. Check the address and connection."
  if (status >= 400)
    return `The site returned HTTP ${status}. Check the address or try again later.`
  if (status >= 300) return "This address redirects. Save the final HTTPS page directly."
  return "Choose an HTML page to inspect. Use Capture for a direct image."
}

export async function protectNavigation(page: Page, cdp: CDPSession, saved: URL) {
  const context = page.context()
  const main = (await cdp.send("Page.getFrameTree")).frameTree.frame.id
  let approved = requestUrl(saved.href)
  let commit: (() => void) | undefined
  let restart: { id: string; url: string } | undefined
  let failure: string | undefined
  const finish = () => {
    restart = undefined
    commit?.()
    commit = undefined
  }
  // With Critical-CH, Chrome can present multiple Fetch responses for one GET.
  // Network emits only the final response. During recording this listener runs
  // before source collection assigns the response to its document.
  cdp.on("Network.responseReceived", (e) => {
    if (e.frameId === main && e.requestId === restart?.id) finish()
  })
  cdp.on("Network.loadingFailed", (e) => {
    if (e.requestId === restart?.id) restart = undefined
  })
  // Browse doesn't enable Network.
  cdp.on("Page.frameNavigated", ({ frame }) => {
    if (frame.id === main && restart) finish()
  })
  context.on("page", (other) => {
    if (other !== page) void other.close().catch(() => {})
  })
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}))
  await context.routeWebSocket("**/*", (socket) => socket.close())
  const hosts = new Map<string, Promise<boolean>>()
  await context.route("**/*", async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (!publicSite(u) || !["GET", "HEAD"].includes(req.method())) return route.abort()
    if (req.isNavigationRequest()) {
      try {
        if (req.frame() !== page.mainFrame() || u.href !== approved) return route.abort()
      } catch {
        // A popup can request its first document before it has a frame.
        return route.abort()
      }
    }
    if (!isIP(u.hostname.replace(/^\[|\]$/g, ""))) {
      let safe = hosts.get(u.hostname)
      if (!safe) {
        if (hosts.size >= 256) return route.abort()
        safe = lookup(u.hostname, { all: true })
          .then((list) => list.length > 0 && list.every((a) => publicIP(a.address)))
          .catch(() => false)
        hosts.set(u.hostname, safe)
      }
      if (!(await safe)) {
        if (req.isNavigationRequest())
          failure =
            "Cannot resolve a public address for this site. Check the domain and connection."
        return route.abort()
      }
    }
    return route.fallback()
  })
  // Pause before a document can replace the old execution context. Also check
  // responses fulfilled directly by a page route (those bypass context routes).
  await cdp.send("Fetch.enable", {
    patterns: [{ resourceType: "Document", requestStage: "Response" }],
  })
  cdp.on("Fetch.requestPaused", (evt) => {
    const check = async () => {
      const status = evt.responseStatusCode ?? 0
      const { requestId } = evt
      const headers = evt.responseHeaders ?? []
      const type = headers.find((h) => h.name.toLowerCase() === "content-type")?.value
      const retry = restart && restart.id === evt.networkId && restart.url === evt.request.url
      const permitted =
        evt.frameId === main &&
        evt.request.method === "GET" &&
        (approved === evt.request.url || retry)
      const download = headers.some(
        (h) => h.name.toLowerCase() === "content-disposition" && /attachment/i.test(h.value),
      )
      if (evt.frameId === main) {
        approved = undefined
        restart = undefined
      }
      if (
        !permitted ||
        status < 200 ||
        status >= 300 ||
        status === 204 ||
        download ||
        (type && !/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(type))
      ) {
        if (permitted) failure = responseFailure(status)
        // A no-content response leaves the current document and recorder intact.
        await cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 204, body: "" })
        return
      }
      if (evt.networkId && headers.some((h) => h.name.toLowerCase() === "critical-ch")) {
        restart = { id: evt.networkId, url: evt.request.url }
      } else finish()
      await cdp.send("Fetch.continueRequest", { requestId })
    }
    void check().catch(() =>
      cdp
        .send("Fetch.failRequest", { requestId: evt.requestId, errorReason: "BlockedByClient" })
        .catch(() => {}),
    )
  })
  const allow = (value: string, onCommit?: () => void) => {
    const target = new URL(value)
    if (!publicSite(target) || target.origin !== saved.origin)
      throw Error("Choose a link on this website.")
    restart = undefined
    failure = undefined
    approved = requestUrl(target.href)
    commit = onCommit
  }
  return { allow, failure: () => failure }
}
