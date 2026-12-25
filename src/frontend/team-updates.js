const $=id=>document.getElementById(id);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const interval=4*60*60*1000;

// The static A3 frame and logo also work without WebGL. Do not load Three
// on board startup or leave a render loop running behind a closed dialog.
function bindOrbit(dialog){
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let dispose,generation=0;
  function stop(){
    generation++;
    dispose?.();
    dispose=undefined;
  }
  function sync(){
    stop();
    if(!dialog.open||document.hidden||motion.matches)return;
    const current=generation;
    import('/assets/update-orbit.js').then(({mountOrbit})=>{
      if(generation===current&&dialog.open&&!document.hidden&&!motion.matches)
        dispose=mountOrbit($('updateOrbit'));
    }).catch(()=>{/* Keep the static image when the renderer is unavailable. */});
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)stop()});
  document.addEventListener('visibilitychange',sync);
  motion.addEventListener('change',sync);
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',e=>{if(e.persisted)sync()});
  return ()=>{
    dialog.showModal();
    dialog.scrollTop=$('updateNotes').scrollTop=0;
    sync();
  };
}

function noteRow(note){
  const li=document.createElement('li');
  const path=/缩放|流畅|性能/.test(note)?
    'M8 3H6a3 3 0 0 0-3 3v2m13-5h2a3 3 0 0 1 3 3v2M3 16v2a3 3 0 0 0 3 3h2m7-6 6 6M7 11a4 4 0 1 0 8 0 4 4 0 1 0-8 0':
    /预览|看图/.test(note)?
    'M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4ZM3 17l6-6 5 5 3-3 4 4M13 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0':
    'M3 7l9-5 9 5-9 5ZM3 12l9 5 9-5M3 17l9 5 9-5';
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('aria-hidden','true');
  icon.innerHTML='<path d="'+path+'" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>';
  li.append(icon,document.createTextNode(note));
  return li;
}

