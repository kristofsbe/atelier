// CDP isolated world. No project data, page bindings or extension privileges.
// Install before site scripts, including on the fresh first visit.
export const GUARDS = `
  window.handlers=Object.create(null)
  window.navigation?.addEventListener('navigate',e=>{if(e.cancelable)e.preventDefault()})
  window.samples=[]
  window.pointer=[]
  window.elapsed=()=>Math.round(performance.now()-window.began)
  window.recording=false
  window.stopped=false
  for(const type of ['wheel','scroll','pointermove','dragstart','pointerdown','pointerup','mousedown','mouseup','click','auxclick','keydown','beforeinput','paste','drop','submit','contextmenu']){
    window.addEventListener(type,e=>{
      if(window.recording && !window.stopped){
        if(type==='keydown' && e.isTrusted && e.key===' ' && !e.repeat)window.stopped=true
        if(e.isTrusted && type.startsWith('pointer') && !e.target.closest?.('input,textarea,select,[contenteditable]') && window.pointer.length<8000){
          const ms=window.elapsed()
          const last=window.pointer.at(-1)
          if(type!=='pointermove' || !last || ms-last.ms>=16)window.pointer.push({ms,x:e.clientX+scrollX,y:e.clientY+scrollY,buttons:e.buttons})
        }
        if(type==='click' && e.target.closest?.('a,area'))e.preventDefault()
        if(['pointerdown','pointerup','pointermove','mousedown','mouseup','click','dragstart','scroll'].includes(type)
          && !e.target.closest?.('input,textarea,select,[contenteditable]'))return
      }else if(window.handlers[type]){
        window.handlers[type](e)
        return
      }else if(['wheel','scroll','pointermove'].includes(type))return
      e.preventDefault()
      e.stopImmediatePropagation()
    },{capture:true,passive:false})
  }
  window.begin=()=>{
    window.began=performance.now()
    window.recording=true
    let bytes=0,previous=''
    const update=()=>{
      if(window.stopped || bytes>10000000)return
      const value=window.sample?.()
      if(value){
        const ms=window.elapsed()
        const text=JSON.stringify(value)
        if(text!==previous || ms-window.samples.at(-1).ms>=200){
          previous=text
          bytes+=text.length
          window.samples.push({...value,ms})
        }
      }
      requestAnimationFrame(update)
    }
    requestAnimationFrame(update)
    const title=()=>{document.title='Recording · Space to stop'}
    if(document.documentElement)title()
    else document.addEventListener('DOMContentLoaded',title,{once:true})
  }
`

// Capture visual properties only. Never serialize page text, arbitrary attributes or markup.
export const TRACKER = `
  window.track=(node,selector)=>{
    window.sample=()=>{
      if(!node?.isConnected && selector)node=document.querySelector(selector)
      if(!node || !node.isConnected)return null
      const {x,y,width,height}=node.getBoundingClientRect()
      const style=getComputedStyle(node)
      const css={}
      for(const key of ['transform','transformOrigin','translate','rotate','scale','opacity','transition','animation','color','backgroundColor','fill','stroke']){
        const value=style[key]
        if(value && !/url\\(|["']/.test(value))css[key]=value.slice(0,200)
      }
      for(const [i,a] of node.getAnimations().slice(0,3).entries()){
        const timing=a.effect?.getComputedTiming()
        if(!timing)continue
        const {duration,delay,easing,progress}=timing
        css['animation '+(i+1)]=JSON.stringify({property:a.transitionProperty,duration,delay,easing,progress,ms:a.currentTime})
      }
      const svg=[]
      for(const el of [node,...node.querySelectorAll('g[transform],path')]){
        if(!(el instanceof SVGElement))continue
        const transform=el.getAttribute('transform')||''
        const d=el.getAttribute('d')||''
        svg.push({node:el.localName,transform:/^[a-zA-Z0-9.,() +_-]+$/.test(transform)?transform.slice(0,120):'',
          d:/^[mMlLhHvVcCsSqQtTaAzZeE0-9., +_-]+$/.test(d)?d.slice(0,256):''})
        if(svg.length===6)break
      }
      return {box:{x:x+scrollX,y:y+scrollY,width,height},css,svg}
    }
  }
`

