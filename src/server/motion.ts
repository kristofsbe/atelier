import type { CDPSession, Page } from "playwright-core"
import type { Box } from "../shared/contract.ts"

// All image processing stays in a separate clean page. Never send screenshot bytes to a website.
const SETUP = `({width,height})=>{
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  const stream=canvas.captureStream(30)
  const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:2400000})
  const chunks=[]
  let bytes=0
  recorder.ondataavailable=e=>{chunks.push(e.data);bytes+=e.data.size}
  const done=new Promise((resolve,reject)=>{
    recorder.onerror=()=>reject(Error('Could not encode motion'))
    recorder.onstop=()=>{
      const reader=new FileReader()
      reader.onload=()=>resolve(reader.result.split(',')[1])
      reader.readAsDataURL(new Blob(chunks))
    }
  })
  const image=async data=>{
    const img=new Image()
    img.src='data:image/jpeg;base64,'+data
    await img.decode()
    return img
  }
  window.appendFrame=async data=>{
    const img=await image(data)
    if(recorder.state==='inactive')recorder.start(500)
    canvas.getContext('2d').drawImage(img,0,0)
    return bytes
  }
  window.finish=async (frames,poster,box)=>{
    recorder.stop()
    const out=document.createElement('canvas')
    const ctx=out.getContext('2d')
    out.width=box.width
    out.height=box.height
    ctx.drawImage(await image(poster),-box.x,-box.y)
    const png=out.toDataURL().split(',')[1]
    const scale=Math.min(480/width,320/height,4)
    const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale))
    out.width=w*3
    out.height=h*Math.ceil(frames.length/3)
    for(let i=0;i<frames.length;i++)ctx.drawImage(await image(frames[i]),i%3*w,Math.floor(i/3)*h,w,h)
    return {video:await done,sheet:out.toDataURL().split(',')[1],png}
  }
}`

export const record = async (
  cdp: CDPSession,
  encoder: Page,
  area: Box,
  box: Box,
  navigate: (() => Promise<void>) | undefined,
  read: () => Promise<{ ms: number; stopped: boolean }>,
) => {
  const crop = { ...box, x: box.x - area.x, y: box.y - area.y }
  await encoder.evaluate(`(${SETUP})(${JSON.stringify(area)})`)
  let samples: string[] = []
  let stride = 1,
    last = "",
    poster = ""
  const frames: number[] = []
  let ms = 0,
    failures = 0
  do {
    const before = performance.now()
    const [frame, state] = await Promise.all([
      cdp
        .send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 90,
          clip: { ...area, scale: 1 },
          optimizeForSpeed: true,
        })
        .catch((error: unknown) => {
          // Chrome may swap renderers between the blank page and first paint.
          if (navigate && failures++ < 30 && String(error).includes("Unable to capture screenshot"))
            return null
          throw error
        }),
      navigate && !frames.length ? { ms: 0, stopped: false } : read(),
    ])
    ms = state.ms
    if (state.stopped && frames.length > 1) break
    if (!frame) {
      await new Promise((resolve) => setTimeout(resolve, 16))
      continue
    }
    failures = 0
    last = frame.data
    if (!poster || (navigate && (ms < 450 || frames.length === 1))) poster = last
    const bytes = await encoder.evaluate<number>(`window.appendFrame("${last}")`)
    if (frames.length % stride === 0) samples.push(last)
    frames.push(ms)
    if (frames.length === 1) await navigate?.()
    if (samples.length > 24) {
      samples = samples.filter((_, i) => i % 2 === 0)
      stride *= 2
    }
    if (bytes >= 40_000_000) break
    const wait = 1000 / 30 - (performance.now() - before)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  } while (ms < 120_000)
  if (samples.at(-1) !== last) samples.push(last)
  if (samples.length > 12)
    samples = Array.from(
      { length: 12 },
      (_, i) => samples[Math.round((i * (samples.length - 1)) / 11)] ?? last,
    )
  const result = await encoder.evaluate<{ video: string; sheet: string; png: string }>(
    `window.finish(${JSON.stringify(samples)},"${poster}",${JSON.stringify(crop)})`,
  )
  if (!result.video) throw new Error("Recording was empty. Try a longer recording.")
  return {
    ms,
    frames,
    video: Buffer.from(result.video, "base64"),
    sheet: Buffer.from(result.sheet, "base64"),
    png: Buffer.from(result.png, "base64"),
  }
}
