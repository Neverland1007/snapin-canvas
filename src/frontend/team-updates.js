import {bindUpdateMotion} from './update-motion.js';

const $=id=>document.getElementById(id);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const interval=4*60*60*1000;
const retryInterval=5*60*1000;
const offline='网络连接异常，请稍后重试';
// v0.8.0 passes the transport error through IPC as plain text.
const legacyNetwork=/^(fetch failed|The operation was aborted due to timeout|terminated|无法下载团队更新，请稍后再试)$/i;
function checkFailure(error){
  const message=error.message;
  if(legacyNetwork.test(message)||error instanceof TypeError&&/fetch|network/i.test(message)||
    message===offline||message==='更新请求超时')return offline;
  if(message==='更新服务暂时不可用')return message;
  if(/签名|清单/.test(message))return '更新信息验证失败';
  return '暂时无法确认最新版本';
}

// Optional authoring format: 【新增】标题｜说明. Legacy signed notes
// remain plain text, with their order preserved within each section.
function parseNote(text){
  const tag=text.match(/^\s*(?:【(新增|优化|修复)】|(新增|优化|修复)[：:])\s*/);
  const body=tag?text.slice(tag[0].length).trim()||text:text;
  const category=tag?.[1]||tag?.[2]||(/^(新增|支持|增加)/.test(body)?'新增':
    /^(修复|解决|修正)/.test(body)?'修复':/^(优化|改善|提升|改进)/.test(body)?'优化':'其他');
  const split=body.indexOf('｜');
  const title=split>0?body.slice(0,split).trim():'';
  const description=title?body.slice(split+1).trim():body;
  return {category,title,description};
}

