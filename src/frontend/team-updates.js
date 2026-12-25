const $=id=>document.getElementById(id);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const interval=4*60*60*1000;

export function mountUpdates({api,info,save,project,waiting,notice}){
  const logo=$('projectLogo'),dialog=$('boardUpdate'),title=$('updateTitle'),message=$('updateMessage');
  const action=$('updateAction'),later=$('updateLater'),close=$('updateClose'),bar=$('updateProgress');
  const client=crypto.randomUUID();
  const call=(method,params)=>api('update-'+method,{client,...params},false);
  let release,checking=false,installing=false,scheduled=false,events,lastCheck=0,lastNotice='';
  function connect(){
    events?.close();
    events=new EventSource('/api/update-client?client='+client);
  }
  connect();
  window.addEventListener('pagehide',()=>events.close());
  window.addEventListener('pageshow',event=>{if(event.persisted)connect()});
  function show(text,error=false){
    message.classList.toggle('error',error);
    message.textContent=text;
  }
  function render(){
    logo.classList.toggle('has-update',!!release);
    logo.title=release?'发现新版本 '+release.version:'版本与更新';
    logo.setAttribute('aria-label',logo.title);
    title.textContent=release?'发现新版本':checking?'正在检查更新…':'已是最新版本';
    $('updateVersion').textContent=release?
      'v'+info.version+'  →  v'+release.version+'　·　'+(release.size/1048576).toFixed(1)+' MB':
      '当前版本 v'+info.version;
    $('updateNotes').replaceChildren(...(release?.notes||[]).map(note=>{
      const li=document.createElement('li');li.textContent=note;return li;
    }));
    later.textContent=scheduled?'取消等待':release?'稍后提醒':'关闭';
    close.disabled=later.disabled=installing&&!scheduled;
    action.disabled=checking||installing;
    action.textContent=scheduled?'等待中…':installing?'正在更新…':release?'立即更新':'检查更新';
    bar.hidden=true;
    show(release?'更新后将自动返回当前画板，工程和素材会保留。':'');
  }
  async function check(manual=false){
    if(checking||installing)return;
    checking=true;
    lastCheck=Date.now();
    render();
    try{
      const result=await call('check',{manual});
      release=result.release;
      checking=false;
      render();
      if(release&&!document.querySelector('dialog[open],#toast.show')&&lastNotice!==release.version&&!document.hidden){
        lastNotice=release.version;
        notice('发现新版 '+release.version+'，点击左上角 Logo 查看更新');
      }
    }catch{
      checking=false;
      release=null;
      render();
      title.textContent='暂时无法检查更新';
      show('未能获取已验证的版本信息，请稍后重试。',true);
      action.textContent='重新检查';
    }
  }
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
    installing=true;
    render();
    let poll;
    try{
      const target={version:release.version};
      show('正在下载更新…');
      bar.hidden=false;
      bar.removeAttribute('value');
      const progress=async()=>{
        const result=await call('progress').catch(()=>null);
        if(!poll||result?.progress==null)return;
        bar.value=result.progress;
        show(bar.value===100?'正在验证并安装新版…':'正在下载更新　'+bar.value+'%');
      };
      poll=setInterval(progress,350);
      await call('prepare',target);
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
    if(installing&&!scheduled)return;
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
