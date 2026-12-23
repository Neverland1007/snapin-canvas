import {alignPickerRows} from '../components/skill-picker.js';
import {createNotes,display,copyAdvice,agentLabel} from './coach-notes.js';

const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={
  book:'M5 4Q5 2 7 2H20V22H7Q5 22 5 20ZM5 18H20M9 7H16M9 11H14',
  close:'M6 6l12 12M18 6 6 18',next:'M9 5l7 7-7 7',back:'M15 5l-7 7 7 7',down:'M5 9l7 7 7-7',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
  copy:'M9 8h10a2 2 0 0 1 2 2v10H9zM15 5V3H3v12h3',
  arrow:'M5 19 19 5M6 5h13v13',save:'M6 3h12v18l-6-4-6 4z',
  settings:'M3 7h7m4 0h7M3 17h3m4 0h11M10 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  check:'M4 12l5 5L20 6',target:'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 1v6m0 10v6M1 12h6m10 0h6'
};
// Figma 99:954 exports. Shared canvas controls keep their existing event handlers.
const panelIcon=name=>'<img class="co-icon" alt="" draggable="false" src="assets/coach/panel/'+name+'.svg">';
const wand='<span class="co-wand" aria-hidden="true">'+
  ['stick','sticklight','star','starlight','glint','spark'].map(panelIcon).join('')+'</span>';