export const PICKER = `(initial) => new Promise(resolve => {
  const host = document.createElement('div')
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important'
  document.documentElement.append(host)
  const root = host.attachShadow({mode:'closed'})
  const outline = document.createElement('div')
  outline.style.cssText = 'position:fixed;outline:2px solid #6657ee;background:#6556ff15;pointer-events:none'
  const bar = document.createElement('div')
  bar.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;white-space:nowrap;padding:8px 10px;background:#222230;color:white;font:14px system-ui;border-radius:12px;box-shadow:0 6px 32px #0004;pointer-events:auto'
  root.append(outline,bar)
  const label=document.createElement('span')
  label.style.cssText='padding:0 8px;width:278px;overflow:hidden;text-overflow:ellipsis;white-space:pre'
  bar.append(label)
  let start, locked=initial, hover, node, done=false
  const toRect=(r)=> {
    const x=Math.max(0,Math.floor(r.left)), y=Math.max(0,Math.floor(r.top))
    const width=Math.min(innerWidth,Math.ceil(r.right))-x
    const height=Math.min(innerHeight,6000-scrollY,Math.ceil(r.bottom))-y
    return width>0 && height>0 ? {x:x+scrollX,y:y+scrollY,width,height}:null
  }
  const screen=()=>toRect({left:0,top:0,right:innerWidth,bottom:innerHeight})
  const describe=el=>{
    const names=[...el.classList].filter(s=>/^[a-z][a-z-]{0,30}$/.test(s)).slice(0,2)
    const data=el.getAttributeNames().filter(s=>/^data-[a-z-]{1,24}$/.test(s)).slice(0,2)
    return el.localName+names.map(s=>'.'+s).join('')+data.map(s=>'['+s+']').join('')
  }
  const selector=el=>{
    const named=describe(el)
    if(/^[a-z][a-z0-9-]*$/.test(el.localName)){
      for(const attr of el.getAttributeNames().filter(s=>/^data-[a-z-]{1,24}$/.test(s))){
        const key=el.localName+'['+attr+']'
        if(document.querySelectorAll(key).length===1)return key
      }
      if(document.querySelectorAll(named).length===1)return named
    }
    const parts=[]
    while(el && el!==document.documentElement && parts.length<40){
      let index=1
      for(let p=el.previousElementSibling;p;p=p.previousElementSibling)if(p.localName===el.localName)index++
      parts.unshift(CSS.escape(el.localName)+':nth-of-type('+index+')')
      el=el.parentElement
    }
    return parts.join('>')
  }
  const draw=()=>{
    const r=locked || hover
    outline.style.display=r?'block':'none'
    if(r) Object.assign(outline.style,{left:(r.x-scrollX)+'px',top:(r.y-scrollY)+'px',width:r.width+'px',height:r.height+'px'})
    const text=locked ? (node?describe(node)+' · ':'')+locked.width+'×'+locked.height :
      scrollY>=6000?'Outside first 6000 px':'Click an element or drag a box'
    label.textContent=text+'\\nInteract while recording · Space to stop'
    still.hidden=area.hidden=!locked
    reset.hidden=!locked && !node
    parent.hidden=!node || !node.parentElement
    view.hidden=!screen()
  }
  const follow=()=>{
    if(done || !node)return
    locked=toRect(node.getBoundingClientRect())
    draw()
    requestAnimationFrame(follow)
  }
  const finish=action=>{
    if(done || (action!=='cancel' && !screen()))return
    done=true
    host.remove()
    if(action==='area' || action==='view')window.begin()
    if(node)window.track(node,selector(node))
    resolve(action==='cancel'?null:{action,box:locked||screen(),viewport:screen(),
      element:node?describe(node):undefined,selector:node?selector(node):undefined})
  }
  const button=(name,fn)=>{
    const b=document.createElement('button')
    b.type='button'
    b.textContent=name
    b.style.cssText='font:600 13px system-ui;border:0;border-radius:7px;padding:8px 12px;color:#232132;background:#f6f5ff;cursor:pointer'
    b.addEventListener('click',e=>{if(e.isTrusted)fn()})
    bar.append(b)
    return b
  }
  const parent=button('Parent',()=>{node=node.parentElement})
  const still=button('Use still',()=>finish('still'))
  const area=button('Record area',()=>finish('area'))
  const view=button('Record view',()=>finish('view'))
  view.title='Keep the whole visible page in frame. Press Space to stop.'
  button('Record from start',()=>finish('start')).title='Record the first visit in a fresh window'
  const reset=button('Reselect',()=>{node=locked=hover=null;draw()})
  button('Cancel',()=>finish('cancel'))
  const block=e=>{e.preventDefault();e.stopImmediatePropagation()}
  const listen=(name,fn)=>window.handlers[name]=fn
  // SVG artwork often ignores pointer events and sits inside a zero-size HTML wrapper.
  const target=e=>{
    let hit=document.elementFromPoint(e.clientX,e.clientY)
    if(hit===host)return null
    let best=Infinity
    for(const g of document.querySelectorAll('svg g')){
      const r=g.getBoundingClientRect()
      if(!r.width || !r.height || r.left>e.clientX || r.right<e.clientX || r.top>e.clientY || r.bottom<e.clientY || !g.checkVisibility())continue
      const score=r.width*r.height*(g.getAttributeNames().some(k=>k.startsWith('data-'))?0.01:1)
      if(score<best){best=score;hit=g}
    }
    return hit
  }
  const dragged=e=>start && Math.hypot(start.x-e.clientX,start.y-e.clientY)>3
    ?toRect({left:Math.min(start.x,e.clientX),top:Math.min(start.y,e.clientY),right:Math.max(start.x,e.clientX),bottom:Math.max(start.y,e.clientY)}):null
  listen('pointermove',e=>{
    if(done || locked || !e.isTrusted)return
    const el=target(e)
    hover=dragged(e)||(el && toRect(el.getBoundingClientRect()))
    draw()
  })
  listen('pointerdown',e=>{
    if(e.target===host)return
    block(e)
    if(!done && !locked && e.isTrusted && !e.button)start={x:e.clientX,y:e.clientY}
  })
  listen('pointerup',e=>{
    if(e.target===host && !start)return
    block(e)
    if(!start || !e.isTrusted)return
    locked=dragged(e)
    node=locked?null:target(e)
    start=null
    if(node)follow()
    else draw()
  })
  for(const name of ['click','auxclick','contextmenu','mousedown','mouseup','submit','drop','paste','beforeinput','dragstart']){
    listen(name,e=>{if(e.target!==host)block(e)})
  }
  listen('keydown',e=>{
    block(e)
    if(!e.isTrusted)return
    if(e.key==='Escape')finish('cancel')
    if(!done && e.key==='Enter' && locked)finish('still')
  })
  listen('wheel',e=>{if(done || start)block(e)})
  listen('scroll',()=>{
    if(done)return
    const r=screen()
    if(locked && (!r || locked.y<r.y || locked.y+locked.height>r.y+r.height))locked=null
    hover=null
    draw()
  })
  if(locked) {
    scrollTo({top:Math.max(0,locked.y+locked.height/2-innerHeight/2),behavior:'instant'})
    if(locked.height>innerHeight)locked=null
  }
  draw()
})`
