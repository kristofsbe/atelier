import { existsSync, readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { chromium } from "playwright-core"
import { expect, it } from "vitest"
import { evidence } from "../src/server/evidence.ts"
import { readCollection } from "../src/server/extension.ts"
import { inspectPage } from "../src/server/inspect.ts"
import { atTime, timelines } from "../src/shared/timeline.ts"

const launch = () =>
  chromium.launch({
    channel: existsSync(chromium.executablePath()) ? "chromium" : "chrome",
    args: ["--enable-unsafe-swiftshader"],
  })
const url = "https://art.test/"
const art = `<!doctype html>
<style>canvas{pointer-events:none;position:absolute;left:40px;top:50px;width:210px;height:110px}
p{position:absolute;inset:0;z-index:2}</style>
<canvas data-engine="three.js r179" aria-hidden="true" width="420" height="220"></canvas>
<canvas data-engine="three.js r182 private-key"></canvas><p>Overlay</p>
<div style="position:absolute;width:15px;height:15px;overflow:hidden">
  <div style="position:absolute;left:40px;width:50px;height:60px;overflow:hidden">
    <canvas style="left:-40px;top:0" data-engine="three.js r123"></canvas>
  </div>
</div>
<script>
 const [surface,idle]=document.querySelectorAll("canvas")
 const gl=surface.getContext("webgl2")
 idle.getContext("webgl")
 window.scene={isScene:true,children:[{name:"private-label"}]}
 window.camera={isCamera:true,isPerspectiveCamera:true,fov:48.2,zoom:1.75}
 const program=gl.createProgram()
 function attach(stage,source){
   const shader=gl.createShader(stage)
   gl.shaderSource(shader,source)
   gl.compileShader(shader)
   gl.attachShader(program,shader)
 }
 attach(gl.VERTEX_SHADER,"#version 300 es\\nuniform mat4 viewMatrix;uniform float uTime;void main(){gl_Position=viewMatrix*vec4(sin(uTime),0.,0.,1.);}")
 attach(gl.FRAGMENT_SHADER,"#version 300 es\\nprecision mediump float;uniform float privateValue;out vec4 color;void main(){/* noise() */ if(privateValue<0.) discard;color=vec4(privateValue);}")
 gl.linkProgram(program)
 for(const shader of gl.getAttachedShaders(program))gl.detachShader(program,shader)
 gl.useProgram(program)
 const view=gl.getUniformLocation(program,"viewMatrix"),value=gl.getUniformLocation(program,"privateValue")
 const matrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
 gl.uniform1f(value,0.453217)
 function paint(){
   matrix[12]+=0.01
   gl.uniformMatrix4fv(view,false,matrix)
   gl.drawArrays(gl.TRIANGLES,0,3)
 }
 paint()
 paint()
 window.ready=gl.getError()===gl.NO_ERROR
</script>`

it("observes real WebGL draws on an explicit first visit and never opens or infers contexts", async () => {
  const browser = await launch()
  try {
    for (const graphics of [true, false]) {
      const live = await browser.newPage({ viewport: { width: 640, height: 400 } })
      const encoder = await browser.newPage()
      await live.route(url, (r) => r.fulfill({ contentType: "text/html", body: art }))
      const pending = inspectPage(live, encoder, url, undefined, undefined, { graphics })
      await live.waitForURL(url)
      await live.waitForFunction("window.ready", {}, { timeout: 5000 })
      expect(
        await live.evaluate(
          "WebGL2RenderingContext.prototype.drawArrays.toString().includes('[native code]')",
        ),
      ).toBe(!graphics)
      expect(
        await live.evaluate(
          "HTMLCanvasElement.prototype.getContext.toString().includes('[native code]')",
        ),
      ).toBe(true)
      await live.waitForTimeout(600)
      if (graphics) {
        const pages = browser.contexts().flatMap((c) => c.pages())
        const titles = await Promise.all(pages.map((p) => p.title()))
        const controls = pages[titles.indexOf("Atelier recording")]
        if (!controls) throw Error("Missing recording controls")
        await controls.getByText("Pause", { exact: true }).click()
        await live.waitForFunction("document.title.startsWith('Paused')")
        await live.evaluate("paint();paint();paint()")
        await controls.getByText("Resume", { exact: true }).click()
        await live.waitForFunction("document.title.startsWith('🔴')")
      }
      await live.keyboard.press("Space")
      const result = await pending
      if (!result?.clip) throw Error("No motion")
      const { trace } = result.clip
      const surface = trace.tracks?.find((t) => t.changes[0]?.css?.declaredEngine)
      expect(surface?.changes[0]?.css?.declaredEngine).toBe("three.js r179")
      expect(JSON.stringify(trace)).not.toMatch(
        /private-key|privateValue|private-label|453217|gl_Position|three\.js r123/,
      )
      if (graphics) {
        expect(trace.graphics?.limited).toBe(false)
        expect(trace.graphics?.windows).toHaveLength(1)
        expect(trace.graphics?.windows[0]).toMatchObject({
          nodeId: surface?.nodeId,
          document: 1,
          version: 2,
          draws: 2,
          triangles: 2,
          programs: 1,
          vertexShaders: 1,
          fragmentShaders: 1,
          vertexFeatures: 3,
          fragmentFeatures: 80,
          uniforms: 3,
          changed: 1,
          matrices: 2,
          transforms: 1,
          translations: 1,
          views: 1,
          camera: 1,
          fov: 48,
          zoomPercent: 175,
          scene: 1,
          children: 1,
        })
        const summary = evidence(trace, result.detail)
        expect(summary).toContain("WebGL 2")
        expect(summary).toContain("vertex · time, trigonometry")
        expect(summary).toContain("fragment · discard, branches")
        expect(summary).toContain("field of view ≈48° · zoom ≈1.75×")
        expect(summary).not.toContain("noise")
        const after = (trace.graphics?.windows[0]?.endMs ?? 0) + 1
        expect(evidence(trace, { ...result.detail, moment: { startMs: after } })).not.toContain(
          "2 draw calls",
        )
      } else expect(trace.graphics).toBeUndefined()
      await live.close()
      await encoder.close()
    }
  } finally {
    await browser.close()
  }
}, 25000)

it("passively follows visible canvas changes behind text in a pointer-enabled tab", async () => {
  const browser = await launch()
  try {
    const tab = await browser.newPage({ deviceScaleFactor: 2 })
    await tab.setContent(
      `${art.split("<script>")[0]}<textarea></textarea><canvas style="opacity:0"></canvas>`,
    )
    const script = stripTypeScriptTypes(readFileSync("extension/follow.ts", "utf8")).replace(
      "export function follow",
      "function follow",
    )
    await tab.evaluate(`(()=>{
      const chrome={runtime:{sendMessage:async m=>{window.points.push(m.data);return true},onMessage:{addListener(){},removeListener(){}}}}
      window.points=[]
      HTMLCanvasElement.prototype.getContext=()=>{window.opened=true}
      ${script}
      follow("test")
    })()`)
    await tab.mouse.move(70, 80)
    await tab.evaluate('document.querySelector("canvas").width=720')
    await tab.waitForFunction('points.some(p=>p.hover?.css.backingSize==="720×220")')
    await tab.evaluate('document.querySelector("canvas").remove()')
    await tab.waitForFunction('points.some(p=>p.hover?.css.visibility==="hidden")')
    const data = await tab.evaluate<Record<string, string>[]>(
      "points.filter(p=>p.hover?.css.canvasId).map(p=>p.hover.css)",
    )
    expect(data).toHaveLength(4)
    expect(data[0]).toMatchObject({
      backingSize: "420×220",
      displaySize: "210×110 CSS px",
      devicePixelRatio: "2",
      declaredEngine: "three.js r179",
    })
    expect(data[1]?.declaredEngine).toBeUndefined()
    expect(await tab.evaluate("window.opened")).toBeUndefined()
    expect(JSON.stringify(data)).not.toMatch(/private|Overlay/)
    const png = await tab.screenshot()
    const media = Buffer.alloc(64)
    media.writeUInt32BE(0x1a45dfa3)
    media.write("webm", 4)
    const upload = (css: unknown) => {
      const meta = Buffer.from(
        JSON.stringify({
          url,
          theme: "light",
          action: "clip",
          ms: 3400,
          tab: { width: 1280, height: 720, dpr: 2 },
          microphone: false,
          endedBy: "manual",
          marks: [],
          pointer: [],
          scroll: [],
          pages: [
            { document: 1, kind: "document", path: "/", ms: 0 },
            { document: 2, kind: "document", path: "/next", ms: 2500 },
          ],
          samples: [css, data[1], data[2], data[3], css].map((css, i) => ({
            ms: [0, 0, 500, 1500, 2650][i],
            css,
            box: { x: 40, y: 50, width: 210, height: 110 },
          })),
        }),
      )
      const header = Buffer.alloc(12)
      header.writeUInt32BE(meta.length)
      header.writeUInt32BE(png.length, 4)
      header.writeUInt32BE(png.length, 8)
      return readCollection(Buffer.concat([header, meta, png, png, media]))?.result
    }
    expect(() => upload({ ...data[0], declaredEngine: "three.js r179 private" })).toThrow()
    expect(() => upload({ ...data[0], shaderSource: "private" })).toThrow()
    const result = upload(data[0])
    if (!result || !("clip" in result)) throw Error("Missing clip")
    const { trace } = result.clip
    const tracks = timelines(trace, result.detail)
    expect(tracks.map((t) => t.id)).toEqual([1, 2, 3])
    const at = (ms: number) => tracks.flatMap((t) => atTime(t, ms)?.css.backingSize ?? [])
    expect(at(950)).toEqual(["720×220", "300×150"])
    expect(at(1700)).toEqual(["300×150"])
    expect(at(2500)).toEqual([])
    expect(at(2700)).toEqual(["420×220"])
    const summary = evidence(trace, { ...result.detail, moment: { startMs: 950 } })
    expect(summary).toContain("720×220")
    expect(summary).not.toContain("Pointer vicinity")
    expect(trace.graphics).toBeUndefined()
  } finally {
    await browser.close()
  }
}, 15000)
