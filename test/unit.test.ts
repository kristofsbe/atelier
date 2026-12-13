import { describe, expect, it } from "@effect/vitest"
import {
  byFrameName,
  parseLinkFile,
  parseProjectName,
  parseSize,
  parseTitle,
  referenceKind,
} from "../src/project/model.ts"
import { agentLabel, isInside, normalizeDesignPath } from "../src/project/paths.ts"
import { injectStylesheet } from "../src/server/inject.ts"
import { renderMarkdownPage } from "../src/server/markdown.ts"
import { bearerAllowed, hostAllowed, originAllowed } from "../src/server/security.ts"
import type { Reference } from "../src/shared/contract.ts"
import { referenceGroups, referenceLabel, websiteAddress } from "../src/shared/paths.ts"

it("adds HTTPS to bare domains without treating other schemes, local names or credentials as websites", async () => {
  const { parseHttpUrl } = await import("../src/server/Http.ts")
  expect(websiteAddress(" vercel.com ")?.href).toBe("https://vercel.com/")
  expect(websiteAddress("WWW.example.org:8443/path?q=one%20two#item")?.href).toBe(
    "https://www.example.org:8443/path?q=one%20two#item",
  )
  expect(websiteAddress("https://EXAMPLE.org/?email=a@b.test")?.href).toBe(
    "https://example.org/?email=a@b.test",
  )
  expect(parseHttpUrl("bücher.test/post")?.href).toBe("https://xn--bcher-kva.test/post")
  for (const raw of [
    "http://example.org",
    "file:///example.com",
    "javascript:alert(1)",
    "//example.org",
    "example.org bad",
    "user@example.org",
    "https://a:b@example.org",
    "example.org@other.test",
    "127.1",
    "0x7f000001",
    "localhost:3000",
    "intranet",
    "a.internal.",
    "bad..test",
    "-bad.test",
  ])
    expect(websiteAddress(raw), raw).toBeUndefined()
  for (const raw of [
    "https://127.1",
    "https://[::1]/",
    "https://192.168.10.3",
    "https://app.localhost/",
  ])
    expect(parseHttpUrl(raw), raw).toBeUndefined()
})

it("groups only loose website pages by hostname and keeps folder and media paths", () => {
  const link = (name: string, page: string): Reference => ({
    path: `references/${name}`,
    name,
    kind: "link",
    url: `https://example.org${page}`,
    changedAt: 1,
    version: 1,
  })
  const home = link("start.webloc", "/")
  const about = link("info.url", "/about")
  const article = link("article.url", "/writing/taking-away")
  const filed = link("example.org/other.url", "/other")
  const gif = {
    ...link("animation.url", "/media"),
    capture: { status: "ok", original: ".atelier/captures/animation.url.source.gif" },
  } as const
  const note: Reference = {
    kind: "note",
    path: "references/a.md",
    name: "a.md",
    version: 1,
    changedAt: 1,
  }
  const groups = referenceGroups([
    { name: "example.org", items: [filed] },
    { name: "Loose", items: [about, article, gif, home, note] },
  ])
  expect(groups.map((g) => [g.name, g.items])).toEqual([
    ["example.org", [filed]],
    ["example.org", [home, about, article]],
    ["Loose", [gif, note]],
  ])
  expect(new Set(groups.map((g) => g.key)).size).toBe(3)
  expect(groups[1]?.items.map((r) => referenceLabel(r, true))).toEqual([
    "Home",
    "/about",
    "/writing/taking-away",
  ])
  expect(referenceLabel(filed)).toBe("example.org · /other")
})

describe("paths", () => {
  it("normalises design-relative paths and strips a leading design/", () => {
    expect(normalizeDesignPath("design/boards/01-home/opus.html")).toBe("boards/01-home/opus.html")
    expect(normalizeDesignPath("./boards/x.html")).toBe("boards/x.html")
    expect(normalizeDesignPath("boards//a/../b.html")).toBe("boards/b.html")
  })
  it("rejects paths that escape design/", () => {
    for (const p of ["../x", "/etc/passwd", "design/../../x", "..", "", "design"])
      expect(normalizeDesignPath(p)).toBeUndefined()
  })
  it("checks containment", () => {
    expect(isInside("/a/design", "/a/design/x.html")).toBe(true)
    expect(isInside("/a/design", "/a/design")).toBe(false)
    expect(isInside("/a/design", "/a/designer/x")).toBe(false)
  })
  it("takes the agent label before the first - or .", () => {
    expect(agentLabel("opus.html")).toBe("opus")
    expect(agentLabel("opus-v2.html")).toBe("opus")
  })
})

describe("frame facts", () => {
  it("reads atelier:size in any attribute order, with a default", () => {
    expect(parseSize('<meta content="402x874" name="atelier:size">')).toEqual({
      width: 402,
      height: 874,
    })
    expect(parseSize("<meta name='atelier:size' content='1440x900'>")).toEqual({
      width: 1440,
      height: 900,
    })
    expect(parseSize("<title>x</title>")).toEqual({ width: 1440, height: 900 })
  })
  it("reads the title with a file-name fallback", () => {
    expect(parseTitle("<title> Home &amp; more </title>", "opus.html")).toBe("Home & more")
    expect(parseTitle("<p>no title</p>", "opus.html")).toBe("opus.html")
  })
  it("classifies references and reads link files", () => {
    expect(referenceKind("a.PNG")).toBe("image")
    expect(referenceKind("a.mov")).toBe("file")
    expect(referenceKind("a.html")).toBe("file")
    expect(parseLinkFile("https://example.com/x\n")).toBe("https://example.com/x")
    expect(parseLinkFile("[InternetShortcut]\nURL=https://example.com/")).toBe(
      "https://example.com/",
    )
    expect(
      parseLinkFile(
        "<plist><dict><key>URL</key><string>https://a.b/c?d=1&amp;e=2</string></dict></plist>",
      ),
    ).toBe("https://a.b/c?d=1&e=2")
    expect(parseLinkFile("javascript:alert(1)")).toBeUndefined()
  })
})

