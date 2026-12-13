import { Schema } from "effect"
import type { CDPSession, Page } from "playwright-core"

// Private, inert evidence. Keep this out of the public trace and tool responses.
const Event = Schema.Struct({
  ms: Schema.Int,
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
export const SourceHistory = Schema.Struct({
  replayZeroMs: Schema.Int,
  html: Schema.optional(Schema.String),
  styles: Schema.Array(Schema.Struct({ ms: Schema.Int, id: Schema.String, text: Schema.String })),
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
    const ids=new WeakMap(),live=new WeakSet()
    let count=0,size=0
    const id=window.nodeId=n=>{
      if(!n)return 0
      if(!ids.has(n))ids.set(n,++count)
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
      if(window.sourceLimited)return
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
    if(document.documentElement)snapshot(document.documentElement,0,0,0)
    const observer=new MutationObserver(records=>{
      if(window.stopped || window.sourceLimited){observer.disconnect();return}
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
    // CSSOM insertRule and rule.style writes need not mutate a style element or
    // notify the DevTools CSS domain. Sample accessible rules without patching the site.
    const sheets=new WeakMap()
    const sampleRules=()=>{
      if(window.stopped || window.sourceLimited)return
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
) {
  const styles: { ms: number; id: string; text: string }[] = []
  let limited = false,
    bytes = 0,
    stopped = false,
    requests = 0
  let response: string | undefined
  const pending = new Set<Promise<void>>()
  const collect = (task: Promise<void>) => {
    const p = task
      .catch(() => {
        limited = true
      })
      .finally(() => pending.delete(p))
    pending.add(p)
  }
  if (first) {
    await encoder.route("**/*", (route) => route.abort())
    let main: string | undefined
    cdp.on("Network.responseReceived", (e) => {
      if (e.type === "Document" && !main) main = e.requestId
    })
    cdp.on("Network.loadingFinished", (e) => {
      if (stopped || e.requestId !== main) return
      collect(
        (async () => {
          const body = await cdp.send("Network.getResponseBody", { requestId: e.requestId })
          const text = body.base64Encoded
            ? Buffer.from(body.body, "base64").toString("utf8")
            : body.body
          if (text.length > 2000000) {
            limited = true
            return
          }
          response = text
        })(),
      )
    })
    await cdp.send("Network.enable", {
      maxResourceBufferSize: 4000000,
      maxTotalBufferSize: 8000000,
    })
  }
  const read = (id: string) => {
    if (stopped) return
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
        if (styles.findLast((s) => s.id === id)?.text === safe) return
        bytes += safe.length
        if (bytes > 4000000) {
          limited = true
          return
        }
        styles.push({ id, ms, text: safe })
      }),
    )
  }
  cdp.on("CSS.styleSheetAdded", ({ header }) => {
    if (header.origin === "regular") read(header.styleSheetId)
  })
  cdp.on("CSS.styleSheetChanged", ({ styleSheetId }) => read(styleSheetId))
  await cdp.send("DOM.enable")
  await cdp.send("CSS.enable")
  return async (events: unknown, partial: boolean, stopMs: number, replayZeroMs: number) => {
    stopped = true
    await Promise.all(pending)
    const html =
      response === undefined
        ? undefined
        : await encoder
            .evaluate<string>(`(${sanitize})(${JSON.stringify(response)})`)
            .catch(() => undefined)
    return Schema.decodeUnknownSync(SourceHistory)({
      html,
      replayZeroMs,
      styles: styles.filter((s) => s.ms <= stopMs),
      events,
      limited: limited || partial || (first && html === undefined),
    })
  }
}
