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

// Keep ordinary page queries for exact reference matching. Reject common
// credential-bearing links rather than forwarding them to a project.
export const sensitiveLink = (url: URL) =>
  !!url.username ||
  !!url.password ||
  /(?:^|[?&#;])(?:access_token|id_token|token|password|secret|api[_-]?key|session|code|authorization|signature|x-amz-signature)=/i.test(
    (url.search + url.hash).replace(/%[a-f0-9]{2}/gi, (v) =>
      String.fromCharCode(Number.parseInt(v.slice(1), 16)),
    ),
  )
