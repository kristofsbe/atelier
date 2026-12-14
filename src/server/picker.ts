import { PAGE_HEIGHT_LIMIT, RECORD_BYTES, RECORD_MS, recordingLimits } from "../shared/contract.ts"
import { COLOR_HEX, LINK_FACTS_SCRIPT } from "./linkFacts.ts"
// CDP isolated world. No project data, page bindings or extension privileges.
// Install before site scripts, including on the fresh first visit.
export const GUARDS = `
  window.handlers=Object.create(null)
  window.permit=null
  window.choice=undefined
  window.picking=false
  window.docIndex=1
  window.baseX=window.baseY=undefined
  window.samples=[]
  window.pointer=[]
  window.elapsed=()=>Math.round(performance.now()-window.began)
  window.recording=false
  window.stopped=false
  window.paused=false
  window.blockedLink=false
  // Only an actual link click grants a single document navigation. The host
  // checks and consumes the permission again before allowing the request.
  {
    let gesture=0,departure=null
    window.pendingLink=null
    window.depart=url=>{
      if(url!==window.pendingLink)return
      window.pendingLink=null
      departure=url
      try{location.assign(url)}finally{departure=null}
    }
    const safe=url=>{
      try{
        const u=new URL(url,document.baseURI)
        return u.protocol==='https:' && u.origin===location.origin && !u.username && !u.password ? u.href : null
      }catch{return null}
    }
    const block=e=>{e.preventDefault();e.stopImmediatePropagation()}
    const rejectLink=()=>{
      window.blockedLink=true
      window.handlers.blocked?.()
    }
    window.navigation?.addEventListener('navigate',e=>{
      const url=safe(e.destination.url)
      const permit=window.permit
      const direct=permit && permit.url===url && Date.now()-permit.at<2000
      // Client-side routers also use buttons and pushState. These changes
      // never authorize a subsequent network request.
      if(url && !e.formData && e.downloadRequest==null){
        if(departure===url)return
        if(e.destination.sameDocument && (direct || url===location.href || Date.now()-gesture<1500)){
          window.permit=null
          return
        }
        // Chrome suspends renderer commands once a real navigation starts.
        // Defer this exact link until the host has saved the outgoing evidence.
        if(direct && e.cancelable){
          window.pendingLink=url
          window.permit=null
        }
      }
      if(e.cancelable)block(e)
      if(!url)rejectLink()
    })
    for(const type of ['wheel','scroll','pointermove','dragstart','pointerdown','pointerup','mousedown','mouseup','click','auxclick','keydown','beforeinput','paste','drop','submit','contextmenu']){
      window.addEventListener(type,e=>{
        if(!window.recording && window.handlers[type]?.(e))return
        if(type==='scroll' || type==='wheel')return
        if(type==='keydown' && e.isTrusted && window.recording && e.key===' ' && !e.repeat)window.stopped=true
        const path=e.composedPath()
        if(path.some(el=>el.matches?.('form,input,textarea,select,option,label,[contenteditable]')))return block(e)
        if(type==='keydown' && e.isTrusted && !e.metaKey && !e.ctrlKey && !e.altKey &&
          ['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key))return
        if(!e.isTrusted || window.stopped ||
          !['pointerdown','pointerup','pointermove','mousedown','mouseup','click','dragstart'].includes(type))return block(e)
        if(type==='click'){
          gesture=0
          window.permit=null
          const link=path.find(el=>el.matches?.('a[href],area[href],svg a'))
          if(e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)return block(e)
          if(link){
            const url=safe(link.getAttribute('href')??link.getAttribute('xlink:href')??'')
            const target=link.getAttribute('target')??document.querySelector('base[target]')?.target
            if(!url || link.hasAttribute('download') || target && target.toLowerCase()!=='_self'){
              if(!url)rejectLink()
              return block(e)
            }
            window.permit={url,at:Date.now()}
          }
          gesture=Date.now()
        }
        if(window.recording && !window.paused && type.startsWith('pointer') && window.pointer.length<8000){
          const ms=window.elapsed()
          const last=window.pointer.at(-1)
          if(type!=='pointermove' || !last || ms-last.ms>=16)window.pointer.push({ms,x:e.clientX+window.baseX,y:e.clientY+window.baseY,buttons:e.buttons})
        }
      },{capture:true,passive:false})
    }
  }
  window.begin=(area,epoch)=>{
    window.baseX??=Math.round(scrollX)
    window.baseY??=Math.round(scrollY)
    window.area=area||{x:0,y:0,width:innerWidth,height:innerHeight}
    window.began=epoch===undefined?performance.now():epoch-performance.timeOrigin
    if(epoch!==undefined)window.documentMs=window.elapsed()
    window.watchSource()
    window.followChanges()
    window.recording=true
    let bytes=0,previous=''
    const update=()=>{
      if(window.stopped)return
      if(bytes>10000000){window.limited=true;return}
      const value=!window.paused && window.sample?.()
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
    // The Chrome tab is outside the viewport. Never draw the timer into a frame.
    window.updateTitle=bytes=>{
      if(!document.head)return
      const clock=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
      const seconds=Math.max(0,Math.floor(window.elapsed()/1000))
      const left=Math.max(0,${RECORD_MS / 1000}-seconds)
      const mb=Math.ceil((${RECORD_BYTES}-bytes)/1000000)
      const text=window.stopped?'Saving recording…':window.paused?'Paused · Space saves':
        (mb<=12?'🟠 '+mb+' MB left':left<=60?'🟠 '+clock(left)+' left':'🔴 '+clock(seconds)+'/'+clock(${RECORD_MS / 1000}))+' · Space saves'
      if(document.title!==text)document.title=text
    }
    window.updateTitle(0)
  }
`

