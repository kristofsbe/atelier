import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Schema } from "effect"
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { handoff, history } from "../src/server/history.ts"
import { renderThread } from "../src/server/Tools.ts"
import { type Project, Round, type Studio, type Thread } from "../src/shared/contract.ts"
import { forTarget, ownerNotes } from "../src/shared/rounds.ts"
import { combined, edition, editorial, graphic, reference } from "./artwork.ts"
import { connect, instanceHeader, waitFor } from "./client.ts"

it("matches only the picked element and owner wording, and reads older rounds", () => {
  const anchor = {
    kind: "element" as const,
    path: "boards/a.html",
    selector: "#title",
    dataName: null,
    box: { x: 1, y: 2, width: 3, height: 4 },
    html: "<h1>One</h1>",
  }
  const thread: Thread = {
    id: "c-one",
    number: 1,
    anchor,
    status: "resolved",
    createdAt: 1,
    messages: [
      { author: "owner", text: "Keep the serif", at: 1 },
      { author: "Agent", text: "Done", at: 2 },
      { author: "owner", text: "Reduce size", at: 3 },
    ],
  }
  const notes = ownerNotes([
    thread,
    { ...thread, id: "c-two", number: 2, anchor: { ...anchor, path: "boards/b.html" } },
    {
      ...thread,
      id: "c-three",
      number: 3,
      anchor: { kind: "item", path: anchor.path, point: null },
    },
  ])
  expect(forTarget(notes, { ...anchor, html: "<h1>Two</h1>" })).toEqual([
    {
      id: "c-one",
      number: 1,
      anchor,
      text: "Keep the serif\n\nReduce size",
      status: "resolved",
      priority: false,
    },
  ])
  expect(forTarget(notes, { ...anchor, selector: "#other" })).toEqual([])
  expect(
    Schema.is(Round)({
      number: 1,
      kind: "mockups",
      created: 1,
      brief: "Hello",
      focus: "",
      references: [],
      feedback: [],
      jobs: [
        {
          id: "1A",
          direction: "Editorial",
          outputs: ["boards/round-01/1A.html"],
          agent: null,
          finished: null,
        },
      ],
    }),
  ).toBe(true)
})

it("reports website pins in screenshot pixels and keeps other points raw", () => {
  const website = { kind: "item" as const, path: "references/benji.url", theme: "dark" as const }
  const pin = { ...website, point: { x: 130, y: 92 } }
  const photo = { kind: "item" as const, path: "references/photo.png", point: { x: 130, y: 92 } }
  const box = { x: 900, y: 40, width: 200, height: 100 }
  const clip = {
    ...website,
    point: { x: 200, y: 9 },
    detail: { id: "d".repeat(32), box, source: "page" as const },
  }
  const ref = { name: "x", version: 1, changedAt: 1 }
  const shot = { status: "ok" as const, png: "references/.captures/benji.png" }
  const thread = (id: string, number: number, anchor: Thread["anchor"]): Thread => ({
    id,
    number,
    anchor,
    status: "open",
    createdAt: 1,
    messages: [{ author: "owner", text: "Keep the dates aligned", at: 1 }],
  })
  const notes = [pin, photo, clip].map((anchor, i) => ({
    id: `c-${i + 1}`,
    number: i + 1,
    anchor,
    text: "Keep the dates aligned",
    priority: true,
  }))
  const round: Round = {
    number: 1,
    kind: "mockups",
    created: 1,
    brief: "Index",
    focus: "",
    references: [],
    notes,
    feedback: [{ anchor: pin, verdict: null, picked: true }],
    jobs: [],
  }
  const project: Project = {
    name: "Trial",
    root: "/trial",
    boards: [],
    system: [],
    systemDocs: [],
    designMd: null,
    styles: { version: 1, error: null },
    comments: [],
    references: [
      {
        name: "Loose",
        items: [
          { ...ref, path: website.path, kind: "link", capture: { ...shot, dark: shot } },
          { ...ref, path: photo.path, kind: "image" },
        ],
      },
    ],
    studio: { version: 1, brief: "Index", feedback: [], rounds: [round] },
  }
  const scaled = "585,414 in 1440 px-wide screenshot pixels"
  expect(renderThread(thread("c-1", 1, pin), project)).toContain(`dark (clicked at ${scaled})`)
  expect(renderThread(thread("c-2", 2, photo), project)).toContain("whole item (clicked at 130,92)")
  expect(renderThread(thread("c-3", 3, clip), project)).toContain("detail at 900,40 200×100")
  const frozen = handoff(project, round)
  expect(frozen).toContain(`"theme":"dark"}) · pin at ${scaled}`)
  expect(frozen.match(/pin at 585,414/g)).toHaveLength(2)
  expect(frozen).toContain('photo.png"}) · pin at 130,92\n')
  expect(frozen).not.toMatch(/pin at (130,92 in|200,9)/)
  expect(history(project)).toContain(`pin at ${scaled}`)
})