describe("board order and project name", () => {
  it("lists a frame before its variants (opus.html, opus-mobile.html, opus-v2.html)", () => {
    const files = ["boards/b/opus-v2.html", "boards/b/sol.html", "boards/b/opus.html"]
    files.push("boards/b/opus-mobile.html", "boards/b/opus-v10.html", "boards/b/gemini.html")
    expect([...files].sort(byFrameName)).toEqual([
      "boards/b/gemini.html",
      "boards/b/opus.html",
      "boards/b/opus-mobile.html",
      "boards/b/opus-v2.html",
      "boards/b/opus-v10.html",
      "boards/b/sol.html",
    ])
  })
  it("reads the project name from atelier.json, falling back to the folder", () => {
    expect(parseProjectName('{ "name": " kristofs.be " }', "folder")).toBe("kristofs.be")
    expect(parseProjectName('{ "name": "" }', "folder")).toBe("folder")
    expect(parseProjectName("{ broken", "folder")).toBe("folder")
    expect(parseProjectName(undefined, "folder")).toBe("folder")
  })
})

describe("stylesheet injection", () => {
  const link = '<link rel="stylesheet" href="/d/.atelier/styles.css?v=3">'
  it("goes at the start of <head>, not into <header>", () => {
    expect(
      injectStylesheet(
        "<!doctype html><html><head><title>x</title></head><body><header></header></body></html>",
        3,
      ),
    ).toBe(
      `<!doctype html><html><head>${link}<title>x</title></head><body><header></header></body></html>`,
    )
  })
  it("creates a <head> when there is none", () => {
    expect(injectStylesheet("<!doctype html><html><body></body></html>", 3)).toBe(
      `<!doctype html><html><head>${link}</head><body></body></html>`,
    )
    expect(injectStylesheet("<!DOCTYPE html><p>x</p>", 3)).toBe(
      `<!DOCTYPE html><head>${link}</head><p>x</p>`,
    )
    expect(injectStylesheet("<header>x</header>", 3)).toBe(`<head>${link}</head><header>x</header>`)
  })
})

describe("markdown", () => {
  it("renders with raw HTML disabled", () => {
    const page = renderMarkdownPage(
      "# Hi\n\n<script>alert(1)</script><img src=x onerror=alert(1)>",
      "x.md",
    )
    expect(page).toContain("<h1>Hi</h1>")
    expect(page).not.toContain("<script>alert")
    expect(page).not.toContain("<img src=x")
  })
})

describe("security checks", () => {
  it("allows only 127.0.0.1 / localhost with the right port as Host", () => {
    expect(hostAllowed("127.0.0.1:4719", 4719)).toBe(true)
    expect(hostAllowed("localhost:4719", 4719)).toBe(true)
    expect(hostAllowed("evil.com", 4719)).toBe(false)
    expect(hostAllowed("127.0.0.1:4720", 4719)).toBe(false)
    expect(hostAllowed(undefined, 4719)).toBe(false)
  })
  it("requires the server's own Origin", () => {
    expect(originAllowed("http://127.0.0.1:4719", 4719)).toBe(true)
    expect(originAllowed("http://evil.com", 4719)).toBe(false)
    expect(originAllowed(undefined, 4719)).toBe(false)
  })
  it("checks the bearer token", () => {
    expect(bearerAllowed("Bearer abc", "abc")).toBe(true)
    expect(bearerAllowed("Bearer abd", "abc")).toBe(false)
    expect(bearerAllowed(undefined, "abc")).toBe(false)
  })
})

describe("M2 helpers", () => {
  it("cleans comment anchors: path rules and the 4 KB snapshot cap", async () => {
    const { cleanAnchor, MAX_HTML } = await import("../src/server/Comments.ts")
    const big = cleanAnchor({
      kind: "element",
      path: "design/boards/a/b.html",
      selector: "x",
      dataName: null,
      box: { x: 0, y: 0, width: 1, height: 1 },
      html: "a".repeat(9000),
    })
    expect(big?.path).toBe("boards/a/b.html")
    expect(big?.kind === "element" && big.html.length).toBe(MAX_HTML)
    expect(cleanAnchor({ kind: "item", path: "../x", point: null })).toBeUndefined()
  })
  it("makes dropped names safe and links into <host>-<slug>.url", async () => {
    const { safeFileName, linkFileName, parseHttpUrl } = await import("../src/server/Http.ts")
    expect(safeFileName("../../.ssh/id_rsa")).toBe("id_rsa")
    expect(safeFileName("..")).toBe("dropped")
    expect(safeFileName("a:b?.png")).toBe("a_b_.png")
    expect(linkFileName(new URL("https://www.paco.me/"))).toBe("paco.me-home.url")
    expect(linkFileName(new URL("https://x.com/a/B_c"))).toBe("x.com-a-b-c.url")
    expect(parseHttpUrl("file:///etc/passwd")).toBeUndefined()
  })
  it("writes log lines with t/at/src/type that data can't override", async () => {
    const { logLine } = await import("../src/server/SessionLog.ts")
    const line = JSON.parse(logLine("server", "x", { ms: 5, type: "evil", at: 1 }, 1000))
    expect(line).toMatchObject({ type: "x", src: "server", at: 1000, ms: 5 })
  })
})
