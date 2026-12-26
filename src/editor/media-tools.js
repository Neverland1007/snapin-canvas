const filmReducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const visibleFilmTrays=new Map();
const filmTrays=new WeakMap();
let filmTrayFrame=0,filmTrayTime=0;
function filmCanvas(width,height){
  const canvas=document.createElement('canvas'),scale=Math.min(devicePixelRatio||1,2);
  canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
  const context=canvas.getContext('2d');
  context?.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
  return {canvas,context};
}
function drawFilmSurface(context,width,height,corner,seconds){
  const background=context.createLinearGradient(0,0,0,height);
  background.addColorStop(0,'#181818');
  background.addColorStop(.56,'#121212');
  context.fillStyle=background;
  context.fillRect(0,0,width,height);

  // Keep the moving color on the bevel so the field behind the dots stays gray.
  const rim=context.createConicGradient(seconds*.72,width/2,height/2);
  rim.addColorStop(0,'transparent');
  rim.addColorStop(.19,'#8bbabf');
  rim.addColorStop(.43,'#879ac0');
  rim.addColorStop(.57,'transparent');
  rim.addColorStop(.74,'#9186b5');
  rim.addColorStop(.89,'transparent');
  rim.addColorStop(1,'transparent');
  context.beginPath();
  context.roundRect(.5,.5,width-1,height-1,Math.max(0,corner-.5));
  context.strokeStyle=rim;
  for(const [lineWidth,alpha] of [[14,.025],[8,.04],[4,.07],[1.5,.24]]){
    context.lineWidth=lineWidth;
    context.globalAlpha=alpha;
    context.stroke();
  }
  context.globalAlpha=1;
  context.strokeStyle='#ffffff12';
  context.lineWidth=1;
  context.stroke();
}
function drawFilmDots(context,width,height,seconds,opacity=1){
  if(opacity<=0)return;
  const span=Math.min(width,height),spacing=span*.07;
  const columns=1+Math.floor((width-span*.2)/spacing),rows=1+Math.floor((height-span*.2)/spacing);
  const left=(width-(columns-1)*spacing)/2,top=(height-(rows-1)*spacing)/2;
  const t=seconds*1.06;
  const lightX=width/2+span*(.05+.28*Math.sin(t));
  const lightY=height/2-span*(.26+.075*Math.cos(t*.75));
  const spread=span*.285;
  context.fillStyle='#f0f2f4';
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    const x=left+column*spacing,y=top+row*spacing;
    const dx=(x-lightX)/spread,dy=(y-lightY)/spread;
    const pulse=Math.exp(-.68*(dx*dx+dy*dy));
    context.globalAlpha=opacity*(.055+.43*pulse);
    context.beginPath();
    context.arc(x,y,span*(.0032+.006*pulse),0,Math.PI*2);
    context.fill();
  }
  context.globalAlpha=1;
}
function scheduleFilmTrays(){
  if(!filmTrayFrame&&visibleFilmTrays.size&&!document.hidden&&!filmReducedMotion.matches){
    filmTrayFrame=requestAnimationFrame(paintFilmTrays);
  }
}
function paintFilmTrays(time){
  filmTrayFrame=0;
  if(document.hidden||filmReducedMotion.matches)return;
  if(time-filmTrayTime>=32){
    filmTrayTime=time;
    for(const draw of visibleFilmTrays.values())draw(time/1000);
  }
  scheduleFilmTrays();
}
const observeFilmTrays=new IntersectionObserver(entries=>{
  for(const entry of entries){
    const draw=filmTrays.get(entry.target);
    if(entry.isIntersecting&&draw)visibleFilmTrays.set(entry.target,draw);
    else visibleFilmTrays.delete(entry.target);
  }
  scheduleFilmTrays();
});
document.addEventListener('visibilitychange',scheduleFilmTrays);
filmReducedMotion.addEventListener('change',scheduleFilmTrays);
export function mountFilmTray(tile){
  const size=tile.clientWidth||216;
  const corner=parseFloat(getComputedStyle(tile).borderTopLeftRadius)||0;
  const {canvas,context}=filmCanvas(size,size);
  if(!context)return ()=>{};
  const draw=time=>{
    drawFilmSurface(context,size,size,corner,time);
    drawFilmDots(context,size,size,time);
  };
  filmTrays.set(tile,draw);
  draw(performance.now()/1000);
  tile.append(canvas);
  observeFilmTrays.observe(tile);
  return ()=>{
    observeFilmTrays.unobserve(tile);
    filmTrays.delete(tile);
    visibleFilmTrays.delete(tile);
  };
}

