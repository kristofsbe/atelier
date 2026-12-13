import { Schema } from "effect"
import type { CDPSession, Page } from "playwright-core"

// Private, inert evidence. Keep this out of the public trace and tool responses.
const Event = Schema.Struct({
  ms: Schema.Int,
  document: Schema.optional(Schema.Int),
  id: Schema.Int,
  op: Schema.String,
  parent: Schema.optional(Schema.Int),
  before: Schema.optional(Schema.Int),
  tag: Schema.optional(Schema.String),
  attrs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  key: Schema.optional(Schema.String),
  value: Schema.optional(Schema.NullOr(Schema.String)),
  old: Schema.optional(Schema.NullOr(Schema.String)),
})
const SourceDocument = Schema.Struct({
  document: Schema.Int,
  ms: Schema.Int,
  html: Schema.optional(Schema.String),
  paused: Schema.optional(Schema.Boolean),
})
const Style = Schema.Struct({
  document: Schema.optional(Schema.Int),
  ms: Schema.Int,
  id: Schema.String,
  text: Schema.String,
})
export const SourceHistory = Schema.Struct({
  replayZeroMs: Schema.Int,
  html: Schema.optional(Schema.String),
  documents: Schema.optional(Schema.Array(SourceDocument)),
  styles: Schema.Array(Style),
  events: Schema.Array(Event),
  limited: Schema.Boolean,
})
export type SourceHistory = typeof SourceHistory.Type

