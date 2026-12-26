// Screen-space overlay. The card and its thumbnail stay owned by the board.
const clamp=(v,max)=>Math.min(Math.max(0,v),Math.max(0,max));
const selector='.card-surface > .pic > img:not(.doc-cover),.card-surface > .pic > .pin-media > img,.card-surface .reply-inline-image';

function contentRect(image){
  const r=image.getBoundingClientRect();
  const scale=Math.min(r.width/image.naturalWidth,r.height/image.naturalHeight);
  const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
  return {x:r.left+(image.matches('.reply-inline-image')?0:(r.width-w)/2),y:r.top+(r.height-h)/2,w,h};
}

// Reserve a fixed side for the whole hover, even while the pointer moves.
// A few hit tests avoid scanning every node in a large project.
function placement(image,portrait){
  const r=image.getBoundingClientRect();
  const panel=document.querySelector('#assetPanel:not([inert])');
  const left=Math.max(0,panel?.getBoundingClientRect().right||0)+12;
  const top=Math.max(0,document.querySelector('header')?.getBoundingClientRect().bottom||0)+12;
  const right=innerWidth-12,bottom=innerHeight-12;
  const gap=14,W=portrait?344:548,H=portrait?440:264;
  let best;
  for(const [x1,y1,x2,y2,ax,ay] of [
    [r.right+gap,top,right,bottom,0,.5],
    [left,top,r.left-gap,bottom,1,.5],
    [left,r.bottom+gap,right,bottom,.5,0],
    [left,top,right,r.top-gap,.5,1]
  ]){
    const scale=Math.min(1,(x2-x1)/W,(y2-y1)/H);
    if(scale<.32)continue;
    const w=Math.floor(W*scale),h=Math.floor(H*scale);
    const x=ax===.5?x1+clamp(r.left+(r.width-w)/2-x1,x2-x1-w):x1+(x2-x1-w)*ax;
    const y=ay===.5?y1+clamp(r.top+(r.height-h)/2-y1,y2-y1-h):y1+(y2-y1-h)*ay;
    // If the adjacent slot covers content, try the gutter beyond it.
    const sx=ax===.5?0:(1-2*ax)*Math.min(240,x2-x1-w);
    const sy=ay===.5?0:(1-2*ay)*Math.min(180,y2-y1-h);
    const base=scale+((ay===.5)===portrait ? .13 : 0);
    for(const shift of [0,1]){
      const px=x+sx*shift,py=y+sy*shift;
      let score=base-shift*(Math.abs(sx)+Math.abs(sy))*.00045;
      if(best&&score<=best.score)break;
      for(const dx of [.09,.5,.91])for(const dy of [.15,.5,.85]){
        const hit=document.elementFromPoint(px+w*dx,py+h*dy);
        if(hit?.closest('.popup,#composerFrame,.bottom,.zoom-tools'))score-=.45;
        else if(hit?.closest('.card'))score-=.065;
      }
      if(!best||score>best.score)best={x:px,y:py,w,h,score};
      if(score===base||(!sx&&!sy))break;
    }
  }
  return best;
}

function box(el,x,y,w,h){
  Object.assign(el.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
}

export function mountImageLens(viewport,blocked){
  const lens=document.createElement('div'),probe=document.createElement('div');
  lens.className='image-lens';probe.className='image-lens-probe';
  for(const el of [lens,probe]){
    el.setAttribute('aria-hidden','true');
    viewport.append(el);
  }
  let source=null,point,slot,pending,frame=0,timer=0,quietUntil=0,cleanup=0;
  function reset(){
    if(!source)return;
    source=null;slot=null;
    if(pending){pending.onload=null;pending.removeAttribute('src');pending=null;}
    clearTimeout(timer);cancelAnimationFrame(frame);frame=0;
    lens.classList.remove('visible');probe.classList.remove('visible');
    clearTimeout(cleanup);
    if(lens.firstChild)cleanup=setTimeout(()=>lens.replaceChildren(),155);
  }
  function draw(){
    frame=0;
    if(!source||!slot)return;
    if(!source.isConnected||!source.naturalWidth)return reset();
    const r=contentRect(source);
    if(!r.w||!r.h)return reset();
    const {w,h}=slot;
    // At extreme ratios the loupe shows the entire short axis.
    const strip=Math.max(r.w/r.h,r.h/r.w)>=3;
    const zoom=strip?Math.max(w/r.w,h/r.h):Math.max(2.45,1.26*w/r.w,1.26*h/r.h);
    const dx=clamp(point.x-r.x-w/zoom/2,r.w-w/zoom);
    const dy=clamp(point.y-r.y-h/zoom/2,r.h-h/zoom);
    box(probe,r.x+dx,r.y+dy,w/zoom,h/zoom);
    box(lens.firstChild,-dx*zoom,-dy*zoom,r.w*zoom,r.h*zoom);
  }
  function refresh(){
    if(slot&&!frame)frame=requestAnimationFrame(draw);
  }
  function move(event){
    point={x:event.clientX,y:event.clientY};
    refresh();
  }
  function show(activate){
    if(!source?.isConnected||!source.naturalWidth||!source.getClientRects().length||blocked()||document.querySelector('dialog[open]'))return reset();
    slot=placement(source,source.naturalHeight>source.naturalWidth);
    if(!slot||activate&&!activate())return reset();
    clearTimeout(cleanup);
    const detail=new Image();
    detail.alt='';detail.referrerPolicy='no-referrer';
    detail.src=source.currentSrc||source.src;
    // Promote just this overlay. Never swap the board thumbnail on hover.
    const original=source.dataset.boardSrc;
    if(original&&source.getAttribute('src')!==original){
      const full=pending=new Image();
      full.alt='';
      // Keep the latest crop if the pointer moved while loading.
      full.onload=()=>{
        if(slot&&lens.firstChild===detail){
          pending=null;
          full.style.cssText=detail.style.cssText;
          lens.replaceChildren(full);
        }
      };
      full.src=original;
    }
    lens.replaceChildren(detail);
    box(lens,slot.x,slot.y,slot.w,slot.h);draw();
    lens.classList.add('visible');probe.classList.add('visible');
  }
  function arm(e,activate){
    const target=e.target;
    if(!target.naturalWidth||!target.matches(selector)||blocked())return reset();
    if(source!==target){
      reset();source=target;
      timer=setTimeout(()=>show(activate),activate?350:180);
    }
    move(e);
  }
  viewport.addEventListener('pointermove',e=>{
    if(e.pointerType==='touch'||e.buttons||performance.now()<quietUntil)return;
    arm(e);
  });
  viewport.addEventListener('pointerout',e=>{if(e.target===source&&e.pointerType!=='touch')reset()});
  document.addEventListener('pointerdown',reset,true);
  document.addEventListener('keydown',reset,true);
  document.addEventListener('visibilitychange',reset);
  window.addEventListener('resize',reset);
  window.addEventListener('blur',reset);
  viewport.addEventListener('wheel',()=>{quietUntil=performance.now()+165;reset()},{passive:true,capture:true});
  return {arm,move,refresh,reset};
}