function filmEase(value){
  const t=Math.max(0,Math.min(1,value));
  return t*t*(3-2*t);
}
function drawFilmSparkles(context,width,height,elapsed){
  const centerX=width/2,centerY=height/2,span=Math.min(width,height);
  for(let i=0;i<9;i++){
    const progress=(elapsed-230-(i%4)*23)/420;
    if(progress<=0||progress>=1)continue;
    const angle=i*2.39996,travel=.16+.46*filmEase(progress);
    const x=centerX+Math.cos(angle)*width*travel;
    const y=centerY+Math.sin(angle)*height*travel;
    const size=(1.2+(i*7)%4*.55)*span/216*Math.sin(Math.PI*progress)**.72;
    context.globalAlpha=.46*Math.sin(Math.PI*progress)*(1-.35*progress);
    context.fillStyle='#f4f4f4';
    context.beginPath();
    for(let point=0;point<8;point++){
      const theta=point*Math.PI/4,r=point%2?size*.29:size;
      context.lineTo(x+Math.cos(theta)*r,y+Math.sin(theta)*r);
    }
    context.closePath();
    context.fill();
  }
  context.globalAlpha=1;
}
export async function playFilmDevelop(getImage){
  const image=getImage();
  if(!image||filmReducedMotion.matches||document.hidden)return;
  const source=image.getAttribute('src');
  const surface=document.createElement('div');
  surface.className='film-develop';
  surface.setAttribute('aria-hidden','true');
  image.parentElement.append(surface);
  try{await image.decode();}catch{surface.remove();return;}
  const liveImage=()=>{const current=getImage();return current?.getAttribute('src')===source?current:null;};
  const current=liveImage();
  if(!current||filmReducedMotion.matches||document.hidden||!image.naturalWidth){surface.remove();return;}
  const width=current.offsetWidth,height=current.offsetHeight;
  if(!width||!height){surface.remove();return;}
  const {canvas,context}=filmCanvas(width,height);
  if(!context){surface.remove();return;}
  const corner=parseFloat(getComputedStyle(current.parentElement).borderTopLeftRadius)||0;
  const start=performance.now(),feather=Math.min(width,height)*.12,reach=Math.hypot(width,height)/2+feather;
  surface.append(canvas);
  function develop(now){
    const next=liveImage(),elapsed=now-start;
    if(!next||elapsed>=920||filmReducedMotion.matches||document.hidden){surface.remove();return;}
    if(surface.parentElement!==next.parentElement)next.parentElement.append(surface);
    drawFilmSurface(context,width,height,corner,now/1000);
    const open=reach*filmEase(elapsed/880);
    const mask=context.createRadialGradient(width/2,height/2,Math.max(0,open-feather),width/2,height/2,open+feather);
    mask.addColorStop(0,'black');
    mask.addColorStop(1,'transparent');
    context.globalCompositeOperation='destination-out';
    context.globalAlpha=filmEase(elapsed/125);
    context.fillStyle=mask;
    context.fillRect(0,0,width,height);
    context.globalCompositeOperation='source-over';
    context.globalAlpha=1;
    drawFilmDots(context,width,height,now/1000,1-filmEase((elapsed-100)/420));
    drawFilmSparkles(context,width,height,elapsed);
    requestAnimationFrame(develop);
  }
  develop(start);
}

// The two textures share an open crest: one tints the light, the other
// displaces the pixels underneath. Both are baked once, then travel together.
let waveTextures;
function placementTextures(){
  if(waveTextures)return waveTextures;
  const canvas=document.createElement('canvas');
  canvas.width=320;canvas.height=192;
  const ctx=canvas.getContext('2d'),{width,height}=canvas;
  const field=ctx.createImageData(width,height),light=ctx.createImageData(width,height);
  const gaussian=t=>Math.exp(-t*t);
  for(let x=0;x<width;x++){
    const u=x/(width-1),across=u*2-1;
    // Broad shoulders bend down at the sides. A shallow off-centre crest and
    // varying falloff prevent a sharp, symmetric contour on flat backgrounds.
    const crest=.30+.32*across**4+.034*Math.sin(7*u+.4)+.018*Math.cos(11*u);
    const spread=.13+.035*Math.cos(5*u);
    const rose=gaussian((u-.15)/.32),gold=gaussian((u-.88)/.23);
    const strength=.66+.31*rose+.16*gold;
    for(let y=0;y<height;y++){
      const d=y/(height-1)-crest,i=(y*width+x)*4;
      const lead=gaussian((d+.046)/spread),wake=gaussian((d-.10)/(.15+.05*u));
      const intensity=(lead*.54+wake*.43)*strength;
      const blend=wake/(lead+wake+1e-8);
      light.data[i]=(177+65*rose+65*gold)*(1-blend)+(134-48*u)*blend;
      light.data[i+1]=(150-42*rose+29*gold)*(1-blend)+(142+75*u)*blend;
      light.data[i+2]=(232-84*gold)*(1-blend)+239*blend;
      light.data[i+3]=161*intensity;
      const slope=d/spread,bend=slope*gaussian(slope)*strength;
      field.data[i]=128-110*bend*across;
      field.data[i+1]=128+205*bend;
      field.data[i+2]=220*gaussian((d-.024)/spread);
      field.data[i+3]=255;
    }
  }
  ctx.putImageData(field,0,0);const map=canvas.toDataURL();
  ctx.putImageData(light,0,0);
  waveTextures={map,light:canvas.toDataURL()};return waveTextures;
}