// Capture visual properties only. Never serialize page text, arbitrary attributes or markup.
export const TRACKER = `
  window.track=(node,selector)=>{
    window.sample=()=>{
      if(!node?.isConnected && selector)node=document.querySelector(selector)
      if(!node || !node.isConnected)return null
      window.pickedNode??=window.nodeId(node)
      const box=window.visibleBox(node)
      return box?window.visual(node,box,true):null
    }
  }
`

export const PICKER = String.raw`(initial) => new Promise(resolve => {
  const host = document.createElement('div')
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important'
  document.documentElement.append(host)
  const root = host.attachShadow({mode:'closed'})
  const outline = document.createElement('div')
  outline.style.cssText = 'position:fixed;outline:2px solid #6657ee;background:#6556ff15;pointer-events:none'
  const bar = document.createElement('div')
  bar.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;width:max-content;max-width:calc(100vw - 48px);flex-wrap:wrap;justify-content:center;align-items:center;gap:6px;white-space:nowrap;padding:8px 10px;background:#222230;color:white;font:14px system-ui;border-radius:12px;box-shadow:0 6px 32px #0004;pointer-events:auto'
  root.append(outline,bar)
  const label=document.createElement('span')
  label.style.cssText='padding:0 8px;width:235px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:pre'
  bar.append(label)
  let start, locked=initial, hover, node, hit, done=false, mode='Browse', notice=''
  const toRect=(r)=> {
    const x=Math.max(0,Math.floor(r.left)), y=Math.max(0,Math.floor(r.top))
    const width=Math.min(innerWidth,1440-Math.round(scrollX),Math.ceil(r.right))-x
    const height=Math.min(innerHeight,${PAGE_HEIGHT_LIMIT}-Math.round(scrollY),Math.ceil(r.bottom))-y
    return width>0 && height>0 ? {x:x+Math.round(scrollX),y:y+Math.round(scrollY),width,height}:null
  }
  const screen=()=>toRect({left:0,top:0,right:innerWidth,bottom:innerHeight})
  const describe=window.describe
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
    const pixel=mode==='Colour'
    outline.style.display=r?'block':'none'
    if(r) Object.assign(outline.style,{left:(r.x-scrollX-(pixel?7:0))+'px',top:(r.y-scrollY-(pixel?7:0))+'px',width:(pixel?15:r.width)+'px',height:(pixel?15:r.height)+'px',
      background:pixel?'transparent':'#6556ff15',borderRadius:pixel?'50%':'0',boxShadow:pixel?'0 0 0 3px white':'none'})
    const text=locked ? (node?describe(node)+' · ':'')+locked.width+'×'+locked.height :
      scrollY>=${PAGE_HEIGHT_LIMIT}?'Outside first ${PAGE_HEIGHT_LIMIT} px':mode==='Browse'?'Follow links or scroll':pixel?'Click a pixel to save its colour':mode==='Select'?'Click an element':'Drag to mark an area'
    label.textContent=notice || text+'\nHTML/CSS + JS samples · Space saves\nAuto-save at ${recordingLimits}'
    for(const b of modes){
      const on=b.textContent===mode
      b.setAttribute('aria-pressed',String(on))
      b.style.background=on?'#ded8ff':'#414152'
      b.style.color=on?'#272147':'white'
    }
    still.hidden=area.hidden=!locked
    const fields='input,textarea,select,option,[contenteditable]'
    font.hidden=textColour.hidden=!locked || !node || !!node.closest(fields) || !!node.querySelector(fields)
    palette.hidden=!!locked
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
  const finish=(action,sample)=>{
    if(done)return
    const viewport=screen() || (action==='start' && {x:0,y:0,width:innerWidth,height:innerHeight})
    if(!viewport && action!=='cancel')return
    done=true
    host.remove()
    window.handlers=Object.create(null)
    if(action==='area' || action==='view')window.begin(action==='area'?locked:screen())
    if(!locked)node=null
    if(node && !sample)window.track(node,selector(node))
    resolve(action==='cancel'?null:{action,box:locked||viewport,viewport,sample,
      element:node?describe(node):undefined,selector:node && !sample?selector(node):undefined})
  }
  const saveText=asFont=>{
    if(!node || !locked || !node.isConnected)return
    ${COLOR_HEX}
    const style=getComputedStyle(node)
    const color=hex(style.color,1)
    if(!color){
      notice='Transparent text. Try Colour instead.'
      draw()
      return
    }
    if(!asFont)return finish('style',{kind:'color',hex:color})
    const family=style.fontFamily.slice(0,512)
    if(!family || /[<>;{}()\\/:\p{C}]/u.test(family)){
      notice='Cannot save this font family.'
      draw()
      return
    }
    // Keep a small specimen around the click, even for a wide paragraph.
    const width=Math.min(locked.width,640),height=Math.min(locked.height,144)
    const x=Math.min(locked.x+locked.width-width,Math.max(locked.x,Math.floor(hit.x-width/2)))
    const y=Math.min(locked.y+locked.height-height,Math.max(locked.y,Math.floor(hit.y-height/2)))
    locked={x,y,width,height}
    window.selectedElement=node
    finish('style',{kind:'font',family,hex:color,size:style.fontSize,weight:style.fontWeight,
      tracking:style.letterSpacing,lineHeight:style.lineHeight})
  }
  const actions=new Map()
  const button=(name,fn)=>{
    const b=document.createElement('button')
    b.type='button'
    b.textContent=name
    b.style.cssText='font:600 13px system-ui;border:0;border-radius:7px;padding:8px 9px;color:#232132;background:#f6f5ff;cursor:pointer'
    actions.set(b,fn)
    bar.append(b)
    return b
  }
  const choose=name=>{
    mode=name
    notice=''
    start=hover=null
    if(mode!=='Browse')node=locked=null
    draw()
  }
  const modes=['Browse','Select','Area','Colour'].map(name=>button(name,()=>choose(name)))
  const palette=button('Palette',()=>{
    const facts=${LINK_FACTS_SCRIPT}
    finish('style',{kind:'palette',colors:[...new Set([facts.background,...facts.colors.map(c=>c.color)])]})
  })
  palette.title='Save this page’s background and main CSS colours'
  const parent=button('Parent',()=>{node=node.parentElement})
  const reset=button('Reselect',()=>choose(node?'Select':'Area'))
  const still=button('Use still',()=>finish('still'))
  const font=button('Save font',()=>saveText(true))
  const textColour=button('Text colour',()=>saveText(false))
  textColour.title='Save the selected element’s CSS text colour'
  const area=button('Record area',()=>finish('area'))
  const view=button('Record view',()=>finish('view'))
  view.title='Keep the whole visible page in frame. Press Space to stop.'
  button('Record from start',()=>finish('start')).title='Record the first visit in a fresh window'
  button('Cancel',()=>finish('cancel'))
  const block=e=>{e.preventDefault();e.stopImmediatePropagation();return true}
  const listen=(name,fn)=>window.handlers[name]=fn
  let timer
  listen('blocked',()=>{
    notice='Other site blocked.\nSave it as a separate reference.'
    draw()
    clearTimeout(timer)
    timer=setTimeout(()=>{notice='';draw()},4000)
  })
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
  // Suppress picker events in the capture phase, before the site's own
  // window handlers. Only a trusted click on the real shadow button acts.
  for(const name of ['pointermove','pointerdown','pointerup','click','mousedown','mouseup','dragstart']){
    listen(name,e=>{
      if(e.target===host && !start){
        if(name==='click' && e.isTrusted && !e.button)
          actions.get(root.elementFromPoint(e.clientX,e.clientY))?.()
        return block(e)
      }
      if(mode==='Browse')return false
      if(mode==='Colour'){
        if(e.isTrusted && (name==='pointermove' || (name==='click' && !e.button))){
          const x=Math.floor(e.clientX),y=Math.floor(e.clientY)
          hover=toRect({left:x,top:y,right:x+1,bottom:y+1})
          if(hover && name==='click'){
            locked=hover
            finish('pixel')
          }else draw()
        }
        return block(e)
      }
      if(e.isTrusted && !locked){
        if(name==='pointermove'){
          const el=mode==='Select' && target(e)
          hover=dragged(e)||(el && toRect(el.getBoundingClientRect()))
          draw()
        }else if(name==='pointerdown' && !e.button){
          start={x:e.clientX,y:e.clientY}
        }else if(name==='pointerup' && start){
          hit={x:e.clientX+scrollX,y:e.clientY+scrollY}
          locked=dragged(e)
          node=locked || mode==='Area'?null:target(e)
          start=hover=null
          if(node)follow()
          else draw()
        }
      }
      return block(e)
    })
  }
  listen('keydown',e=>{
    if(mode==='Browse' && e.key!=='Escape' && e.key!=='Enter')return false
    if(e.isTrusted){
      if(e.key==='Escape')finish('cancel')
      if(e.key==='Enter' && locked)finish('still')
    }
    return block(e)
  })
  listen('wheel',e=>start && block(e))
  listen('scroll',()=>{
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
