import type { CDPSession, Page } from "playwright-core"
import { type Box, RECORD_BYTES, RECORD_MS } from "../shared/contract.ts"

// CDP can return the native display scale even when devicePixelRatio is 1.
// Map the entire captured raster to the CSS rectangle before cropping or encoding.
export const still = async (cdp: CDPSession, encoder: Page, box: Box) => {
  const { data } = await cdp.send("Page.captureScreenshot", {
    format: "png",
    clip: { ...box, scale: 1 },
  })
  const png = await encoder.evaluate<string>(`(async()=>{
    const img=new Image()
    img.src="data:image/png;base64,${data}"
    await img.decode()
    const canvas=document.createElement("canvas")
    canvas.width=${box.width}
    canvas.height=${box.height}
    canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height)
    return canvas.toDataURL().split(",")[1]
  })()`)
  return Buffer.from(png, "base64")
}

export const stopReason = (
  ms: number,
  bytes: number,
  stopped: boolean,
): "manual" | "time" | "size" | undefined =>
  stopped ? "manual" : ms >= RECORD_MS ? "time" : bytes >= RECORD_BYTES ? "size" : undefined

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
      const video=new Blob(chunks)
      window.videoChunk=offset=>new Promise((ok,fail)=>{
        const reader=new FileReader()
        reader.onload=()=>ok(reader.result.split(',')[1])
        reader.onerror=()=>fail(Error("Could not read recording"))
        reader.readAsDataURL(video.slice(offset,offset+2097152))
      })
      resolve(video.size)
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
    canvas.getContext('2d').drawImage(img,0,0,width,height)
    if(recorder.state==='inactive')recorder.start(500)
    return bytes
  }
  window.finish=async (frames,poster,box)=>{
    recorder.stop()
    const out=document.createElement('canvas')
    const ctx=out.getContext('2d')
    out.width=box.width
    out.height=box.height
    ctx.drawImage(await image(poster),-box.x,-box.y,width,height)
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
  read: (bytes: number) => Promise<{ ms: number; stopped: boolean }>,
  stop: (duration: number, offset: number) => Promise<void>,
) => {
  const crop = { ...box, x: box.x - area.x, y: box.y - area.y }
  await encoder.evaluate(`(${SETUP})(${JSON.stringify(area)})`)
  let samples: string[] = []
  let stride = 1,
    last = "",
    poster = ""
  const frames: number[] = []
  let endedBy: ReturnType<typeof stopReason>
  let ms = 0,
    bytes = 0,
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
      navigate && !frames.length ? { ms: 0, stopped: false } : read(bytes),
    ])
    ms = Math.min(state.ms, RECORD_MS)
    endedBy = stopReason(ms, bytes, state.stopped)
    if (endedBy && frames.length > 1) break
    if (!frame) {
      await new Promise((resolve) => setTimeout(resolve, 16))
      continue
    }
    failures = 0
    last = frame.data
    if (!poster || (navigate && (ms < 450 || frames.length === 1))) poster = last
    bytes = await encoder.evaluate<number>(`window.appendFrame("${last}")`)
    if (frames.length % stride === 0) samples.push(last)
    frames.push(ms)
    if (frames.length === 1) await navigate?.()
    if (samples.length > 24) {
      samples = samples.filter((_, i) => i % 2 === 0)
      stride *= 2
    }
    endedBy = stopReason(ms, bytes, state.stopped)
    const wait = 1000 / 30 - (performance.now() - before)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  } while (!endedBy || frames.length < 2)
  await stop(ms, frames[0] ?? 0)
  if (samples.at(-1) !== last) samples.push(last)
  if (samples.length > 12)
    samples = Array.from(
      { length: 12 },
      (_, i) => samples[Math.round((i * (samples.length - 1)) / 11)] ?? last,
    )
  const result = await encoder.evaluate<{ video: number; sheet: string; png: string }>(
    `window.finish(${JSON.stringify(samples)},"${poster}",${JSON.stringify(crop)})`,
  )
  if (!result.video) throw new Error("Recording was empty. Try a longer recording.")
  // Keep individual CDP messages small even at the safety limit.
  const video = Buffer.alloc(result.video)
  for (let offset = 0; offset < video.length; offset += 2097152) {
    const chunk = await encoder.evaluate<string>(`window.videoChunk(${offset})`)
    video.write(chunk, offset, "base64")
  }
  return {
    endedBy,
    ms,
    frames,
    video,
    sheet: Buffer.from(result.sheet, "base64"),
    png: Buffer.from(result.png, "base64"),
  }
}