// The frame and its node contents are siblings in the world. One transparent
// surface above both keeps the wave continuous through the header and artwork.
export function playPlacementWave(getFrame){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const frame=getFrame();if(!frame)return;
  const glass=document.createElement('div');
  glass.className='placement-glass';glass.setAttribute('aria-hidden','true');
  glass.style.borderRadius=getComputedStyle(frame).borderRadius;
  glass.innerHTML='<div class="placement-optics"></div><div class="placement-front"></div>'+
    '<div class="placement-rim"><i></i><b></b></div>';
  const [optics,front,rim]=glass.children;
  const world=frame.closest('#world');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const id='placement-'+crypto.randomUUID();
  svg.setAttribute('width','0');svg.setAttribute('height','0');
  svg.innerHTML='<defs><filter id="'+id+'" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">'+
    '<feFlood flood-color="#808000" result="neutral"/><feImage preserveAspectRatio="none" result="lens"/>'+
    '<feComposite in="lens" in2="neutral" operator="over" result="field"/>'+
    '<feDisplacementMap in="SourceGraphic" in2="field" xChannelSelector="R" yChannelSelector="G" result="bent"/>'+
    '<feGaussianBlur in="bent" stdDeviation="2.4" result="soft"/>'+
    '<feColorMatrix in="field" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0" result="band"/>'+
    '<feComposite in="soft" in2="band" operator="in" result="softBand"/>'+
    '<feMerge><feMergeNode in="bent"/><feMergeNode in="softBand"/></feMerge></filter></defs>';
  const band=svg.querySelector('feImage'),bend=svg.querySelector('feDisplacementMap');
  if(!reduced.matches){
    const textures=placementTextures();
    band.setAttribute('href',textures.map);
    front.style.backgroundImage='url('+textures.light+')';
    glass.append(svg);
  }
  world.append(glass);
  const start=performance.now();
  function draw(time){
    const current=getFrame(),elapsed=time-start;
    if(!current||current.hidden||elapsed>=(reduced.matches?160:1820)){glass.remove();return;}
    const {left,top}=current.style;
    const width=current.style.width||current.offsetWidth+'px',height=current.style.height||current.offsetHeight+'px';
    Object.assign(glass.style,{left,top,width,height,zIndex:4+Number(current.style.getPropertyValue('--group-layer'))});
    if(reduced.matches){
      optics.style.backdropFilter='none';front.style.opacity=0;rim.style.opacity=.2*(1-elapsed/160);
    }else{
      const t=Math.min(1,Math.max(0,(elapsed-90)/825));
      const travel=t*t*(3-2*t);
      const w=parseFloat(width),h=parseFloat(height);
      // Start wide at the foot of the card. Let depth grow separately from
      // travel so the leading colour flows up and slightly across the surface.
      const depth=Math.min(h,w*1.65)*(.50+.48*travel);
      const x=w*(-.055+.025*Math.sin(Math.PI*t)),y=h*(1-travel)-depth*(.19+.79*travel);
      band.setAttribute('x',x);band.setAttribute('y',y);
      band.setAttribute('width',1.10*w);band.setAttribute('height',depth);
      bend.setAttribute('scale',Math.min(18,w*.052)*Math.sin(Math.PI*t));
      optics.style.backdropFilter=t>0&&t<1?'url(#'+id+')':'none';
      front.style.height=depth+'px';
      front.style.transform='translate('+x+'px,'+y+'px)';
      const ease=v=>{v=Math.max(0,Math.min(1,v));return v*v*(3-2*v);};
      front.style.opacity=ease(elapsed/310)*ease((1-t)/.23);
      rim.style.setProperty('--lit',Math.round(travel*125)+'%');
      const fade=Math.max(0,1-(elapsed-800)/1020);
      rim.style.opacity=ease((elapsed-160)/570)*Math.min(1,fade*fade);
    }
    requestAnimationFrame(draw);
  }
  draw(start);
}

// Rasterize the content once so every fragment carries the original pixels.
function sampleCard(card,width,height){
  const sample=document.createElement('canvas');
  sample.width=width*2;sample.height=height*2;
  const ctx=sample.getContext('2d');
  ctx.scale(2,2);
  const bounds=card.getBoundingClientRect(),scale=bounds.width/width;
  const local=r=>[(r.left-bounds.left)/scale,(r.top-bounds.top)/scale,r.width/scale,r.height/scale];
  for(const el of card.querySelectorAll('.pic,img,video,.author-icon,.cap strong,.details,.textpic,.artifact-card small,.artifact-card strong')){
    const [x,y,w,h]=local(el.getBoundingClientRect()),css=getComputedStyle(el);
    if(!w||!h)continue;
    ctx.save();
    ctx.beginPath();ctx.roundRect(x,y,w,h,parseFloat(css.borderTopLeftRadius)||0);ctx.clip();
    ctx.fillStyle=css.backgroundColor;ctx.fillRect(x,y,w,h);
    const border=parseFloat(css.borderTopWidth);
    if(border){
      ctx.strokeStyle=css.borderTopColor;ctx.lineWidth=border*2;ctx.stroke();
    }
    if(el.matches('.author-icon')){
      ctx.translate(x,y);ctx.scale(w/24,h/24);
      ctx.strokeStyle=css.color;ctx.lineWidth=parseFloat(css.strokeWidth);
      ctx.lineCap=ctx.lineJoin='round';
      ctx.stroke(new Path2D(el.querySelector('path').getAttribute('d')));
    }else if(el.matches('img,video')){
      try{ctx.drawImage(el,x,y,w,h);}catch{}
    }else if(el.firstChild?.nodeType===Node.TEXT_NODE){
      const node=el.firstChild;
      ctx.fillStyle=css.color;ctx.font=css.fontWeight+' '+css.fontSize+' '+css.fontFamily;
      const range=document.createRange();
      const lines=[];
      // Use the browser's line breaks and draw each line as a unit.
      let offset=0;
      for(const char of node.data.slice(0,320)){
        range.setStart(node,offset);offset+=char.length;range.setEnd(node,offset);
        const [cx,cy,cw,ch]=local(range.getBoundingClientRect());
        if(!cw||cx>=x+w||cy>=y+h)continue;
        const prev=lines.at(-1);
        if(prev?.y===cy)prev.text+=char;
        else lines.push({x:cx,y:cy,h:ch,text:char});
      }
      for(const line of lines){
        const metrics=ctx.measureText(line.text);
        ctx.fillText(line.text,line.x,line.y+(line.h+metrics.fontBoundingBoxAscent-metrics.fontBoundingBoxDescent)/2);
      }
    }
    ctx.restore();
  }
  return sample;
}

