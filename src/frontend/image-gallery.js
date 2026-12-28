// CircularGallery interaction and arc adapted from the supplied React Bits
// reference. Keep the actual images in the DOM for animated and large files.
import {artifactFilename,filePreviewURL} from '../components/file-types.mjs';

const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const wrap=(slot,size)=>((slot%size)+size)%size;
const number=n=>String(n).padStart(2,'0');

// Convert the reference's per-frame easing at 60 Hz to seconds for follow().
const followTime=ease=>-1/(60*Math.log1p(-ease));
const scrollTime=followTime(.06),dragTime=followTime(.08),navigationTime=.135;
const sensitivity=.85,inertiaMs=180;

// CircularGallery's smootherstep. The mask stays in viewport coordinates
// while the images, their outlines and their shadows move underneath it.
function edgeFade(t){
  t=clamp(t,0,1);
  return t*t*t*(t*(6*t-15)+10);
}
function edgeMask(fraction){
  const left=[],right=[];
  for(let i=0;i<=20;i++){
    const t=i/20,stop=100*fraction*t;
    const color='rgba(0,0,0,'+edgeFade(t)+') ';
    left.push(color+stop+'%');
    right.unshift(color+(100-stop)+'%');
  }
  return 'linear-gradient(to right,'+left.concat(right).join(',')+')';
}

// Work in card units, so resize and display-scale changes preserve the selection.
function geometry(width,height,count){
  // Hold the cover near 200 × 294 across tablet and small desktop windows.
  // Reveal more neighbours as the rail widens. Never close the gaps to fit.
  const ideal=clamp(width*.19,200,320);
  const pair=count===2;
  const w=Math.min(ideal,116+width*.11,width*(pair ? .345 : .43),height*.408);
  const h=w/.68,spacing=w*(pair?1.32:1.41);
  // Limit the relative angle: the lower inside corners approach each other
  // by roughly half a card height times the sine of the angle between cards.
  const radius=Math.max(width*1.46,spacing*4);
  const fade=pair ? .05 : clamp(.95*w/width,.12,.23);
  // At either end keep the selected cover clear of the edge mask.
  const offset=clamp((width*(.5-fade)-.66*w)/spacing,0,(count-1)*.46);
  const room=(height-h)/2;
  const lift=clamp((height<=530?98:114)-room,0,Math.max(0,room-12));
  const maxW=width-2*clamp(width*.05,16,76);
  const maxH=Math.max(64,height-(height<=530?130:190));
  return {width,height,w,h,spacing,radius,fade,lift,offset,maxW,maxH};
}

// Anchor the entrance to the opening layout, even if a swipe moves the
// rail mid-flight. A half-step puts two covers in front, mirrored in depth.
function entrance(progress,offset,{spacing,h},count){
  const pair=count===2;
  const distance=Math.abs(offset);
  const lead=pair||distance<=.5;
  const rank=Math.floor(distance);
  const delay=lead?0:.035+.055*(Math.min(3,rank)-1);
  const t=clamp((progress-delay)/(1-delay),0,1);
  const remain=(1-t)**3*(1+2.35*t);
  const settle=Math.sin(t*Math.PI*1.58)*(1-t)**2;
  const dir=Math.sign(offset);
  const opacity=smooth(Math.min(1,t*(lead?5.2:3.5)));
  if(lead){
    const mirrored=pair||distance===.5;
    const punch=1+(t-1)**2*(2.5*(t-1)+1.5);
    return {
      opacity,x:-offset*spacing*(pair ? .59 : .4)*remain,y:h*(.16*remain-.19*settle),
      tilt:(mirrored?-dir*.79:-.62)*remain,bank:.42*remain,
      spin:(mirrored?dir:1)*(-.22*remain+.09*settle),zoom:.26+.74*punch
    };
  }
  return {
    opacity,x:dir*spacing*(.98*remain*(count<=5?rank:1)-.22*settle),y:h*(-.37*remain+.26*settle),
    tilt:-dir*1.08*remain,bank:-.26*remain,spin:-dir*.47*remain,zoom:1+1.16*remain
  };
}