function bindNotes(dialog,motion){
  const notes=$('updateNotes'),more=$('updateMore'),details=$('updateDetails'),list=$('updateList');
  let previous='';
  // Measure untransformed rows. Include the space taken by the link itself
  // so resizing back to a taller window can hide it again.
  const fitNotes=()=>{
    const last=notes.lastElementChild;
    if(!last||dialog.hasAttribute('data-many')||!notes.offsetHeight)return;
    more.hidden=last.offsetTop+last.offsetHeight<=notes.clientHeight+more.offsetHeight;
  };
  const resize=new ResizeObserver(fitNotes);
  resize.observe(notes);
  function expand(show){
    // Reset with a live scroll box on Back and on reopening a closed dialog.
    if(show)details.hidden=false;
    list.scrollTop=0;
    list.classList.remove('is-scrolling');
    if(!show)details.hidden=true;
    $('updateSummary').hidden=show;
    dialog.setAttribute('aria-labelledby',show?'updateDetailTitle':'updateTitle');
    dialog.scrollTop=0;
    if(dialog.open){
      motion.sync();
      (show?$('updateBack'):more).focus({preventScroll:true});
    }
  }
  more.onclick=()=>expand(true);
  $('updateBack').onclick=()=>expand(false);
  dialog.addEventListener('close',()=>{if(!dialog.open)expand(false)});
  return {
    back(){
      if(details.hidden)return false;
      expand(false);
      return true;
    },
    render(release){
      const items=release?.notes||[];
      const key=JSON.stringify([release?.version,items]);
      // Polling or a repeat check must not restart the entrance or scroll.
      if(previous===key)return;
      previous=key;
      if(!details.hidden)expand(false);
      const long=items.length>3;
      dialog.toggleAttribute('data-many',long);
      more.hidden=!long;
      notes.replaceChildren();
      list.replaceChildren();
      notes.scrollTop=0;
      const parsed=items.map(parseNote);
      for(const {title,description} of parsed.slice(0,3)){
        const row=noteRow(title||description);
        if(title&&description){
          const label=document.createElement('strong'),sub=document.createElement('span');
          label.textContent=title;
          sub.textContent=description;
          row.lastChild.replaceChildren(label,sub);
        }
        notes.append(row);
      }
      if(!items.length)return;
      more.textContent='查看全部 '+items.length+' 项更新';
      fitNotes();
      $('updateCount').textContent=items.length+' 项';
      for(const name of ['新增','优化','修复','其他']){
        const group=parsed.filter(n=>n.category===name);
        if(!group.length)continue;
        const heading=document.createElement('h3'),count=document.createElement('small');
        heading.textContent=name==='其他'&&group.length===items.length?'更新内容':name;
        count.textContent=group.length;
        heading.append(count);
        const ul=document.createElement('ul');
        for(const {title,description} of group){
          const li=document.createElement('li');
          li.textContent=[title,description].filter(Boolean).join('，');
          ul.append(li);
        }
        list.append(heading,ul);
      }
    }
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
  const copy=document.createElement('div');
  copy.textContent=note;
  li.append(icon,copy);
  return li;
}

function bindDesktopLauncher(api,dialog){
  const row=$('desktopLauncher'),button=$('desktopInstall'),added=$('desktopAdded'),error=$('desktopError');
  const secondary=dialog.querySelector('.update-secondary');
  dialog.setAttribute('data-desktop','');
  let adding=false,request=0;
  async function refresh(install=false){
    if(adding)return;
    const id=++request;
    adding=install;
    error.hidden=added.hidden=button.disabled=true;
    button.hidden=false;
    button.textContent=install?'添加中…':'检查中…';
    $('desktopNote').textContent='双击打开最近的画板';
    try{
      const {installed}=await api(install?'desktop-install':'desktop-status',{},false);
      if(id!==request)return;
      if(install&&!installed){
        error.textContent='未找到桌面启动器，请重试。';
        error.hidden=false;
      }
      if(installed){
        added.hidden=false;
        button.hidden=true;
        $('desktopNote').textContent='可将桌面图标拖到程序坞';
      }
    }catch(e){
      if(id!==request)return;
      error.textContent=e.rejected?e.message:'无法连接本机画板，请稍后重试。';
      error.hidden=false;
    }finally{
      if(id===request){
        adding=false;
        button.disabled=false;
        button.textContent='添加到桌面';
      }
    }
  }
  button.onclick=()=>refresh(true);
  return {
    refresh,
    render(release,installing){
      row.hidden=installing;
      if(installing)error.hidden=true;
      // While a release is offered, keep the summary and its primary action in place.
      if(release){
        if(row.parentNode!==secondary)secondary.append(row);
      }else if(row.parentNode===secondary)error.before(row);
    }
  };
}

export function mountUpdates({api,info,save,project,waiting,notice}){
  const logo=$('projectLogo'),dialog=$('boardUpdate'),title=$('updateTitle'),message=$('updateMessage');
  const action=$('updateAction'),later=$('updateLater'),close=$('updateClose'),bar=$('updateProgress');
  const skip=$('updateSkip');
  const motion=bindUpdateMotion(dialog),notes=bindNotes(dialog,motion);
  const label=$('updateLabel');
  const desktop=info.desktopLauncher===true?bindDesktopLauncher(api,dialog):null;
  function openPanel(){
    void desktop?.refresh();
    motion.open();
  }
  let complete=false;
  const client=crypto.randomUUID();
  const call=(method,params)=>api('update-'+method,{client,...params},false);
  let release,checking=false,installing=false,scheduled=false,events,lastCheck=0,lastNotice='';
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
  function download(percent,passive){
    bar.value=percent;
    bar.hidden=false;
    dialog.toggleAttribute('data-prefetch',passive);
    action.style.setProperty('--progress',bar.position);
    if(passive){
      label.textContent='立即更新  ·  '+bar.value+'%';
      action.title='正在后台下载，关闭后继续下载。点击确认安装';
      show('正在后台下载　'+bar.value+'% · 关闭弹窗后继续下载');
    }else{
      label.textContent=bar.value===100?'正在校验…':'下载中  '+bar.value+'%';
      const size=release.size/1048576;
      show(bar.value===100?'正在验证并安装新版…':(size*bar.position).toFixed(1)+' MB  /  '+size.toFixed(1)+' MB');
    }
  }
  let failure='';
  function render(){
    logo.classList.toggle('has-update',!!release&&!skipped);
    logo.title=release&&!skipped?'发现新版本 '+release.version:'版本与更新';
    logo.setAttribute('aria-label',logo.title);
    dialog.toggleAttribute('data-release',!!release&&!skipped);
    dialog.toggleAttribute('data-check-only',!release&&!complete);
    dialog.toggleAttribute('data-complete',complete);
    dialog.toggleAttribute('data-installing',installing);
    dialog.removeAttribute('data-prefetch');
    action.removeAttribute('title');
    if(installing&&ready)action.style.setProperty('--progress',1);
    else action.style.removeProperty('--progress');
    const checkTitle=checking?'正在检查更新…':failure||'已是最新版本';
    title.textContent=complete?'更新完成':release?(skipped?'已跳过此版本':'Snapin Canvas'):checkTitle;
    const version=$('updateVersion');
    if(release){
      const target=document.createElement('strong');
      target.textContent='v'+release.version;
      version.replaceChildren('v'+info.version+'   →   ',target,'   ·   '+(release.size/1048576).toFixed(1)+' MB');
    }else version.textContent=complete?'已更新至 Snapin Canvas '+info.version:'当前版本 v'+info.version;
    notes.render(release);
    desktop?.render(release,installing);
    skip.hidden=!release||installing||!canPrefetch;
    skip.disabled=checking||changing;
    skip.textContent=skipped?'恢复提醒':'跳过此版本';
    later.hidden=!scheduled&&(!release||skipped);
    later.textContent=scheduled?'取消等待':'稍后提醒';
    close.disabled=later.disabled=changing||installing&&!scheduled;
    action.disabled=checking||installing||changing;
    const checkAction=failure?'重新检查':'检查更新';
    label.textContent=complete?'回到画板':scheduled?'等待中…':installing?'正在更新…':skipped?'仍然更新':ready?'立即安装':release?'立即更新':checkAction;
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
        download(status.progress,true);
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
          render();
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
    failure='';
    lastCheck=Date.now();
    render();
    try{
      let result;
      try{result=await call('check',{manual})}
      catch(error){
        // New launchers already retry. Only retry a legacy transport failure once.
        if(!legacyNetwork.test(error.message))throw error;
        await pause(500);
        result=await call('check',{manual});
      }
      release=result.release;
      // P0 launchers omit these flags. Keep their original manual flow.
      canPrefetch=typeof result.skipped==='boolean';
      skipped=!!result.skipped;
      ready=!!result.ready;
      checking=false;
      render();
      if(release&&!ready&&!skipped&&result.progress!=null)download(result.progress,true);
      schedulePrefetch();
      if(release&&!skipped&&!document.querySelector('dialog[open],#toast.show')&&lastNotice!==release.version&&!document.hidden){
        lastNotice=release.version;
        notice('发现新版 '+release.version+'，点击左上角 Logo 查看更新');
      }
    }catch(error){
      checking=false;
      failure=checkFailure(error);
      release=null;skipped=ready=false;
      render();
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
    const partial=bar.hidden?null:bar.value;
    installing=true;
    render();
    let poll;
    try{
      const target={version:release.version};
      label.textContent=ready?'正在校验…':'下载中…';
      show(ready?'正在校验并准备安装…':'正在下载更新…');
      bar.hidden=ready;
      bar.removeAttribute('value');
      if(!ready&&partial!=null)download(partial,false);
      const progress=async()=>{
        const result=await call('progress').catch(()=>null);
        if(!poll||result?.progress==null)return;
        download(result.progress,false);
      };
      poll=setInterval(progress,350);
      const prepared=await call('prepare',target);
      ready=!!prepared.ready;
      clearInterval(poll);poll=null;
      bar.hidden=true;
      action.style.setProperty('--progress',1);
      label.textContent='正在更新…';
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
      // Older launchers pass the original fetch error through to the panel.
      if(poll&&['更新包下载中断','更新包下载超时','terminated','fetch failed'].includes(error.message)){
        notes.back();
        title.textContent=error.message==='更新包下载超时'?'更新包下载超时':'更新包下载中断';
        label.textContent='重新下载';
        return;
      }
      show(error.message||'更新未完成，请稍后重试。',true);
      label.textContent='重试';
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
  dialog.oncancel=e=>{e.preventDefault();if(!notes.back())dismiss()};
  logo.setAttribute('aria-haspopup','dialog');
  logo.onclick=()=>{
    openPanel();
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
  const retryable=()=>failure===offline||failure==='更新服务暂时不可用';
  const refresh=()=>{
    if(!document.hidden&&Date.now()-lastCheck>=(retryable()?retryInterval:interval))void check();
  };
  window.addEventListener('online',()=>{if(!document.hidden&&retryable())void check()});
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,60*1000);
  if(complete){
    render();
    openPanel();
  }else void check();
}
