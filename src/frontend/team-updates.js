const $=id=>document.getElementById(id);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const interval=4*60*60*1000;

export function mountUpdates({api,info,save,project,waiting,notice}){
  const logo=$('projectLogo'),dialog=$('boardUpdate'),title=$('updateTitle'),message=$('updateMessage');
  const action=$('updateAction'),later=$('updateLater'),close=$('updateClose'),bar=$('updateProgress');
  const skip=$('updateSkip');
  const stable=$('updateStable'),beta=$('updateBeta');
  let channel=info.channel,refreshPending=false;
  const client=crypto.randomUUID();
  const call=(method,params)=>api('update-'+method,{client,...params},false);
  let release,displayed,checking=false,installing=false,scheduled=false,events,lastCheck=0,lastNotice='';
  let skipped=false,ready=false,canPrefetch=false,changing=false,prefetchTimer,background;
  function connect(){
    events?.close();
    events=new EventSource('/api/update-client?client='+client);
    events.addEventListener('preference',event=>{
      if(event.data==='stable'||event.data==='beta')channel=event.data;
      if(checking||changing||installing){
        refreshPending=true;
        if(scheduled)scheduled=false;
      }else void check();
    });
  }
  connect();
  window.addEventListener('pagehide',()=>events.close());
  window.addEventListener('pageshow',event=>{if(event.persisted)connect()});
  function show(text,error=false){
    message.classList.toggle('error',error);
    message.textContent=text;
  }
  function render(){
    if(refreshPending&&!checking&&!changing&&!installing){
      refreshPending=false;
      queueMicrotask(()=>check(true));
    }
    $('updateChannels').hidden=!channel;
    stable.disabled=beta.disabled=checking||changing||installing;
    stable.setAttribute('aria-pressed',String(channel==='stable'));
    beta.setAttribute('aria-pressed',String(channel==='beta'));
    const returning=channel==='stable'&&info.version.includes('-beta.');
    $('updateChannelHint').textContent=channel==='beta'?'测试版可能不稳定。切换通道不会自动安装。':
      returning&&!release?'继续使用当前测试版，有稳定版可升级时会提醒你，不会降级。':'';
    logo.classList.toggle('has-update',!!release&&!skipped);
    logo.title=release&&!skipped?'发现新版本 '+release.version:'版本与更新';
    logo.setAttribute('aria-label',logo.title);
    title.textContent=release?(skipped?'已跳过此版本':channel==='beta'?'发现新测试版':'发现新版本'):
      checking||changing?'正在检查更新…':returning?'暂无可用的稳定版':channel==='beta'?'暂无更新的测试版':'已是最新版本';
    $('updateVersion').textContent=release?
      'v'+info.version+'  →  v'+release.version+'　·　'+(release.size/1048576).toFixed(1)+' MB':
      '当前版本 v'+info.version;
    if(displayed!==release){
      displayed=release;
      $('updateNotes').replaceChildren(...(release?.notes||[]).map(note=>{
        const li=document.createElement('li');li.textContent=note;return li;
      }));
    }
    skip.hidden=!release||installing||!canPrefetch;
    skip.disabled=checking||changing;
    skip.textContent=skipped?'恢复提醒':'跳过此版本';
    later.textContent=scheduled?'取消等待':release&&!skipped?'稍后提醒':'关闭';
    close.disabled=later.disabled=changing||installing&&!scheduled;
    action.disabled=checking||installing||changing;
    action.textContent=scheduled?'等待中…':installing?'正在更新…':skipped?'仍然更新':ready?'立即安装':release?'立即更新':'检查更新';
    bar.hidden=true;
    show(!release?'':skipped?'已停止提醒和预下载。下个版本仍会提醒。':
      ready?'更新包已下载并校验，安装后将返回当前画板。':'更新后将自动返回当前画板，工程和素材会保留。');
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
    if(checking||installing||changing)return;
    checking=true;
    lastCheck=Date.now();
    render();
    try{
      const result=await call('check',{manual});
      if(!refreshPending&&result.channel)channel=result.channel;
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
      show(channel==='beta'?'暂时无法获取已验证的测试版，可稍后重试或切回稳定版。':'未能获取已验证的版本信息，请稍后重试。',true);
      action.textContent='重新检查';
    }
  }
  async function selectChannel(next){
    if(!channel||next===channel||checking||installing||changing)return;
    changing=true;
    clearTimeout(prefetchTimer);
    render();
    try{
      const result=await call('channel',{channel:next});
      channel=result.channel;
      release=null;skipped=ready=false;
      changing=false;
      await check(true);
    }catch{
      changing=false;
      render();
      show('未能切换更新通道，请稍后再试。',true);
    }
  }
  stable.onclick=()=>selectChannel('stable');
  beta.onclick=()=>selectChannel('beta');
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
      show(ready?'正在校验并准备安装…':'正在下载更新…');
      bar.hidden=ready;
      bar.removeAttribute('value');
      const progress=async()=>{
        const result=await call('progress').catch(()=>null);
        if(!poll||result?.progress==null)return;
        bar.hidden=false;
        bar.value=result.progress;
        show(bar.value===100?'正在验证并安装新版…':'正在下载更新　'+bar.value+'%');
      };
      poll=setInterval(progress,350);
      const prepared=await call('prepare',target);
      ready=!!prepared.ready;
      clearInterval(poll);poll=null;
      bar.hidden=true;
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
      if(error.message?.includes('版本已变化')){
        await check(true);
        if(!release){
          title.textContent='暂无可用更新';
          show('此次更新已暂停或不再可用，当前版本已保留。');
        }
        return;
      }
      render();
      show(error.message||'更新未完成，请稍后重试。',true);
      action.textContent='重试';
    }finally{clearInterval(poll)}
  }
  function activate(){
    if(installing||checking)return;
    if(release)void install();
    else void check(true);
  }
  function dismiss(){
    if(changing||installing&&!scheduled)return;
    scheduled=false;
    lastNotice='';
    dialog.close();
  }
  action.onclick=activate;
  close.onclick=later.onclick=dismiss;
  dialog.oncancel=e=>{e.preventDefault();dismiss()};
  logo.setAttribute('aria-haspopup','dialog');
  logo.onclick=()=>{
    dialog.showModal();
    if(!installing&&!checking)void check(true);
  };
  if(info.attempt){
    try{
      if(sessionStorage.getItem('canvas-updated')===info.attempt){
        notice('已更新至 v'+info.version);
        sessionStorage.removeItem('canvas-updated');
      }
    }catch{}
  }
  const refresh=()=>{if(!document.hidden&&Date.now()-lastCheck>=interval)void check()};
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,60*1000);
  void check();
}
