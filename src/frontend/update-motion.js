const $=id=>document.getElementById(id);
const clamp=x=>Math.max(0,Math.min(1,x));
const fraction=(t,start,length)=>clamp((t-start)/length);
function step(t,start,length){
  const x=fraction(t,start,length);
  return x*x*(3-2*x);
}
const out=(t,start,length)=>1-(1-fraction(t,start,length))**4;
function spring(t,start,length,w){
  const x=fraction(t,start,length);
  return 1-Math.exp(-6.7*x)*(Math.cos(w*x)+6.7/w*Math.sin(w*x))*(1-x*x);
}
const pose=(opacity,y,scale=1)=>({opacity,transform:'translate3d(0,'+y+'px,0) scale('+scale+')'});

// Sample the approved A3 curves once per opening. The compositor can then
// advance the entire entrance independently of network and WebGL startup.
function enter(dialog,finished){
  const animations=[];
  function track(el,ms,frame){
    const count=Math.ceil(ms/16);
    const keys=Array.from({length:count+1},(_,i)=>frame(i*ms/count));
    animations.push(el.animate(keys,{duration:ms}));
  }
  track(dialog,770,t=>{
    const k=out(t,0,770);
    return pose(step(t,0,295),19*(1-k),.924+.076*k);
  });
  track($('updateField'),1465,t=>pose(1,(spring(t,75,1390,7.9)-1)*166));
  track($('updateMark'),1010,t=>{
    const grow=out(t,190,820);
    return pose(step(t,210,490),12*(1-grow),.69+.31*grow);
  });
  const reveal=(el,start,lift)=>track(el,start+635,t=>pose(step(t,start,370),lift*(1-out(t,start,635))));
  if(finished){
    track($('updateHeading'),900,t=>{
      const k=spring(t,0,900,8);
      return pose(step(t,60,380),24*(1-k),.92+.08*k);
    });
    for(const [shape,delay,ms] of [['circle',105,650],['path',315,490]]){
      track(dialog.querySelector('.update-done '+shape),delay+ms,t=>({strokeDashoffset:100*(1-out(t,delay,ms))}));
    }
    track(dialog.querySelector('.update-flare'),725,t=>({opacity:.55*(1-step(t,0,725))}));
  }else{
    reveal($('updateHeading'),315,21);
    track($('updateVersion'),935,t=>pose(step(t,415,375),8*(1-out(t,445,490))));
    const notes=$('updateNotes');
    // When the rows only just fit, their translateY can create temporary overflow.
    // Keep real scrollbars available for content that's already too tall.
    const fits=notes.scrollHeight<=notes.clientHeight;
    [...notes.children].forEach((li,i)=>reveal(li,470+i*96,14.7));
    if(fits&&notes.scrollHeight>notes.clientHeight){
      const duration=animations.at(-1).effect.getTiming().duration;
      animations.push(notes.animate({overflow:['clip','clip']},duration));
    }
    if(!$('updateMore').hidden)reveal($('updateMore'),758,8);
  }
  const launcher=$('desktopLauncher');
  if(!launcher.hidden&&launcher.parentElement.classList.contains('update-actions'))reveal(launcher,540,14);
  track($('updateAction'),1300,t=>{
    const k=out(t,680,620);
    return pose(step(t,690,330),15*(1-k),.91+.09*k);
  });
  track($('updateClose'),845,t=>({opacity:step(t,455,390)}));
  track($('updateFooter'),1230,t=>pose(step(t,830,390),6*(1-out(t,820,410))));
  return ()=>animations.forEach(a=>a.cancel());
}

// A CSS image shares the header's already-running animation. Give the modal
// its own SVG timeline using the same packaged, trusted logo (never notes).
async function prepareMark(){
  const mask=$('updateMask');
  if(!mask.hasChildNodes()){
    const response=await fetch('/assets/project-logo-motion.svg');
    if(!response.ok)return;
    const source=new DOMParser().parseFromString(await response.text(),'image/svg+xml');
    if(source.documentElement.localName!=='svg')return;
    for(const el of source.querySelectorAll('[fill="#D9D9D9"]'))el.setAttribute('fill','#fff');
    if(!mask.hasChildNodes())mask.append(...Array.from(source.documentElement.children));
  }
  return mask.ownerSVGElement;
}

export function bindUpdateMotion(dialog){
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const mark=$('updateMark'),svg=$('updateMask').ownerSVGElement;
  const steel=$('updateSteel'),title=$('updateTitle');
  let dispose,stopEntry,started=0,generation=0;
  const active=()=>dialog.open&&!document.hidden&&!reduce.matches&&$('updateDetails').hidden;
  function stop(){
    ++generation;
    dispose?.();
    dispose=null;
    stopEntry?.();
    stopEntry=null;
    svg.pauseAnimations();
    svg.setAttribute('hidden','');
    mark.style.removeProperty('margin-top');
    mark.style.removeProperty('margin-left');
    title.style.removeProperty('background-position');
  }
  function sync(opening=false){
    stop();
    if(!active())return;
    const id=generation;
    if(opening)stopEntry=enter(dialog,dialog.hasAttribute('data-complete'));
    prepareMark().then(source=>{
      if(!source||id!==generation||!active())return;
      source.removeAttribute('hidden');
      source.setCurrentTime((performance.now()-started)/1000%16.4);
      source.unpauseAnimations();
    }).catch(()=>{/* Static project mark remains available. */});
    import('/assets/update-orbit.js').then(({mountOrbit})=>{
      if(id!==generation||!active())return;
      dispose=mountOrbit($('updateOrbit'),started,(a,x,y)=>{
        mark.style.marginLeft=x*2.8+'px';
        mark.style.marginTop=(2*Math.sin(a*2)+2.3*y)+'px';
        const glint=Math.sin(3*a-.56)*560+x*320-135;
        steel.setAttribute('gradientTransform','translate('+glint+' '+(104*Math.cos(2*a)-y*210)+') rotate('+(-10+Math.sin(2*a+2)*12)+' 540 540)');
        title.style.backgroundPosition=(50+45*Math.sin(2*a-.44)+x*4)+'% 50%';
        return $('updateProgress').hidden?0:$('updateProgress').position;
      });
    }).catch(()=>{/* Keep the static A3 frame on unsupported devices. */});
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)stop()});
  document.addEventListener('visibilitychange',()=>sync());
  reduce.addEventListener('change',()=>sync());
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',e=>{if(e.persisted)sync()});
  return {
    open(){
      started=performance.now();
      dialog.showModal();
      dialog.scrollTop=$('updateNotes').scrollTop=0;
      sync(true);
    },
    sync
  };
}