// Figma 104:1615. Layer centres include the transparent margins on each exported mask.
function typeIcon(name,layers){
  const images=layers.map(([layer,x,y])=>
    `<img class="co-icon" alt="" draggable="false" src="assets/coach/panel/${name}${layer}.svg" style="left:${x}%;top:${y}%">`).join('');
  return `<span class="co-badge co-badge-${name}" aria-hidden="true">${images}</span>`;
}
const like=typeIcon('like',[
  ['a',24.725,63.89],['b',24.725,63.89],['c',50,55.555],
  ['d',56.09,52.695],['e',56.09,52.695],['f',50,55.555],['g',56.09,52.695]
]);
const risk=typeIcon('risk',[
  ['a',50,38.335],['b',50,52.915],['c',50,52.915],['d',50,55.555],
  ['e',50,72.22],['f',50,72.22],['g',50,55.555]
]);
const improve=typeIcon('improve',[
  ['a',39.395,60.605],['b',53.93,53.93],['c',61.59,38.41],['d',53.93,53.93]
]);
const deviation=typeIcon('deviation',[
  ['a',44.86,44.305],['b',33.335,65.555],['c',33.335,65.555],['d',63.335,92.78],
  ['e',66.665,33.335],['f',66.665,33.335],['g',96.665,60.555]
]);
const audit=typeIcon('audit',[
  ['a',31.665,66.665],['b',50,55.555],['c',60.275,40.835],['d',103.335,81.11]
]);
const icon=name=>name.startsWith('panel-')?panelIcon(name.slice(6)):'<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[name]+'"/></svg>';
const button=(act,label,symbol='',cls='',attrs='')=>'<button type="button" data-do="'+act+'" class="'+cls+'" '+attrs+'>'+(symbol?icon(symbol):'')+esc(label)+'</button>';
const tool=(act,label,symbol)=>button(act,'',symbol,'co-tool','aria-label="'+label+'" title="'+label+'"');
const role={request:'原始要求',reply:'Agent 回复',feedback:'用户反馈',followup:'后续回复',qualification:'补充要求'};
const verdicts={accurate:'判断准确',wrong:'判断有误',explore:'正常探索',ignore:'忽略'};
const tabLabels=['给我的建议','改进 Agent'];
// A local keyword match is a lead to check, never a finding about the user.
const leads={
  adoption:{audience:'me',title:'选中方案后，告诉 AI 保留哪部分',why:'如果只喜欢某个细节，把它单独说出来，避免 AI 把整版都换掉。',prompt:'只采用我选中的部分。先列出哪些要换、哪些保留，等我确认后再做。'},
  clarity:{audience:'agent',title:'让 AI 先告诉你怎么选',why:'如果回答太绕，可以约定先把结论讲清楚。',prompt:'先说能不能做，再说有什么影响，最后告诉我怎么选。'},
  correction:{audience:'agent',title:'让 AI 改之前，先看你上次怎么说的',why:'如果同一个地方改了几次还不对，让 AI 先对照原要求找出差别。',prompt:'对照我最早的要求，说清楚哪里没做到。只修这一处，改完再检查一次。'}
};
// Rank within a tab, keeping report order among findings with equal evidence.
const basisDisplay={
  gap:[0,'可以改进','issue',improve],agent:[0,'执行偏差','issue',deviation],
  selfCheck:[1,'自查方法','idea',audit],
  strength:[2,'值得保持','good',like],agentStrength:[2,'值得保持','good',like],
  method:[3,'可以试试','idea',wand],agentMethod:[3,'自查方法','idea',audit],
  risk:[4,'潜在风险','risk',risk],agentRisk:[4,'潜在风险','risk',risk]
};
const categoryDisplay=t=>basisDisplay[t?.selfCheck?'selfCheck':t?.basis];
export function rankSuggestions(items){
  const rank=t=>categoryDisplay(t)?.[0]??5;
  return [...items].sort((a,b)=>rank(a.coaching)-rank(b.coaching));
}
// Use the originating case even when more recent follow-ups are stored ahead of it.
export function conversationFor(item){
  const original=item.events.findIndex(e=>!e.state);
  const index=Math.max(0,original),event=item.events[index];
  if(!event)return {index,rows:[]};
  const rows=event.evidence.map((q,i)=>({i,q,quote:event.dialogue?.find(d=>d.id===q.id)?.quote}));
  const chosen=rows.filter(r=>r.quote);
  if(chosen.length>=2)return {index,rows:chosen};
  // Older reports may have only a request and a short proof excerpt.
  const start=rows.find(r=>r.q.kind==='request')||rows[0];
  const answer=rows.find(r=>r.i>start.i&&r.q.kind==='reply');
  const result=rows.find(r=>r.i>(answer?.i??start.i)&&r.q.kind==='feedback');
  return {index,rows:[start,answer,result].filter(Boolean)};
}
function excerptText(text){
  const line=(text||'').replace(/\*\*|^#+\s*/gm,'').replace(/!?\[[^\]]*\]\([^)]*\)|〔(?:链接|路径)〕/g,'')
    .replace(/^[\s\[\]，。、]+/,'').trim();
  if(!line)return '查看原消息';
  if(line.length<=80)return line;
  const stop=line.slice(0,80).search(/[。！？\n]/);
  return stop>=10?line.slice(0,stop+1):line.slice(0,78)+'…';
}
function advice(item,local){
  if(local&&Object.hasOwn(leads,item.code))return leads[item.code];
  if(item.coaching)return item.coaching;
  const agent=['agent','tool','model'].includes(item.attribution);
  return {audience:agent?'agent':'me',title:item.title,why:item.observation,prompt:item.suggestion.action};
}

export function draftText(item){
  const t=advice(item,false);
  const when=t.when||t.title,verify=t.verify||'对照原要求检查结果，未验证的部分单独说明。';
  const content=[t.prompt,'## 如何检查',verify];
  if(t.action==='automation'){
    return ['## '+t.title+'（测试方案）','适用场景　'+when,'操作步骤　'+t.prompt,'预期结果　'+verify].join('\n\n');
  }
  if(t.action==='skill'){
    const name='canvas-'+item.code.replace(/[^a-z0-9]+/g,'-').slice(0,48);
    return ['---','name: '+name,'description: '+JSON.stringify(when+' '+t.title),'---','',
      '# '+t.title,'','## 操作步骤','',content.join('\n\n')].join('\n');
  }
  return ['## '+t.title,'适用场景　'+when,t.action==='check'?'- [ ] '+t.prompt:t.prompt,
    t.action==='check'?'- [ ] '+verify:'验收方法　'+verify].join('\n\n');
}
const dateLabel=date=>new Date(date).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const allItems=report=>[...report.issues,...report.bestPractices,...report.unresolved];

const rawKey=({node:n})=>JSON.stringify([n.kind==='inputText'?n.prompt:n.reply,n.clarification,n.status,n.missing]);
async function hashOf(key){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
// The dock and panel resolve separate report objects to the same card versions.
export function createCardReads(projectId){
  const key='codex-canvas.coach.opened.'+projectId;
  const ids=new WeakMap();
  let opened=new Set();
  function sync(){
    try{
      const saved=JSON.parse(localStorage.getItem(key)||'[]');
      if(Array.isArray(saved))opened=new Set(saved);
    }catch{/* Keep session state when browser storage is unavailable. */}
  }
  return {
    async prepare(report){
      sync();
      await Promise.all(allItems({bestPractices:[],unresolved:[],...report}).map(async item=>{
        const t=item.coaching;
        // Active reports carry older cards forward. A revised prompt is a new version.
        const version=report.mode==='active-coach'&&t&&crypto.subtle
          ?await hashOf(JSON.stringify([t.audience,t.action,t.prompt,t.verify]))
          :report.reportId;
        ids.set(item,item.code+'.'+version);
      }));
    },
    version:item=>ids.get(item),
    has:item=>opened.has(ids.get(item)),
    mark(item){
      const id=ids.get(item);
      if(!id||opened.has(id))return;
      sync();
      opened.add(id);
      try{localStorage.setItem(key,JSON.stringify([...opened]));}catch{}
    },
    clear(){
      opened.clear();
      try{localStorage.removeItem(key);}catch{}
    }
  };
}
// Only a visible board schedules checks. The server owns pause state, evidence and quotas.
export function canSuggest(m={},now=Date.now()){
  if(m.progress==='mastered'||m.progress==='effective')return false;
  if(m.verdict==='unhelpful')return (!m.reason||m.reason==='vague')&&m.deferUntil<=now;
  return !m.verdict||m.verdict==='helpful'||m.verdict==='accurate';
}
// A later attempt belongs in the review until the same problem recurs.
export function currentSuggestion(item){
  return !item.trace&&!item.coaching?.retired&&!item.coaching?.reference&&
    !((item.coaching?.selfCheck||item.coaching?.transfer?.scope==='portable')&&item.events?.find(e=>e.state)?.state==='applied');
}
function visibleSuggestion(item,report,status){
  return currentSuggestion(item)&&(report.mode!=='active-coach'||
    !item.events?.some(e=>e.evidence?.some(q=>status.invalid?.includes(q.id))));
}
export function startDiscovery({projectId,call,changed,canRun,onCheck=()=>{},cardReads=createCardReads(projectId)}){
  const key='codex-canvas.coach.push.'+projectId;
  const read=()=>{try{return JSON.parse(localStorage.getItem(key))||{};}catch{return {};}};
  const save=value=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
  let candidates=[],fresh=new Set(),timer,job,dirty=false,enabled=true,latest,message='',retry=false,lastBoard;
  const pending=()=>candidates.find(item=>!cardReads.has(item));
  let syncRevision=0;
  function resetCandidates(){
    syncRevision++;
    candidates=[];fresh.clear();latest=null;
  }
  // The panel and the background check may finish in either order.
  // Never mark a withdrawn suggestion as read.
  function reconcile({report,status,feedback}){
    if(!enabled||!report||(report.mode&&report.mode!=='active-coach'))return resetCandidates();
    syncRevision++;
    latest=report.reportId;
    const prefs=read();
    fresh=new Set(report.newCodes);
    // Preserve eligible unread versions carried into a later report. Only new
    // discoveries can trigger another animated announcement.
    const carried=new Set(prefs.eligible||[]);
    const eligible=report.issues.filter(i=>visibleSuggestion(i,report,status)&&!i.coaching?.selfCheck&&
      canSuggest(feedback[i.code])&&
      !cardReads.has(i)&&(carried.has(cardReads.version(i))||fresh.has(i.code)&&(
        prefs.offered===latest&&prefs.pending===i.code||Date.now()-(prefs.pushed?.[i.code]||0)>7*86400000)));
    candidates=rankSuggestions(eligible).sort((a,b)=>Number(fresh.has(b.code))-Number(fresh.has(a.code)));
    // A temporary evidence mismatch must not erase unread versions on undo.
    const versions=report.issues.map(cardReads.version).filter(v=>carried.has(v));
    save({...prefs,eligible:[...new Set([...versions,...candidates.map(cardReads.version)])]});
  }
  function schedule(delay=1800){
    dirty=true;
    clearTimeout(timer);
    if(!job&&enabled!==false)timer=setTimeout(check,delay);
  }
  async function check(){
    if(job||enabled===false||!canRun())return;
    const controller=job=new AbortController();
    dirty=false;onCheck(true);
    try{
      const result=await call('check',{retry},job.signal);
      if(controller.signal.aborted)return;
      enabled=result.enabled;
      if(result.busy){schedule();return;}
      retry=false;
      if(result.failed&&!pending())throw Error('需要重试');
      message=result.failed?'未完成分析。可在分析设置中重新检查。':result.empty&&!result.limit?'等下一轮对话完成后再分析。':'';
      if(!enabled||result.empty){
        resetCandidates();
        changed();return;
      }
      // A quota limit says nothing about the validity of the previous cards.
      const reportId=result.reportId||(pending()&&latest);
      if(!reportId){changed();return;}
      // Even a cached report can lose evidence, or have updated feedback.
      const before=syncRevision;
      const next=await call('read',{reportId},controller.signal);
      if(controller.signal.aborted||before!==syncRevision)return;
      await cardReads.prepare(next.report);
      if(controller.signal.aborted||before!==syncRevision)return;
      reconcile(next);
      changed(latest,next.status);
      // Receipt-only additions can legitimately reuse a stale report indefinitely.
      if(next.status.stale&&!result.cached&&result.reportId)schedule();
    }catch(e){
      if(controller.signal.aborted)return;
      if(e.message.includes('内容已变化'))schedule();
      else{message='未完成分析。可在分析设置中重新检查。';changed();}
    }finally{
      if(job===controller){
        job=null;
        if(dirty)schedule(2500);
        onCheck(false);
      }
    }
  }
  return {
    get enabled(){return enabled;},get message(){return message;},
    get checking(){return !latest&&(!!job||dirty);},
    saved(board){
      if(enabled===false)return;
      if(board){
        // Compare only conversation fields. Panning should neither call the API nor delay a pending check.
        const signature=JSON.stringify(board.lanes.filter(l=>l.kind==='real'||l.kind==='chatgpt').map(l=>
          [l.id,l.threadId,l.generation?.status,l.nodes.filter(n=>['inputText','assistantText','generatedImage'].includes(n.kind)&&
            !Object.hasOwn(board.removedNodes||{},n.id)&&n.phase!=='commentary'&&!n.draft)
            .map(n=>[n.id,n.kind,n.turnId,n.status,n.prompt,n.reply,n.clarification])]));
        if(signature===lastBoard)return;
        lastBoard=signature;
      }
      schedule();
    },
    resume(){if(dirty)schedule(500);},
    start(){enabled=true;latest=null;message='';retry=true;schedule(0);},
    stop(){
      clearTimeout(timer);enabled=false;dirty=false;candidates=[];message='';retry=false;latest=null;
      job?.abort();job=null;
    },
    clear(active){
      this.stop();enabled=active;cardReads.clear();
      try{localStorage.removeItem(key);}catch{}
    },
    pending,reconcile,
    viewed(reportId){
      if(reportId===latest&&pending())save({...read(),offered:latest});
    },
    offer(){
      const item=pending();
      const prefs=read(),now=Date.now(),today=new Date(now).toDateString();
      if(!item||!fresh.has(item.code)||prefs.offered===latest||prefs.read===latest)return false;
      const pushed=Object.fromEntries(Object.entries(prefs.pushed||{}).filter(([,t])=>now-t<7*86400000));
      if(pushed[item.code]||Object.values(pushed).filter(t=>new Date(t).toDateString()===today).length>=3)return false;
      pushed[item.code]=now;
      save({...prefs,pushed,offered:latest,pending:item.code});
      return true;
    }
  };
}

// Interaction based on Kokonut UI Swipe Tabs by @dorianbaffier (MIT).
// A single fractional position drives both scroll panes and the clipped tab labels.
function mountSwipeTabs(rail,viewport,initial,onChange,springPath,motion){
  const tabs=[...rail.querySelectorAll('[role=tab]')],panes=[...viewport.children];
  const fill=rail.querySelector('.co-tab-fill');
  const listeners=new AbortController(),{signal}=listeners;
  let position=initial,selected=initial,frame=0,drag=null,suppressClick=false;
  const clamp=x=>Math.max(0,Math.min(1,x));
  const arrivals=[],rebounds=[];
  function cancel(animations){
    for(const animation of animations)animation.cancel();
    animations.length=0;
  }
  function arrive(pane,distance){
    // A dragged pane is already partly visible. Only animate the remaining distance.
    const bounds=pane.getBoundingClientRect();
    const rows=[...pane.querySelectorAll('.co-card')].filter(row=>{
      const box=row.getBoundingClientRect();
      return box.bottom>bounds.top&&box.top<bounds.bottom;
    });
    rows.forEach((row,i)=>arrivals.push(row.animate([
      {opacity:1-.8*distance,transform:'translateY('+10*distance+'px)'},
      {opacity:1,transform:'translateY(0)'}
    ],{duration:300,delay:Math.min(i*34,170),fill:'backwards',easing:'cubic-bezier(.22,.8,.28,1)'})));
  }
  function rebound(card){
    cancel(rebounds);
    if(!card||motion.matches)return;
    [card.previousElementSibling,card.nextElementSibling].forEach((row,i)=>{
      if(!row?.matches('.co-card'))return;
      const dy=i?2.5:-2.5;
      rebounds.push(row.animate([
        {translate:'0 0',easing:'ease-out'},
        {translate:'0 '+dy+'px',offset:.26,easing:'ease-in-out'},
        {translate:'0 '+(-dy*.24)+'px',offset:.68,easing:'ease-out'},
        {translate:'0 0'}
      ],{duration:360}));
    });
  }
  // When a tall card above closes, keep the newly selected heading inside its pane.
  function keepHeading(card,previous){
    const pane=card.closest('.co-scroll');
    if(!pane.scrollTop||!(previous.compareDocumentPosition(card)&Node.DOCUMENT_POSITION_FOLLOWING))return;
    const align=()=>{
      if(!card.isConnected||card.querySelector('.co-reveal').inert)return;
      const offset=card.getBoundingClientRect().top-pane.getBoundingClientRect().top;
      if(offset<6)pane.scrollTop+=offset-6;
    };
    const closing=previous.querySelector('.co-reveal').getAnimations();
    if(!closing.length)return align();
    const observer=new ResizeObserver(align);
    observer.observe(previous);
    Promise.allSettled(closing.map(a=>a.finished)).then(()=>{
      observer.disconnect();
      align();
    });
  }
  function paint(p){
    position=p;
    const progress=clamp(p),squash=Math.min(.5,Math.abs(p-progress))*.4;
    fill.style.setProperty('--left',String(progress+(p>1?squash:0)));
    fill.style.setProperty('--right',String(1-progress+(p<0?squash:0)));
    panes.forEach((pane,i)=>{
      const distance=i-p;
      pane.style.transform='translate3d('+distance*100+'%,0,0)';
      pane.style.opacity=String(1-.65*Math.min(1,Math.abs(distance)));
    });
  }
  function activate(index){
    selected=index;
    tabs.forEach((btn,i)=>{
      btn.setAttribute('aria-selected',String(i===index));
      btn.tabIndex=i===index?0:-1;
      panes[i].inert=i!==index;
      panes[i].tabIndex=i===index?0:-1;
    });
  }
  function stop(){
    cancelAnimationFrame(frame);
    frame=0;
  }
  function finish(){
    stop();
    paint(selected);
    delete viewport.dataset.sliding;
  }
  function select(index,velocity=0,instant=false){
    stop();
    const next=clamp(index);
    if(next!==selected){
      cancel(arrivals);
      cancel(rebounds);
      activate(next);
      onChange(next);
      if(!instant&&!motion.matches&&position!==next)arrive(panes[next],clamp(Math.abs(next-position)));
    }
    tabs[next].focus({preventScroll:true});
    if(instant||motion.matches||position===next)return finish();
    viewport.dataset.sliding='';
    const path=springPath(position,next,velocity,420,38);
    const start=performance.now();
    function step(now){
      const t=Math.max(0,now-start)*60/1000,i=Math.floor(t);
      if(i>=path.length-1)return finish();
      paint(path[i]+(path[i+1]-path[i])*(t-i));
      frame=requestAnimationFrame(step);
    }
    frame=requestAnimationFrame(step);
  }
  function start(e){
    if(!e.isPrimary||e.button!==0||drag)return;
    suppressClick=false;
    const bar=e.currentTarget===rail;
    // Keep native selection of quotes and prompts with a mouse.
    if(!bar&&e.pointerType==='mouse'&&getComputedStyle(e.target).userSelect==='text')return;
    const distance=bar?tabs[1].getBoundingClientRect().left-tabs[0].getBoundingClientRect().left:-viewport.clientWidth;
    if(!distance)return;
    const gesture=new AbortController();
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,distance,host:e.currentTarget,samples:[e],gesture};
    window.addEventListener('pointermove',move,{signal:gesture.signal,passive:false});
    window.addEventListener('pointerup',end,{signal:gesture.signal});
    window.addEventListener('pointercancel',end,{signal:gesture.signal});
    window.addEventListener('blur',reset,{signal:gesture.signal});
  }
  function move(e){
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.locked){
      if(Math.max(Math.abs(dx),Math.abs(dy))<6)return;
      if(Math.abs(dy)>=Math.abs(dx)){drag.gesture.abort();drag=null;return;}
      stop();
      drag.locked=true;
      drag.from=position;
      drag.host.setPointerCapture(e.pointerId);
      viewport.dataset.dragging='';
      viewport.dataset.sliding='';
    }
    e.preventDefault();
    const raw=drag.from+dx/drag.distance;
    paint(clamp(raw)+(raw-clamp(raw))*.35);
    drag.samples.push(e);
    while(drag.samples.length>1&&drag.samples[0].timeStamp<e.timeStamp-100)drag.samples.shift();
  }
  function end(e){
    if(!drag||drag.id!==e.pointerId)return;
    // Touch initially captures the child button before the swipe takes over.
    if(e.type==='lostpointercapture'&&e.target!==drag.host)return;
    const d=drag;
    d.gesture.abort();
    drag=null;
    if(!d.locked)return;
    delete viewport.dataset.dragging;
    const cancelled=e.type!=='pointerup';
    suppressClick=!cancelled;
    const first=d.samples[0],dt=e.timeStamp-first.timeStamp;
    const speed=dt>0&&dt<=100?(e.clientX-first.clientX)/dt:0;
    const v=speed/d.distance;
    const next=Math.abs(speed)>.11?(v>0?Math.floor(position)+1:Math.ceil(position)-1):Math.round(position);
    select(cancelled?selected:next,cancelled?0:Math.max(-8,Math.min(8,v*1000)));
  }
  function reset(){
    cancel(arrivals);
    cancel(rebounds);
    const d=drag;
    drag=null;
    d?.gesture.abort();
    if(d?.host.hasPointerCapture(d.id))d.host.releasePointerCapture(d.id);
    delete viewport.dataset.dragging;
    finish();
  }
  for(const host of [rail,viewport]){
    host.addEventListener('pointerdown',start,{signal});
    host.addEventListener('lostpointercapture',end,{signal});
    host.addEventListener('click',e=>{
      if(suppressClick&&e.detail){e.preventDefault();e.stopPropagation();suppressClick=false;}
    },{capture:true,signal});
  }
  motion.addEventListener('change',reset,{signal});
  activate(initial);
  paint(initial);
  return {select,reset,rebound,keepHeading,destroy(){reset();listeners.abort();}};
}