export function captureCardDust(card,particleLimit){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return null;
  const width=card.offsetWidth,height=card.offsetHeight;
  const world=card.closest('#world');
  if(!width||!height||!world)return null;
  const bitmap=sampleCard(card,width,height);
  const dust=document.createElement('canvas'),pad=152;
  const w=width+pad*2,h=height+pad*2;
  dust.width=w*2;dust.height=h*2;
  Object.assign(dust.style,{left:-pad+'px',top:-pad+'px',width:w+'px',height:h+'px'});
  const layer=document.createElement('div');layer.className='card-dust';layer.setAttribute('aria-hidden','true');
  Object.assign(layer.style,{left:card.style.left,top:card.style.top,width:width+'px',height:height+'px'});
  layer.append(dust);
  const ctx=dust.getContext('2d');ctx.scale(2,2);
  const tiles=[];
  const step=Math.max(2.6,Math.sqrt(width*height/particleLimit));
  let lastRelease=0;
  for(let y=0;y<height;){
    const h=Math.min(height-y,Math.max(2,Math.round(step*(.7+Math.random()*.6))));
    for(let x=0;x<width;){
      const w=Math.min(width-x,Math.max(2,Math.round(step*(.62+Math.random()*.76))));
      const release=.32*(1-x/width)+Math.random()*.12;
      tiles.push({x,y,w,h,release,life:(1-release)*(.81+Math.random()*.19),
        dx:22+Math.random()**1.4*94,dy:(Math.random()-.54)*94});
      lastRelease=Math.max(lastRelease,release);
      x+=w;
    }
    y+=h;
  }
  let progress=0,frame;
  function paint(){
    ctx.clearRect(0,0,w,h);
    // A shared leftward sweep carries the trailing card edge and the dust together.
    const sweep=-Math.min(30,width*.14)*(1-(1-Math.min(1,progress/.65))**2);
    ctx.save();
    ctx.translate(sweep,0);
    if(progress<=lastRelease){
      ctx.globalAlpha=1;
      ctx.drawImage(bitmap,pad,pad,width,height);
      // Unreleased tiles make up the remaining card. A released tile leaves
      // a hole and is drawn exactly once at its new position.
      for(const p of tiles)if(progress>p.release)ctx.clearRect(pad+p.x,pad+p.y,p.w,p.h);
    }
    for(const p of tiles){
      const t=(progress-p.release)/p.life;
      if(t<=0||t>=1)continue;
      const drift=t*(1.25-.25*t);
      const size=1-.72*Math.min(1,t*1.65);
      const left=pad+p.x-p.dx*drift+p.w*(1-size)*.5;
      const top=pad+p.y+p.dy*drift+p.h*(1-size)*.5;
      ctx.globalAlpha=(1-Math.max(0,(t-.20)/.80))**1.45;
      ctx.drawImage(bitmap,2*p.x,2*p.y,2*p.w,2*p.h,left,top,p.w*size,p.h*size);
    }
    ctx.restore();
  }
  return {
    play(restore=false,cardAtEnd,onEnd){
      cancelAnimationFrame(frame);
      if(restore&&cardAtEnd){
        layer.style.left=cardAtEnd.style.left;layer.style.top=cardAtEnd.style.top;
      }
      if(!layer.isConnected)world.append(layer);
      const from=progress,to=restore?0:1,start=performance.now();
      const duration=Math.max(150,Math.abs(to-from)*(restore?940:800));
      function tick(now){
        const t=Math.min(1,Math.max(0,(now-start)/duration));
        progress=from+(to-from)*t;
        paint();
        if(t<1){frame=requestAnimationFrame(tick);return;}
        layer.remove();
        onEnd?.();
      }
      tick(start);
    }
  };
}

function mediaDialog(title,style=''){
  const dialog=document.createElement('dialog');
  dialog.className=['media-dialog',style].filter(Boolean).join(' ');dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<header><strong></strong><button aria-label="关闭">×</button></header>';
  dialog.querySelector('strong').textContent=title;
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.onkeydown=e=>e.stopPropagation();
  dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
  return dialog;
}

export const imageEntryTiming={duration:380,easing:'cubic-bezier(.22,.72,.18,1)'};

export const imageExitTiming={duration:280,easing:'cubic-bezier(.32,0,.22,1)',fill:'forwards'};

// Capture before cancelling an entry animation so an early exit can reverse in place.
export function imageExitStart(image){
  const style=getComputedStyle(image);
  return {transform:style.transform,borderRadius:style.borderRadius,opacity:style.opacity,
    clipPath:style.clipPath==='none'?'inset(0px)':style.clipPath};
}

// Fit the board image inside its card, or animate the center crop of a library thumbnail.
export function imageEntryFrame(thumb,width,height,cx,cy){
  const box=thumb?.getBoundingClientRect();
  if(!box?.width||!box.height||!width||!height||box.right<=0||box.bottom<=0||box.left>=innerWidth||box.top>=innerHeight)return {opacity:0};
  const style=getComputedStyle(thumb);
  const cover=style.objectFit==='cover';
  const ratio=(cover?Math.max:Math.min)(box.width/width,box.height/height);
  const dx=box.left+box.width/2-cx,dy=box.top+box.height/2-cy;
  const radius=parseFloat(style.borderTopLeftRadius)*box.width/thumb.offsetWidth/ratio;
  const frame={transform:'translate('+dx+'px,'+dy+'px) scale('+ratio+')',borderRadius:radius+'px'};
  if(cover){
    const insetX=Math.max(0,(width-box.width/ratio)/2);
    const insetY=Math.max(0,(height-box.height/ratio)/2);
    frame.clipPath='inset('+insetY+'px '+insetX+'px round '+radius+'px)';
  }
  return frame;
}

