import { spawn } from "node:child_process"
import path from "node:path"
import type { Page } from "playwright-core"

const cli = path.resolve(import.meta.dirname, "../src/cli.ts")
export const waitFor = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

type Content = { type: string; text?: string; data?: string }
export const connect = async (cwd: string) => {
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
  const close = async () => {
    child.stdin.end()
    await new Promise((r) => child.on("exit", r))
  }
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await rpc("tools/call", { name, arguments: args })).result
  return { call, close, instructions: init.result?.instructions ?? "", junk }
}

export const mcpSession = async (
  cwd: string,
  calls: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }>,
) => {
  const { call, close, instructions, junk } = await connect(cwd)
  try {
    const results = []
    for (const c of calls) results.push(await call(c.name, c.arguments))
    return { instructions, results, junk }
  } finally {
    await close()
  }
}

export const scrub = async (owner: Page, ms: number) => {
  const slider = owner.getByRole("slider", { name: "Replay time" })
  await slider.evaluate((node, v) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")?.set?.call(
      node,
      String(v),
    )
    node.dispatchEvent(new Event("input", { bubbles: true }))
  }, ms)
  await owner.waitForFunction(
    `(()=>{
        const video=document.querySelector(".film video")
        return video && !video.seeking && video.paused && video.readyState>=2 && Math.abs(video.currentTime*1000-${ms})<10
      })()`,
  )
}

// Both fixtures have a red or blue marker in the centre. Check decoded pixels, not just the slider.
export const frameColor = (owner: Page, png?: string) =>
  owner.evaluate<string>(`(async()=>{
    const media=${png === undefined ? 'document.querySelector(".film video")' : "new Image()"}
    if(media instanceof Image){
      media.src="data:image/png;base64,${png}"
      await media.decode()
    }
    const ctx=document.createElement("canvas").getContext("2d")
    ctx.drawImage(media,0,0,100,100)
    const [r,g,b]=ctx.getImageData(50,50,1,1).data
    return r>200 && b<40 && g<40?"red":b>200 && r<40 && g<40?"blue":JSON.stringify([r,g,b])
  })()`)

export const press = async (live: Page, name: string) => {
  // The shadow root is closed to the page. Find the real button via Chrome's accessibility tree.
  const cdp = await live.context().newCDPSession(live)
  const { nodes } = await cdp.send("Accessibility.getFullAXTree")
  const id = nodes.find(
    (n) => n.name?.value === name && n.role?.value === "button",
  )?.backendDOMNodeId
  if (!id) throw new Error("Missing Record view")
  const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: id })
  await live.mouse.click((model.content[0] ?? 0) + 2, (model.content[1] ?? 0) + 2)
}

// Each test request impersonates a newly opened canvas unless it explicitly
// keeps the original headers to exercise stale-tab protection.
export const instanceHeader = async (base: string) => {
  const res = await fetch(`${base}/_atelier/api/project`)
  const id = res.headers.get("x-atelier-instance")
  await res.body?.cancel()
  if (!id) throw Error("No running canvas instance")
  return { "x-atelier-instance": id }
}