// Shared with the inert response parser. No script bodies, URL payloads, form contents,
// data values, inline handlers, nonces, or comments. Never read live input properties.
const REDACT = String.raw`
  const exclude='script,noscript,template,textarea,input,option,select,datalist,[contenteditable],iframe,object,embed,meta'
  const clean=s=>s.replace(/url\((?!#)[^)]*\)/gi,'url(…)').replace(/(?:https?:\/\/|data:)[^\s"')<>]+/gi,'…').replace(/(?:bearer\s+|(?:password|token|secret|api[_-]?key)\s*[:=]\s*)[^\s"']+/gi,'…')
  const attr=(name,value)=>{
    if(value===null)return null
    if(!/^(?:id|class|style|role|width|height|x|y|x1|x2|y1|y2|cx|cy|rx|ry|r|viewBox|fill|stroke[-a-z]*|transform|opacity|clip-path|d|points|display|visibility|mask|filter|offset|pathLength|preserveAspectRatio|vector-effect|aria-hidden|hidden|open|media|type|rel|tabindex|direction|dir|lang|attributeName|from|to|dur|repeatCount)$/i.test(name))return ''
    return clean(value)
  }
`
export const SOURCE = `
  window.watchSource=()=>{
    ${REDACT}
    const ids=new WeakMap(),doc=window.docIndex||1
    let live=new WeakSet()
    let count=0,size=0
    const id=window.nodeId=n=>{
      if(!n)return 0
      if(!ids.has(n)){
        if(count>=999999){window.sourceLimited=true;return 0}
        ids.set(n,(doc-1)*1000000+(++count))
      }
      return ids.get(n)
    }
    const events=window.sourceEvents=[]
    window.sourceLimited=false
    // Keep structural events intact. When repeated geometry fills the budget,
    // thin intermediate attribute samples while retaining both ends of each run.
    const compact=()=>{
      const runs=new Map()
      for(const e of events){
        if(e.op!=='attribute' || !['d','transform','style','points','opacity','x','y'].includes(e.key))continue
        const k=e.id+':'+e.key
        const run=runs.get(k)
        if(!run || e.ms-run.last.ms>2000){
          runs.set(k,{last:e,count:1})
          continue
        }
        if(run.count%2===0)run.last.drop=true
        run.last=e
        run.count++
      }
      let n=0
      size=0
      for(const e of events){
        if(e.drop)continue
        events[n++]=e
        size+=JSON.stringify(e).length
      }
      window.sourceThinned=true
      events.length=n
    }
    const push=e=>{
      if(window.sourceLimited || window.paused)return
      e.document=doc
      if(e.op==='attribute'){
        if(e.value===e.old)return
        // Previous SVG paths are already present in the prior sample or insertion.
        if(e.key==='d' || e.key==='points')delete e.old
      }
      const length=JSON.stringify(e).length
      if(size+length>10000000 || events.length>=80000)compact()
      if(size+length>10000000 || events.length>=80000){window.sourceLimited=true;return}
      size+=length
      events.push(e)
    }
    const skip=n=>(n.nodeType!==1 && n.nodeType!==3) || (n.nodeType===1?n:n.parentElement)?.closest(exclude+",head title")
    let values=new WeakMap()
    const snapshot=(n,ms,parent,before,depth=0)=>{
      if(window.sourceLimited || skip(n) || live.has(n))return
      live.add(n)
      if(depth>100){window.sourceLimited=true;return}
      if(n.nodeType===3){
        push({ms,id:id(n),op:'insert',parent,before,tag:'#text',value:clean(values.get(n)?.get(null)??n.data)})
        return
      }
      const attrs=Object.fromEntries(n.getAttributeNames().map(k=>[k,attr(k,n.getAttribute(k))]))
      for(const [key,value] of values.get(n)??[]){
        if(value===null)delete attrs[key]
        else attrs[key]=attr(key,value)
      }
      push({ms,id:id(n),op:'insert',parent,before,tag:n.localName,attrs})
      for(let child=n.firstChild;child && !window.sourceLimited;child=child.nextSibling)snapshot(child,ms,id(n),0,depth+1)
    }
    if(document.documentElement && !window.paused)snapshot(document.documentElement,doc===1?0:window.elapsed(),0,0)
    const observer=new MutationObserver(records=>{
      if(window.stopped || window.sourceLimited){observer.disconnect();return}
      if(window.paused)return
      const ms=window.elapsed()
      // Mutation records expose the previous value. The next write in the same
      // microtask provides the intermediate value before the final live state.
      if(records.length>80000){window.sourceLimited=true;observer.disconnect();return}
      const next=new Map()
      values=new WeakMap()
      for(let i=records.length-1;i>=0;i--){
        const r=records[i]
        if(r.type==='childList' || skip(r.target))continue
        const n=r.target,k=r.attributeName
        if(!values.has(n))values.set(n,new Map())
        const map=values.get(n)
        next.set(r,map.has(k)?map.get(k):k?n.getAttribute(k):n.data)
        map.set(k,r.oldValue)
      }
      for(const r of records){
        if(window.sourceLimited)break
        const n=r.target
        if(n!==document && skip(n))continue
        if(r.type==='childList'){
          const parent=n===document?0:id(n)
          for(const child of r.removedNodes){
            if(!live.has(child))continue
            live.delete(child)
            push({ms,op:'remove',id:id(child),parent})
          }
          for(const child of r.addedNodes){
            if(skip(child))continue
            const before=r.nextSibling && !skip(r.nextSibling)?id(r.nextSibling):0

            snapshot(child,ms,parent,before)
          }
        }else if(r.type==='attributes'){
          const key=r.attributeName
          push({ms,op:'attribute',id:id(n),key,old:attr(key,r.oldValue),value:attr(key,next.get(r))})
        }else if(r.type==='characterData' && ids.has(n)){
          push({ms,op:'text',id:id(n),old:clean(r.oldValue||''),value:clean(next.get(r))})
        }
      }
    })
    observer.observe(document,{subtree:true,childList:true,attributes:true,attributeOldValue:true,characterData:true,characterDataOldValue:true})
    // Start a new baseline. A mutation's previous value can include private
    // transient state from the pause, so never carry queued records across it.
    window.resumeSource=()=>{
      if(window.stopped || window.sourceLimited || window.paused)return
      observer.takeRecords()
      live=new WeakSet()
      values=new WeakMap()
      const ms=window.elapsed()
      push({ms,id:0,op:'resume'})
      if(document.documentElement)snapshot(document.documentElement,ms,0,0)
    }
    // CSSOM insertRule and rule.style writes need not mutate a style element or
    // notify the DevTools CSS domain. Sample accessible rules without patching the site.
    const sheets=new WeakMap()
    const sampleRules=()=>{
      if(window.stopped || window.sourceLimited)return
      if(window.paused){setTimeout(sampleRules,200);return}
      const ms=window.elapsed()
      let budget=2048,chars=4000000
      const list=[...document.styleSheets,...document.adoptedStyleSheets]
      if(list.length>128)window.rulesLimited=true
      for(const sheet of list.slice(0,128)){
        let rules
        try{rules=sheet.cssRules}catch{continue}
        const old=sheets.get(sheet)
        const current=[]
        for(let i=0;i<rules.length;i++){
          if(--budget<0)break
          const text=rules[i].cssText
          if(text.length>100000){window.rulesLimited=true;continue}
          if((chars-=text.length)<0){window.rulesLimited=true;return}
          current[i]=text
          if(old && old[i]!==text)push({ms,op:'rule',id:id(sheet.ownerNode??sheet),key:String(i),value:clean(text)})
        }
        if(budget<0){window.rulesLimited=true;break}
        if(old && old.length>current.length)push({ms,op:'truncateRules',id:id(sheet.ownerNode??sheet),value:String(current.length)})
        sheets.set(sheet,current)
      }
      setTimeout(sampleRules,200)
    }
    requestAnimationFrame(sampleRules)
  }
`

