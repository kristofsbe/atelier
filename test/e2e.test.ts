// End-to-end (PLAN "Testing"): run `atelier` on a fixture copied to a temp folder OUTSIDE the repo,
// call each MCP tool through the bridge, and check the "not running" error.
import { type ChildProcess, spawn } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { chromium } from "playwright-core"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const repo = path.resolve(import.meta.dirname, "..")
const cli = path.join(repo, "src", "cli.ts")
let project = ""
let server: ChildProcess | undefined

const waitFor = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

type Content = { type: string; text?: string; data?: string }
const mcpSession = async (
  cwd: string,
  calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>,
) => {
  const child = spawn(process.execPath, [cli, "mcp"], { cwd, stdio: ["pipe", "pipe", "pipe"] })
  let buf = ""
  const junk: Array<string> = []
  const pending = new Map<
    number,
    (m: { result?: { content: Array<Content>; isError?: boolean; instructions?: string } }) => void
  >()
  child.stdout.on("data", (d) => {
    buf += d
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      try {
        const m = JSON.parse(line)
        pending.get(m.id)?.(m)
      } catch {
        junk.push(line)
      }
    }
  })
  let id = 0
  const rpc = (method: string, params: unknown) =>
    new Promise<{ result?: { content: Array<Content>; isError?: boolean; instructions?: string } }>(
      (resolve) => {
        const n = ++id
        pending.set(n, resolve)
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`)
      },
    )
  const init = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "e2e", version: "0" },
  })
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)
  const results = []
  for (const c of calls) results.push((await rpc("tools/call", c)).result)
  child.stdin.end()
  await new Promise((r) => child.on("exit", r))
  return { instructions: init.result?.instructions ?? "", results, junk }
}

const checkCanvasReview = async (base: string, file: string, html: string) => {
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 640 } })
    page.setDefaultTimeout(5000)
    // Start with an empty board in the disposable fixture, then add its first frame.
    rmSync(file)
    await page.goto(base)
    await page.getByText("design/boards/01-home/ink.html").waitFor()
    writeFileSync(file, html)
    await page.getByText(/Press 3 for Boards/).waitFor()
    // Keep a draft open on a left-aligned heading while the agent saves.
    await page.keyboard.press("3")
    const frame = page.frameLocator(".boards iframe:not(.buffer)")
    await frame.locator("h1").dblclick()
    await page.keyboard.press("c")
    const draft = page.getByPlaceholder("Comment")
    await draft.fill("Keep the new heading")
    const card = await page.locator(".pop").boundingBox()
    expect(card?.x).toBeGreaterThanOrEqual(0)
    const refreshed = page.waitForResponse(
      (response) =>
        response.url().endsWith("/selection") &&
        !!response.request().postData()?.includes("Revised"),
    )
    writeFileSync(file, html.replace(">Fixture<", ">Revised<"))
    await refreshed
    expect(await draft.inputValue()).toBe("Keep the new heading")
    const selection = await page.locator(".outline.selected").boundingBox()
    expect(selection?.width).toBeGreaterThan(500)
    await draft.press("Enter")
    await page.locator(".pin").click()
    await page.getByText("Keep the new heading").waitFor()
    expect((await page.locator(".pop").boundingBox())?.x).toBeGreaterThanOrEqual(0)
    const saved = JSON.parse(readFileSync(path.join(project, "design", "comments.json"), "utf8"))
    expect(saved.threads.at(-1).anchor.html).toContain(">Revised<")
  } finally {
    await browser.close()
  }
}

beforeAll(() => {
  project = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-e2e-")))
  cpSync(path.join(repo, "test", "fixtures", "basic"), project, { recursive: true })
  const refs = path.join(project, "design", "references")
  cpSync(path.join(refs, "idea.md"), path.join(refs, "Brief #1?.md"))
})

afterAll(() => {
  server?.kill("SIGINT")
  if (project) rmSync(project, { recursive: true, force: true })
})

describe("atelier end to end", () => {
  it("the bridge says when Atelier isn't running", async () => {
    const { results, junk } = await mcpSession(project, [{ name: "overview", arguments: {} }])
    expect(results[0]?.isError).toBe(true)
    expect(results[0]?.content[0]?.text).toContain(`Atelier isn't running for ${project}`)
    expect(junk).toEqual([])
  })

  it("starts, serves the tools, and cleans up on Ctrl+C", async () => {
    server = spawn(process.execPath, [cli], { cwd: project, stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    server.stdout?.on("data", (d) => (out += d))
    const serverJson = path.join(project, "design", ".atelier", "server.json")
    expect(
      await waitFor(() => existsSync(serverJson) && out.includes("http://127.0.0.1:"), 15000),
    ).toBe(true)
    const info = JSON.parse(readFileSync(serverJson, "utf8"))
    expect(out).toContain(`http://127.0.0.1:${info.port}`)

    // The compiled CSS was built outside the repo (no node_modules): Basecoat + custom theme utility.
    const css = readFileSync(path.join(project, "design", ".atelier", "styles.css"), "utf8")
    expect(css).toContain(".btn")
    expect(css).toContain(".text-brand")

    // Design files carry the CSP and the injected stylesheet.
    const res = await fetch(`http://127.0.0.1:${info.port}/d/boards/01-home/opus.html`)
    expect(res.headers.get("content-security-policy")).toContain("script-src 'none'")
    expect(await res.text()).toMatch(
      /<head><link rel="stylesheet" href="\/d\/\.atelier\/styles\.css\?v=\d+">/,
    )

    const { instructions, results, junk } = await mcpSession(
      path.join(project, "design", "boards"),
      [
        { name: "guide", arguments: {} },
        { name: "overview", arguments: {} },
        { name: "view", arguments: { path: "boards/01-home/opus.html" } },
        {
          name: "view",
          arguments: { path: "design/boards/01-home/opus.html", selector: "[data-name=hero]" },
        },
        { name: "view", arguments: { path: "references/moodboard/dot.svg" } },
        { name: "view", arguments: { path: "references/idea.md" } },
        { name: "view", arguments: { path: "boards/missing.html" } },
        { name: "view", arguments: { path: "references/Brief #1?.md" } },
      ],
    )
    expect(junk).toEqual([])
    expect(instructions.length).toBeGreaterThan(100)
    const [guide, overview, view, section, svg, note, missing, copy] = results
    expect(guide?.content[0]?.text).toContain("guide")
    expect(overview?.content[0]?.text).toContain(
      'boards/01-home/opus.html · agent opus · 800x600 · "Fixture home"',
    )
    expect(overview?.content[0]?.text).toContain("references/moodboard/dot.svg · image")
    for (const r of [view, section, svg, note]) {
      if (r?.isError) console.log("TOOL ERROR:", r.content[0]?.text)
      expect(r?.isError ?? false).toBe(false)
      const png = Buffer.from(r?.content.find((c) => c.type === "image")?.data ?? "", "base64")
      expect(png.subarray(1, 4).toString()).toBe("PNG")
      expect(png.length).toBeGreaterThan(500)
    }
    // A fragment or query in a filename used to produce a PNG of a 404 page.
    expect(copy?.content).toContainEqual(note?.content.find((c) => c.type === "image"))
    expect(missing?.isError).toBe(true)
    expect(missing?.content[0]?.text).toContain("Call overview")

    // ---------- M2: selection, comments, drops, link capture, session log ----------
    const base = `http://127.0.0.1:${info.port}`
    const post = (route: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${base}${route}`, {
        method: "POST",
        headers: { origin: base, "content-type": "application/json", ...headers },
        body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
      })
    const anchor = {
      kind: "element",
      path: "boards/01-home/opus.html",
      selector: '[data-name="hero"]',
      dataName: "hero",
      box: { x: 0, y: 0, width: 800, height: 600 },
      html: '<section data-name="hero">…</section>',
    }
    expect(
      (
        await fetch(`${base}/_atelier/api/selection`, {
          method: "POST",
          body: JSON.stringify({ selection: anchor }),
        })
      ).status,
    ).toBe(403)
    expect((await post("/_atelier/api/selection", { selection: anchor })).status).toBe(204)
    const created = await post("/_atelier/api/comments", { anchor, text: "Bigger heading" })
    expect(created.status).toBe(200)
    const thread = (await created.json()) as { id: string; number: number }
    expect(thread.number).toBe(1)

    const m2 = await mcpSession(project, [
      { name: "comments", arguments: {} },
      {
        name: "reply",
        arguments: { agent: "opus", id: "1", text: "Done: 6xl → 7xl.", resolve: true },
      },
      { name: "comments", arguments: { status: "all" } },
      { name: "reply", arguments: { agent: "opus", id: "c-nope", text: "x" } },
    ])
    const [listed, replied, all, badReply] = m2.results
    expect(listed?.content[0]?.text).toContain("## Current selection")
    expect(listed?.content[0]?.text).toContain('[data-name="hero"]')
    expect(listed?.content[0]?.text).toContain("Bigger heading")
    expect(listed?.content.some((c) => c.type === "image")).toBe(true)
    expect(replied?.content[0]?.text).toContain("resolved")
    expect(all?.content[0]?.text).toContain("**opus**")
    expect(badReply?.isError).toBe(true)
    const commentsFile = JSON.parse(
      readFileSync(path.join(project, "design", "comments.json"), "utf8"),
    )
    expect(commentsFile.threads[0].status).toBe("resolved")
    expect(commentsFile.threads[0].messages).toHaveLength(2)

    // Drops: a hostile name is made safe, a second copy gets -2, links become <host>-<slug>.url.
    const png = new Uint8Array(readFileSync(path.join(repo, "spikes", "s1-mcp", "canary.png")))
    const d1 = (await (
      await post("/_atelier/api/drop/file", png, {
        "x-file-name": encodeURIComponent("../.evil name.png"),
      })
    ).json()) as { path: string }
    const d2 = (await (
      await post("/_atelier/api/drop/file", png, {
        "x-file-name": encodeURIComponent("evil name.png"),
      })
    ).json()) as { path: string }
    expect(d1.path).toBe("references/evil name.png")
    expect(d2.path).toBe("references/evil name-2.png")
    const link = (await (
      await post("/_atelier/api/drop/link", { url: "http://example.com/Some Page/" })
    ).json()) as { path: string }
    expect(link.path).toBe("references/example.com-some-20page.url")
    expect((await post("/_atelier/api/drop/link", { url: "javascript:alert(1)" })).status).toBe(400)
    // http links are saved but not captured (https only).
    expect(
      await waitFor(() => {
        const json = path.join(
          project,
          "design",
          ".atelier",
          "captures",
          "example.com-some-20page.url.json",
        )
        return existsSync(json) && readFileSync(json, "utf8").includes("only https")
      }, 10000),
    ).toBe(true)

    // Canvas log batch.
    expect(
      (
        await post("/_atelier/api/log", {
          events: [{ type: "test", at: Date.now(), data: { ok: 1 } }],
        })
      ).status,
    ).toBe(204)

    const home = path.join(project, "design", "boards", "01-home")
    const opusHtml = readFileSync(path.join(home, "opus.html"), "utf8")
    await checkCanvasReview(base, path.join(home, "opus.html"), opusHtml)

    // Renaming the project and adding variants updates a running server.
    writeFileSync(path.join(home, "opus-v2.html"), opusHtml)
    writeFileSync(path.join(home, "opus-mobile.html"), opusHtml)
    writeFileSync(path.join(project, "design", "atelier.json"), '{ "name": "renamed" }\n')
    let live: { name: string; boards: Array<{ frames: Array<{ path: string }> }> } | undefined
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      live = (await (await fetch(`${base}/_atelier/api/project`)).json()) as typeof live
      if (live?.name === "renamed" && live.boards[0]?.frames.length === 3) break
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(live?.name).toBe("renamed")
    expect(live?.boards[0]?.frames.map((f) => path.basename(f.path))).toEqual([
      "opus.html",
      "opus-mobile.html",
      "opus-v2.html",
    ])

    server.kill("SIGINT")
    expect(await waitFor(() => !existsSync(serverJson), 10000)).toBe(true)
    server = undefined

    // Session log: tool calls with caller details, file changes with snapshots, comments, drops, canvas events.
    const log = readFileSync(
      path.join(project, "design", ".atelier", "log", "events.ndjson"),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { type: string; src: string; [k: string]: unknown })
    const types = new Set(log.map((e) => e.type))
    for (const t of [
      "server.start",
      "styles.build",
      "tool.call",
      "comment.create",
      "comment.reply",
      "selection",
      "drop.file",
      "drop.link",
      "capture.link",
      "canvas.test",
      "http",
      "server.stop",
    ]) {
      expect(types.has(t), t).toBe(true)
    }
    const viewCall = log.find(
      (e) => e.type === "tool.call" && (e.params as { tool: string }).tool === "view",
    ) as unknown as { meta: { client: { name: string } }; png: { file: string } }
    expect(viewCall.meta.client.name).toBe("e2e")
    expect(existsSync(path.join(project, "design", viewCall.png.file))).toBe(true)
  }, 90000)

  it("the bridge logs calls it can't forward", () => {
    const log = readFileSync(
      path.join(project, "design", ".atelier", "log", "events.ndjson"),
      "utf8",
    )
    expect(log).toContain('"type":"tool.notRunning"')
  })
})
