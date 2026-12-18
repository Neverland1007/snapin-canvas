// A local Chrome page paints into the shared drawer. Only explicit collection
// clicks cross into the board's existing link-asset flow.
export function mountPinterestPanel(request,collect,notice){
  const el=id=>document.getElementById(id);
  const stage=el('pinStage'),frame=el('pinFrame'),input=el('pinInput');
  const painter=frame.getContext('bitmaprenderer')||frame.getContext('2d');
  const reuseMs=60000;
  let current=null,visible=false,resizeTimer,closeTimer,retainUntil=0,preparing,lastURL='';
  const loginMessage='请在 Chrome 中登录，完成后会自动返回画布。';
  const loadingMessage='正在载入 Pinterest…';
  const bounds=()=>({width:stage.clientWidth,height:stage.clientHeight,dpr:window.devicePixelRatio||1});
  function message(text,retry=false,login=false,original=''){
    el('pinResume').hidden=!login;
    el('pinOriginal').hidden=!original;
    if(original)el('pinOriginal').href=original;else el('pinOriginal').removeAttribute('href');
    el('pinStatus').textContent=text;el('pinFeedback').hidden=!text;el('pinRetry').hidden=!retry;
  }
  async function paintFrames(s){
    if(s.painting)return;
    s.painting=true;
    try{
      while(s.nextFrame){
        const {data,geometry}=s.nextFrame;s.nextFrame=null;
        const bitmap=await createImageBitmap(data.blob).catch(()=>null);
        if(!bitmap)continue;
        try{
          if(current!==s||!visible||s.drag||s.login||geometry!==s.geometry||document.hidden)continue;
          if(frame.width!==bitmap.width||frame.height!==bitmap.height){
            frame.width=bitmap.width;frame.height=bitmap.height;
          }
          if(painter.transferFromImageBitmap)painter.transferFromImageBitmap(bitmap);
          else painter.drawImage(bitmap,0,0);
          const width=data.width+'px';
          if(frame.style.width!==width)frame.style.width=width;
          if(frame.hidden)frame.hidden=false;
          if(!s.profileIssue&&!el('pinFeedback').hidden)message('');
        }finally{bitmap.close();}
      }
    }finally{s.painting=false;}
  }
  function release(){
    const s=current;current=null;
    clearTimeout(closeTimer);
    retainUntil=0;
    s?.drag?.release();
    if(s)s.nextFrame=null;
    s?.wake?.();
    if(s?.id)void request({action:'close',id:s.id}).catch(()=>{});
    frame.hidden=true;frame.width=1;frame.height=1;el('pinCollect').hidden=true;
    input.value='';clearTimeout(resizeTimer);
  }
  function close(){
    visible=false;
    const s=current;
    if(!s)return;
    s.nextFrame=null;
    clearTimeout(resizeTimer);
    s.drag?.release();s.drag=null;
    input.value='';move=wheel=null;
    // Retain the page and last frame during a short trip back to the canvas.
    void syncCast(s);
    clearTimeout(closeTimer);
    retainUntil=Date.now()+reuseMs;
    closeTimer=setTimeout(release,reuseMs);
  }
  async function open(){
    visible=true;
    clearTimeout(closeTimer);
    if(retainUntil&&Date.now()>=retainUntil)release();
    retainUntil=0;
    if(current){
      const s=current;
      if(s.id&&s.lastSize!==JSON.stringify(bounds())){
        s.geometry++;s.revision=-1;frame.hidden=true;
        message(loadingMessage);
      }
      void resize();
      void syncCast(s);
      return;
    }
    const s={id:'',queue:Promise.resolve(),revision:0,geometry:0,paused:false};current=s;
    message(loadingMessage);
    try{
      const size=bounds();
      const {id}=await request({action:'open',url:lastURL,...size});
      if(current!==s){await request({action:'close',id});return;}
      s.id=id;s.lastSize=JSON.stringify(size);
      if(!s.drag)void resize();
      if(s.query!==undefined)void send('navigate',{query:s.query});
      await syncCast(s);
      let failures=0;
      while(current===s){
        if(!visible||document.hidden){await new Promise(resolve=>{s.wake=resolve;});s.wake=null;continue;}
        if(s.drag){await s.drag.done;continue;}
        const geometry=s.geometry;
        let data;
        try{
          data=await request({id,action:'frame',revision:s.revision,stream:true});
          failures=0;
        }catch(error){
          if(current!==s)return;
          if(++failures>=4||error.message==='Pinterest 浏览已结束，请重新打开侧栏。')throw error;
          await new Promise(resolve=>setTimeout(resolve,300*2**(failures-1)));
          continue;
        }
        if(current!==s)return;
        if(!visible||geometry!==s.geometry||s.drag)continue;
        s.login=Boolean(data.login);
        if(data.login){
          s.nextFrame=null;
          frame.hidden=true;el('pinCollect').hidden=true;
          message(loginMessage,false,true);
          await new Promise(resolve=>setTimeout(resolve,700));
          continue;
        }
        s.revision=data.revision;
        if(data.url&&!/^\/(login|signup)(\/|$)/.test(new URL(data.url).pathname))lastURL=data.url;
        if(data.profileIssue){
          if(!s.profileIssue)message('Pinterest 暂时限制了画布侧栏的个人页请求。',true,false,data.url);
        }else if(s.profileIssue&&!frame.hidden)message('');
        s.profileIssue=Boolean(data.profileIssue);
        if(data.blob){
          // Pull the next frame while decoding. Keep only the newest frame
          // waiting to be painted if delivery outruns the decoder.
          s.nextFrame={data,geometry};
          void paintFrames(s);
        }
        const collectButton=el('pinCollect');
        if(collectButton.hidden===Boolean(data.pin))collectButton.hidden=!data.pin;
      }
    }catch(error){
      if(current!==s)return;
      release();
      message(error.message.startsWith('无法启动 Pinterest 浏览器')?error.message:'暂时无法显示 Pinterest 网页，请重试。',true);
    }
  }
  function enqueue(s,work){
    if(!s?.id)return Promise.resolve();
    s.queue=s.queue.then(()=>{
      if(current===s)return work();
    }).catch(error=>{if(current===s&&visible)notice(error.message);});
    return s.queue;
  }
  function syncCast(s){
    return enqueue(s,async()=>{
      const pause=!visible||document.hidden;
      if(s.paused!==pause){
        await request({action:pause?'pause':'resume',id:s.id});
        s.paused=pause;
      }
    }).finally(()=>{if(visible&&!document.hidden)s?.wake?.();});
  }
  function send(action,fields={}){
    const s=current;
    if(!visible)return Promise.resolve();
    return enqueue(s,async()=>{
      const result=await request({action,id:s.id,...fields});
      if(result.login&&current===s){
        s.login=true;s.nextFrame=null;frame.hidden=true;
        message(loginMessage,false,true);
      }
      if(result.pin)notice(await collect(result.pin));
    });
  }
  const point=e=>{
    const rect=stage.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top};
  };
  // Coalesce motion so a fast trackpad cannot queue stale positions.
  let move=null,wheel=null,scheduled=false;
  function flush(){
    if(scheduled)return;
    scheduled=true;
    requestAnimationFrame(async()=>{
      const delta=wheel,pos=move;wheel=move=null;
      if(delta)await send('wheel',delta);else if(pos)await send('move',pos);
      scheduled=false;if(wheel||move)flush();
    });
  }
  stage.onpointermove=e=>{
    if(!visible||e.pointerType!=='mouse'||frame.hidden)return;
    move=point(e);flush();
  };
  stage.onwheel=e=>{
    if(!visible||frame.hidden||e.ctrlKey)return;
    e.preventDefault();e.stopPropagation();
    const scale=e.deltaMode===1?16:e.deltaMode===2?stage.clientHeight:1;
    wheel={...point(e),dx:(wheel?.dx||0)+e.deltaX*scale,dy:(wheel?.dy||0)+e.deltaY*scale};flush();
  };
  let touch=null,touchMoved=false;
  stage.addEventListener('touchstart',e=>{touch=point(e.touches[0]);touchMoved=false;},{passive:true});
  stage.addEventListener('touchmove',e=>{
    if(!visible||!touch||frame.hidden)return;
    const next=point(e.touches[0]);const dy=touch.y-next.y;
    if(Math.abs(dy)>3||touchMoved){e.preventDefault();touchMoved=true;wheel={...next,dx:0,dy:(wheel?.dy||0)+dy};flush();touch=next;}
  },{passive:false});
  stage.onclick=e=>{
    if(e.target!==frame||touchMoved){touchMoved=false;return;}
    input.focus({preventScroll:true});void send('click',point(e));
  };
  const commit=()=>{if(input.value){void send('text',{text:input.value});input.value='';}};
  input.oninput=e=>{if(!e.isComposing)commit();};input.oncompositionend=commit;
  input.onkeydown=e=>{
    if(e.isComposing||e.key==='Escape')return;
    const selectAll=(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='a';
    if(!selectAll&&!/^(Tab|Enter|Arrow(Up|Down|Left|Right)|Backspace|Delete|Home|End|Page(Up|Down))$/.test(e.key))return;
    e.preventDefault();void send('key',{key:selectAll?'Control+a':(e.shiftKey?'Shift+':'')+e.key});
  };
  el('pinSearch').onsubmit=e=>{
    e.preventDefault();const query=e.target.querySelector('input').value;
    if(current&&!current.id)current.query=query;
    else void send('navigate',{query});
  };
  el('pinCollect').onclick=()=>void send('collect');
  el('pinRetry').onclick=()=>{if(current?.profileIssue)void send('reload');else open();};
  el('pinOriginal').onclick=e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
    e.preventDefault();void send('open-profile-in-chrome');
  };
  el('pinResume').onclick=()=>void send('finish-login');
  function resize(){
    const s=current,size=bounds(),key=JSON.stringify(size);
    if(!visible||!s?.id||!size.width||!size.height||s.lastSize===key)return Promise.resolve();
    s.lastSize=key;
    return send('resize',size);
  }
  function beginResize(){
    const s=current;if(!s||s.drag)return;
    clearTimeout(resizeTimer);s.geometry++;
    let release;
    const done=new Promise(resolve=>{release=resolve;});
    s.drag={done,release};
  }
  function endResize(){
    const s=current,drag=s?.drag;if(!drag)return;
    s.drag=null;
    void resize().finally(()=>{s.revision=-1;drag.release();});
  }
  let resolution;
  function trackResolution(){
    resolution?.removeEventListener('change',trackResolution);
    resolution=matchMedia('(resolution: '+devicePixelRatio+'dppx)');
    resolution.addEventListener('change',trackResolution,{once:true});
    if(!current?.drag)void resize();
  }
  trackResolution();
  new ResizeObserver(()=>{
    clearTimeout(resizeTimer);
    if(!current?.drag)resizeTimer=setTimeout(resize,100);
  }).observe(stage);
  document.addEventListener('visibilitychange',()=>{
    const s=current;
    if(visible&&s?.id)void syncCast(s);
  });
  window.addEventListener('pagehide',()=>{visible=false;release();});
  const prepare=()=>{
    if(current||preparing||document.hidden)return;
    preparing=request({action:'prepare'}).catch(()=>{}).finally(()=>{preparing=null;});
  };
  return {open,close,prepare,beginResize,endResize};
}