export function mountUpdates({api,info,save,project,waiting,notice}){
  const logo=$('projectLogo'),dialog=$('boardUpdate'),title=$('updateTitle'),message=$('updateMessage');
  const action=$('updateAction'),later=$('updateLater'),close=$('updateClose'),bar=$('updateProgress');
  const skip=$('updateSkip');
  const openDialog=bindOrbit(dialog);
  let complete=false;
  const client=crypto.randomUUID();
  const call=(method,params)=>api('update-'+method,{client,...params},false);
  let release,displayed,checking=false,installing=false,scheduled=false,events,lastCheck=0,lastNotice='';
  let skipped=false,ready=false,canPrefetch=false,changing=false,prefetchTimer,background;
  function connect(){
    events?.close();
    events=new EventSource('/api/update-client?client='+client);
    events.addEventListener('preference',()=>{void check()});
  }
  connect();
  window.addEventListener('pagehide',()=>events.close());
  window.addEventListener('pageshow',event=>{if(event.persisted)connect()});
  function show(text,error=false){
    message.classList.toggle('error',error);
    message.textContent=text;
  }
  function render(){
    logo.classList.toggle('has-update',!!release&&!skipped);
    logo.title=release&&!skipped?'发现新版本 '+release.version:'版本与更新';
    logo.setAttribute('aria-label',logo.title);
    dialog.toggleAttribute('data-release',!!release&&!skipped);
    dialog.toggleAttribute('data-complete',complete);
    dialog.toggleAttribute('data-installing',installing);
    action.style.removeProperty('--progress');
    title.textContent=complete?'更新完成':release?(skipped?'已跳过此版本':'Snapin Canvas'):checking?'正在检查更新…':'已是最新版本';
    const version=$('updateVersion');
    if(release){
      const target=document.createElement('strong');
      target.textContent='v'+release.version;
      version.replaceChildren('v'+info.version+'   →   ',target,'   ·   '+(release.size/1048576).toFixed(1)+' MB');
    }else version.textContent=complete?'已更新至 Snapin Canvas '+info.version:'当前版本 v'+info.version;
    if(displayed!==release){
      displayed=release;
      $('updateNotes').replaceChildren(...(release?.notes||[]).map(noteRow));
    }
    skip.hidden=!release||installing||!canPrefetch;
    skip.disabled=checking||changing;
    skip.textContent=skipped?'恢复提醒':'跳过此版本';
    later.textContent=scheduled?'取消等待':release&&!skipped?'稍后提醒':'关闭';
    close.disabled=later.disabled=changing||installing&&!scheduled;
    action.disabled=checking||installing||changing;
    action.textContent=complete?'回到画板':scheduled?'等待中…':installing?'正在更新…':skipped?'仍然更新':ready?'立即安装':release?'立即更新':'检查更新';
    bar.hidden=true;
    show(complete?'画板已保存，可以继续创作了。':skipped?'已停止提醒和预下载。下个版本仍会提醒。':'');
  }
  function schedulePrefetch(delay=3000){
    clearTimeout(prefetchTimer);
    if(!canPrefetch||!release||skipped||ready||navigator.connection?.saveData)return;
    prefetchTimer=setTimeout(async()=>{
      if(checking||changing||installing||skipped||!release||ready)return;
      if(waiting())return schedulePrefetch(15000);
      const version=release.version;
      if(background?.version===version)return;
      const request=background={version};
      const relevant=()=>request===background&&release?.version===version&&!installing&&!checking&&!changing&&!skipped;
      const progress=async()=>{
        if(!dialog.open||!relevant())return;
        const status=await call('progress').catch(()=>null);
        if(!relevant()||status?.progress==null)return;
        bar.hidden=false;
        bar.value=status.progress;
        show('正在后台下载　'+bar.value+'% · 关闭弹窗后继续下载');
      };
      const poll=setInterval(progress,500);
      try{
        const result=await call('prefetch',{version});
        if(!relevant())return;
        if(result.deferred)return schedulePrefetch(15000);
        ready=!!result.ready;
        render();
      }catch{
        if(relevant()){
          bar.hidden=true;
          show('预下载未完成，点击「立即更新」可重新下载。');
        }
      }finally{
        clearInterval(poll);
        if(background===request)background=null;
      }
    },delay);
  }
  async function check(manual=false){
    if(checking||installing||changing||complete)return;
    checking=true;
    lastCheck=Date.now();
    render();
    try{
      const result=await call('check',{manual});
      release=result.release;
      // P0 launchers omit these flags. Keep their original manual flow.
      canPrefetch=typeof result.skipped==='boolean';
      skipped=!!result.skipped;
      ready=!!result.ready;
      checking=false;
      render();
      schedulePrefetch();
      if(release&&!skipped&&!document.querySelector('dialog[open],#toast.show')&&lastNotice!==release.version&&!document.hidden){
        lastNotice=release.version;
        notice('发现新版 '+release.version+'，点击左上角 Logo 查看更新');
      }
    }catch{
      checking=false;
      release=null;skipped=ready=false;
      render();
      title.textContent='暂时无法检查更新';
      show('未能获取已验证的版本信息，请稍后重试。',true);
      action.textContent='重新检查';
    }
  }
  skip.onclick=async()=>{
    if(!release||installing||checking||changing)return;
    changing=true;
    clearTimeout(prefetchTimer);
    render();
    try{
      const result=await call(skipped?'restore':'skip',{version:release.version});
      skipped=result.skipped;
      ready=result.ready;
      changing=false;
      render();
      if(skipped){
        dialog.close();
        notice('已跳过 v'+release.version+'，点击左上角 Logo 可恢复提醒');
      }else schedulePrefetch();
    }catch{
      changing=false;
      render();
      show('未能保存提醒设置，请重新检查版本。',true);
    }
  };
  async function reconnect(attempt){
    for(let i=0;i<90;i++){
      await pause(300);
      let state;
      try{
        const response=await fetch('/api/session',{signal:AbortSignal.timeout(1000),cache:'no-store'});
        if(response.ok)state=await response.json();
      }catch{}
      if(!state||state.instance!==info.instance||state.storageScope!==info.storageScope)continue;
      if(state.rollback===attempt){
        connect();
        throw Error('新版启动失败，已恢复到 v'+info.version+'，可以继续使用。');
      }
      if(state.attempt===attempt&&state.version===release.version){
        try{sessionStorage.setItem('canvas-updated',attempt)}catch{}
        location.reload();
        return;
      }
    }
    connect();
    throw Error('暂未确认更新结果，请重新打开团队画板。');
  }
  async function safeToUpdate(){
    return waiting()||(await call('status')).waiting;
  }
  async function install(){
    clearTimeout(prefetchTimer);
    installing=true;
    render();
    let poll;
    try{
      const target={version:release.version};
      action.textContent=ready?'正在校验…':'下载中…';
      show(ready?'正在校验并准备安装…':'正在下载更新…');
      bar.hidden=ready;
      bar.removeAttribute('value');
      const progress=async()=>{
        const result=await call('progress').catch(()=>null);
        if(!poll||result?.progress==null)return;
        bar.hidden=false;
        bar.value=result.progress;
        action.textContent=bar.value===100?'正在校验…':'下载中  '+bar.value+'%';
        action.style.setProperty('--progress',bar.value+'%');
        show(bar.value===100?'正在验证并安装新版…':'正在下载更新包');
      };
      poll=setInterval(progress,350);
      const prepared=await call('prepare',target);
      ready=!!prepared.ready;
      clearInterval(poll);poll=null;
      bar.hidden=true;
      action.style.removeProperty('--progress');
      action.textContent='正在更新…';
      for(;;){
        let reason=await safeToUpdate();
        if(!reason){
          show('正在保存当前画板…');
          if(!await save())throw Error('画板未保存，已暂停更新。请先解决保存问题。');
          reason=waiting();
        }
        if(!reason){
          const result=await call('apply',{...target,...project()});
          if(result.attempt){
            events.close();
            show('正在重启画板…');
            await reconnect(result.attempt);
            return;
          }
          reason=result.waiting;
        }
        scheduled=true;
        render();
        do{
          show(reason+'，完成后自动更新。');
          await pause(1500);
          if(scheduled)reason=await safeToUpdate();
          if(!scheduled){
            installing=false;
            render();
            return;
          }
        }while(reason);
        scheduled=false;
        render();
      }
    }catch(error){
      installing=scheduled=false;
      ready=false;
      render();
      show(error.message||'更新未完成，请稍后重试。',true);
      action.textContent='重试';
    }finally{clearInterval(poll);poll=null}
  }
  function activate(){
    if(complete)return dismiss();
    if(installing||checking)return;
    if(release)void install();
    else void check(true);
  }
  function dismiss(){
    if(changing||installing&&!scheduled)return;
    scheduled=false;
    lastNotice='';
    dialog.close();
    if(complete){
      complete=false;
      void check();
    }
  }
  action.onclick=activate;
  close.onclick=later.onclick=dismiss;
  dialog.oncancel=e=>{e.preventDefault();dismiss()};
  logo.setAttribute('aria-haspopup','dialog');
  logo.onclick=()=>{
    openDialog();
    if(!installing&&!checking)void check(true);
  };
  if(info.attempt){
    try{
      if(sessionStorage.getItem('canvas-updated')===info.attempt){
        sessionStorage.removeItem('canvas-updated');
        complete=true;
      }
    }catch{}
  }
  const refresh=()=>{if(!document.hidden&&Date.now()-lastCheck>=interval)void check()};
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,60*1000);
  if(complete){
    render();
    openDialog();
  }else void check();
}