// Space opens a temporary view. Its transform never updates the board camera.
export function previewImage(url,title,notice,thumb,file){
  const dialog=document.createElement('dialog'),image=new Image(),depth=document.createElement('div');
  depth.className='viewer-depth';
  dialog.style.opacity='0';
  dialog.className='image-viewer';
  dialog.setAttribute('aria-label',(title||'图片预览')+'，滚轮缩放，Esc 退出');
  image.alt='';
  image.draggable=false;
  image.referrerPolicy='no-referrer';
  let scale=1,x=0,y=0,drag=null,ready=false,closing=false;
  const visibility=thumb?.style.visibility;
  const thumbnailFrame=()=>imageEntryFrame(thumb,image.clientWidth,image.clientHeight,dialog.clientWidth/2,dialog.clientHeight/2);
  function reveal(){
    if(closing||!dialog.open)return;
    ready=true;
    paint();
    const start=thumbnailFrame();
    if(thumb)thumb.style.visibility='hidden';
    dialog.style.opacity='1';
    if(filmReducedMotion.matches)return;
    const timing=imageEntryTiming;
    // The implicit end frame follows the live zoom even during the reveal.
    image.animate([start,start.clipPath?{clipPath:'inset(0px)'}:{}],timing);
    depth.animate([{opacity:0},{opacity:1}],timing);
  }
  function cleanup(){
    closing=true;
    stopZoom();
    dialog.onclose=null;
    resize.disconnect();
    if(thumb&&ready)thumb.style.visibility=visibility;
    dialog.close();
    image.removeAttribute('src');
    dialog.remove();
  }
  dialog.onclose=cleanup;
  function dismiss(){
    if(closing)return;
    closing=true;
    stopZoom();
    if(!ready||filmReducedMotion.matches){cleanup();return}
    // Start at the current frame, including any in-flight opening, zoom or pan.
    const from=imageExitStart(image);
    const dim=getComputedStyle(depth).opacity;
    const end=thumbnailFrame();
    for(const motion of dialog.getAnimations({subtree:true}))motion.cancel();
    const timing=imageExitTiming;
    const shrink=image.animate([from,{...from,opacity:1,...end}],timing);
    const clear=depth.animate([{opacity:dim},{opacity:0}],timing);
    Promise.allSettled([shrink.finished,clear.finished]).then(cleanup);
  }
  dialog.oncancel=e=>{e.preventDefault();dismiss();};
  const limit=(value,bound)=>Math.max(-bound,Math.min(bound,value));
  function paint(){
    // Keep small images centered and prevent dragging an enlarged image offscreen.
    const dx=Math.max(0,(image.clientWidth*scale-dialog.clientWidth)/2);
    const dy=Math.max(0,(image.clientHeight*scale-dialog.clientHeight)/2);
    x=limit(x,dx);y=limit(y,dy);
    image.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
    dialog.classList.toggle('pannable',dx>0||dy>0);
  }
  let zoomFrame=0,target=1,velocity=0,lastTick=0,px=0,py=0;
  function stopZoom(){
    cancelAnimationFrame(zoomFrame);
    zoomFrame=velocity=0;
    target=scale;
  }
  function tickZoom(now){
    // Critically damped spring in log scale: equal wheel steps feel alike at any zoom.
    const dt=Math.min(40,Math.max(0,now-lastTick)),rate=.042;
    lastTick=now;
    const gap=Math.log(scale/target),slope=velocity+rate*gap,decay=Math.exp(-rate*dt);
    const rest=(gap+slope*dt)*decay;
    velocity=(velocity-rate*slope*dt)*decay;
    const done=filmReducedMotion.matches||Math.abs(rest)<.0001;
    const next=done?target:target*Math.exp(rest);
    // Apply each step around the pointer, including the final eased frames.
    x=px+(x-px)*next/scale;y=py+(y-py)*next/scale;
    scale=next;
    paint();
    image.style.setProperty('--viewer-scale',scale);
    if(done)stopZoom();
    else zoomFrame=requestAnimationFrame(tickZoom);
  }
  dialog.addEventListener('wheel',e=>{
    e.preventDefault();
    if(closing||!ready||!e.deltaY)return;
    const unit=e.deltaMode===1?16:e.deltaMode===2?dialog.clientHeight:1;
    const delta=limit(e.deltaY*unit,160);
    const max=Math.max(16,2*image.naturalWidth/image.clientWidth);
    // Accumulate notches, but discard pending motion when the direction reverses.
    if(delta*(target-scale)>0)stopZoom();
    target=Math.max(.1,Math.min(max,target*Math.exp(-delta*(e.ctrlKey ? .006 : .002))));
    px=e.clientX-dialog.clientWidth/2;py=e.clientY-dialog.clientHeight/2;
    if(!zoomFrame&&target!==scale){
      lastTick=performance.now();
      if(filmReducedMotion.matches)tickZoom(lastTick);
      else zoomFrame=requestAnimationFrame(tickZoom);
    }
  },{passive:false});
  dialog.onpointerdown=e=>{
    if(e.target.closest('.viewer-actions'))return;
    if(closing||e.button!==0||!dialog.classList.contains('pannable')||drag)return;
    stopZoom();
    dialog.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  };
  dialog.onpointermove=e=>{
    if(closing||drag?.id!==e.pointerId)return;
    x+=e.clientX-drag.x;y+=e.clientY-drag.y;
    drag.x=e.clientX;drag.y=e.clientY;
    paint();
  };
  dialog.onlostpointercapture=()=>{drag=null};
  const resize=new ResizeObserver(paint);
  dialog.append(depth,image);
  if(file){
    dialog.autofocus=true;
    const actions=document.createElement('div');
    actions.className='viewer-actions';
    actions.innerHTML='<a aria-label="下载原图" title="下载原图"></a><button class="preview-close" aria-label="关闭预览" title="关闭预览 (Esc)"></button>';
    const download=actions.querySelector('a');
    download.href=file.url;
    download.download=file.name;
    actions.querySelector('button').onclick=dismiss;
    dialog.onclick=e=>{if(e.target===dialog&&!dialog.classList.contains('pannable'))dismiss();};
    dialog.append(actions);
  }
  document.body.append(dialog);
  dialog.showModal();
  resize.observe(image);
  resize.observe(dialog);
  image.src=url;
  image.decode().then(reveal,()=>{
    if(closing)return;
    if(file){
      const error=document.createElement('p');
      error.className='viewer-error';
      error.setAttribute('role','status');
      error.textContent='无法预览图片，可尝试下载原图';
      image.hidden=true;
      dialog.append(error);
      dialog.style.opacity='1';
      return;
    }
    cleanup();
    notice('无法加载原图');
  });
}

