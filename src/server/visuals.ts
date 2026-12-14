// Runs in the picker's isolated world only after a recording gesture. Never traverse
// text nodes, inspect attribute values for labels, or send a DOM snapshot to the host.
export const VISUALS = String.raw`
  window.describe=el=>{
    const names=[...el.classList].filter(s=>/^[a-z][a-z_-]{0,30}$/.test(s)).slice(0,2)
    const data=el.getAttributeNames().filter(s=>/^data-[a-z-]{1,24}$/.test(s)).slice(0,2)
    return el.localName.slice(0,32)+names.map(s=>'.'+s).join('')+data.map(s=>'['+s+']').join('')
  }
  window.visibleBox=node=>{
    if(!node.isConnected || node.closest('script,style,template,noscript,head,defs,clipPath,mask,symbol,pattern,input,textarea,select,option,[contenteditable],[hidden]'))return null
    const r=node.getBoundingClientRect()
    const a=window.area
    const x=r.x+window.baseX,y=r.y+window.baseY
    if(!r.width || !r.height || x>=a.x+a.width || y>=a.y+a.height || x+r.width<=a.x || y+r.height<=a.y)return null
    if(!node.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}))return null
    // A zero-size wrapper can paint overflowing artwork. Only clip on axes
    // where an ancestor actually clips its children.
    let left=Math.max(x,a.x),right=Math.min(x+r.width,a.x+a.width)
    let top=Math.max(y,a.y),bottom=Math.min(y+r.height,a.y+a.height)
    for(let p=node.parentElement;p && p!==document.body;p=p.parentElement){
      if(p instanceof SVGElement && !(p instanceof SVGSVGElement))continue
      const s=getComputedStyle(p)
      if(s.display==='contents' || s.overflowX==='visible' && s.overflowY==='visible')continue
      const b=p.getBoundingClientRect()
      if(s.overflowX!=='visible'){
        left=Math.max(left,b.left+window.baseX)
        right=Math.min(right,b.right+window.baseX)
      }
      if(s.overflowY!=='visible'){
        top=Math.max(top,b.top+window.baseY)
        bottom=Math.min(bottom,b.bottom+window.baseY)
      }
      if(right<=left || bottom<=top)return null
    }
    const round=n=>Math.round(n*10)/10
    return {x:round(x),y:round(y),width:round(r.width),height:round(r.height)}
  }
  window.visual=(node,box,manual)=>{
    const style=getComputedStyle(node)
    const css={}
    for(const key of ['transform','transformOrigin','translate','rotate','scale','opacity','transition','animation','color','backgroundColor','fill','stroke','strokeDashoffset','strokeDasharray','borderRadius','clipPath','filter']){
      const value=style[key]
      if(value && !/url\(|["']/.test(value))css[key]=value.slice(0,200)
    }
    for(const [i,a] of node.getAnimations().slice(0,3).entries()){
      const timing=a.effect?.getComputedTiming()
      if(!timing)continue
      const {duration,delay,easing,progress}=timing
      css['animation '+(i+1)]=JSON.stringify({property:a.transitionProperty,duration,delay,easing,progress,ms:a.currentTime})
    }
    if(node instanceof HTMLCanvasElement){
      css.backingSize=node.width+'×'+node.height
      css.displaySize=box.width+'×'+box.height+' CSS px'
      css.devicePixelRatio=String(devicePixelRatio)
      const engine=node.getAttribute('data-engine')
      if(/^three\.js r[1-9][0-9]{0,3}$/.test(engine))css.declaredEngine=engine
      for(const key of ['width','height','objectFit','objectPosition','imageRendering','mixBlendMode','pointerEvents','zIndex']){
        css[key]=style[key].slice(0,100)
      }
    }
    const svg=[]
    if(node instanceof SVGElement){
      const add=el=>{
        const transform=el.getAttribute('transform')||''
        const d=el.getAttribute('d')||''
        svg.push({node:el.localName,transform:/^[a-zA-Z0-9.,() +_-]+$/.test(transform)?transform.slice(0,120):'',
          d:/^[mMlLhHvVcCsSqQtTaAzZeE0-9., +_-]+$/.test(d)?d.slice(0,256):''})
      }
      add(node)
      if(manual || node.localName==='g'){
        const children=node.querySelectorAll('g[transform],path')
        for(let i=0;i<Math.min(24,children.length) && svg.length<6;i++)if(window.visibleBox(children[i]))add(children[i])
      }
    }
    return {box,css,svg}
  }

  window.followChanges=()=>{
    const tracks=window.tracks=[]
    window.limited=false
    const pending=new Set(),recent=new Map(),seen=new WeakMap(),tracked=new Set()
    const added=new WeakSet(),mutated=new WeakSet()
    let bytes=0,last=-100,walker,canvasCount=0,canvasIndex=0, prevX,prevY
    const canvases=document.getElementsByTagName("canvas")
    const queue=el=>{
      if(!el)return
      if(pending.size>=256){window.limited=true;return}
      if(el instanceof SVGElement){
        const group=el.parentElement?.closest('g')
        if(group)pending.add(group)
      }
      pending.add(el)
    }
    const observer=new MutationObserver(records=>{
      if(window.paused)return
      if(records.length>256)window.limited=true
      for(let i=0;i<Math.min(records.length,256);i++){
        const change=records[i]
        if(change.target instanceof Element){
          if(change.type==='attributes')mutated.add(change.target)
          queue(change.target)
        }
        for(let j=0;j<Math.min(32,change.addedNodes.length);j++){
          const el=change.addedNodes[j]
          if(!(el instanceof Element))continue
          added.add(el)
          queue(el)
          const children=document.createTreeWalker(el,NodeFilter.SHOW_ELEMENT)
          for(let k=0;k<32;k++){
            const child=children.nextNode()
            if(!child)break
            added.add(child)
            queue(child)
          }
        }
      }
    })
    observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:[
      'class','style','transform','d','x','y','width','height','opacity','stroke','fill','stroke-dashoffset','points','cx','cy','r','viewBox','hidden'
    ]})
    const write=(track,change)=>{
      if(bytes>=4000000)return
      const size=JSON.stringify(change).length
      if(bytes+size>4000000){
        // Fold adjacent deltas. Preserve arrivals, departures and both ends of each run.
        window.limited=true
        bytes=0
        for(const t of tracks){
          const out=[]
          for(let i=0;i<t.changes.length;i++){
            const a=t.changes[i],b=t.changes[i+1]
            let keep=a
            if(i && b && a.box!==null && b.box!==null && t.changes[i-1].box!==null){
              keep={...a,...b,css:{...a.css,...b.css}}
              i++
            }
            out.push(keep)
            bytes+=JSON.stringify(keep).length
          }
          t.changes=out
        }
        if(bytes+size>4000000){bytes=4000000;return}
      }
      bytes+=size
      track.changes.push(change)
    }
    const inspect=(node,ms,active)=>{
      if(!(node instanceof Element))return
      const previous=seen.get(node)
      const box=window.visibleBox(node)
      if(!box){
        if(previous?.value && previous.track)write(previous.track,{ms,box:null})
        if(previous)previous.value=null
        recent.delete(node)
        return
      }
      const value=window.visual(node,box,false)
      const delta={ms}
      for(const key of ['box','css','svg']){
        if(JSON.stringify(previous?.value?.[key])!==JSON.stringify(value[key]))delta[key]=value[key]
      }
      if(Object.keys(delta).length===1)return
      if(delta.css && previous?.value){
        const old=previous.value.css
        delta.css=Object.fromEntries([...new Set([...Object.keys(old),...Object.keys(value.css)])]
          .filter(k=>old[k]!==value.css[k]).map(k=>[k,value.css[k]??'']))
      }
      let track=previous?.track
      const inserted=added.has(node) && (document.readyState!=='loading' && ms>250 || node.localName==='g')
      const canvas=node instanceof HTMLCanvasElement
      if(!track && (canvas || previous || active || inserted || mutated.has(node))){
        // Leave capacity for delayed animations and meaningful SVG groups.
        const namedGroup=node.localName==='g' && node.getAttributeNames().some(k=>k.startsWith('data-'))
        const limit=namedGroup?96:active || node.localName==='g'?88:80
        // Eight independent slots keep late static canvas surfaces selectable on busy pages.
        if(canvas?canvasCount>=8:tracks.length-canvasCount>=limit){window.limited=true;return}
        if(canvas)canvasCount++
        track={id:tracks.length+1,nodeId:window.nodeId(node),name:window.describe(node),changes:[]}
        tracks.push(track)
        tracked.add(node)
        if(previous?.value)write(track,{ms:previous.ms,...previous.value})
      }
      if(track){
        write(track,delta)
        if(recent.size<64 || recent.has(node))recent.set(node,ms)
      }
      seen.set(node,{ms,value,track})
    }
    const tick=()=>{
      if(window.stopped || bytes>=4000000){observer.disconnect();return}
      if(window.paused){requestAnimationFrame(tick);return}
      const ms=window.elapsed()
      if(ms-last>=28){
        last=ms
        const batch=new Set()
        for(let i=0;i<Math.min(8,canvases.length);i++){
          if(canvasIndex>=canvases.length)canvasIndex=0
          batch.add(canvases[canvasIndex++])
        }
        const animated=new Set()
        const animations=document.getAnimations()
        if(animations.length>48)window.limited=true
        for(const a of animations.slice(0,48)){
          const node=a.effect?.target
          if(node instanceof Element){animated.add(node);batch.add(node);queue(node)}
        }
        for(const node of pending){
          batch.add(node)
          if(batch.size>=64)break
        }
        for(const node of batch)pending.delete(node)
        for(const [node,time] of recent){
          if(ms-time>450)recent.delete(node)
          else batch.add(node)
        }
        // Rotate a bounded background sweep for layout changes without mutations.
        walker??=document.createTreeWalker(document,NodeFilter.SHOW_ELEMENT)
        for(let i=0;i<32;i++){
          const node=walker.nextNode()
          if(!node){walker=null;break}
          batch.add(node)
        }
        const moved=prevX!==scrollX || prevY!==scrollY
        for(const node of tracked)if(moved || !node.isConnected)batch.add(node)
        prevX=scrollX
        prevY=scrollY
        for(const node of batch)inspect(node,ms,animated.has(node))
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
`