export function mountCoach({state,projectId,preferencePrefix="",visitCoachProject,jump,api,notice,viewport,findNode,nodeElement,nodeCode,camera,locate,syncCamera,
  sidebar,animateSidebarRow,springPath,prepare,occupied,coachPortrait,mountTaskAvatar,closePicker,mountChoice,refreshPromptLibrary,promptLibrary,stripCanvasReferences}){
  const panel=$('coachPanel'),toggle=$('coachToggle'),pop=$('coachEvidence'),back=$('coachReturn');
  const avatarHost='<span class="co-portrait bot-avatar" aria-hidden="true"><span class="bot-stage"></span></span>';
  const headingBar=document.createElement('div'),pages=document.createElement('div'),foot=document.createElement('div');
  headingBar.className='asset-heading co-head';
  const panes=tabLabels.map(()=>{
    const pane=document.createElement('div');
    pane.className='co-scroll';
    pane.onscroll=()=>{if(panel.querySelector('[aria-expanded=true].choice-trigger'))closePicker();};
    return pane;
  });
  let scroll=panes[0],swipe;
  pages.className='co-pages';
  pages.append(scroll);
  foot.className='co-footer';
  panel.append(headingBar,pages,foot);
  const collapseButton=$('assetBack').cloneNode(true);
  collapseButton.removeAttribute('id');
  collapseButton.className='sidebar-collapse';
  collapseButton.title='收起 蕉你做事';
  collapseButton.setAttribute('aria-label','关闭 蕉你做事');
  collapseButton.dataset.do='close';
  collapseButton.insertAdjacentHTML('beforeend',panelIcon('close'));
  let page='report',tab=0,report=null,history=[],status={invalid:[]},feedback={},revision,historyVersion;
  let selected,days=0,preview,controller,request=0,writing=false,visit=null,sequence=0,frame=0;
  const call=(action,body={},signal)=>api('coach-'+action,{id:projectId,...body},true,signal);
  const lanes=()=>state.lanes.filter(l=>l.kind==='real'||l.kind==='chatgpt');
  const focus=el=>el?.focus({preventScroll:true});
  const local=()=>report?.mode==='local-candidates';
  const groups=()=>report?allItems(report).filter(item=>archive||visibleSuggestion(item,report,status)):[];
  const mark=item=>feedback[item.code]||{};
  const expandedCards=new Map(); // At most one code per audience, including after a report redraw.
  const preferenceKey=preferencePrefix+projectId;
  const cardReads=createCardReads(preferenceKey);
  const tipOf=item=>advice(item,local());
  const isOpen=()=>!panel.inert;
  const dock=$('coachDock'),later=$('coachLater'),headline=toggle.querySelector('.co-headline');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const mascot=mountTaskAvatar(toggle.querySelector('.bot-avatar'),{coach:true});
  let panelMascot;
  let running=false,pauseUntil=0,wake,hide,focusCode=null,archive=false,enabled=false,approval,consentRequired=true;
  let revisions={},returnToNote,priorityCode,deferredReport;
  let foreign=jump?.type==='source'?jump:null;
  const book=createNotes({coachPortrait,esc,icon,mountChoice,closePicker,
    async loadNotes(scope){
      const result=await call('list',{includeNotebook:true,notebookScope:'personal',notebookProject:scope});
      revisions=result.revisions;
      return result;
    },
    // Read the cited report only after disclosure. Revalidate the saved source
    // before showing excerpts or offering a jump to the canvas.
    async readEvent(note,event){
      const id=event.projectId;
      const {report:r,status:health}=await call('read',{id,reportId:event.reportId});
      const item=allItems(r).find(x=>x.code===note.code);
      const example=item?.events[event.index];
      const stale=()=>Error('原对话已变化，请重新打开教练笔记。');
      if(!example||example.evidence.some(q=>health.invalid.includes(q.id)))throw stale();
      const citation=r.citations[example.evidence[event.quoteIndex]?.id];
      if(!citation)throw stale();
      let lane;
      if(id===projectId){
        if(example.evidence.some(q=>!live(r.citations[q.id])))throw stale();
        lane=live(citation).lane;
      }else{
        const {project}=await api('project-read',{id});
        lane=project?.board.lanes.find(l=>l.id===citation.laneId);
        if(!lane)throw stale();
      }
      const selected=example.dialogue?.length>=2?example.evidence.filter(q=>example.dialogue.some(d=>d.id===q.id)):example.evidence;
      const messages=selected.flatMap(q=>{
        const c=r.citations[q.id];
        const raw=example.dialogue?.find(d=>d.id===q.id)?.quote||q.excerpt;
        const text=stripCanvasReferences(raw).replace(/^## My request:\s*/i,'')
          .replace(/!?(?:\[[^\]]*\])\([^)]+\)|〔(?:链接|路径)〕/g,'').replaceAll('**','').trim();
        return text?[{robot:c.role==='assistant'||q.kind==='reply'||q.kind==='followup',text}]:[];
      });
      if(!messages.length)throw stale();
      return {lane:lane.title||lane.code||'查看原对话',messages};
    },
    async confirmEvent(n,event,value){
      const id=event.projectId||projectId;
      const result=await call('feedback',{id,reportId:event.reportId,code:n.code,field:'confirm',value,
        key:event.key,index:event.index,revision:revisions[id]});
      revisions[id]=result.revision;
      if(id===projectId&&report?.mode==='active-coach'){
        revision=result.revision;
        if(report.reportId===event.reportId)feedback=result.feedback;
      }
    },
    onDismiss(){
      if(deferredReport&&isOpen())void load(deferredReport);
      else focus(panel.querySelector('[data-do=openBook]'));
    },
    async openReport(n,event,context){
      const target={...context,origin:projectId,code:n.code,reportId:event?.reportId||n.reportId,
        evidence:event?{index:event.index,quoteIndex:event.quoteIndex,key:event.key}:null};
      if(n.projectId&&n.projectId!==projectId){
        await visitCoachProject(n.projectId,{...target,type:'source'});
        return;
      }
      book.hide();
      await reveal(target);
    }
  });
  const returnLabel=()=>'返回教练笔记';
  async function reveal(target){
    archive=true;focusCode=target.code;returnToNote=target;
    await load(target.reportId);
    if(!isOpen()||page!=='report')return;
    const item=groups().find(x=>x.code===target.code);
    const article=item&&articleFor(item);
    if(!article||report?.reportId!==target.reportId){notice('来源建议已变化，请'+returnLabel()+'。');return;}
    article.scrollIntoView({block:'nearest'});
    const event=target.evidence;
    if(!event)return;
    const trigger=article.querySelector('.co-case[data-index="'+event.index+'"]');
    if(!trigger||!item.events[event.index]?.evidence[event.quoteIndex])return notice('原对话已变化。');
    article.querySelector('details').open=true;
    await visitNode(item,event.index,event.quoteIndex,trigger);
  }
  async function resumeNote(target){
    returnToNote=null;archive=false;expandedCards.clear();
    await load();
    if(isOpen()&&page==='report')await book.show(target);
  }
  async function returnToBook(){
    if(foreign){
      try{await visitCoachProject(foreign.origin,{...foreign,type:'return'});}
      catch(error){foreign=null;returnToNote=null;notice(error.message);await resumeNote({});}
    }else if(returnToNote)await resumeNote(returnToNote);
  }
  const discovery=startDiscovery({projectId:preferenceKey,cardReads,call,onCheck:updateManage,canRun:()=>!foreign&&!running&&!document.hidden,changed(latest,health){
    enabled=discovery.enabled;
    if(book.open&&latest&&latest!==report?.reportId)deferredReport=latest;
    if(isOpen()&&!book.open&&!archive&&page==='report'&&!controller&&!writing){
      if(latest&&(latest!==report?.reportId||JSON.stringify(health.invalid)!==JSON.stringify(status.invalid)))void load(latest);
      // A status-only check must not replace cards mid-transition or reset the swipe.
      else if(swipe&&groups().length)updateReportNote();
      else render(true);
    }
    updateDock();
  }});
  if(!foreign)discovery.saved(state);
  function updateAvatar(){
    const paused=document.hidden||motion.matches,open=isOpen();
    mascot.update('banana',headline.hidden?'default':'working',paused||open);
    panelMascot?.update('banana','default',paused||!open||book.open);
  }
  $('coachNotes').addEventListener('toggle',updateAvatar);
  function collapse(){
    headline.hidden=later.hidden=true;
    dock.classList.remove('announcing');
    clearTimeout(hide);updateAvatar();
  }
  function updateDock(){
    clearTimeout(wake);
    const item=discovery.pending();
    if(item&&isOpen()&&!archive&&page==='report')discovery.viewed(report?.reportId);
    dock.classList.toggle('unread',!!item);
    toggle.title=item?'蕉你做事 · '+item.coaching.title:'蕉你做事';
    toggle.setAttribute('aria-label',toggle.title);
    if(!item||isOpen()||visit||document.hidden||running){
      if(!headline.hidden)collapse();
      return;
    }
    if(!headline.hidden){headline.querySelector('strong').textContent=item.coaching.title;return;}
    if(occupied()||Date.now()<pauseUntil||!document.hasFocus()){
      wake=setTimeout(updateDock,1200);return;
    }
    if(!discovery.offer())return;
    headline.querySelector('strong').textContent=item.coaching.title;
    headline.hidden=later.hidden=false;
    dock.classList.add('announcing');
    $('coachAnnouncement').textContent='蕉你做事，'+item.coaching.title;
    updateAvatar();
    function laterHide(){
      if(dock.matches(':hover,:focus-within')){hide=setTimeout(laterHide,1000);return;}
      collapse();
    }
    hide=setTimeout(laterHide,8000);
  }
  function pause(){
    pauseUntil=Date.now()+2400;
    if(!headline.hidden)collapse();
  }
  function tasks(active){
    if(running===active)return;
    running=active;pause();updateDock();if(!active)discovery.resume();
  }
  async function openPanel(){
    collapse();
    if(isOpen()||visit){close();return;}
    expandedCards.clear();
    archive=false;returnToNote=null;
    focusCode=null;
    prepare();show(true);updateDock();
    if(controller)loading('正在处理…');
    else await load(undefined,true);
  }
  toggle.onclick=()=>void openPanel();
  later.onclick=()=>{collapse();focus(toggle);};
  let startX;
  toggle.onpointerdown=e=>{if(!headline.hidden){startX=e.clientX;toggle.setPointerCapture(e.pointerId);}};
  toggle.onpointerup=e=>{
    if(startX!=null&&startX-e.clientX>28){
      collapse();
      toggle.addEventListener('click',block,{capture:true,once:true});
      function block(event){event.stopImmediatePropagation();}
      setTimeout(()=>toggle.removeEventListener('click',block,true),250);
    }
    startX=null;
  };
  toggle.onpointercancel=()=>{startX=null;};
  document.addEventListener('pointerdown',e=>{
    if(!dock.contains(e.target))pause();
  },true);
  document.addEventListener('keydown',e=>{if(!dock.contains(e.target)&&e.key!=='Escape')pause();},true);
  document.addEventListener('visibilitychange',()=>{updateAvatar();updateDock();if(!document.hidden)discovery.resume();});
  window.addEventListener('focus',updateDock);
  motion.addEventListener('change',updateAvatar);
  updateAvatar();pause();updateDock();

  function show(open){
    if(open===isOpen())return;
    const from=innerWidth-panel.getBoundingClientRect().left;
    panel.inert=!open;
    updateAvatar();
    panel.setAttribute('aria-hidden',String(!open));
    toggle.setAttribute('aria-expanded',String(open));
    document.body.classList.toggle('coach-open',open);
    if(open)alignPickerRows(scroll);
    sidebar.move(from,open);
    if(!open){swipe?.reset();pause();updateDock();}
  }
  function close(restore=true){
    if(book.open)book.hide();
    if(foreign&&restore){if(visit)leave(true);else void returnToBook();return;}
    returnToNote=null;
    if(!isOpen()&&!visit)return;
    sequence++;
    if(visit)leave(false);
    closePicker();
    show(false);
    if(restore)focus(toggle.offsetWidth?toggle:$('projects'));
  }
  function shell(body,footer='',heading='蕉你做事',preserve=false,tabs=''){
    const opened=new Map();
    if(preserve)pages.querySelectorAll('.co-detail details[open]').forEach(el=>{
      opened.set(el.dataset.code,!!el.querySelector('[data-do=reason][aria-expanded=true]'));
    });
    const offsets=panes.map(el=>preserve?el.scrollTop:0);
    const old=panel.contains(document.activeElement)?document.activeElement:null;
    const i=old?[...panel.querySelectorAll('button')].indexOf(old):-1;
    const home=page==='report';
    if(headingBar.dataset.title!==heading||home!==panel.classList.contains('co-report')){
      panel.classList.toggle('co-report',home);
      headingBar.dataset.title=heading;
      panelMascot?.remove();
      const title=heading==='蕉你做事'?'<img class="co-wordmark" src="assets/coach/panel/wordmark.svg" width="68" height="16" alt="蕉你做事">':heading;
      headingBar.innerHTML=(home?avatarHost:tool('home','返回建议','back'))+'<h2>'+title+'</h2>';
      panelMascot=home?mountTaskAvatar(headingBar.querySelector('.co-portrait'),{coach:true}):null;
      updateAvatar();
      if(home)headingBar.insertAdjacentHTML('beforeend',button('openBook','教练笔记','panel-notebook','cn-open'));
      headingBar.append(collapseButton);
    }
    swipe?.destroy();
    swipe=null;
    panel.querySelector('.co-tabs')?.remove();
    pages.classList.toggle('co-swipe',!!tabs);
    if(tabs){
      headingBar.insertAdjacentHTML('afterend',tabs);
      pages.replaceChildren(...panes);
      panes.forEach((pane,n)=>{
        pane.id='coachPane'+n;
        pane.role='tabpanel';
        pane.setAttribute('aria-labelledby','coachTab'+n);
        pane.innerHTML=body[n];
      });
      scroll=panes[tab];
      swipe=mountSwipeTabs(panel.querySelector('.co-tabs'),pages,tab,next=>{
        tab=next;
        scroll=panes[tab];
      },springPath,motion);
    }else{
      scroll=panes[0];
      pages.replaceChildren(scroll);
      panes[1].replaceChildren();
      scroll.inert=false;
      scroll.removeAttribute('role');
      scroll.removeAttribute('aria-labelledby');
      scroll.removeAttribute('tabindex');
      scroll.removeAttribute('id');
      scroll.style.removeProperty('transform');
      scroll.style.removeProperty('opacity');
      scroll.innerHTML=body;
    }
    foot.hidden=!footer;
    foot.innerHTML=footer;
    if(!preserve&&isOpen()){
      scroll.querySelectorAll('.co-card,.co-history').forEach((row,i)=>animateSidebarRow(row,Math.min(260,75+i*32)));
    }
    if(opened.size)pages.querySelectorAll('.co-detail details').forEach(el=>{
      if(!opened.has(el.dataset.code))return;
      el.open=true;
      const reason=el.querySelector('[data-do=reason]');
      if(reason&&opened.get(el.dataset.code))toggleReason(reason);
    });
    panes.forEach((pane,n)=>{pane.scrollTop=offsets[n];});
    if(preserve&&i>=0)focus(panel.querySelectorAll('button')[i]);
    else if(isOpen()&&(!preserve||old))focus(panel.querySelector('.co-head button:last-child'));
  }
  function loading(label){
    shell('<div class="co-empty" role="status"><span class="co-spinner"></span>'+esc(label)+'</div>',
      button('cancel','取消'));
  }
  async function load(id,resetTab=false){
    const token=++request;
    deferredReport=null;
    page='report';
    loading('正在查看相关对话…');
    try{
      const result=await call('list',{includeNotebook:false});
      if(token!==request)return;
      history=result.history;enabled=result.enabled;consentRequired=!!result.consentRequired;
      const target=id||result.latest||history.find(r=>r.mode==='authorized-current-chat-review')?.reportId||history[0]?.reportId;
      if(target&&history.some(r=>r.reportId===target)){
        const next=await call('read',{reportId:target});
        if(token!==request)return;
        await cardReads.prepare(next.report);
        if(token!==request)return;
        const reset=resetTab||report?.reportId!==target;
        ({report,status,feedback,revision}=next);
        if(reset){
          expandedCards.clear();
          const items=groups().filter(item=>mark(item).verdict!=='ignore');
          tab=items.length&&items.every(item=>tipOf(item).audience==='agent')?1:0;
        }
      }else if(history.length)return load(history[0].reportId);
      else report=null;
      if(!archive){
        discovery.reconcile({report:enabled&&result.latest===report?.reportId?report:null,status,feedback});
        updateDock();
      }
      priorityCode=archive?focusCode:discovery.pending()?.code;
      if(priorityCode){
        const target=groups().find(item=>item.code===priorityCode);
        if(target){
          tab=tipOf(target).audience==='agent'?1:0;
          if(archive){
            expandedCards.set(tipOf(target).audience,target.code);
            if(isOpen()&&page==='report')cardReads.mark(target);
          }
          updateDock();
        }
        focusCode=null;
      }
      if(page==='report')render();
    }catch(e){if(token===request)failed(e);}
  }
  function failed(e){
    page='error';
    shell('<div class="co-empty" role="alert">'+esc(e.message)+'</div>',button('home','返回')+button('retry','重试','','co-primary canvas-action'),'读取失败');
  }
  function articleFor(item){
    return scroll.querySelector('article[data-item="'+groups().indexOf(item)+'"]');
  }
  function conversation(item){
    const {index,rows}=conversationFor(item);
    const lines=rows.map(({i,q,quote})=>{
      const c=q.source||report.citations?.[q.id];
      const hit=c&&!status.invalid.includes(q.id)&&live(c);
      const speaker=c?.role==='assistant'||q.kind==='reply'||q.kind==='followup'?'Agent':'你';
      const text=quote||excerptText(q.excerpt);
      const ref=hit?nodeCode(hit.lane,hit.node):'';
      const link=' data-do="locateQuote" data-index="'+index+'" data-quote="'+i+'" ';
      const attrs=link+
        (hit?'title="在画布中查看 '+esc(ref)+'"':'disabled');
      return {c,hit,ref,link,html:'<button type="button" class="co-speech"'+attrs+'><span class="'+
        (speaker==='Agent'?'co-speaker-agent':'')+'">'+speaker+'</span><span>'+esc(hit?text:'原消息已变更')+'</span></button>'};
    });
    const origin=lines.find(l=>l.hit);
    if(!origin)return {source:'<span class="co-origin">原对话已变更</span>',story:'',read:''};
    const {hit,c,ref,link}=origin;
    const time=new Date(c.createdAt||hit.node.createdAt);
    const when=Number.isFinite(time.getTime())?time.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'';
    const title=[hit.lane.title||hit.lane.code,when,ref].filter(Boolean).join(' · ');
    const attrs=link+'title="'+esc(title)+'"';
    const source='<button type="button" class="co-origin" '+attrs+' aria-label="查看原对话 '+esc(title)+'">'+
      '<span>'+esc(hit.lane.title||hit.lane.code)+'</span></button>';
    return {source,story:'<div class="co-story">'+lines.map(l=>l.html).join('')+'</div>',
      read:'<button type="button" class="co-read"'+attrs+'>看原对话'+panelIcon('open')+'</button>'};
  }
  function card(item){
    const m=mark(item),tip=tipOf(item),agent=tip.audience==='agent';
    const open=expandedCards.get(tip.audience)===item.code,id='coachDetail-'+groups().indexOf(item);
    const unread=!open&&!cardReads.has(item)?'<span class="co-unread">未读</span>':'';
    const state=item.events.find(e=>e.state)?.state;
    const category=m.progress==='mastered'?'mastered':m.progress==='effective'?'effective':
      state==='applied'?'progress':state==='repeat'||tip.incidents>=2?'repeat':
      tip.basis==='agent'||tip.basis==='gap'?'improve':tip.basis==='strength'?'strength':
      tip.basis==='method'||tip.basis==='risk'?'method':
      state==='applied'?'progress':tip.kind==='strength'?'strength':
      agent?'agent':tip.kind==='opportunity'||local()?'opportunity':'try';
    const head=book.label(category,category==='effective'?'你标记了「试过有效」':
      category==='mastered'?'你已掌握，暂停同类提醒':category==='progress'?(agent?'Agent 已尝试':'你已尝试'):
      category==='repeat'&&!(tip.incidents>=2)?undefined:agentLabel(tip));
    const cases=item.events.map((event,i)=>{
      const q=event.evidence.find(x=>x.id===event.focus)||event.evidence.find(x=>x.kind==='feedback')||event.evidence[0];
      const unavailable=event.evidence.every(x=>status.invalid.includes(x.id));
      const title=event.summary.split(' · ')[0];
      const description=unavailable?'原对话已变更，无法定位':status.invalid.includes(q.id)?'部分消息已变更':q.excerpt;
      return '<button type="button" class="co-case" data-do="visit" data-index="'+i+'" '+
        (unavailable?'disabled':'title="在画布中定位「'+esc(title)+'」"')+'>'+
        '<img src="assets/group-chat.svg" width="14" height="14" alt=""><span><strong>'+esc(title)+
        '</strong><span>'+esc(description)+'</span></span>'+(unavailable?'':icon('target'))+'</button>';
    }).join('');
    const {label,copy,editor}=display(tip);
    const active=report.mode==='active-coach';
    const draft=editor&&report.mode==='active-coach'?
      button('editDraft',m.draft?.type===tip.action?'查看草稿':editor,'arrow','prompt-icon-button'):
      agent&&(!tip.reason||m.saved)?button('save',m.saved?'已存草稿':'存为规则草稿','save','prompt-icon-button',
      'aria-pressed="'+!!m.saved+'" title="只保存在本次建议里，不会自动应用"'):'';
    const {source,story,read}=conversation(item);
    const useful=active&&categoryDisplay(tip);
    const showProgress=['mastered','effective','repeat'].includes(category);
    const badge=useful?'<span class="co-type co-type-'+useful[2]+'">'+useful[3]+useful[1]+'</span>':'';
    const extra=active&&editor?draft:'';
    const review=(category==='progress'&&badge?head:'')+
      (active&&tip.reason?'<span class="cn-reason">'+esc(tip.reason)+'</span>':'')+
      (tip.verify&&(active||!tip.reason)?'<span class="cn-pass"><b>验收</b>'+esc(tip.verify)+'</span>':'');
    const more=item.events.length>1?'相关对话（'+item.events.length+'）与反馈':extra?'草稿与反馈':'更多操作与反馈';
    const explanation=book.explanation(tip);
    return '<article data-item="'+groups().indexOf(item)+'" class="co-card asset-card">'+
      '<div class="co-summary-row"><div class="co-context">'+badge+source+'</div>'+
      '<button type="button" class="co-summary" data-do="expand" aria-expanded="'+open+'" aria-controls="'+id+'">'+
      unread+'<strong>'+esc(tip.title)+'</strong><span class="co-chevron" aria-hidden="true">'+panelIcon('up')+panelIcon('down')+'</span></button></div>'+
      '<div class="co-reveal" id="'+id+'"'+(open?'':' inert')+'><div class="co-detail">'+story+(!badge||showProgress?head:'')+
      '<p class="co-why">'+explanation+'</p>'+
      '<div class="co-say cn-sample"><div class="co-say-head">'+'<span class="cn-label">'+panelIcon('quote')+esc(active?(agent?'让 Agent 这样做':'下次这样说'):label)+'</span>'+
      button('prompt','存入 Prompts','','prompt-icon-button','title="编辑后存入共享 Prompts"')+'</div>'+
      (active?'<blockquote>'+esc(tip.prompt)+'</blockquote>':book.advice(tip))+'<div class="co-actions">'+
      button('copy',active?(agent?'复制规则':'复制提示词'):copy,'panel-copy','cn-primary')+(extra?'':draft)+read+'</div></div>'+
      (!editor&&agent&&m.saved?'<small class="co-private">草稿只保存在这里，复制到对话后再使用。</small>':'')+
      '<details data-code="'+esc(item.code)+'"><summary><span>'+more+'</span>'+panelIcon('next')+'</summary>'+
      '<div class="co-related">'+review+extra+'<div class="co-cases">'+cases+'</div>'+verdictButtons(item)+progressControls(item)+'</div></details></div></div></article>';
  }
  function toggleReason(btn){
    const reason=btn.closest('.co-feedback').querySelector('.co-reason');
    reason.hidden=!reason.hidden;
    btn.setAttribute('aria-expanded',String(!reason.hidden));
  }
  function editDraft(item){
    const t=tipOf(item),{editor,file}=display(t),draft=mark(item).draft;
    if(!editor||report.mode!=='active-coach')return;
    const saved=draft?.type===t.action?draft.text:'';
    const hint=t.action==='automation'?'这是测试方案。交给 Agent 实现并运行后，再查看结果。':
      t.action==='skill'?'下载后检查步骤和适用范围，再决定是否安装。':
      t.action==='project'?'确认后再合并到项目的 AGENTS.md，保留已有规则。':'可以直接复制到下次对话。';
    page='draft';
    shell('<h3>'+esc(t.title)+'</h3><p>'+hint+'草稿只保存在本项目，不会自动生效。</p>'+
      '<textarea class="co-editor" maxlength="8000" spellcheck="false" aria-label="'+editor+'">'+esc(saved||draftText(item))+'</textarea>'+
      '<div class="co-actions">'+button('download','下载 '+file,'arrow')+
      (saved?button('discard','删除草稿'):'')+'</div>',
      button('copyDraft','复制全文','copy')+button('saveDraft','保存草稿','','co-primary canvas-action'),editor);
    scroll.dataset.edit=String(groups().indexOf(item));
    focus(scroll.querySelector('textarea'));
  }
  async function draftAction(action){
    const item=groups()[Number(scroll.dataset.edit)],t=tipOf(item);
    const text=scroll.querySelector('.co-editor').value.trim();
    const returnToCard=()=>{
      render();
      const details=Array.from(scroll.querySelectorAll('.co-detail details')).find(el=>el.dataset.code===item.code);
      if(details){
        details.open=true;
        const edit=details.querySelector('[data-do="editDraft"]');
        if(edit){edit.scrollIntoView({block:'nearest'});focus(edit);}
      }
    };
    if(action==='discard'){
      if(confirm('删除本项目保存的这份草稿？原始建议会保留。')&&await setMark(item,'draft',null)&&page==='draft')returnToCard();
      return;
    }
    if(!text){notice('先填写草稿内容');return;}
    if(action==='saveDraft'){
      if(await setMark(item,'draft',{type:t.action,text})&&page==='draft')returnToCard();
    }else if(action==='copyDraft'){
      await navigator.clipboard.writeText(text);notice('已复制全文');
    }else{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([text+'\n'],{type:'text/markdown;charset=utf-8'}));
      a.download=display(t).file;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }
  }
  function progressControls(item){
    if(report.mode!=='active-coach')return '';
    const current=mark(item).progress;
    return '<div class="co-progress" role="group" aria-label="使用效果">'+
      [['effective','试过有效'],['mastered','已掌握，不再提醒']].map(([key,label])=>
        button('progress',label,'','prompt-category-chip','data-key="'+key+'" aria-pressed="'+(current===key)+'"')).join('')+'</div>';
  }
  const ratingLabels={helpful:'有帮助',unhelpful:'没帮助'};
  const reasons={misread:'判断错了',known:'已经知道',vague:'太笼统',irrelevant:'不适用'};
  function whyDown(item){
    const m=mark(item);
    if(m.verdict!=='unhelpful')return '';
    const status=m.reason&&m.reason!=='vague'?'不再提醒这个主题':
      Date.now()>=m.deferUntil?'已减少同类提醒':'30 天内不再提醒这个主题';
    return '<div class="co-down" role="group" aria-label="没帮助的原因"><small>'+status+'</small>'+
      '<div>哪里不合适？<small>可选</small></div><div class="co-reasons">'+
      Object.entries(reasons).map(([key,label])=>button('whyDown',label,'','prompt-category-chip',
        'data-key="'+key+'" aria-pressed="'+(key===m.reason)+'"')).join('')+'</div></div>';
  }
  function ratingNote(value,reason){
    if(!value)return '已撤销反馈';
    if(value==='helpful')return '已记下，会优先关注这类建议';
    if(value==='unhelpful')return reason&&reason!=='vague'?'已记录，不再提醒这个主题':'已记录，30 天内不再提醒这个主题';
    return '已记录，可再次点击撤销';
  }
  function verdictButtons(item){
    const verdict=mark(item).verdict;
    const active=report.mode==='active-coach';
    const choices=active?{...ratingLabels,explore:'正常探索',ignore:'忽略'}:verdicts;
    const explain=item.uncertainty?button('reason','判断说明','down','prompt-icon-button','aria-expanded="false"'):'';
    return '<div class="co-feedback" role="group" aria-label="反馈这条建议"><div class="co-feedback-head">'+
      '<strong>'+(active?'这条建议有帮助吗？':'这条判断符合你的情况吗？')+'</strong>'+explain+'</div>'+
      (active&&['accurate','wrong'].includes(verdict)?button('rate','撤销之前的「'+verdicts[verdict]+'」','','','data-key="'+verdict+'"'):'')+
      (explain?'<p class="co-reason" hidden>'+esc(item.uncertainty)+'</p>':'')+
      '<div class="co-verdict prompt-category-strip">'+Object.entries(choices).map(([key,label])=>
        button('rate',label,'','prompt-category-chip','data-key="'+key+'" aria-pressed="'+(verdict===key)+'"')).join('')+'</div>'+(active?whyDown(item):'')+'</div>';
  }
  function render(preserve=false){
    page='report';
    const footer=archive&&returnToNote?button('backToBook',returnLabel(),'back','co-history'):button('history','历史建议','panel-history')+
      button('manage','分析设置');
    if(!report||(!archive&&!groups().length&&enabled)){
      const checking=enabled&&discovery.checking&&!discovery.message&&lanes().length>0;
      const title=!enabled?(consentRequired?'主动分析未开启':'主动分析已暂停'):checking?'正在查看对话…':'暂时没有新建议';
      const detail=!enabled?(consentRequired?'本项目尚未授权。可以在「分析设置」里查看用量和隐私说明，或仅在本机筛选。':'可以在分析设置中恢复。'):!lanes().length?'完成第一轮对话后，我会自动分析。':
        discovery.message||'有值得提醒的发现时，我会在右上角告诉你。';
      shell('<div class="co-empty" role="status">'+(checking?'<span class="co-spinner"></span>':'')+
        '<h3>'+title+'</h3><p>'+esc(detail)+'</p></div>',footer,
        '蕉你做事',preserve);
      return;
    }
    const tabs='<div class="co-tabs cn-tabs" role="tablist" aria-label="建议对象">'+tabLabels.map((name,i)=>
      button('tab',name,'','','role="tab" id="coachTab'+i+'" aria-controls="coachPane'+i+'" data-index="'+i+'"')).join('')+
      '<span class="co-tab-fill" aria-hidden="true">'+tabLabels.map(label=>'<span data-label="'+esc(label)+'"></span>').join('')+'</span></div>';
    shell(tabLabels.map((_,side)=>reportBody(side)),footer,'蕉你做事',preserve,tabs);
  }
  function reportNote(){
    if(enabled&&discovery.message&&!archive)return discovery.message;
    return local()?'本地筛选 · 仅凭文字找到的线索，还没核实。'+(report.limited?'只看了前 60 个匹配片段。':''):'';
  }
  function updateReportNote(){
    const text=reportNote();
    for(const pane of panes){
      const note=pane.querySelector(':scope > .co-note');
      if(!text)note?.remove();
      else if(!note)pane.insertAdjacentHTML('afterbegin','<p class="co-note">'+esc(text)+'</p>');
      else if(note.textContent!==text)note.textContent=text;
    }
  }
  function reportBody(side){
    const items=groups().filter(item=>tipOf(item).audience===(side===0?'me':'agent'));
    let visible=items.filter(x=>mark(x).verdict!=='ignore');
    if(report?.mode==='active-coach')visible=rankSuggestions(visible);
    const priority=visible.findIndex(item=>item.code===priorityCode);
    if(!archive&&priority>0){
      // An Agent alert can lead its own tier without displacing confirmed issues.
      const tier=categoryDisplay(visible[priority].coaching);
      const first=side===1?visible.findIndex(i=>categoryDisplay(i.coaching)===tier):0;
      visible.splice(first,0,...visible.splice(priority,1));
    }
    const note=reportNote();
    const header=note?'<p class="co-note">'+esc(note)+'</p>':'';
    const content=visible.length?'<div class="co-list">'+visible.map(card).join('')+'</div>':'';
    const ignored=items.filter(x=>mark(x).verdict==='ignore');
    const empty=report?.mode==='active-coach'?'暂时没有新的建议。':local()?'没找到相关线索。':side===0?'这次没有足够的对话给你建议。':'暂时没有足够依据给 Agent 提建议。';
    return header+(content||'<div class="co-empty">'+(ignored.length?'这组建议已忽略。':empty)+'</div>')+
      (ignored.length?'<details class="co-ignored"><summary>已忽略 · '+ignored.length+'</summary>'+ignored.map(item=>
        '<div data-item="'+groups().indexOf(item)+'">'+esc(tipOf(item).title)+button('rate','撤销','','','data-key="ignore"')+'</div>').join('')+'</details>':'');

  }
  function settings(){
    page='settings';preview=null;
    const list=lanes();
    selected=new Set(list.filter(l=>!selected||selected.has(l.id)).map(l=>l.id));
    const body='<p class="co-muted">对话时间</p><select id="coachDays" aria-label="对话时间" hidden><option value="0">全部时间</option><option value="7">最近 7 天</option><option value="30">最近 30 天</option></select>'+
      '<div class="co-scope"><strong>当前项目 · 选择对话</strong>'+button('all','全选 / 清空')+'</div>'+
      (list.length?list.map((l,i)=>'<label class="co-lane"><input type="checkbox" data-lane="'+i+'" '+(selected.has(l.id)?'checked':'')+'>'+esc(l.title||l.code||'未命名对话')+'</label>').join(''):'<p>没有可分析的已保存对话。</p>');
    shell(body,button('home','取消')+button('preview','预览范围','','co-primary canvas-action'),'分析设置');
    const select=$('coachDays');select.value=String(days);
    const refresh=mountChoice(select);refresh();
    select.onchange=()=>{days=Number(select.value);refresh();};
    panel.querySelectorAll('[data-lane]').forEach(input=>input.onchange=()=>{
      const id=list[input.dataset.lane].id;
      if(input.checked)selected.add(id);else selected.delete(id);
    });
  }
  async function scan(start){
    if(controller)return;
    if(!selected?.size){notice('请至少选择一个对话');return;}
    const job=controller=new AbortController(),token=++request;
    page='working';loading(start?'正在本机筛选相邻轮次…':'正在整理已保存的对话…');
    try{
      const result=await call(start?'analyze':'preview',{days,laneIds:[...selected],fingerprint:preview?.fingerprint},job.signal);
      if(token!==request)return;
      if(start){
        controller=null;
        archive=true;await load(result.reportId);
        notice(result.cached?'已复用相同范围的本地筛选结果':'本地筛选完成');
        return;
      }
      preview=result;page='preview';
      const c=result.summary;
      shell('<h3>'+esc($('projectTitle').textContent)+' · '+c.selected+' 个分组</h3><p>'+(days?'最近 '+days+' 天':'全部时间')+' · '+c.sessions+' 个会话 · '+c.paired+' 轮可用对话</p>'+
        '<details><summary>已选分组</summary>'+lanes().filter(l=>selected.has(l.id)).map(l=>'<p>'+esc(l.title||l.code||'未命名对话')+'</p>').join('')+'</details>'+
        '<p>'+c.reviewMessages+' 条脱敏文本，约 '+c.reviewCharacters.toLocaleString()+' 字符。</p>'+
        '<details><summary>哪些内容没算进去？</summary><p class="co-muted">跳过 '+c.excluded+' 个非分析节点、'+c.duplicates+' 条重复、'+c.running+' 条进行中、'+c.outside+' 条不在范围内的记录。缺时间 '+c.missingTime+' 条，不完整 '+c.incomplete+' 条。另跳过 '+c.interrupted+' 轮未完成和 '+c.unpaired+' 轮缺少提问或回复的对话。</p></details>'+
        '<p class="co-note">只在本机找线索，需要你自己判断。不调用 AI、不花额度，也不读附件。之前的建议会保留。</p>',
        button('home','取消')+button('settings','调整范围')+button('start','开始本地筛选','','co-primary canvas-action',c.paired?'':'disabled'),'范围预览');
    }catch(e){if(token===request&&!job.signal.aborted){settings();notice(e.message);}}
    finally{if(controller===job)controller=null;}
  }
  let records=[];
  async function showHistory(){
    const token=++request;
    const result=await call('list',{includeProgress:true});
    if(token!==request||!isOpen())return;
    history=result.history;historyVersion=result.version;
    page='history';
    records=result.records||[];
    const labels={effective:'试过有效',mastered:'已掌握',applied:'看到后续使用',repeat:'在新任务中再次出现'};
    const overview=records.length?'<h3>成长记录与草稿</h3>'+records.map((r,i)=>
      '<button type="button" data-do="record" data-index="'+i+'" class="co-history co-record"><span>'+
      esc(r.title)+'<small>'+[labels[r.state],r.draft?'已存草稿':''].filter(Boolean).join(' · ')+'</small></span>'+icon('next')+'</button>').join('')+'<h3>历次分析</h3>':'';
    shell((archive?button('latest','返回最新建议','back','co-history'):'')+overview+history.map((r,i)=>button('read',(r.mode==='local-candidates'?'本地筛选':r.mode==='active-coach'?'AI 分析':'对话复核')+' · '+r.turns+' 轮　'+dateLabel(r.createdAt),
      'history','co-history','data-index="'+i+'" aria-current="'+(r.reportId===report?.reportId)+'"')).join('')||'<p>暂无历史建议</p>',
      history.length?button('clear','清空本项目复盘数据'):'','历史建议');
  }
  async function setMark(item,field,value,reason){
    if(writing)return;
    writing=true;
    const id=report.reportId;
    try{
      const updated=await call('feedback',{reportId:id,revision,code:item.code,field,value,reason});
      if(id!==report?.reportId)return;
      ({feedback,revision}=updated);
      if(!archive){discovery.reconcile({report,status,feedback});updateDock();}
      if(page==='report')render(true);
      if(visit)syncPopRating();
      notice(field==='verdict'?ratingNote(value,reason):field==='draft'?(value?'草稿已保存在本项目':'已删除草稿'):field==='saved'?(value?'规则草稿已保存，未自动应用':'已取消保存规则草稿'):value?'已记录，可再次点击撤销':'已撤销反馈');
      return true;
    }catch(e){notice(e.message);}
    finally{writing=false;}
  }

  // A visit is temporary. Camera persistence continues to use its pre-visit value.
  function clearHighlight(){
    visit?.el?.classList.remove('coach-highlight');
    cancelAnimationFrame(frame);frame=0;
  }
  function leave(reopen){
    if(!visit)return;
    sequence++;
    clearHighlight();
    const {original,trigger,eventIndex,item}=visit;
    visit=null;
    pop.hidden=back.hidden=true;pop.replaceChildren();
    Object.assign(camera,original);syncCamera();
    if(reopen){
      show(true);
      if(returnToNote){
        void returnToBook();
        return;
      }

      focus(trigger.isConnected?trigger:articleFor(item)?.querySelector('[data-do=visit][data-index="'+eventIndex+'"]'));
    }
  }
  function position(){
    if(!visit||frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      if(!visit)return;
      const r=visit.el.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;
      const mid=r.left+r.width/2;
      const left=Math.max(8,Math.min(mid-w/2,innerWidth-w-8));
      const above=r.bottom+h+28>innerHeight&&r.top-h-20>=8;
      pop.style.left=left+'px';
      pop.style.top=Math.max(8,Math.min(above?r.top-h-19:r.bottom+19,innerHeight-h-8))+'px';
      pop.style.setProperty('--pin',Math.max(20,Math.min(w-20,mid-left))+'px');
      pop.classList.toggle('co-above',above);
      pop.classList.toggle('co-offscreen',r.bottom<0||r.top>innerHeight||r.right<0||r.left>innerWidth);
    });
  }
  function syncPopRating(){
    const verdict=mark(visit.item).verdict;
    const response=pop.querySelector('.co-response');
    if(response){
      const key=response.contains(document.activeElement)&&document.activeElement.dataset.key;
      response.innerHTML=whyDown(visit.item);
      if(key)focus(response.querySelector('[data-key="'+key+'"]'));
    }
    for(const btn of pop.querySelectorAll('[data-do=rate]')){
      btn.setAttribute('aria-pressed',String(btn.dataset.key===verdict));
    }
  }
  function paintPop(){
    const {item,eventIndex,index,el,hit}=visit;
    const event=item.events[eventIndex],q=event.evidence[index];
    const n=event.evidence.length;
    const active=report.mode==='active-coach';
    const labels=active?ratingLabels:verdicts;
    const ratings=active?[['helpful','👍'],['unhelpful','👎']]:[['accurate','👍'],['wrong','👎']];
    pop.innerHTML='<div class="co-head"><h2><button type="button" class="co-back" data-do="leave" aria-label="返回 蕉你做事" title="返回 蕉你做事">'+
      collapseButton.querySelector('svg').outerHTML+'蕉你做事</button></h2>'+tool('prev','上一条证据','back')+
      '<small aria-live="polite">'+(index+1)+' / '+n+'</small>'+tool('next','下一条证据','next')+tool('leave','关闭并返回原视角','close')+'</div>'+
      '<div class="co-pop-body"><strong>'+esc(event.summary)+'</strong><small>'+esc(nodeCode(hit.lane,hit.node))+' · '+role[q.kind]+
      (status.invalid.includes(q.id)?' · 证据已失效':'')+'</small><blockquote>'+esc(q.source?stripCanvasReferences(hit.node.prompt||hit.node.reply||'').slice(0,360):event.dialogue?.find(row=>row.id===q.id)?.quote||q.excerpt)+'</blockquote>'+
      '<div class="co-say asset-card"><strong class="co-check">'+icon('check')+esc(display(tipOf(item)).label)+'</strong><p>'+esc(copyAdvice(tipOf(item)))+'</p></div></div>'+
      '<div class="co-actions">'+ratings.map(([key,emoji])=>button('rate',emoji,'','co-rating',
        'data-key="'+key+'" aria-label="'+labels[key]+'" title="'+labels[key]+'"')).join('')+
      button('copy','复制这段话','','co-primary canvas-action')+'</div><div class="co-response"></div>';
    syncPopRating();
    el.classList.add('coach-highlight');position();
  }
  function recenter(){
    if(!visit)return;
    const h=viewport.clientHeight,room=Math.max(76,h-pop.offsetHeight-115);
    const z=Math.max(.28,Math.min(1.12,room/Math.max(1,visit.el.offsetHeight),(viewport.clientWidth-80)/216));
    locate(visit.hit.node.id,z,{x:viewport.clientWidth/2,y:62+room/2},false);
    position();
  }
  function live(c){
    const hit=findNode(c.nodeId);
    if(!hit||hit.lane.id!==c.laneId||c.projectId!==projectId||hit.node.turnId!==c.turnId||
      Object.hasOwn(state.removedNodes||{},c.nodeId)||hit.node.kind!==(c.role==='user'?'inputText':'assistantText'))return null;
    return hit;
  }
  async function visitNode(item,eventIndex,index,trigger){
    const number=++sequence,event=item.events[eventIndex],list=event.evidence;
    if(index===undefined){
      const valid=q=>!status.invalid.includes(q.id);
      index=list.findIndex(q=>q.id===event.focus&&valid(q));
      if(index<0)index=list.findIndex(q=>q.kind==='feedback'&&valid(q));
      if(index<0)index=Math.max(0,list.findIndex(valid));
    }
    const q=list[index],c=q.source||report.citations[q.id],hit=live(c);
    const invalid=()=>notice('证据已失效，原节点已删除或被替换。');
    if(!hit||status.invalid.includes(q.id))return invalid();
    const key=rawKey(hit);
    const hash=await hashOf(key);
    if(sequence!==number||(!visit&&(!trigger?.isConnected||!isOpen())))return;
    const current=live(c);
    if(!current||rawKey(current)!==key||hash!==c.contentHash)return invalid();
    const el=nodeElement(c.nodeId);
    if(!el||!state.positions[c.nodeId]){
      notice(current.lane.imagesOnly?'该分组只看图片，请先关闭“只看图片”再定位。':'当前视图未显示该节点。');return;
    }
    clearHighlight();
    visit={original:visit?.original||{...camera},trigger:visit?.trigger||trigger,item,eventIndex,index,el,hit:current,key,c};
    show(false);
    back.textContent=returnToNote?'← '+returnLabel():'← 返回原视角';
    pop.hidden=back.hidden=false;
    paintPop();recenter();
    focus(pop.querySelector('[data-do=next]'));
  }
  function reconcile(){
    if(!visit)return;
    const hit=live(visit.c),el=nodeElement(visit.c.nodeId);
    if(!hit||!el||rawKey(hit)!==visit.key){
      leave(true);notice('原节点已变化，已返回原视角。');return;
    }
    if(el!==visit.el){
      clearHighlight();visit.el=el;visit.hit=hit;paintPop();
    }
    position();
  }
  function step(delta){
    const {item,eventIndex,index}=visit,list=item.events[eventIndex].evidence;
    for(let i=1;i<list.length;i++){
      const next=(index+delta*i+list.length)%list.length;
      if(status.invalid.includes(list[next].id))continue;
      if(i>1)notice('已跳过失效的证据。');
      return visitNode(item,eventIndex,next);
    }
    notice('其余证据已失效。');
  }
  function manageState(scope){
    const state=scope.state;
    const text={paused:'已暂停',checking:'正在检查新对话…',pending:'等待检查新对话',failed:'上次分析未完成，可手动重试',
      limit:'今天已达到分析上限，明天继续',waiting:'等待新对话'}[state];
    const last=scope.analyzedAt?'上次分析于 '+dateLabel(scope.analyzedAt):'';
    return esc([text,state==='waiting'&&last].filter(Boolean).join(' · '));
  }
  async function manage(){
    const token=++request;
    page='manage';
    const scope=await call('active-preview');
    if(token!==request||page!=='manage'||!isOpen())return;
    approval=scope.fingerprint;enabled=scope.enabled;consentRequired=!!scope.consentRequired;
    const body='<section class="co-overview asset-card"><div><strong>主动分析</strong><span>'+
      (enabled?icon('check')+'已开启':consentRequired?'未开启':'已暂停')+'</span></div>'+
      '<p>'+(consentRequired?'是否允许教练自动分析本项目的新对话？不开启也可以正常使用画布。':enabled?'打开画布后，我会自动分析新对话。有值得试的建议时，会在右上角提醒你。':
        '暂停期间不会自动分析或提醒。恢复后会检查尚未分析的对话。')+'</p>'+
      '<small role="status">'+(enabled?manageState(scope):consentRequired?'仅对当前项目生效，可随时暂停':'可随时恢复')+'</small></section>'+
      '<section class="co-preferences"><h3>分析范围</h3><p>仅分析「'+esc($('projectTitle').textContent)+'」首次授权后有时间记录的新对话，包括新增分组。暂停期间的对话可能在恢复后补查。</p>'+
      '<h3>隐私与用量</h3><p>会向 Codex 发送自动脱敏后的对话文字、建议和反馈摘要，并参考其他已开启项目的通用做法。分析和复核会消耗现有额度，每个项目每天最多 12 次。不发送图片或附件。自动脱敏可能遗漏人名等专有名称。</p>'+
      '<details><summary>查看分析详情'+icon('down')+'</summary>'+
      '<p>'+(scope.since?'首次授权时间为 '+new Date(scope.since).toLocaleString('zh-CN')+'。':'不会回溯首次授权前的对话。')+
      '每次最多参考 32 轮。有候选建议或变化时，Codex 会再复核一次。</p>'+
      '<p>发送内容包括对话文字、角色、匿名编号和顺序、是否出图，以及之前的建议和反馈摘要。还会参考其他项目提炼的通用做法及验收条件，不附带其他项目的对话原文。自动脱敏可能遗漏人名等专有名称。</p>'+
      '<p>本机筛选只查找文字线索，不调用 Codex，也不会改变主动分析的开关。</p></details></section>'+
      '<div class="co-tools">'+(enabled?button('run','手动检查新对话','next','co-history'):'')+
      button('settings','仅在本机筛选','next','co-history')+'</div>';
    shell(body,enabled?button('pause','暂停主动分析'):button('home',consentRequired?'暂不开启':'返回')+
      button('enable',consentRequired?'同意并开启':'恢复主动分析','','co-primary canvas-action'),'分析设置');
  }
  let statusRevision=0;
  async function updateManage(checking){
    const target=scroll.querySelector('.co-overview [role=status]');
    if(!target||!isOpen()||page!=='manage'||!enabled)return;
    const version=++statusRevision;
    const btn=scroll.querySelector('[data-do=run]');
    if(btn)btn.disabled=checking;
    if(checking){target.textContent='正在检查新对话…';return;}
    try{
      const scope=await call('active-preview');
      if(target.isConnected&&statusRevision===version)target.textContent=manageState(scope);
    }catch{if(target.isConnected&&statusRevision===version)target.textContent='未能读取分析状态';}
  }
  async function act(e){
    const btn=e.target.closest('[data-do]');
    if(!btn)return;
    const action=btn.dataset.do,index=Number(btn.dataset.index||0);
    if(action==='backToBook')return returnToBook();
    if(action==='openBook')return returnToNote?returnToBook():book.show();
    const item=visit?.item||groups()[Number(btn.closest('[data-item]')?.dataset.item)];
    if(page==='draft'&&['download','copyDraft','saveDraft','discard'].includes(action)){await draftAction(action);return;}
    if(action==='editDraft'){editDraft(item);return;}
    if(action==='progress'){await setMark(item,'progress',mark(item).progress===btn.dataset.key?'':btn.dataset.key);return;}
    if(action==='close'){close();return;}
    if(action==='leave'){leave(true);return;}
    if(action==='prev'||action==='next'){await step(action==='prev'?-1:1);return;}
    if(action==='latest'){archive=false;await load();return;}
    if(action==='history'){await showHistory();return;}
    if(action==='record'){
      const record=records[index];
      archive=true;focusCode=record.code;
      await load(record.reportId);
      if(page!=='report'||report?.reportId!==record.reportId||!isOpen())return;
      const target=groups().find(x=>x.code===record.code);
      if(record.draft&&target)editDraft(target);
      else if(target)articleFor(target)?.scrollIntoView({block:'start'});
      return;
    }
    if(action==='clear'){
      if(!confirm('清空「'+$('projectTitle').textContent+'」的全部复盘报告、反馈和草稿？此操作无法撤销。画布、原始对话、导出的文件和共享提示词将保留。'))return;
      await call('clear',{version:historyVersion});
      discovery.clear(enabled);archive=false;collapse();updateDock();await load();return;
    }
    if(action==='read'){archive=true;await load(history[index].reportId);return;}
    if(action==='retry'){await load();return;}
    if(action==='cancel'){request++;controller?.abort();controller=null;render();return;}
    if(action==='home'){render();return;}
    if(action==='manage'){await manage();return;}
    if(action==='pause'){
      await call('pause');enabled=false;discovery.stop();collapse();updateDock();render();return;
    }
    if(action==='enable'||action==='run'){
      btn.disabled=true;
      try{
        const first=consentRequired;
        if(action==='enable'){
          await call('enable',{fingerprint:approval,consent:first});
          consentRequired=false;
        }
        enabled=true;archive=false;discovery.start();
        if(action==='enable'){render();notice(first?'已开启本项目的主动分析':'已恢复主动分析');}
        else notice('正在检查是否有新对话');
      }finally{btn.disabled=false;}
      return;
    }
    if(action==='settings'){settings();return;}
    if(action==='all'){
      const checked=panel.querySelectorAll('[data-lane]:checked').length;
      selected=new Set(checked===lanes().length?[]:lanes().map(l=>l.id));
      settings();return;
    }
    if(action==='preview'||action==='start'){await scan(action==='start');return;}
    if(action==='tab'){swipe?.select(index);return;}
    if(action==='expand'){
      const card=btn.closest('.co-card'),audience=tipOf(item).audience;
      const open=btn.getAttribute('aria-expanded')!=='true';
      const previous=card.closest('.co-list').querySelector('.co-summary[aria-expanded=true]');
      if(previous){
        previous.setAttribute('aria-expanded','false');
        previous.closest('.co-card').querySelector('.co-reveal').inert=true;
        expandedCards.delete(audience);
      }
      if(open){
        expandedCards.set(audience,item.code);
        btn.setAttribute('aria-expanded','true');
        card.querySelector('.co-reveal').inert=false;
        btn.querySelector('.co-unread')?.remove();
        cardReads.mark(item);
        updateDock();
        if(previous)swipe?.keepHeading(card,previous.closest('.co-card'));
      }
      swipe?.rebound(open?card:null);
      return;
    }
    if(action==='locateQuote'){await visitNode(item,index,Number(btn.dataset.quote),btn);return;}
    if(action==='visit'){await visitNode(item,index,undefined,btn);return;}
    if(action==='reason'){toggleReason(btn);return;}
    if(action==='copy'){
      // Copy exactly the text shown at this entry point. Drafts keep the full checks.
      const t=tipOf(item),short=report.mode==='active-coach'&&btn.closest('.co-card');
      await navigator.clipboard.writeText(short?t.prompt:copyAdvice(t));
      notice('已'+(short?btn.textContent:display(t).copy));return;
    }
    if(action==='save'){await setMark(item,'saved',!mark(item).saved);return;}
    if(action==='prompt'){
      await refreshPromptLibrary();
      if(!isOpen()||!btn.isConnected)return;
      promptLibrary.createDraft({trigger:btn,title:tipOf(item).title,text:copyAdvice(tipOf(item))});return;
    }
    if(action==='whyDown'){
      await setMark(item,'verdict','unhelpful',mark(item).reason===btn.dataset.key?'':btn.dataset.key);
      return;
    }
    if(action==='rate')await setMark(item,'verdict',mark(item).verdict===btn.dataset.key?'':btn.dataset.key);
  }
  panel.onclick=pop.onclick=e=>act(e).catch(error=>notice(error.message||'请重试'));
  back.onclick=()=>leave(true);
  panel.addEventListener('keydown',e=>{
    if(e.target.role!=='tab'||!swipe)return;
    const target={ArrowRight:1-tab,ArrowLeft:1-tab,Home:0,End:1}[e.key];
    if(target===undefined)return;
    e.preventDefault();
    swipe.select(target,0,e.repeat);
  });
  window.addEventListener('resize',recenter);
  new ResizeObserver(position).observe(pop);
  if(jump)requestAnimationFrame(()=>{
    prepare();show(true);updateDock();
    (foreign?reveal(jump):resumeNote(jump)).catch(error=>notice(error.message));
  });
  return {
    savedSnapshot(snapshot){
      if(discovery.enabled!==false)discovery.saved(JSON.parse(snapshot));
    },
    tasks,
    originalCamera:()=>visit?.original,
    position,reconcile,close,
    key(e){
      if(e.key==='Escape'&&!headline.hidden){collapse();focus(toggle);return true;}
      if(dock.contains(e.target))return true;
      if(e.target.closest('input,textarea,select,[contenteditable]')&&!panel.contains(e.target))return false;
      if(e.key==='Escape'&&(isOpen()||visit)&&!e.defaultPrevented){
        if(visit)leave(true);
        else if(page!=='report'&&!controller)render();
        else close();
        return true;
      }
      if(visit&&pop.contains(e.target)&&['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();void step(e.key==='ArrowLeft'?-1:1);return true;
      }
      return panel.contains(e.target)||pop.contains(e.target)||back===e.target;
    }
  };
}
