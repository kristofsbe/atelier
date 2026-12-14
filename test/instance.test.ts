import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect, Fiber } from "effect"
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { startServer } from "../src/server/main.ts"
import { Routes } from "../src/shared/contract.ts"
import { instanceHeader, mcpSession, waitFor } from "./client.ts"

it("binds a live tab to one server, keeps logs private and refuses forms and sensitive links", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-run-")))
  const dir = path.join(root, "design")
  const file = path.join(dir, ".atelier/server.json")
  const server = Effect.runFork(startServer(root).pipe(Effect.provide(NodeServices.layer)))
  const browser = await chromium.launch({ channel: "chrome" })
  try {
    expect(await waitFor(() => existsSync(file), 12000)).toBe(true)
    const base = `http://127.0.0.1:${JSON.parse(readFileSync(file, "utf8")).port}`
    const headers = await instanceHeader(base)
    const json = { ...headers, origin: base, "content-type": "application/json" }
    const body = JSON.stringify({ action: "brief", brief: "unwanted change" })
    for (const instance of ["", "0".repeat(32)]) {
      const blocked = await fetch(base + Routes.studio, {
        method: "POST",
        headers: { ...json, "x-atelier-instance": instance },
        body,
      })
      expect(blocked.status).toBe(409)
      expect(blocked.headers.get("x-atelier-stale")).toBe("1")
    }
    expect(
      (
        await fetch(base + Routes.studio, {
          method: "POST",
          headers: { ...json, "content-type": "text/plain" },
          body,
        })
      ).status,
    ).toBe(415)
    expect(existsSync(path.join(dir, "rounds.json"))).toBe(false)
    const post = (url: string) =>
      fetch(base + Routes.dropLink, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ url }),
      })
    expect((await post("demo.test/?%74oken=secret")).status).toBe(400)
    const saved = await Promise.all(
      ["www.demo.test", "https://www.demo.test/", "demo.test/second"].map(
        async (url) => ((await (await post(url)).json()) as { path: string }).path,
      ),
    )
    expect(saved).toEqual([
      "references/demo.test-home.url",
      "references/demo.test-home.url",
      "references/demo.test-second.url",
    ])
    const result = await mcpSession(root, [
      { name: "overview", arguments: { site: "demo.test" } },
      { name: "overview", arguments: { site: "www.demo.test" } },
    ])
    for (const response of result.results)
      expect(response?.content[0]?.text).toContain("2 matching references")
    const log = ".atelier/log/events.ndjson"
    symlinkSync(path.join(dir, log), path.join(dir, "history.txt"))
    for (const name of [log, "history.txt"])
      expect((await fetch(`${base}/d/${name}`)).status).toBe(404)
    writeFileSync(
      path.join(dir, "references/form.html"),
      '<form method="post"><button>Submit</button></form>',
    )
    const response = await fetch(`${base}/d/references/form.html`)
    expect(response.headers.get("content-security-policy")).toContain("form-action 'none'")
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin")
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    // Reproduce a document served before another project acquired the same port.
    await page.route(`${base}/`, async (r) => {
      const current = await r.fetch()
      await r.fulfill({
        response: current,
        body: (await current.text()).replace(headers["x-atelier-instance"], "0".repeat(32)),
      })
    })
    await page.goto(base)
    await page.getByText("This Atelier session ended").waitFor()
    expect(await page.getByLabel("Website URL").count()).toBe(0)
    await page.unroute(`${base}/`)
    await page.getByRole("button", { name: "Reload Atelier" }).click()
    await page.getByLabel("Website URL").waitFor()
    await page.getByText("Chrome extension · Not connected").waitFor()
    expect(await page.locator("h4").filter({ hasText: "demo.test" }).count()).toBe(1)
  } finally {
    await browser.close()
    await Effect.runPromise(Fiber.interrupt(server))
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