export function compareImages(images,mountChoice){
  const dialog=mediaDialog('图片比对');
  dialog.classList.add('compare-dialog');
  const body=document.createElement('div');body.className='compare-panes';dialog.append(body);
  const selected=[0,1];
  let zoom=1,x=0,y=0;
  const panes=Array.from({length:2},(_,side)=>{
    const pane=document.createElement('section');
    pane.innerHTML='<div class="compare-stage"><img draggable="false"></div><nav></nav>';
    body.append(pane);
    const stage=pane.firstChild,photo=stage.firstChild,nav=pane.lastChild;
    nav.setAttribute('aria-label',side?'右图':'左图');
    function select(i){
      selected[side]=i;
      photo.src=images[i].url;photo.alt=images[i].label;
      [...nav.children].forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
    }
    images.forEach((image,i)=>{
      const button=document.createElement('button'),thumb=new Image();
      thumb.src=image.url;thumb.alt='';button.title=button.ariaLabel=(side?'右侧':'左侧')+'显示 '+image.label;
      button.append(thumb);button.onclick=()=>select(i);nav.append(button);
    });
    select(side);
    let drag;
    stage.onpointerdown=e=>{if(e.button)return;drag={x:x-e.clientX,y:y-e.clientY};stage.setPointerCapture(e.pointerId);};
    stage.onpointermove=e=>{if(drag){x=drag.x+e.clientX;y=drag.y+e.clientY;paint();}};
    stage.onlostpointercapture=()=>{drag=null;};
    return {photo,select};
  });
  const divider=document.createElement('button');
  divider.className='compare-divider';divider.setAttribute('role','slider');
  divider.setAttribute('aria-label','分割位置');divider.setAttribute('aria-valuemin','0');divider.setAttribute('aria-valuemax','100');
  divider.innerHTML='<span aria-hidden="true">‹ ›</span>';body.append(divider);
  let split=50;
  function setSplit(value){
    split=Math.max(0,Math.min(100,value));body.style.setProperty('--split',split+'%');
    divider.setAttribute('aria-valuenow',String(Math.round(split)));
  }
  divider.onpointerdown=e=>{if(e.button===0)divider.setPointerCapture(e.pointerId);};
  divider.onpointermove=e=>{
    if(!divider.hasPointerCapture(e.pointerId))return;
    const rect=body.getBoundingClientRect();setSplit((e.clientX-rect.left)*100/rect.width);
  };
  divider.onkeydown=e=>{
    const values={ArrowLeft:split-1,ArrowRight:split+1,Home:0,End:100};
    if(e.key in values){e.preventDefault();setSplit(values[e.key]);}
  };
  setSplit(50);
  const bar=document.createElement('footer');
  const icon=paths=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths+'</svg>';
  bar.innerHTML=`<div class="compare-zoom">
    <button data-step="-10" title="缩小" aria-label="缩小">${icon('<path d="M6 12h12"/>')}</button>
    <input aria-label="同步缩放" type="range" min="25" max="400" value="100">
    <button data-step="10" title="放大" aria-label="放大">${icon('<path d="M6 12h12m-6-6v12"/>')}</button>
    <select hidden aria-label="缩放比例"><option value="reset">复位视图</option>${[25,50,75,100,150,200,300,400].map(n=>'<option value="'+n+'">'+n+'%</option>').join('')}</select></div>
    <div class="compare-modes" role="group" aria-label="对比模式">
    <button data-mode="parallel" aria-label="并排对比" title="并排对比">${icon('<rect x="2.5" y="5" width="8" height="14" rx="2"/><rect x="13.5" y="5" width="8" height="14" rx="2"/>')}</button>
    <button data-mode="split" aria-label="分割对比" title="分割对比">${icon('<path d="M9 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4m6-14h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-4M12 3v18"/>')}</button>
    <button data-mode="overlay" aria-label="重叠对比" title="重叠对比">${icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path stroke-dasharray="1 2.5" d="m6 13 5-5m-4 9 9-9m-3 9 5-5"/>')}</button></div>
    <button data-swap title="左右对调" aria-label="左右对调">${icon('<path d="M3 9h17l-4-4M21 15H4l4 4"/>')}</button>
    <label class="compare-opacity" hidden>透明度 <input type="range" value="50" aria-label="右图透明度"></label>`;
  body.append(bar);
  const slider=bar.querySelector('.compare-zoom input'),opacity=bar.querySelector('.compare-opacity');
  function paint(){for(const {photo} of panes)photo.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';}
  const presets=bar.querySelector('select');
  const refreshZoom=mountChoice(presets);
  slider.oninput=()=>{
    zoom=+slider.value/100;presets.dataset.placeholder=slider.value+'%';
    presets.value=slider.value;refreshZoom();paint();
  };
  for(const button of bar.querySelectorAll('[data-step]'))button.onclick=()=>{
    slider.value=Number(slider.value)+Number(button.dataset.step);slider.oninput();
  };
  presets.onchange=()=>{
    if(presets.value==='reset'){x=y=0;slider.value=100;}else slider.value=presets.value;
    slider.oninput();
  };
  slider.oninput();
  opacity.firstElementChild.oninput=e=>body.style.setProperty('--opacity',e.target.value/100);
  function setMode(mode){
    body.dataset.mode=mode;divider.hidden=mode!=='split';opacity.hidden=mode!=='overlay';
    bar.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
  }
  for(const button of bar.querySelectorAll('[data-mode]'))button.onclick=()=>setMode(button.dataset.mode);
  bar.querySelector('[data-swap]').onclick=()=>{
    const [left,right]=selected;panes[0].select(right);panes[1].select(left);
  };
  setMode('parallel');
}

function videoDialog(title,file,variant){
  const dialog=mediaDialog(title,'video-dialog '+variant);
  const name=document.createElement('span');
  name.className='video-name';name.textContent=file.name||'';name.title=name.textContent;
  dialog.querySelector('header strong').after(name);
  const host=document.createElement('div');host.className='clip-body';dialog.append(host);
  return {dialog,host};
}

export function previewVideo(file,openTrimmer,captureFrame){
  const {dialog,host}=videoDialog('视频预览',file,'video-preview-dialog');
  dialog.focus({preventScroll:true});
  host.innerHTML='<div class="clip-screen"><video controls playsinline preload="metadata"></video></div>'+
    '<footer class="video-preview-actions">'+(captureFrame?'<button type="button" data-frame>截取当前帧</button>':'')+(openTrimmer?'<button type="button" data-trim>截取视频</button>':'')+'<a download>下载文件</a></footer>';
  const video=host.querySelector('video');
  video.src=file.url;
  video.setAttribute('aria-label',file.name);
  const download=host.querySelector('a');
  download.href=file.url;download.download=file.name;
  const frame=host.querySelector('[data-frame]');
  if(frame)frame.onclick=()=>captureFrame(video,frame);
  if(openTrimmer)host.querySelector('[data-trim]').onclick=()=>{video.pause();dialog.close();openTrimmer();};
  dialog.addEventListener('click',event=>{
    if(event.target!==dialog)return;
    const bounds=dialog.getBoundingClientRect();
    if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)dialog.close();
  });
  dialog.addEventListener('close',()=>video.pause(),{once:true});
}

