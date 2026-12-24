// Adapted from Design Bookmark's Plug to connect. The settings request, not
// a demo timer or the drag distance, decides when the contacts can latch.
export function mountPlug(button,activate){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const plug=button.querySelector('.plug'),[left,right]=plug.querySelectorAll('.lead');
  const socket=plug.querySelector('.socket'),jack=plug.querySelector('.jack');
  const pins=plug.querySelector('.pins'),notches=plug.querySelector('.notches'),flash=plug.querySelector('.flash');
  const [off,on]=button.querySelectorAll('.plug-label span');
  const unit=x=>Math.max(0,Math.min(1,x));
  const smooth=x=>unit(x)**2*(3-2*unit(x));
  const spring=(k,c,x=0)=>({k,c,x,v:0,target:x});
  const settle=[280,22],follow=[900,50];
  const pull=spring(...settle),force=spring(520,16),slack=spring(190,19);
  const arm=spring(260,24),label=spring(...settle),press=spring(...settle,1);
  const springs=[pull,force,slack,arm,label,press];
  let frame=0,last=0,wind=0,burst=1,drag=null,state='off',latched=false;
  const destination=()=>state==='on'?1:state==='busy'?0.6:0;

  function latch(value){
    if(latched===value)return;
    latched=value;
    label.target=Number(value);
    button.setAttribute('aria-pressed',String(value));
    force.v=value?99:-46;
    slack.v=value?-84:118;
    press.v=value?1.05:.7;
    if(value)burst=0;
  }
  function advance(dt){
    if(wind>0&&(wind-=dt)<=0)pull.target=destination();
    if(state==='on'&&pull.x>.956)latch(true);
    burst+=dt;
    arm.target=unit(pull.x);
    for(const s of springs){
      s.v+=((s.target-s.x)*s.k-s.v*s.c)*dt;
      s.x+=s.v*dt;
    }
  }
  function render(rest){
    const p=Math.max(-.23,Math.min(1.18,pull.x)),q=unit(p),a=arm.x,bend=slack.x;
    const xr=82-21*q+force.x+3*(p-q),yr=32+bend*.18;
    const xl=xr-43*(1-Math.min(1,p)),yl=yr+3*(1-q)+bend*.52;
    const tilt=(q-1)*9+bend*.65;
    plug.classList.toggle('joined',rest&&latched);
    jack.setAttribute('transform',`translate(${xl} ${yl}) rotate(${tilt})`);
    socket.setAttribute('transform',`translate(${xr} ${yr}) rotate(${(1-a)*6})`);
    const pin=unit((1-q)*43/13);
    pins.setAttribute('width',3+13*pin);
    notches.style.opacity=smooth((pin-.56)*5);
    left.setAttribute('d',`M-6 32 C7 ${32+bend} ${xl-41} ${yl+12*(1-a)+bend} ${xl-26} ${yl-tilt*.44}`);
    right.setAttribute('d',`M${xr+25} ${yr+2.4*(1-a)} Q${xr+34} ${yr+6*(1-a)+bend} 115 32`);
    const t=unit(burst/.42);
    flash.style.opacity=1-smooth((t-.25)/.75);
    flash.setAttribute('transform',`translate(${xr} ${yr}) scale(${.67+.76*(1-(1-t)**3)})`);
    off.style.transform=`translateY(${-105*label.x}%)`;
    on.style.transform=`translateY(${105*(1-label.x)}%)`;
    button.style.transform=rest?'':`scale(${press.x})`;
  }
  function tick(now){
    const dt=Math.max(0,Math.min((now-last)/1000,1/30));
    last=now;
    for(let i=0;i<4;i++)advance(dt/4);
    const moving=wind>0||burst<.42||springs.some(s=>Math.abs(s.target-s.x)>.0001||Math.abs(s.v)>.001);
    if(!moving)for(const s of springs){s.x=s.target;s.v=0}
    render(!moving);
    frame=moving?requestAnimationFrame(tick):0;
  }
  function animate(){
    if(!frame){last=performance.now();frame=requestAnimationFrame(tick)}
  }
  function set(next,instant=false){
    if(!instant&&state===next)return;
    state=next;
    drag=null;
    press.target=1;
    [pull.k,pull.c]=settle;
    if(next!=='on')latch(false);
    if(instant||reduced.matches){
      cancelAnimationFrame(frame);
      frame=wind=0;
      latch(next==='on');
      burst=1;
      pull.target=arm.target=destination();
      for(const s of springs){s.x=s.target;s.v=0}
      render(true);
      return;
    }
    if(next==='busy'&&pull.x<.26)wind=.135;
    if(next==='off')wind=0;
    pull.target=wind>0?-.19:destination();
    animate();
  }
  button.addEventListener('pointerdown',e=>{
    if(button.disabled||e.button!==0||drag)return;
    button.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,start:e.clientX,from:pull.x,moved:false};
    if(reduced.matches)return;
    wind=0;
    press.target=.96;
    [pull.k,pull.c]=follow;
    pull.target=pull.x;
    animate();
  });
  button.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    const dx=e.clientX-drag.start;
    if(!drag.moved&&Math.abs(dx)<4)return;
    drag.moved=true;
    const x=drag.from+dx/51;
    if(reduced.matches){drag.to=x;return}
    pull.target=unit(x)+.19*Math.tanh((x-unit(x))*1.9);
    press.target=1;
    animate();
  });
  function release(e){
    if(drag?.id!==e.pointerId)return;
    const moved=drag.moved,change=((drag.to??pull.target)>.48)!==(state==='on');
    drag=null;
    [pull.k,pull.c]=settle;
    press.target=1;
    pull.target=destination();
    if(!reduced.matches)animate();
    if(e.type==='pointerup'&&(!moved||change))activate();
  }
  for(const event of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(event,release);
  button.addEventListener('click',e=>{
    if(!button.disabled&&!e.detail)activate();
  });
  reduced.addEventListener('change',()=>set(state,true));
  set('off',true);
  return set;
}