it("directs concurrent MCP workers, mixes picks, then critiques and revises a system", async () => {
  const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "atelier-rounds-")))
  const project = path.join(tmp, "Fieldwork")
  mkdirSync(project)
  const design = path.join(project, "design")
  const stateFile = path.join(design, "rounds.json")
  const state = (): Studio => JSON.parse(readFileSync(stateFile, "utf8"))
  const serverFile = path.join(design, ".atelier/server.json")
  const start = () =>
    spawn(process.execPath, [path.resolve(import.meta.dirname, "../src/cli.ts")], {
      cwd: project,
      stdio: "ignore",
    })
  let server = start()
  const browser = await chromium.launch({ channel: "chrome" })
  const clients: Array<Awaited<ReturnType<typeof connect>>> = []
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
    permissions: ["clipboard-read", "clipboard-write"],
  })
  page.setDefaultTimeout(6000)
  const media = process.env.ATELIER_MEDIA
  const shot = async (name: string) => {
    if (!media) return
    mkdirSync(media, { recursive: true })
    await page.mouse.move(350, 150)
    await page.locator(".toast").last().waitFor({ state: "detached" })
    await page.screenshot({ path: path.join(media, `${name}.png`) })
  }
  try {
    expect(await waitFor(() => existsSync(serverFile), 15000)).toBe(true)
    const base = () => `http://127.0.0.1:${JSON.parse(readFileSync(serverFile, "utf8")).port}`
    const post = async (body: unknown, origin = base()) =>
      fetch(`${base()}/_atelier/api/studio`, {
        method: "POST",
        headers: { ...(await instanceHeader(base())), origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    expect(
      (await post({ action: "brief", brief: "unwanted" }, "https://other.invalid")).status,
    ).toBe(403)
    expect(
      (
        await post({
          action: "round",
          kind: "system",
          brief: "No picks",
          focus: "",
          directions: [],
        })
      ).status,
    ).toBe(422)
    expect(
      (
        await post({
          action: "round",
          kind: "mockups",
          brief: "Repeat",
          focus: "",
          directions: ["x", " X "],
        })
      ).status,
    ).toBe(422)
    const [a, b] = await Promise.all([connect(project), connect(project)])
    clients.push(a, b)
    const button = (name: string | RegExp) =>
      page.getByRole("button", { name, exact: typeof name === "string" })
    const click = (name: string | RegExp) => button(name).click()
    const frame = (file: string) => page.frameLocator(`[data-path="${file}"] iframe:not(.buffer)`)
    const write = (file: string, content: string) => {
      mkdirSync(path.dirname(path.join(design, file)), { recursive: true })
      writeFileSync(path.join(design, file), content)
    }
    const job = async (client: typeof a, action: string, job: string, agent: string) => {
      const result = await client.call("work", { action, job, agent, round: Number(job[0]) })
      expect(result?.isError, result?.content[0]?.text).not.toBe(true)
      return result?.content[0]?.text ?? ""
    }
    const view = async (client: typeof a, file: string) => {
      const result = await client.call("view", { path: file })
      expect(result?.content[1]?.type, result?.content[0]?.text).toBe("image")
      return result?.content[1]?.data
    }
    await page.goto(base())
    await page.getByText("Start with a direction").waitFor()
    await shot("brief")
    // Editing brief text must not trigger the global reference importer.
    expect(
      await page.evaluate(`(() => {
      const field = document.querySelector("textarea")
      const data = new DataTransfer()
      data.setData("text/plain", "move this sentence")
      return ["dragover", "drop"].every((type) =>
        field.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })),
      )
    })()`),
    ).toBe(true)
    await page
      .getByLabel("Project brief")
      .fill(
        "Fieldwork is a walking journal for weekend hikers. Make the first route inviting and easy to explore.",
      )
    await click("Save brief")
    await page.getByText("Saved locally").waitFor()
    await page.locator("input[type=file]").setInputFiles({
      name: "landscape.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(reference),
    })
    await page.locator(".reference-entry").waitFor()
    await page.evaluate(`(() => {
      const data = new DataTransfer()
      const gif = Uint8Array.from(atob("R0lGODlhAgACAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAACAoRRACH5BAAUAAAALAAAAAACAAIAgAAA/wAAAAIChFEAOw=="), (c) =>
        c.charCodeAt(0),
      )
      data.items.add(new File([gif], "swatch.gif", { type: "image/gif" }))
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }))
      document.dispatchEvent(new DragEvent("drop", { dataTransfer: data }))
    })()`)
    await page.getByText("References · 3").waitFor()
    expect(existsSync(path.join(design, "references/swatch-2.gif"))).toBe(true)
    // A two-frame 2×2 GIF reaches agents as a 4×2 strip, not a random still.
    const strip = Buffer.from((await view(a, "references/swatch.gif")) ?? "", "base64")
    expect([strip.readUInt32BE(16), strip.readUInt32BE(20)]).toEqual([4, 2])
    await click(/Plan first round/)
    await click("Queue round")
    await click("Copy coordinator instruction")
    const instruction = await page.evaluate("navigator.clipboard.readText()")
    expect(instruction).toContain("1A, 1B")
    expect(instruction).toContain(`project: ${JSON.stringify(project)}`)
    await page.locator(".setup summary").click()
    await page.getByText(/In T3 Settings/).waitFor()
    const race = await Promise.all(
      [a, b].map((c, i) =>
        c.call("work", { action: "claim", round: 1, job: "1A", agent: `worker-${i}` }),
      ),
    )
    expect(race.filter((r) => r?.isError)).toHaveLength(1)
    const winner = state().rounds[0]?.jobs[0]?.agent
    expect((await post({ action: "release", job: "1A", agent: "stale" })).status).toBe(422)
    expect((await post({ action: "release", job: "1A", agent: winner })).ok).toBe(true)
    const claims = await Promise.all([
      job(a, "claim", "1A", "Fern"),
      job(b, "claim", "1B", "Ridge"),
    ])
    expect(claims[0]).toContain("landscape.svg")
    expect(claims[1]).toContain("Graphic")
    expect(
      (await b.call("work", { action: "claim", round: 1, job: "1A", agent: "Third" }))?.isError,
    ).toBe(true)
    expect(
      (await a.call("work", { action: "finish", round: 1, job: "1A", agent: "Fern" }))?.isError,
    ).toBe(true)
    const first = "boards/round-01/1A.html",
      second = "boards/round-01/1B.html"
    write(first, `${editorial}<script>document.body.textContent='unexpected'</script>`)
    write(second, graphic)
    await frame(first).locator("h1").waitFor()
    await frame(second).locator("h1").waitFor()
    const served = await fetch(`${base()}/d/${first}`)
    expect(served.headers.get("content-security-policy")).toContain("script-src 'none'")
    expect(await served.text()).not.toContain(".atelier/styles.css")
    expect(
      (await b.call("work", { action: "finish", round: 1, job: "1A", agent: "Ridge" }))?.isError,
    ).toBe(true)
    const [before] = await Promise.all([view(a, first), view(b, second)])
    await Promise.all([job(a, "finish", "1A", "Fern"), job(b, "finish", "1B", "Ridge")])
    await page.locator(".done").nth(1).waitFor()
    await click("Compare")
    const flip = async (left: string, right: string, from: string, to: string) => {
      const switchTo = (name: string) =>
        page.locator(".flip").getByRole("button", { name, exact: true }).click()
      const box = async (file: string) => {
        const rect = await page.locator(`.item[data-path="${file}"]`).boundingBox()
        if (!rect) throw Error("Missing frame")
        return rect
      }
      await switchTo(left)
      await click("Zoom in")
      await page.mouse.move(800, 500)
      await page.mouse.wheel(250, 460)
      await expect.poll(async () => (await box(from)).y).toBeLessThan(-250)
      const before = await box(from)
      expect(before.y + before.height).toBeLessThan(940)
      for (const [name, file] of [
        [right, to],
        [left, from],
      ] as const) {
        await switchTo(name)
        const after = await box(file)
        for (const key of ["x", "y", "width"] as const)
          expect(after[key]).toBeCloseTo(before[key], 0)
      }
      await click("Compare")
      expect((await box(from)).width).toBeLessThan(before.width)
    }
    await flip("1A", "1B", first, second)
    await shot("compare")
    await frame(first).locator("h1 span").click()
    await click("↑ Parent")
    await page.locator(".review-bar strong").filter({ hasText: "masthead" }).waitFor()
    await click("Like")
    await page.locator("button[aria-pressed=true]").filter({ hasText: "Like" }).waitFor()
    await click("☆ Pick")
    await button("★ Picked").waitFor()
    await click("Comment")
    const note = page.getByPlaceholder("Comment", { exact: true })
    await note.fill("Keep the serif masthead.")
    await note.press("Enter")
    await page.locator(".pin").waitFor()
    await a.call("reply", { id: "1", agent: "Fern", text: "Carried forward.", resolve: true })
    await page.locator(".pin").waitFor({ state: "detached" })
    await click("Compare")
    await frame(second).locator("h1").click()
    await click("Dislike")
    await page.locator('.dislike[aria-pressed="true"]').waitFor()
    await frame(second).locator("button").click()
    await click("☆ Pick")
    await button("★ Picked").waitFor()
    await click("Comment")
    await note.fill("Use this route action with the first masthead.")
    await note.press("Enter")
    await page.locator(".pin").waitFor()
    await click(/^Review/)
    await page.getByText(/Picked · 2/).waitFor()
    await page.getByText(/Likes and dislikes · 1/).waitFor()
    const picks = page.locator(".picks")
    expect(await picks.locator(".note-link span").allTextContents()).toEqual([
      "Keep the serif masthead.",
      "Use this route action with the first masthead.",
    ])
    await picks.locator(".choice .entry").last().click()
    await button("★ Picked").waitFor()
    await click("Fit")
    await shot("review")
    await page.locator(".entry").filter({ hasText: "Keep the serif" }).click()
    await page.getByPlaceholder("Reply").waitFor()
    await page.getByText("Carried forward.", { exact: true }).waitFor()
    await page.keyboard.press("Escape")
    await click(/Next round/)
    await page.getByLabel("What should change?").fill("Pair the masthead with the route action.")
    expect(await page.locator(".numbers [aria-pressed=true]").textContent()).toBe("1")
    const direction = page.getByLabel("Direction A")
    expect(await direction.inputValue()).toContain("Combine the picks")
    await page.locator(".numbers").getByRole("button", { name: "2" }).click()
    await page.getByText(/Describe the one difference/).waitFor()
    await direction.fill("Combine both picks in the hiking journal.")
    const broad = page.getByLabel("Explore broadly around the picks")
    await broad.check()
    expect(await direction.inputValue()).toContain("Editorial")
    await broad.uncheck()
    await picks.locator(".note-link").first().click()
    await page.getByPlaceholder("Reply").waitFor()
    await click(/^Review/)
    await click(/Next round/)
    expect(await page.getByLabel("What should change?").inputValue()).toContain("Pair the masthead")
    expect(await direction.inputValue()).toContain("Combine both picks")
    await page.locator(".numbers").getByRole("button", { name: "1" }).click()
    await click("Queue round")
    await button("Copy job 2A").waitFor()
    expect(state().rounds[1]?.notes?.map((n) => n.text)).toEqual([
      "Keep the serif masthead.",
      "Use this route action with the first masthead.",
    ])
    expect((await a.call("reply", { id: "1", agent: "owner", text: "Spoof" }))?.isError).toBe(true)
    expect(
      (
        await page.request.post(`${base()}/_atelier/api/comments/reply`, {
          headers: { ...(await instanceHeader(base())), origin: base() },
          data: { id: "1", text: "Later context" },
        })
      ).ok(),
    ).toBe(true)
    const next = await job(b, "claim", "2A", "Ridge")
    const frozen = next.split("## Background")[0]
    expect(frozen).toContain("Keep the serif masthead.")
    expect(frozen).toContain("Use this route action")
    expect(frozen).toContain(`view({"path":"${first}","selector":`)
    expect(frozen).not.toMatch(/Carried forward|Later context/)
    expect(next).toContain("Later context")
    for (const text of [
      "resolved",
      "Keep the serif",
      "Carried forward",
      "route action",
      "PICK",
      "dislike",
      first,
      second,
    ])
      expect(next).toContain(text)
    const third = "boards/round-02/2A.html"
    write(third, combined)
    await frame(third).locator("h1").waitFor()
    await view(b, third)
    await job(b, "finish", "2A", "Ridge")
    await click("Compare")
    await shot("combined")
    await page.locator(`[data-path="${third}"] .label`).click()
    await click("☆ Pick")
    await button("★ Picked").waitFor()
    await click("System")
    await click(/Create system/)
    await click("Queue system")
    await button("Copy job 3A").waitFor()
    const synth = await job(a, "claim", "3A", "Fern")
    expect(synth).toContain("components.html")
    expect(synth).toContain("kept, adapted or omitted")
    expect(synth).toContain(`PICK · ${third}`)
    const system = "system/round-03/"
    for (const [name, source] of Object.entries(edition(false))) write(system + name, source)
    await frame(`${system}specimen.html`).getByText("Meadow").waitFor()
    await frame(`${system}components.html`).locator("h1").waitFor()
    const specimen = await view(a, `${system}specimen.html`)
    await view(a, `${system}components.html`)
    await view(a, `${system}DESIGN.md`)
    await job(a, "finish", "3A", "Fern")
    await click("Compare")
    await shot("system")
    await frame(`${system}specimen.html`).getByText("Meadow").click()
    await click("Comment")
    await note.fill("Use apricot for the accent.")
    await note.press("Enter")
    await page.locator(".edition .pin").waitFor()
    await click(/Revise system/)
    await click("Queue system")
    await button("Copy job 4A").waitFor()
    const revision = await job(b, "claim", "4A", "Ridge")
    expect(revision).toContain("Use apricot")
    expect(revision).toContain("Reuse the same realistic composed example")
    expect(revision.split("## Background")[0]).toContain(`${system}specimen.html`)
    for (const [name, source] of Object.entries(edition(true)))
      write(`system/round-04/${name}`, source)
    await frame("system/round-04/specimen.html").getByText("Apricot").waitFor()
    await view(b, "system/round-04/specimen.html")
    await job(b, "finish", "4A", "Ridge")
    await click("Compare")
    await flip("Round 3", "Round 4", `${system}specimen.html`, "system/round-04/specimen.html")
    await shot("revision")
    await click(/How picks shaped this system/)
    const rules = "system/round-04/DESIGN.md"
    await frame(rules).getByText("How the picks shaped this system").waitFor()
    expect((await page.locator(`[data-path="${rules}"]`).boundingBox())?.y).toBeGreaterThan(0)
    write("system/theme.css", "body{background:magenta!important}")
    expect(
      await waitFor(
        () => readFileSync(path.join(design, ".atelier/styles.css"), "utf8").includes("magenta"),
        5000,
      ),
    ).toBe(true)
    await page.getByLabel("Round history").selectOption("3")
    await page.getByRole("heading", { name: "System · Round 3" }).waitFor()
    expect(await view(b, `${system}specimen.html`)).toEqual(specimen)
    expect(await view(b, first)).toEqual(before)
    expect(state().rounds.map((r) => r.jobs.length)).toEqual([2, 1, 1, 1])
    expect(state().rounds[1]?.feedback.filter((f) => f.picked)).toHaveLength(2)
    expect(state().rounds[2]?.feedback.filter((f) => f.picked)).toHaveLength(3)
    await page.setViewportSize({ width: 1180, height: 840 })
    await click(/Next round/)
    const fits = async () => {
      const rail = await page.evaluate(
        "document.querySelector('.rail').scrollWidth - document.querySelector('.rail').clientWidth",
      )
      expect(rail).toBe(0)
    }
    const list = page.locator(".priorities summary")
    await list.click()
    await fits()
    await click("Use note #3 in round")
    await fits()
    await list.click()
    await fits()
    await broad.check()
    await direction.fill("Try a route-led journal")
    await click("Queue round")
    await button("Copy job 5A").waitFor()
    const explore = await job(a, "claim", "5A", "Fern")
    expect(state().rounds[4]?.broad).toBe(true)
    expect(state().rounds[4]?.jobs).toHaveLength(2)
    expect(explore).toContain("Explore broadly around these picks")
    expect(explore).toContain("Try a route-led journal")
    expect(explore).not.toContain("Vary only the undecided")
    const refine = {
      action: "round",
      kind: "mockups",
      brief: "Keep the route action",
      focus: "CTA size",
      directions: ["Large", "Small"],
    }
    expect((await post({ ...refine, noteIds: ["missing"] })).status).toBe(422)
    expect((await post(refine)).ok).toBe(true)
    const narrow = await job(b, "claim", "6A", "Ridge")
    expect(narrow.split("## Background")[0]).toContain("Vary only the undecided")
    await click(/^Review/)
    await picks.getByRole("button", { name: "Remove pick" }).first().click()
    await page.getByText("Likes and dislikes · 2").waitFor()
    await page
      .locator(".choice .entry")
      .filter({ hasText: "Like" })
      .filter({ hasText: "masthead" })
      .waitFor()
    expect(state().rounds[5]?.feedback.filter((f) => f.picked)).toHaveLength(3)
    await page.evaluate(`(() => {
      const data = new DataTransfer()
      data.setData("text/plain", "https://walk.test/trail")
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data }))
    })()`)
    await click("Brief")
    await page.getByText("References · 4").waitFor()
    await page.locator(".link-card").getByText("Capture", { exact: true }).waitFor()
    expect(await page.locator(".capture-error").count()).toBe(0)
    await page.close()
    server.kill("SIGINT")
    expect(await waitFor(() => !existsSync(serverFile), 10000)).toBe(true)
    server = start()
    expect(await waitFor(() => existsSync(serverFile), 10000)).toBe(true)
    expect((await a.call("overview"))?.content[0]?.text).toContain("4A · finished")
    expect((await b.call("comments", { status: "all" }))?.content[0]?.text).toContain("Use apricot")
    const altered = JSON.stringify(state()).replaceAll("boards/round-01/1A.html", "../outside.html")
    write("rounds.json", altered)
    expect((await post({ action: "brief", brief: "ignore" })).status).toBe(422)
    expect(readFileSync(stateFile, "utf8")).toBe(altered)
    write("rounds.json", "{broken")
    expect((await a.call("work", { action: "claim", round: 1, agent: "Fern" }))?.isError).toBe(true)
    expect(readFileSync(stateFile, "utf8")).toBe("{broken")
    expect([...a.junk, ...b.junk]).toEqual([])
  } finally {
    await browser.close()
    await Promise.all(clients.map((c) => c.close()))
    server.kill("SIGINT")
    await waitFor(() => !existsSync(serverFile), 5000)
    rmSync(tmp, { recursive: true, force: true })
  }
}, 90000)