export async function editVideo(file,saveClip){
  const {dialog,host}=videoDialog('截取视频',file,'clip-dialog');
  try{
    const {mountClipTrimmer}=await import('../../assets/clip-trimmer.js');
    if(!dialog.open)return;
    const unmount=mountClipTrimmer(host,{file,saveClip,dialog});
    dialog.addEventListener('close',unmount,{once:true});
  }catch{host.textContent='视频截取组件加载失败，请重新打开。';}
}

const audioIcons={
  music:'<path d="M9 18V5l12-2v13M9 10l12-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',
  play:'<path d="M9 5l11 7-11 7z"/>',
  pause:'<rect x="7" y="5" width="3" height="14" rx="1"/><rect x="14" y="5" width="3" height="14" rx="1"/>',
  back:'<path d="M5 6v12m14-11-10 5 10 5z"/>',
  forward:'<path d="M19 6v12M5 7l10 5-10 5z"/>',
  low:'<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6"/>',
  high:'<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>'
};
const audioIcon=name=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+audioIcons[name]+'</svg>';
const audioSlider=(name,label,max,value)=>'<label class="audio-slider" data-audio-slider="'+name+'"><span aria-hidden="true"></span><input type="range" min="0" max="'+max+'" step="any" value="'+value+'" aria-label="'+label+'"'+(name==='seek'?' disabled':'')+'></label>';

export function audioCardMarkup(title,ext,url){
  return '<div class="audio-card"><div class="audio-heading"><span class="audio-cover">'+audioIcon('music')+'</span>'+
    '<div><strong title="'+title+'">'+title+'</strong><small>'+ext+' 音频</small></div></div>'+
    '<audio preload="metadata" src="'+url+'"></audio>'+
    '<div class="audio-controls">'+audioSlider('seek','播放进度',1,0)+
    '<div class="audio-times"><span>0:00</span><span>−0:00</span></div>'+
    '<div class="audio-transport"><button type="button" data-skip="-10" aria-label="后退 10 秒" title="后退 10 秒">'+audioIcon('back')+'</button>'+
    '<button type="button" class="audio-play" aria-label="播放">'+audioIcon('play')+'</button>'+
    '<button type="button" data-skip="10" aria-label="前进 10 秒" title="前进 10 秒">'+audioIcon('forward')+'</button></div>'+
    '<div class="audio-volume">'+audioIcon('low')+audioSlider('volume','音量',1,1)+audioIcon('high')+'</div></div></div>';
}

