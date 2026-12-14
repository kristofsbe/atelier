import { randomBytes } from "node:crypto"
import { Schema } from "effect"
import { DrawStats, Graphics, graphicsLimit, shaderFeatures } from "../shared/graphics.ts"

// These are lexical hints, including declarations and inactive code. Keep only
// a bit per feature, with no arbitrary tokens, source snippets or hashes.
const hints: Record<(typeof shaderFeatures)[number], RegExp> = {
  time: /\b(?:[ui]_?)?(?:time|elapsedTime|deltaTime)\b/i,
  trigonometry: /\b(?:sin|cos|tan|asin|acos|atan)\s*\(/,
  "texture sampling": /\b(?:texture\w*|texelFetch\w*)\s*\(/,
  noise: /\b(?:[csp]?noise\w*|fbm|simplex\w*|perlin\w*)\s*\(/i,
  discard: /\bdiscard\b/,
  lighting: /\b(?:light\w*|\w*Light|diffuse\w*|specular\w*|irradiance|radiance)\b/i,
  branches: /\b(?:if|switch)\s*\(|\?/,
  loops: /\b(?:for|while)\s*\(/,
}

// Installed before author scripts only for an explicitly instrumented fresh visit.
// No host binding, context creation, GPU queries or source export. Observe
// calls after native dispatch and preserve native return values and exceptions.
export function graphicsProbe() {
  const channel = JSON.stringify(randomBytes(16).toString("hex"))
  const main = String.raw`
  if(window===window.top)(()=>{
    const channel=${channel}
    const apply=Reflect.apply, own=Object.getOwnPropertyDescriptor
    const dispatch=EventTarget.prototype.dispatchEvent, EventType=CustomEvent
    const encode=JSON.stringify, finite=Number.isFinite, isArray=Array.isArray, isView=ArrayBuffer.isView
    const data=(o,k)=>o && own(o,k)?.value
    const states=new Map(), locations=new WeakMap(), stages=new WeakMap()
    const attachments=new WeakMap(), programs=new WeakMap()
    const features=new WeakMap(), patterns=[${shaderFeatures.map((name) => hints[name]).join(",")}]
    let paused=false, limited=false, slots=0, baseline=0, remainingChars=1000000
    function observe(proto,key,after){
      const native=proto[key]
      if(typeof native!=='function')return
      proto[key]=function(){
        const result=apply(native,this,arguments)
        if(!paused)try{after(this,arguments,result)}catch{limited=true}
        return result
      }
    }
    function reset(s){
      s.seen=new WeakSet()
      s.stats={__proto__:null,version:s.version,draws:0,indexed:0,instanced:0,triangles:0,
        programs:0,vertexShaders:0,fragmentShaders:0,vertexFeatures:0,fragmentFeatures:0,
        uniforms:0,changed:0,matrices:0,transforms:0,translations:0,basisChanges:0,
        views:0,projections:0,cameraPositions:0,camera:0,fov:0,zoomPercent:0,scene:0,children:0}
    }
    function state(gl,version,canvas){
      let s=states.get(gl)
      if(!s){
        if(states.size>=8){limited=true;return}
        s={version,canvas:apply(canvas,gl,[]),program:null}
        reset(s)
        states.set(gl,s)
      }
      return s
    }
    function shader(stats,s,shader){
      if(!shader || s.seen.has(shader))return
      s.seen.add(shader)
      if(stages.get(shader)===35633){
        stats.vertexShaders++
        stats.vertexFeatures|=features.get(shader)||0
      }
      if(stages.get(shader)===35632){
        stats.fragmentShaders++
        stats.fragmentFeatures|=features.get(shader)||0
      }
    }
    // Compare one tuple per location locally. Do not retain arrays supplied by
    // the site, inspect textures or send numeric uniform values to the observer.
    function uniform(stats,a,matrix,vector,n){
      if(stats.uniforms>=8192){limited=true;return}
      stats.uniforms++
      if(matrix)stats.matrices++
      const loc=locations.get(a[0])
      if(!loc)return
      const start=matrix?2:1, v=vector?a[start]:a
      const typed=vector && isView(v)
      if(vector && !typed && !isArray(v))return
      const offset=vector?(a[start+1]??0):1
      if(typeof offset!=='number' || offset<0 || offset>1000000)return
      const values=[]
      let changed=false, translation=false, basis=false
      for(let i=0;i<n;i++){
        const value=typed?v[offset+i]:data(v,offset+i)
        if(!finite(value))return
        if(loc.baseline===baseline && loc.values[i]!==value){
          changed=true
          if(matrix && n===16 && (loc.kind===1 || loc.kind===4)){
            if(i>=12 && i<=14)translation=true
            if(i<12 && i%4!==3)basis=true
          }
        }
        values[i]=value
      }
      loc.values=values
      loc.baseline=baseline
      if(!changed)return
      stats.changed++
      if(matrix)stats.transforms++
      if(translation)stats.translations++
      if(basis)stats.basisChanges++
      if(loc.kind===1)stats.views++
      if(loc.kind===2)stats.projections++
      if(loc.kind===3)stats.cameraPositions++
    }
    function install(proto,version){
      const canvas=own(proto,'canvas').get
      const get=gl=>state(gl,version,canvas)
      observe(proto,'createShader',(_,a,shader)=>{
        if(shader && (a[0]===35633 || a[0]===35632))stages.set(shader,a[0])
      })
      observe(proto,'shaderSource',(_,a)=>{
        if(!a[0] || typeof a[1]!=='string')return
        const size=Math.min(remainingChars,65536,a[1].length)
        if(size<a[1].length)limited=true
        remainingChars-=size
        const text=a[1].slice(0,size).replace(/\/\/[^\n\r]*|\/\*[\s\S]*?(?:\*\/|$)/g,' ')
        let mask=0
        for(let i=0;i<patterns.length;i++)if(patterns[i].test(text))mask|=1<<i
        features.set(a[0],mask)
      })
      for(const key of ['attachShader','detachShader']){
        observe(proto,key,(_,a)=>{
          const stage=stages.get(a[1])
          if(!stage)return
          const pair=attachments.get(a[0])||{__proto__:null}
          pair[stage]=key==='attachShader'?a[1]:null
          attachments.set(a[0],pair)
        })
      }
      // Detaching a shader after linking does not change the linked program.
      observe(proto,'linkProgram',(_,a)=>{
        const pair=attachments.get(a[0])
        if(pair)programs.set(a[0],{__proto__:null,...pair})
      })
      observe(proto,'useProgram',(gl,a)=>{
        const s=get(gl)
        if(s)s.program=a[0]
      })
      observe(proto,'getUniformLocation',(_,a,loc)=>{
        if(!loc)return
        if(slots++>=4096){limited=true;return}
        const name=a[1]
        const kind=name==='viewMatrix'?1:name==='projectionMatrix'?2:name==='cameraPosition'?3:
          name==='modelMatrix' || name==='modelViewMatrix'?4:0
        locations.set(loc,{kind,baseline:-1})
      })
      for(const key of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){
        const indexed=key.includes('Elements'),instanced=key.endsWith('Instanced')
        observe(proto,key,(gl,a)=>{
          const s=get(gl)
          if(!s)return
          const t=s.stats
          if(t.draws>=100000){limited=true;return}
          t.draws++
          if(indexed)t.indexed++
          if(instanced)t.instanced++
          if(a[0]===4 || a[0]===5 || a[0]===6)t.triangles++
          const p=s.program
          if(p && !s.seen.has(p)){
            s.seen.add(p)
            t.programs++
            const pair=programs.get(p)
            shader(t,s,pair?.[35633])
            shader(t,s,pair?.[35632])
          }
        })
      }
      for(const key of Object.getOwnPropertyNames(proto)){
        const match=/^uniform(Matrix)?([1-4])(?:x([2-4]))?(?:f|i|ui)(v?)$/.exec(key)
        if(!match)continue
        const matrix=!!match[1], vector=!!match[4]
        const size=+match[2]*(matrix?+(match[3]||match[2]):1)
        observe(proto,key,(gl,a)=>{
          if(!a[0])return
          const s=get(gl)
          if(s)uniform(s.stats,a,matrix,vector,size)
        })
      }
    }
    for(const [type,version] of [[window.WebGLRenderingContext,1],[window.WebGL2RenderingContext,2]]){
      if(type)try{install(type.prototype,version)}catch{limited=true}
    }
    // Read only own data properties on conventional exposed globals. Never
    // enumerate site objects, call accessors, traverse children or copy names.
    function exposed(t){
      const camera=data(window,'camera'),scene=data(window,'scene')
      if(data(camera,'isCamera')===true){
        t.camera=data(camera,'isPerspectiveCamera')===true?1:data(camera,'isOrthographicCamera')===true?2:3
        const fov=data(camera,'fov'),zoom=data(camera,'zoom')
        if(t.camera===1 && finite(fov) && fov>0 && fov<=180)t.fov=Math.round(fov)
        if(finite(zoom) && zoom>0 && zoom<=10000)t.zoomPercent=Math.round(zoom*100)
      }
      if(data(scene,'isScene')===true){
        const children=data(scene,'children')
        if(isArray(children)){
          t.scene=1
          t.children=Math.min(1000000,data(children,'length'))
        }
      }
    }
    function emit(target,detail){
      apply(dispatch,target,[new EventType(channel+'stats',{detail})])
    }
    addEventListener(channel,e=>{
      for(const s of states.values()){
        if(!paused && s.stats.draws){
          try{exposed(s.stats)}catch{limited=true}
          emit(s.canvas,encode(s.stats))
        }
        reset(s)
      }
      if(e.detail!==0){
        paused=e.detail===1
        baseline++
        for(const s of states.values())s.program=null
      }
      emit(window,limited?'partial':'ok')
    },true)
  })()
  `
  // Only accept a synchronous reply on a visible main-document canvas. A site
  // can interfere with its own observations. Treat even this channel as hostile.
  const isolated = `
    (()=>{
      const channel=${channel}, fields=${JSON.stringify(Object.keys(DrawStats.fields))}
      const windows=[]
      let start=window.elapsed(), end=start, reading=false, ack=false, remaining=0
      const result=window.graphics={windows,limited:false}
      addEventListener(channel+'stats',e=>{
        if(!reading || --remaining<0 || !(e instanceof CustomEvent))return
        const payload=e.detail, node=e.target
        if(node===window){
          ack=payload==='ok'
          return
        }
        if(window.paused || !(node instanceof HTMLCanvasElement) || typeof payload!=='string' || payload.length>768 ||
            !window.visibleBox(node))return
        if(windows.length>=${graphicsLimit}){result.limited=true;return}
        let parsed
        try{parsed=JSON.parse(payload)}catch{return}
        const entry={ms:start,endMs:end,document:window.docIndex,nodeId:window.nodeId(node)}
        for(const field of fields){
          const n=parsed?.[field]
          if(!Number.isInteger(n) || n<0 || n>1000000)return
          entry[field]=n
        }
        if(entry.draws && (entry.version===1 || entry.version===2) && entry.camera<=3 && entry.scene<=1 &&
           entry.vertexFeatures<=255 && entry.fragmentFeatures<=255 && entry.fov<=180)
          windows.push(entry)
      },true)
      const flush=window.flushGraphics=(mode=0)=>{
        end=window.elapsed()
        reading=true
        ack=false
        remaining=9
        window.dispatchEvent(new CustomEvent(channel,{detail:mode}))
        reading=false
        if(!ack)result.limited=true
        start=end
      }
      if(window.paused)flush(1)
      setInterval(()=>{if(!window.paused && !window.stopped)flush()},250)
    })()
  `
  const windows: Graphics["windows"][number][] = []
  let limited = false
  return {
    main,
    isolated,
    append(raw: unknown) {
      const result = Schema.decodeUnknownOption(Graphics)(raw)
      if (result._tag === "None") {
        limited = true
        return
      }
      const room = graphicsLimit - windows.length
      limited ||= result.value.limited || result.value.windows.length > room
      windows.push(...result.value.windows.slice(0, room))
    },
    finish: () => ({ windows, limited }),
  }
}