export function browseImages(items,returnFocus,api){
  const count=items.length;
  if(count<2)return;
  const finite=count<=5;
  const limit=slot=>finite?clamp(slot,0,count-1):slot;
  const dialog=document.createElement('dialog');
  dialog.className='image-gallery';
  dialog.setAttribute('aria-label','浏览所选图片');
  dialog.innerHTML='<div class="viewer-depth" aria-hidden="true"></div>'+
    '<div class="gallery-track" tabindex="0" autofocus role="region" aria-roledescription="轮播" aria-label="图片列表，左右键切换，空格查看原图"></div>'+
    '<div class="viewer-actions"><button type="button" class="preview-close" aria-label="退出浏览" title="退出浏览 (Esc)"></button></div>'+
    '<nav aria-label="图片切换"><button type="button" aria-label="上一张" title="上一张 (←)"></button>'+
    '<output aria-live="polite" aria-atomic="true"><b>01</b><span>/</span>'+number(count)+'</output><button type="button" aria-label="下一张" title="下一张 (→)"></button></nav>';
  const track=dialog.querySelector('.gallery-track');
  const close=dialog.querySelector('.preview-close'),counter=dialog.querySelector('output');
  const [prev,next]=dialog.querySelectorAll('nav button');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const cards=new Map(),controller=new AbortController();
  const {signal}=controller;
  function measure(width,height){
    const layout=geometry(width,height,count);
    track.style.setProperty('--edge-mask',edgeMask(layout.fade));
    return layout;
  }
  let view=measure(window.innerWidth,window.innerHeight);
  const introCenter=count===2?view.offset:finite?Math.round(view.offset*2)/2:0;
  let frameId=0,last=0,intro=motion.matches?1:0,position=0,target=0,velocity=0,phase=0;
  let active=0,expanded=false,open=0,drag=null,snapTimer=0,wheelStart=0,closing=false;
  let switchingFull=false,positionTime=navigationTime;

  function wake(){
    if(!frameId&&!closing&&!document.hidden)frameId=requestAnimationFrame(frame);
  }
  function announce(){
    const index=wrap(active,count);
    const title=items[index].name||'图片';
    dialog.dataset.index=String(index);
    dialog.dataset.view=expanded?'full':'arc';
    if(finite&&document.activeElement===(index===0?prev:index===count-1?next:null)){
      track.focus({preventScroll:true});
    }
    prev.disabled=finite&&index===0;
    next.disabled=finite&&index===count-1;
    close.title=(expanded?'返回列表':'退出浏览')+' (Esc)';
    close.setAttribute('aria-label',expanded?'返回列表':'退出浏览');
    counter.firstElementChild.firstChild.data=number(index+1);
    counter.setAttribute('aria-label',title+'，第 '+(index+1)+' 张，共 '+count+' 张');
  }
  function select(slot,full=expanded,time=navigationTime){
    clearTimeout(snapTimer);snapTimer=0;
    slot=limit(slot);
    positionTime=time;
    target=slot;
    if(slot!==active||full!==expanded){
      switchingFull=expanded&&full;
      active=slot;expanded=full;
      announce();
    }
    wake();
  }
  function step(delta){
    select(Math.round(target)+delta);
  }
  function jump(index){
    if(finite)return select(index);
    // Prefer the nearest occurrence instead of loading a whole lap on End.
    const distance=wrap(index-active,count);
    select(active+(distance>count/2?distance-count:distance));
  }
  function settle(start,goal){
    const distance=goal-start;
    const steps=Math.sign(distance)*Math.round(Math.abs(distance));
    select(start+(expanded?Math.sign(steps):steps),expanded,scrollTime);
  }
  function back(){
    if(closing)return;
    if(expanded){select(active,false);return;}
    closing=true;
    cancelAnimationFrame(frameId);
    clearTimeout(snapTimer);
    if(motion.matches||!dialog.animate)dialog.close();
    else dialog.animate([{opacity:1},{opacity:0}],{duration:180,fill:'forwards'}).onfinish=()=>dialog.close();
  }
  function dispose(card,recycle=false){
    card.controller.abort();
    if(card.blob)URL.revokeObjectURL(card.blob);
    if(!recycle)card.el.remove();
    cards.delete(card.slot);
  }

  // Do not request the entire selection. Promote just the opened card to
  // its full original after the board preview, without a blank frame.
  async function load(card,full){
    const {item,el,art}=card;
    const signal=card.controller.signal;
    const original=item.url;
    let url=full?original:item.preview||original;
    try{
      if(artifactFilename(url)){
        const ext=url.split('.').pop();
        if(/^(heic|heif|tiff?)$/.test(ext)){
          const bytes=await api('clipboard-attachment',{url},true,signal);
          if(signal.aborted)return;
          url=card.blob=URL.createObjectURL(bytes);
        }else url=filePreviewURL({url,ext});
      }
      const upgrading=full&&!!card.image;
      const image=upgrading?new Image():art.firstElementChild;
      image.draggable=false;image.alt='';image.decoding='async';image.referrerPolicy='no-referrer';
      if(upgrading)card.pending=image;
      image.src=url;
      await image.decode();
      if(signal.aborted)return;
      if(upgrading){
        card.pending=null;
        if(!expanded||card.slot!==active){el.dataset.state='preview';return;}
        card.preview=card.image;
        art.replaceChildren(image);
      }
      card.aspect=image.naturalWidth/image.naturalHeight;
      card.image=image;
      image.style.visibility='';
      el.dataset.state=full||!item.preview||item.preview===original?'original':'preview';
      wake();
    }catch{
      if(signal.aborted)return;
      card.pending=null;
      if(!full&&item.preview&&item.preview!==original)return load(card,true);
      el.dataset.state='error';
      const label=document.createElement('span');
      label.textContent=card.image?'原图不可用，当前为预览图':'图片不可用';
      art.append(label);
    }
  }
  function createElements(){
    const el=document.createElement('button');
    el.type='button';el.tabIndex=-1;el.className='gallery-item';
    const art=document.createElement('span');
    art.className='gallery-art';
    art.append(new Image());
    el.append(art);
    track.append(el);
    return {el,art};
  }
  function makeCard(slot,recycled){
    const index=wrap(slot,count),item=items[index];
    const {el,art}=recycled||createElements();
    art.firstElementChild.style.visibility='hidden';
    art.querySelector('span')?.remove();
    el.dataset.slot=String(slot);el.dataset.state='loading';
    const name=item.name||'图片 '+(index+1);
    el.setAttribute('aria-label',name+'，第 '+(index+1)+' 张');
    const card={slot,el,item,art,aspect:.78,focus:0,controller:new AbortController()};
    card.controller.signal.addEventListener('abort',()=>{
      art.firstElementChild.removeAttribute('src');
      card.pending?.removeAttribute('src');
    },{once:true});
    cards.set(slot,card);
    void load(card,false);
    return card;
  }
  function sizeCard(card,focus){
    const {el,aspect}=card;
    if(card.layout===view&&card.sizedFocus===focus&&card.sizedAspect===aspect)return;
    card.layout=view;card.sizedFocus=focus;card.sizedAspect=aspect;
    const {w,h,maxW,maxH}=view;
    const fullW=Math.min(maxW,maxH*aspect),fullH=fullW/aspect;
    const width=mix(w,fullW,focus),height=mix(h,fullH,focus);
    el.style.width=width+'px';
    el.style.height=height+'px';
    el.style.setProperty('--corner',mix(w*.08,Math.min(16,fullW*.04,fullH*.04),focus)+'px');
  }
  function paint(card,scroll,enter,centerShift){
    const {height,h,radius,spacing}=view;
    const {el,slot,art}=card;
    const current=slot===active;
    // Promote immediately on an explicit open. During rapid navigation
    // wait for the new focus to settle before decoding another original.
    if(current&&expanded&&(!switchingFull||card.focus>=.65)&&el.dataset.state==='preview'){
      el.dataset.state='upgrading';
      void load(card,true);
    }
    if(card.preview&&card.focus===0){
      card.image=card.preview;
      card.aspect=card.image.naturalWidth/card.image.naturalHeight;
      card.preview=null;
      art.replaceChildren(card.image);
      el.dataset.state='preview';
    }
    const focus=smooth(card.focus);
    sizeCard(card,focus);
    const x=(slot-scroll)*spacing;
    const angle=Math.asin(clamp(x/radius,-.97,.97));
    const y=radius*(1-Math.cos(angle));
    const away=finite?Math.min(1,Math.abs(slot-position))*(1-open):0;
    const dim=open*(1-focus);
    const shift=Math.sign(slot-active)*dim*centerShift;
    const dx=mix(x+shift,.36*x,focus);
    const dy=mix(y-view.lift,-24,focus)+h*.045*away;
    // The speed-driven depth wave travels across the arc and settles flat.
    const wave=motion.matches?0:.65*Math.min(1,Math.abs(velocity)/4)*(1-focus);
    const beat=phase+(slot-scroll)*1.3;
    const tilt=wave*Math.sin(beat)*.105;
    const roll=wave*Math.cos(beat)*.055;
    const z=wave*h*.064*Math.sin(beat+.8);
    const turn=angle*(1-focus);
    const scale=1-.065*away;
    let transform='translate(-50%,-50%) translate3d('+dx+'px,'+dy+'px,0) rotate('+turn+'rad)'+
      ' perspective('+height*1.207+'px) translateZ('+z+'px) rotateY('+tilt+'rad) rotateX('+roll+'rad) scale('+scale+')';
    let alpha=(1-.92*dim)*(1-.14*away);
    if(enter<1){
      const pose=entrance(enter,slot-introCenter,view,count);
      transform='translate3d('+pose.x+'px,'+pose.y+'px,0) '+transform+
        ' rotateZ('+pose.spin+'rad) rotateY('+pose.tilt+'rad) rotateX('+pose.bank+'rad) scale('+pose.zoom+')';
      alpha*=pose.opacity;
    }
    el.style.transform=transform;
    if(card.alpha!==alpha){
      card.alpha=alpha;
      el.style.opacity=String(alpha);
    }
    const layer=Math.round(100+focus*100-Math.abs(slot-position)*5);
    if(card.layer!==layer){
      card.layer=layer;
      el.style.zIndex=String(layer);
    }
    if(card.current!==current){
      card.current=current;
      el.toggleAttribute('data-current',current);
      el.setAttribute('aria-hidden',String(!current));
    }
  }
  function frame(now){
    frameId=0;
    if(closing||document.hidden)return;
    const dt=last?clamp((now-last)/1000,.001,.05):1/60;
    last=now;
    const reduce=motion.matches;
    const before=position;
    const follow=(value,goal,seconds)=>{
      if(reduce||Math.abs(value-goal)<.0005)return goal;
      return mix(value,goal,1-Math.exp(-dt/seconds));
    };
    position=follow(position,target,positionTime);
    velocity=follow(velocity,(position-before)/dt,.085);
    phase+=dt*2.4;
    open=follow(open,expanded?1:0,.12);
    // Move the fades offscreen with the zoom, avoiding a flash of the
    // side cards when the user opens a photo near either edge.
    // At 95% both visible edge stops already round to fully opaque
    // (edgeFade(.95) > 254.5 / 255). Use the final mask for the easing tail.
    const fadeProgress=smooth(open);
    const maskOpen=fadeProgress>=.95?1:fadeProgress;
    if(view.maskOpen!==maskOpen){
      track.style.maskSize=100/(1-2*view.fade*maskOpen)+'% 100%';
      view.maskOpen=maskOpen;
    }
    const interacting=expanded||drag?.moved||target!==0;
    intro=reduce?1:Math.min(1,intro+dt/(interacting ? .22 : .92));
    // Keep short rows balanced. Leave some travel for the selected card,
    // and centre it exactly when opening the original.
    let scroll=position;
    if(finite){
      const mid=(count-1)/2;
      scroll+=view.offset*(1-position/mid)*(1-fadeProgress);
    }
    const radius=finite?count-1:Math.min(12,Math.ceil(view.width/(2*view.spacing)+.8));
    const center=Math.round(position);
    let moving=position!==target||velocity!==0||open!==Number(expanded)||intro<1;
    // Rebind the cards leaving the viewport. Adding/removing descendants on
    // every step invalidates :has() selectors across the whole board.
    const reusable=[];
    for(const card of cards.values()){
      if(Math.abs(card.slot-center)>radius){
        dispose(card,true);
        reusable.push(card);
      }
    }
    const centerWidth=Math.min(view.maxW,(cards.get(active)?.aspect||.78)*view.maxH);
    const centerShift=Math.max(0,(centerWidth-view.w)/2);
    for(let slot=limit(center-radius);slot<=limit(center+radius);slot++){
      const card=cards.get(slot)||makeCard(slot,reusable.pop());
      const goal=expanded&&slot===active?1:0;
      card.focus=follow(card.focus,goal,.145);
      if(card.focus!==goal)moving=true;
      paint(card,scroll,intro,centerShift);
    }
    for(const card of reusable)card.el.remove();
    if(moving)wake();else last=0;
  }

  track.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary||closing)return;
    e.preventDefault();
    clearTimeout(snapTimer);snapTimer=0;
    track.focus({preventScroll:true});
    track.setPointerCapture(e.pointerId);
    const button=e.target.closest('.gallery-item');
    // A second swipe continues from the previous goal while the rail catches up.
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:target,origin:active,button,moved:false,samples:[]};
  };
  track.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const dx=e.clientX-drag.x;
    if(!drag.moved&&Math.hypot(dx,e.clientY-drag.y)<=6)return;
    drag.moved=true;
    track.dataset.dragging='';
    positionTime=dragTime;
    const raw=drag.start-dx*sensitivity/view.spacing;
    target=limit(expanded?clamp(raw,drag.origin-1,drag.origin+1):raw);
    const time=performance.now();
    drag.samples.push({x:e.clientX,time});
    while(drag.samples.length>6||drag.samples[0].time<time-100)drag.samples.shift();
    if(!expanded&&Math.round(target)!==active){active=Math.round(target);announce();}
    wake();
  };
  track.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    const {moved,samples,button,origin}=drag;
    drag=null;delete track.dataset.dragging;
    if(moved){
      const a=samples[0],b=samples.at(-1);
      const speed=a&&b&&performance.now()-b.time<90?(b.x-a.x)/Math.max(16,b.time-a.time):0;
      const momentum=motion.matches?0:clamp(speed*inertiaMs*sensitivity/view.spacing,-2,2);
      settle(origin,target-momentum);
    }else if(!button||expanded)back();
    else select(Number(button.dataset.slot),true);
  };
  track.onlostpointercapture=e=>{
    if(e.pointerId!==drag?.id)return;
    const {origin}=drag;
    drag=null;delete track.dataset.dragging;settle(origin,target);
  };
  track.addEventListener('wheel',e=>{
    e.preventDefault();
    if(drag||closing)return;
    const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
    if(!delta)return;
    const unit=e.deltaMode===1?16:e.deltaMode===2?view.height:1;
    if(!snapTimer)wheelStart=Math.round(target);
    positionTime=scrollTime;
    target+=clamp(delta*unit*sensitivity/view.spacing,-2,2);
    target=limit(expanded?clamp(target,wheelStart-1,wheelStart+1):target);
    if(!expanded&&Math.round(target)!==active){active=Math.round(target);announce();}
    clearTimeout(snapTimer);
    snapTimer=setTimeout(()=>settle(wheelStart,target),140);
    wake();
  },{passive:false});
  prev.onclick=()=>step(-1);
  next.onclick=()=>step(1);
  close.onclick=back;
  dialog.oncancel=e=>{e.preventDefault();back();};
  dialog.onkeydown=e=>{
    if(e.isComposing||e.metaKey||e.ctrlKey||e.altKey)return;
    const delta={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key];
    if(delta)step(delta);
    else if(e.key==='Home')jump(0);
    else if(e.key==='End')jump(count-1);
    else if(e.key==='Escape'){if(!e.repeat)back();}
    else if((e.key==='Enter'||e.key===' ')&&e.target===track){if(!e.repeat)select(active,!expanded);}
    else return;
    e.preventDefault();e.stopPropagation();
  };
  track.onclick=e=>{
    if(e.detail===0&&e.target.closest('.gallery-item'))select(active,!expanded);
  };
  const resize=new ResizeObserver(([entry])=>{
    const {width,height}=entry.contentRect;
    if(!width||!height||(width===view.width&&height===view.height))return;
    view=measure(width,height);
    wake();
  });
  document.addEventListener('visibilitychange',()=>{last=0;wake();},{signal});
  motion.addEventListener('change',wake,{signal});
  dialog.onclose=()=>{
    closing=true;
    controller.abort();resize.disconnect();
    cancelAnimationFrame(frameId);clearTimeout(snapTimer);
    for(const card of cards.values())dispose(card);
    dialog.remove();
    if(returnFocus.isConnected)returnFocus.focus({preventScroll:true});
  };
  // Build the initial viewport off-document. Start the lead decode first,
  // before showModal() forces layout and establishes keyboard focus.
  announce();
  makeCard(0);
  frame(0);
  document.body.append(dialog);
  dialog.showModal();
  resize.observe(track);
  wake();
}