function elasticAudioSlider(root,onChange){
  const input=root.querySelector('input'),track=root.querySelector('span');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let pointer,animation;
  function setValue(value){
    input.value=value;
    root.style.setProperty('--audio-fill',(100*Number(input.value)/Number(input.max))+'%');
  }
  function change(value){
    setValue(value);
    onChange(Number(input.value));
  }
  function move(event){
    const rect=root.getBoundingClientRect();
    if(!rect.width)return;
    const fraction=(event.clientX-rect.left)/rect.width;
    change(Math.min(1,Math.max(0,fraction))*Number(input.max));
    if(reduced.matches)return;
    const excess=Math.max(-fraction,fraction-1,0)*root.offsetWidth;
    const stretch=18*Math.tanh(excess/36);
    track.style.transformOrigin=fraction<0?'right center':'left center';
    track.style.transform=stretch?'scale('+(1+stretch/root.offsetWidth)+','+(1-stretch/90)+')':'';
  }
  input.addEventListener('input',()=>change(Number(input.value)));
  input.onpointerdown=event=>{
    if(event.button!==0||!event.isPrimary)return;
    event.preventDefault();input.focus({preventScroll:true});
    pointer=event.pointerId;input.setPointerCapture(pointer);
    animation?.cancel();root.classList.add('is-dragging');move(event);
  };
  input.onpointermove=event=>{if(event.pointerId===pointer)move(event);};
  input.onlostpointercapture=input.onpointerup=input.onpointercancel=event=>{
    if(event.pointerId!==pointer)return;
    pointer=undefined;root.classList.remove('is-dragging');
    const from=track.style.transform;
    track.style.transform='';
    if(from&&!reduced.matches){
      animation=track.animate([{transform:from},{transform:'scale(.98,1.03)',offset:.58},{transform:'none'}],{duration:330,easing:'ease-out'});
    }
  };
  setValue(Number(input.value));
  return {input,setValue};
}

export function mountAudioCard(card,notify){
  const compact=!!card.closest('.card-surface');
  const audio=card.querySelector('audio'),play=card.querySelector('.audio-play');
  const [elapsed,remaining]=card.querySelectorAll('.audio-times span');
  const format=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
  const seek=elasticAudioSlider(card.querySelector('[data-audio-slider="seek"]'),value=>{audio.currentTime=value;});
  const volume=elasticAudioSlider(card.querySelector('[data-audio-slider="volume"]'),value=>{audio.volume=value;});
  const skip=[...card.querySelectorAll('[data-skip]')];
  function updateTime(){
    const duration=Number.isFinite(audio.duration)?audio.duration:0;
    seek.input.disabled=!duration;
    skip.forEach(button=>{button.disabled=!duration;});
    seek.input.max=duration||1;seek.setValue(audio.currentTime);
    elapsed.textContent=format(audio.currentTime);
    remaining.textContent=compact?format(duration):'−'+format(Math.max(0,duration-audio.currentTime));
    seek.input.setAttribute('aria-valuetext',elapsed.textContent+' / '+format(duration));
  }
  function updatePlay(){
    play.innerHTML=audioIcon(audio.paused?'play':'pause');
    play.setAttribute('aria-label',audio.paused?'播放':'暂停');
  }
  for(const event of ['loadedmetadata','durationchange','timeupdate','seeked','emptied'])audio.addEventListener(event,updateTime);
  for(const event of ['play','pause','ended'])audio.addEventListener(event,updatePlay);
  audio.onvolumechange=()=>volume.setValue(audio.volume);
  play.onclick=()=>{
    if(audio.paused)audio.play().catch(()=>notify('音频无法播放，可在详情中下载原文件。'));
    else audio.pause();
  };
  for(const button of skip)button.onclick=()=>{
    audio.currentTime=Math.max(0,Math.min(audio.duration,audio.currentTime+Number(button.dataset.skip)));
  };
  updateTime();updatePlay();
}

// A video can decode successfully even when its opening frame is a fade from black.
const videoCoverCache=new Map();
export async function setVideoCardPoster(video){
  if(video.readyState<2){
    video.addEventListener('loadeddata',()=>setVideoCardPoster(video),{once:true});
    return;
  }
  const source=video.currentSrc;
  if(!video.isConnected||!source||!video.videoWidth||video.currentTime>0||!video.paused)return;
  const canvas=document.createElement('canvas');
  canvas.width=160;canvas.height=Math.max(1,Math.round(160*video.videoHeight/video.videoWidth));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  function hasPicture(frame){
    ctx.drawImage(frame,0,0,canvas.width,canvas.height);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    let lit=0;
    for(let i=0;i<pixels.length;i+=16){
      if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>28)lit++;
    }
    return lit>pixels.length/1600;
  }
  try{
    if(hasPicture(video))return;
    if(!videoCoverCache.has(source)){
      const cover=new Promise(resolve=>{
        const sample=document.createElement('video');
        let attempts=[.25,1,2.5],timer=setTimeout(()=>finish(''),4000);
        function finish(poster){
          clearTimeout(timer);
          sample.onloadedmetadata=sample.onseeked=sample.onerror=null;
          sample.removeAttribute('src');sample.load();
          resolve(poster);
        }
        function seek(){
          const time=attempts.shift();
          if(time===undefined||time>=sample.duration){finish('');return;}
          sample.currentTime=time;
        }
        sample.onerror=()=>finish('');
        sample.onloadedmetadata=seek;
        sample.onseeked=()=>{
          try{if(hasPicture(sample))finish(canvas.toDataURL('image/jpeg',.84));else seek();}
          catch{finish('');}
        };
        sample.preload='auto';sample.src=source;
      });
      if(videoCoverCache.size>=64)videoCoverCache.delete(videoCoverCache.keys().next().value);
      videoCoverCache.set(source,cover);
    }
    const poster=await videoCoverCache.get(source);
    if(poster&&video.isConnected&&video.currentSrc===source)video.poster=poster;
  }catch{
    // Playback remains available when the browser cannot capture a poster.
  }
}
