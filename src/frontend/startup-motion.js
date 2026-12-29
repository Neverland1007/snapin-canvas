// Play over the real board while it loads. No project work waits for the film.
export function playStartupMotion(){
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  if(document.hidden||reduce.matches)return;

  const video=document.createElement('video');
  video.id='startupMotion';
  video.muted=true;
  video.playsInline=true;
  video.disablePictureInPicture=true;
  video.setAttribute('aria-hidden','true');

  const events=new AbortController(),{signal}=events;
  let frame;
  // Never leave an unplayable or stalled video covering the board.
  let timeout=setTimeout(finish,1200);
  function finish(){
    if(signal.aborted)return;
    events.abort();
    clearTimeout(timeout);
    cancelAnimationFrame(frame);
    video.pause();
    video.remove();
    video.removeAttribute('src');
    video.load();
  }
  function fade(){
    // Match the final 230 ms of the approved 3.5 s cut, even after a dropped frame.
    const t=Math.min(1,Math.max(0,(video.currentTime-3.27)/.23));
    if(t>0)video.style.opacity=1-t*t*(3-2*t);
    if(t<1)frame=requestAnimationFrame(fade);
    else finish();
  }
  video.addEventListener('playing',()=>{
    clearTimeout(timeout);
    timeout=setTimeout(finish,4500);
    frame=requestAnimationFrame(fade);
  },{once:true,signal});
  for(const type of ['click','error','ended'])video.addEventListener(type,finish,{signal});
  window.addEventListener('keydown',event=>{
    if(['Escape',' ','Enter'].includes(event.key)){
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    finish();
  },{capture:true,signal});
  window.addEventListener('pagehide',finish,{signal});
  document.addEventListener('visibilitychange',finish,{signal});
  reduce.addEventListener('change',finish,{signal});

  video.src=matchMedia('(max-aspect-ratio: 4/5)').matches?'/assets/startup-narrow.mp4':'/assets/startup-wide.mp4';
  document.body.append(video);
  video.play().catch(finish);
  return finish;
}