// Parse only in the blank encoder, in an inert document with network requests blocked. Never pass response text as code.
const sanitize = `html=>{
  ${REDACT}
  const root=new DOMParser().parseFromString(html,'text/html')
  root.querySelectorAll(exclude).forEach(n=>n.remove())
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_COMMENT)
  const comments=[]
  while(walker.nextNode())comments.push(walker.currentNode)
  for(const n of comments)n.remove()
  for(const n of root.querySelectorAll('*')){
    for(const key of n.getAttributeNames()){
      const value=attr(key,n.getAttribute(key))
      if(!value && !key.startsWith('data-'))n.removeAttribute(key)
      else if(value!==n.getAttribute(key))n.setAttribute(key,value)
    }
  }
  return clean(root.documentElement.outerHTML)
}`

export async function collectSource(
  cdp: CDPSession,
  encoder: Page,
  first: boolean,
  now: () => number,
  documentNumber = () => 1,
  paused = () => false,
) {
  const styles: (typeof Style.Type)[] = []
  const documents = new Map<number, typeof SourceDocument.Type>()
  const pending = new Set<Promise<void>>()
  let limited = false,
    bytes = 0,
    htmlBytes = 0,
    stopped = false,
    requests = 0
  const collect = (task: Promise<void>) => {
    const p = task
      .catch(() => {
        limited = true
      })
      .finally(() => pending.delete(p))
    pending.add(p)
  }

  // Capture only permitted top-level HTML responses already fetched by Chrome.
  // Response bodies, styles and event budgets are shared by the entire recording.
  const { frameTree } = await cdp.send("Page.getFrameTree")
  const mainFrame = frameTree.frame.id
  const loading = new Map<string, number>()
  const responses = new Map<number, string>()
  await encoder.route("**/*", (route) => route.abort())
  cdp.on("Network.responseReceived", (e) => {
    if (
      stopped ||
      e.type !== "Document" ||
      e.frameId !== mainFrame ||
      e.response.status < 200 ||
      e.response.status >= 300
    )
      return
    const doc = documentNumber()
    if ((!first && doc === 1) || documents.has(doc)) return
    if (documents.size >= 128) {
      limited = true
      return
    }
    const skipped = paused()
    documents.set(doc, { document: doc, ms: now(), ...(skipped ? { paused: true } : {}) })
    if (skipped || !["text/html", "application/xhtml+xml"].includes(e.response.mimeType)) {
      limited = true
      return
    }
    loading.set(e.requestId, doc)
  })
  cdp.on("Network.loadingFinished", (e) => {
    const doc = loading.get(e.requestId)
    if (stopped || doc === undefined) return
    loading.delete(e.requestId)
    if (paused() || htmlBytes >= 2000000) {
      limited = true
      return
    }
    collect(
      (async () => {
        const body = await cdp.send("Network.getResponseBody", { requestId: e.requestId })
        const text = body.base64Encoded
          ? Buffer.from(body.body, "base64").toString("utf8")
          : body.body
        if (htmlBytes + text.length > 2000000) {
          limited = true
          return
        }
        htmlBytes += text.length
        responses.set(doc, text)
      })(),
    )
  })
  await cdp.send("Network.enable", {
    maxResourceBufferSize: 4000000,
    maxTotalBufferSize: 8000000,
  })

  const sheets = new Map<string, number>()
  const read = (id: string) => {
    const doc = sheets.get(id)
    if (stopped || paused() || doc === undefined || doc !== documentNumber()) return
    if (++requests > 256 || bytes >= 4000000 || pending.size > 64) {
      limited = true
      return
    }
    const ms = now()
    collect(
      cdp.send("CSS.getStyleSheetText", { styleSheetId: id }).then(({ text }) => {
        const safe = text
          .replace(/(?:bearer\s+|(?:password|token|secret|api[_-]?key)\s*[:=]\s*)[^\s;}]+/gi, "…")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/url\((?!#)[^)]*\)|(?:https?:\/\/|data:)[^\s"')<>]+/gi, "…")
        if (styles.findLast((s) => s.document === doc && s.id === id)?.text === safe) return
        bytes += safe.length
        if (bytes > 4000000) {
          limited = true
          return
        }
        styles.push({ document: doc, id, ms, text: safe })
      }),
    )
  }
  cdp.on("CSS.styleSheetAdded", ({ header }) => {
    if (stopped || header.origin !== "regular" || header.frameId !== mainFrame) return
    if (sheets.size >= 256) {
      limited = true
      return
    }
    sheets.set(header.styleSheetId, documentNumber())
    read(header.styleSheetId)
  })
  cdp.on("CSS.styleSheetRemoved", ({ styleSheetId }) => sheets.delete(styleSheetId))
  cdp.on("CSS.styleSheetChanged", ({ styleSheetId }) => read(styleSheetId))
  await cdp.send("DOM.enable")
  await cdp.send("CSS.enable")

  const finish = async (raw: unknown, partial: boolean, stopMs: number, replayZeroMs: number) => {
    stopped = true
    await Promise.all(pending)
    // Keep HTML parsing off the encoder's main thread while it is drawing frames.
    for (const [doc, text] of responses) {
      const entry = documents.get(doc)
      if (!entry || entry.ms > stopMs) continue
      const html = await encoder
        .evaluate<string>(`(${sanitize})(${JSON.stringify(text)})`)
        .catch(() => undefined)
      if (html !== undefined) documents.set(doc, { ...entry, html })
    }
    responses.clear()
    let chars = 0
    const events = []
    if (!Array.isArray(raw)) throw Error("Invalid source event list")
    for (const event of raw) {
      chars += JSON.stringify(event).length
      if (events.length >= 80000 || chars > 10000000) {
        limited = true
        break
      }
      events.push(event)
    }
    const html = documents.get(1)?.html
    const later = [...documents.values()].filter((d) => d.document > 1 && d.ms <= stopMs)
    return Schema.decodeUnknownSync(SourceHistory)({
      html,
      documents: later.length ? later : undefined,
      replayZeroMs,
      styles: styles.filter((s) => s.ms <= stopMs).sort((a, b) => a.ms - b.ms),
      events,
      limited:
        limited ||
        partial ||
        (first && html === undefined) ||
        later.some((d) => d.html === undefined),
    })
  }
  return Object.assign(finish, {
    resume: () => {
      for (const id of sheets.keys()) read(id)
    },
  })
}
