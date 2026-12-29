import {mountComposerTools} from '../components/composer-tools.js';
import {playStartupMotion} from './startup-motion.js';
import {mountSunburst} from './sunburst.js';
import {mountImageLens} from './image-lens.js';
import {mountPinterestPanel} from '../integrations/pinterest-panel.js';
import {mountCoach} from '../coach/coach-panel.js';
import {coachPortrait, mountProgressBeam, mountTaskAvatar, mountVoiceInput} from '../../assets/bot-avatar.js';
import {renderReply,replyExcerpt,replyAssetResolver,replySvgAssetResolver,mountReaderNavigation,mountReplyGalleries,
  parseUserContext,contextExcerpt,contextImages,numberedCaptions,threadTitle,displayedTitles} from '../../assets/reply-markdown.js';
import {openImageEditor} from '../editor/image-editor.js';
import {audioCardMarkup,mountAudioCard,setVideoCardPoster,captureCardDust,compareImages,previewImage,editVideo,previewVideo,playPlacementWave,mountFilmTray,playFilmDevelop} from '../editor/media-tools.js';
import {alignPickerRows,attachSkillPicker,mentionsSkill} from '../components/skill-picker.js';
import {bindPromptCategoryDrag,mountPromptLibrary,renderPromptCategoryChips} from './prompt-library.js';
import {promptCategoryOf} from '../components/prompt-data.mjs';
import {legacyProjects,legacyGPTRecord,projectAssetIndex,collectPromptAssets} from './projects.js';
import {projectCover} from '../components/project-cover.mjs';
import {artifactFilename,fileExtension,filePreviewKind,filePreviewURL,isNativeImage} from '../components/file-types.mjs';

const $ = id => document.getElementById(id);
const scrollPanels='dialog,.canvas-menu,.popup,#composerPicker,#skillPicker,#promptLibraryPicker,#coachPanel,#coachEvidence';
const scrollbarIdleMs=700;
const scrollbarTimers=new WeakMap();
const panelScrollInput=new WeakMap();
const scrollKeys=new Set(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End','Tab',' ']);
function noteScrollInput(event){
  const panel=event.target.closest?.(scrollPanels);
  if(panel)panelScrollInput.set(panel,performance.now());
  if(event.type!=='keydown')return;
  const controlledPanel=$(event.target.getAttribute?.('aria-controls'));
  if(controlledPanel?.matches(scrollPanels))panelScrollInput.set(controlledPanel,performance.now());
}
document.addEventListener('wheel',noteScrollInput,{capture:true,passive:true});
document.addEventListener('touchmove',noteScrollInput,{capture:true,passive:true});
document.addEventListener('keydown',event=>{
  if(scrollKeys.has(event.key))noteScrollInput(event);
},true);
document.addEventListener('scroll',event=>{
  const pane=event.target;
  const panel=pane.closest?.(scrollPanels);
  if(!panel)return;
  const lastInput=panelScrollInput.get(panel)??-Infinity;
  if(!scrollbarTimers.has(pane)&&performance.now()-lastInput>scrollbarIdleMs)return;
  pane.classList.add('is-scrolling');
  clearTimeout(scrollbarTimers.get(pane));
  scrollbarTimers.set(pane,setTimeout(()=>{
    pane.classList.remove('is-scrolling');
    scrollbarTimers.delete(pane);
  },scrollbarIdleMs));
},{capture:true,passive:true});

const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => crypto.randomUUID();
const sampleSize={sketch:[245,201],fox:[255,203],hat:[249,204],drawing:[235,173],meadow:[312,170],poster:[355,408],plush:[238,166]};
const sample = name => ({key:'sample/'+name,url:'assets/'+name+'.jpg'});
function card(id,title,prompt,asset){return {id,title,prompt,assets:[sample(asset)],status:'completed'};}
const seed = {
  lanes:[
    {id:'A',code:'A',title:'角色探索',kind:'demo',nodes:[
      {id:'A1',kind:'inputText',title:'你 · 文字',prompt:'保留尖耳朵和大尾巴，给小狐狸换上绿色登山包。',assets:[],status:'completed'},
      card('A2','Codex · 生成图','保留尖耳朵和大尾巴，换成绿色背包。','fox'),
      card('A3','Codex · 生成图','试一顶黄色渔夫帽，其他造型沿用上一版。','hat')]},
    {id:'B',code:'B',title:'场景探索',kind:'demo',nodes:[
      card('B1','你 · 参考图','让小路从前景延伸到远处的山丘。','drawing'),
      card('B2','Codex · 生成图','明亮的蓝天、绿草地和春日的小花。','meadow')]},
    {id:'C',code:'C',title:'海报合成',kind:'demo',sources:[{id:'A2',index:0},{id:'B2',index:0}],nodes:[{id:'C1',kind:'inputText',title:'你 · 文字',prompt:'用角色定稿和草地定稿合成一张春游海报。',assets:[],status:'completed'},card('C2','Codex · 生成图','用角色定稿和草地定稿制作海报。','poster')]}],
  positions:{A1:{x:64,y:170},A2:{x:325,y:170},A3:{x:588,y:170},B1:{x:68,y:551},B2:{x:368,y:551},C1:{x:958,y:316},C2:{x:1208,y:316}},
  selected:[],parent:null,engine:'demo',
  prompt:'把小狐狸放进草地，做成一张春游海报。',last:null,zoom:1
};
const legacyKey='spring-project-canvas.v1';
const activeKey='codex-canvas.last-project';
const migrationKey='codex-canvas.shared-projects.v1';
const pageUrl=new URL(location.href);
let busy=false,session='',timer,searchSeq=0;
let storageScope,preferencePrefix,managedBoard;
let imageEvents=null;
let activityTimer=0,lastActivitySweep=0,activityPolling=false,activityRequested=false;
const activityHistoryRefresh=new WeakSet();
let savePending=false,saving=null,saveError='',assetLoads=0;
let projectId,projectMeta,state,projectEntries=[],projectAssetTimes={};
// Ephemeral display hints never become part of snapshots or original assets.
const boardImageSizes=new Map();
function rememberImageSizes(sizes){
  for(const [url,info] of Object.entries(sizes||{})){
    if(info)boardImageSizes.set(url,info);
    else boardImageSizes.delete(url);
  }
}
let sharedPrompts={revision:-1,entries:[],categories:[]},promptRead=null;
pageUrl.searchParams.delete('pinterestSession');
let cancelStartup;
try{
  const requested=pageUrl.searchParams.get('project');
  const {memberMode,legacyPreferences,startupMotion}=await connectBoard({opening:window.top===window&&!document.hidden});
  if(startupMotion)cancelStartup=playStartupMotion();
  const teamBuild=managedBoard||memberMode||document.documentElement.dataset.canvasBuild==='team';
  preferencePrefix=legacyPreferences&&!teamBuild?'':storageScope+'.';
  const migrated=teamBuild?null:await migrateProjects(requested);
  const library=await api('project-list',{});
  projectEntries=library.entries;
  const preferred=migrated||requested||library.active;
  let loaded=library.entries.some(p=>p.id===preferred)?(await api('project-read',{id:preferred,imageSizes:true})).project:null;
  const unavailable=Boolean(requested&&!loaded);
  if(!loaded){
    if(!library.entries.length)await api('project-ensure',{id:'default',name:teamBuild?'未命名项目':'春游海报',
      board:managedBoard?{lanes:[],positions:{},selected:[],parent:null,engine:'real',prompt:'',last:null,camera:{x:60,y:75,z:1}}:structuredClone(seed)});
    loaded=(await api('project-read',{id:library.active,imageSizes:true})).project;
  }
  projectMeta=loaded.meta;projectId=projectMeta.id;state=loaded.board;projectAssetTimes=loaded.assetFileTimes||{};
  rememberImageSizes(loaded.imageSizes);
  if(unavailable)$('boardLoad').dataset.missing='true';
  $('boardLoad').hidden=true;
  cancelStartup=undefined;
}catch(error){
  cancelStartup?.();
  $('boardLoadText').textContent='工程读取失败。'+error.message;
  $('boardRetry').hidden=false;
  $('boardRetry').onclick=()=>location.reload();
  throw error;
}
// Pin this tab to its board even when another window opens a different project.
pageUrl.searchParams.set('project',projectId);history.replaceState(null,'',pageUrl);
let lastSaved=JSON.stringify(state);
let coachPanel;
function boardSnapshot(){
  const original=coachPanel?.originalCamera();
  return original?{...state,camera:original}:state;
}
async function writeProject({id,name,revision},snapshot){
  // Only embed a snapshot produced by JSON.stringify. Keep the exact bytes
  // for deduplication, session renewal and the post-commit coach check.
  const payload=JSON.stringify({id,name,revision}).slice(0,-1)+',"board":'+snapshot+'}';
  return (await api('project-write',payload)).meta;
}
async function migrateProjects(requested){
  if(localStorage.getItem(migrationKey)==='done')return;
  const legacy=await legacyProjects();
  const original=localStorage.getItem(legacyKey);
  if(original){
    const board=JSON.parse(original);
    if(Array.isArray(board?.lanes))legacy.unshift({meta:{id:'default',name:localStorage.getItem(legacyKey+'.name')||'春游海报'},board});
  }
  if(!legacy.length){localStorage.setItem(migrationKey,'done');return;}
  const source=localStorage.getItem(migrationKey)||uid();
  localStorage.setItem(migrationKey,source);
  $('boardLoadText').textContent='正在将此浏览器保存的工程移入本机项目库…';
  const ids=new Map(),snapshots=new Map();
  for(const {meta,board} of legacy){
    const key=meta.id==='default'?legacyKey:'codex-canvas.project.'+meta.id;
    board.lanes=board.lanes.filter(l=>!localStorage.getItem(key+'.removed.'+l.id));
    for(const lane of board.lanes){
      if(lane.kind!=='chatgpt'||lane.shareImport||lane.nodes.length)continue;
      if(!snapshots.has(lane.id))snapshots.set(lane.id,legacyGPTRecord(lane.id).then(record=>record&&saveGPTImages(record)));
      const record=await snapshots.get(lane.id);
      if(record)showGPTRecord(lane,record);
      else lane.warning='旧快照在此浏览器里不可用';
    }
    const starter=meta.id==='default'&&meta.name==='春游海报'&&!board.draft&&board.lanes.length===seed.lanes.length&&
      board.lanes.every((l,i)=>l.id===seed.lanes[i].id&&l.title===seed.lanes[i].title&&JSON.stringify(l.nodes)===JSON.stringify(seed.lanes[i].nodes));
    const result=await api('project-migrate',{id:meta.id,source,name:meta.name,board,starter});
    ids.set(meta.id,result.id);
  }
  const active=ids.get(requested||localStorage.getItem(activeKey)||'default');
  if(active)await api('project-activate',{id:active});
  localStorage.setItem(migrationKey,'done');
  return active;
}
function storageStatus(label,error=false){
  $('storage').textContent=label;$('storage').classList.toggle('save-error',error);
}
let cameraSaveTimer=0,promptSaveTimer=0;
function scheduleCameraSave(){
  clearTimeout(cameraSaveTimer);
  // The previous write may still be in flight. A new gesture supersedes this
  // camera-only save, but pagehide and explicit edits still flush immediately.
  const timer=cameraSaveTimer=setTimeout(async ()=>{
    if(saving)await saving;
    // A second drag can outlast the previous debounce. clearGesture
    // restarts it on release, even if this timer has already fired.
    if(cameraSaveTimer===timer&&gesture?.kind!=='pan')save();
  },200);
}
function schedulePromptSave(){
  // Bound the unsaved interval even if the user types without a pause.
  if(promptSaveTimer)return;
  if(!saving&&!saveError)storageStatus('保存中…');
  promptSaveTimer=setTimeout(save,160);
}
function flushScheduledSave(){
  if(cameraSaveTimer||promptSaveTimer||(gesture?.kind==='pan'&&gesture.moved))save();
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushScheduledSave();});
window.addEventListener('pagehide',flushScheduledSave);
function save(){
  clearTimeout(cameraSaveTimer);cameraSaveTimer=0;
  clearTimeout(promptSaveTimer);promptSaveTimer=0;
  savePending=true;
  if(!saving)saving=Promise.resolve().then(flushSnapshots);
  return saving;
}
window.addEventListener('beforeunload',event=>{
  flushScheduledSave();
  if(!saving&&!saveError)return;
  event.preventDefault();event.returnValue='';
});
async function flushSnapshots(){
  try{
    while(savePending){
      savePending=false;
      const snapshot=JSON.stringify(boardSnapshot());
      if(snapshot===lastSaved)continue;
      storageStatus('保存中…');
      projectMeta=await writeProject(projectMeta,snapshot);lastSaved=snapshot;
      if(coachPanel)queueMicrotask(function notifySaved(){
        // A previous save can finish mid-pinch. Keep the write immediate, but
        // let the view settle before parsing the latest committed snapshot.
        if(snapshot!==lastSaved)return;
        if(overviewZoomTimer||panActive())setTimeout(notifySaved,160);
        else coachPanel.savedSnapshot(snapshot);
      });
    }
    saveError='';
    if(!promptSaveTimer)storageStatus('本机保存');
    return true;
  }catch(error){
    saveError=error?.message||'存储空间不足';storageStatus('工程未保存',true);$('storage').title=saveError;return false;
  }finally{saving=null;}
}
function notice(text,undo){
  const toast=$('toast');toast.textContent=text;toast.className='show';
  if(undo){const b=document.createElement('button');b.textContent='撤销';b.onclick=undo;toast.append(b);}
  clearTimeout(timer);timer=setTimeout(()=>toast.className='',undo?8500:4200);
}
const findNode = id => {for(const lane of state.lanes){const node=lane.nodes.find(n=>n.id===id)||lane.referenceCopies?.find(n=>n.id===id);if(node)return {lane,node};}return null;};
const nodeCode = (lane,node) => {
  const index=lane.nodes.indexOf(node);
  if(index>=0)return lane.code+(index+1);
  const source=findNode(node.sourceId||node.id);
  return source&&source.lane.nodes.includes(source.node)?source.lane.code+(source.lane.nodes.indexOf(source.node)+1):lane.code+'·引用';
};
const targetCode = id => {const hit=findNode(id);return hit?nodeCode(hit.lane,hit.node):'来源';};
const selected=(id,index=0)=>state.selected.some(r=>r.id===id && r.index===index);
function resolveReference({id,index}){
  const saved=state.draft?.redo?.references.find(r=>r.id===id&&r.index===index);
  if(saved)return {...saved,node:{title:saved.title},lane:findNode(id)?.lane};
  const hit=findNode(id),asset=hit?.node.assets[index],file=hit?.node.file;
  if(asset||artifactFilename(file?.url))return {...hit,id,index,asset,file};
  if(!hit||hit.node.assets.length||file||!isConversationContent(hit.node))return;
  const text=cardPreview(hit.lane,hit.node);
  if(text?.trim())return {...hit,id,index,text};
}
function selection(){return state.selected.map(resolveReference).filter(Boolean);}
// Never retry an old tab's save, upload or rating against a different member.
async function connectBoard({opening=false}={}){
  const response=await fetch('/api/session',opening?{headers:{'X-Board-Open':'1'}}:undefined);
  if(!response.ok)throw Error('本地服务未连接');
  const info=await response.json();
  const scope=info.storageScope||'';
  if(storageScope!==undefined&&scope!==storageScope)
    throw Error('本地画布已切换数据目录。请重新打开画布。');
  if(managedBoard&&(info.version!==managedBoard.version||info.instance!==managedBoard.instance))
    throw Error('团队版已更新，请重新打开画板。');
  if(storageScope===undefined&&info.teamUpdates)managedBoard=info;
  storageScope=scope;
  session=info.token;
  return info;
}
async function api(endpoint,body,renew=true,signal){
  if(!session)await connectBoard();
  const payload=endpoint==='project-write'&&typeof body==='string'?body:JSON.stringify(body);
  const r=await fetch('/api/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-Board-Token':session},body:payload,signal});
  if(r.status===403&&renew){session='';return api(endpoint,body,false,signal);}
  if(r.ok&&['gpt-image','pinterest-edit-image','clipboard-attachment'].includes(endpoint))return r.blob();
  if(r.ok&&endpoint==='pinterest-browse'&&r.headers.has('X-Canvas-Frame')){
    return {...JSON.parse(decodeURIComponent(r.headers.get('X-Canvas-Frame'))),blob:await r.blob()};
  }
  const result=await r.json();if(!r.ok)throw Object.assign(Error(result.error || '连接失败'),{rejected:true});return result;
}
function refreshPromptLibrary(){
  if(!promptRead)promptRead=api('prompt-library-read',{projectId}).then(next=>{
    if(next.revision>=sharedPrompts.revision)sharedPrompts=next;
  }).finally(()=>{promptRead=null;});
  return promptRead;
}
async function writePromptLibrary({entries,categories}){
  const next=await api('prompt-library-write',{revision:sharedPrompts.revision,entries,categories});
  if(next.revision>=sharedPrompts.revision)sharedPrompts=next;
  if(!assetPanel.inert&&assetPanel.dataset.mode!=='pinterest')renderAssets();
}
let disposeReader;
function showDialog(title,html,variant=''){
  disposeReader?.();
  disposeReader=null;
  addDialogMotion.set(false);
  $('modal').className=variant;$('dialogTitle').textContent=title;$('dialogBody').innerHTML=html;
  // Keep the close button keyboard accessible without focusing it on entry.
  const body=$('dialogBody');
  // The label previews in place. The adjacent action always saves the original.
  for(const link of body.querySelectorAll('.reply-prose a.detail-file[download]')){
    const download=document.createElement('a');
    download.className='reply-download';
    download.href=link.href;
    download.download=link.download;
    download.title='下载原文件';
    download.setAttribute('aria-label','下载原文件 '+link.download);
    link.title='在画布中预览';
    const pair=document.createElement('span');
    pair.className='reply-file-pair';
    link.replaceWith(pair);
    pair.append(link,download);
  }
  const reading=$('modal').matches('.message-reader,.text-reader,.node-detail')||!!body.querySelector('.turn-list');
  // All content viewers share one surface, regardless of the asset type or entry point.
  $('modal').classList.toggle('reading-detail',reading);
  body.toggleAttribute('autofocus',reading);
  if(reading)body.tabIndex=-1;else body.removeAttribute('tabindex');
  if(!$('modal').open)$('modal').showModal();
  if(reading)body.focus({preventScroll:true});
  return body;
}
$('close').onclick=()=>$('modal').close();
$('modal').addEventListener('close',()=>{
  if($('modal').open)return;
  disposeReader?.();
  disposeReader=null;
  $('dialogBody').querySelector('.audio-card audio,.pin-media video')?.pause();
});
$('modal').addEventListener('click',e=>{if(e.target===$('modal')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
const viewport=$('viewport'), world=$('world'), composer=$('composer'), menu=$('actionMenu');
const composerFrame=$('composerFrame');
// One form and one set of listeners. Only the board draft belongs in persisted state.
let imageComposer=null;
const composerContext=()=>imageComposer||state;
const composerBusy=()=>busy||Boolean(imageComposer?.busy);
const composerRefs=()=>imageComposer?[imageComposer.source,...imageComposer.selected.slice(1).map(resolveReference).filter(Boolean)]:selection();
// An edited image or expansion guide is sent immediately after the original.
const attachmentLimit=(ctx=composerContext())=>ctx.guideImage?11:12;
function composerChanged(){
  renderPanel();
  if(!imageComposer)save();
}
const cutDraftWire=$('cutDraftWire');
const textEditor=$('canvasTextEditor'),textInput=$('canvasText');
let textTool=false,textDraft=null;
const gridStep=Number.parseFloat(getComputedStyle(viewport).getPropertyValue('--canvas-grid-step'));
const WIDTH=216, MAX_ZOOM=8;
const PORTRAIT_WIDTH=144, PHOTO_HEIGHT=240, MAX_PHOTO_HEIGHT=312;
const INITIAL={A1:[0,24],A2:[292,24],A3:[584,24],B1:[0,365],B2:[292,365],C1:[894,166]};
const borderColors={
  red:['红色','#ff5258'],orange:['橙色','#ff9b45'],yellow:['黄色','#ffd427'],
  green:['绿色','#45d367'],blue:['蓝色','#2298fd'],purple:['紫色','#d646ef'],gray:['灰色','#aaaab0']
};
const nodeClipboardType='application/x-project-canvas-nodes+json';
let canvasPointer=null;
state.positions ||= {};
const firstVisit=!state.camera;
state.camera ||= {x:60,y:75,z:1};
let gesture=null, pendingMenu=null, hand=false, space=false, previewEnd=null;
const camera=state.camera;
// Only the rendered view moves on hover. Autosave and project copies continue
// to use the committed camera, even during an unrelated history refresh.
let conversationPreview=null,conversationHoverTimer=0,conversationArrival=null;
const imageLens=mountImageLens(viewport,()=>hand||space||pendingMenu||textTool||panActive()||overviewZoomTimer);
// Keep the 15px prompt readable at 12px and use the available width on small canvases.
let minComposerScale=.8;
const composerScale=()=>clamp(camera.z,minComposerScale,1);
let syncedZoom=null,paintedZoom=null;
const nearbyImages=new Set();
function loadBoardImage(image,original=false,z=conversationPreview?.view.z??camera.z){
  const {boardSrc,boardPreview}=image.dataset;
  if(!boardSrc||image.getAttribute('src')===boardSrc)return;
  // Use the actual fitted edge for tall cards without promoting every thumbnail.
  const full=original||!boardPreview||z>=Number(image.dataset.previewZoom||1.75)||
    Number(image.dataset.displayEdge||PHOTO_HEIGHT)*z*devicePixelRatio>Number(image.dataset.previewEdge);
  const src=full?boardSrc:boardPreview;
  if(image.getAttribute('src')===src)return;
  image.onerror=full?null:()=>loadBoardImage(image,true);
  image.src=src;
}
// Warm only already loaded card previews. Leave originals and offscreen
// resources alone; a zoom, pan or project change can invalidate the queue.
const decodedPreviews=new WeakSet();
let previewIdle=0;
function warmNearbyPreviews(){
  if(previewIdle||camera.z>.25||overviewZoomTimer||panActive()||document.hidden||!window.requestIdleCallback)return;
  previewIdle=requestIdleCallback(async ()=>{
    const seen=new Set();
    for(const image of nearbyImages){
      if(camera.z>.25||overviewZoomTimer||panActive()||document.hidden)break;
      if(decodedPreviews.has(image)||!image.isConnected||!image.complete||!image.naturalWidth||
        !image.dataset.boardPreview||image.getAttribute('src')!==image.dataset.boardPreview)continue;
      decodedPreviews.add(image);
      if(seen.has(image.src))continue;
      seen.add(image.src);
      try{await image.decode();}catch{/* Replaced or upgraded while decoding. */}
    }
    previewIdle=0;
  });
}
world.addEventListener('load',e=>{
  if(e.target.dataset.boardPreview)warmNearbyPreviews();
},true);
const imageObserver=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting||!target.isConnected){nearbyImages.delete(target);continue;}
    nearbyImages.add(target);
    if(!conversationPreview?.frame)loadNearbyBoardImage(target);
  }
  warmNearbyPreviews();
},{root:viewport,rootMargin:'240px'});
let elements=new Map(),frames=new Map();
const dustRestoring=new Set(),nodeUndo=[];
let laneLayers=new Map();
const nodeElement=id=>elements.get(id);
const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
const worldAt=(x,y)=>({x:(x-camera.x)/camera.z,y:(y-camera.y)/camera.z});
const screenAt=(p,view=camera)=>({x:p.x*view.z+view.x,y:p.y*view.z+view.y});
const pointerAt=e=>{const r=viewport.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
const position=(id)=>state.positions[id];
const groupPad={x:36,top:98,uploadTop:64,bottom:47};
// Pending cards exist only on the board. The transcript and reference picker use real events.
const boardRows=new WeakMap();
const liveGenerations=new WeakMap(),pendingResultWaves=new Set();
const boardOpenedAt=Date.now()/1000;
function awaitingResult(status){return status==='inProgress'||status==='confirming';}
const latestTurnActivity=new WeakMap();
const composingTurns=new WeakMap();
const isComposing=(lane,id)=>Boolean(id&&composingTurns.get(lane)===id);
const activityCopy={
  composing:{zh:'正在合成扩图',en:'Compositing...'},
  expanding:{zh:'正在生图',en:'Generating...'},
  thinking:{zh:'正在思考',en:'Thinking...'},
  analyzing:{zh:'正在分析',en:'Analyzing...'},
  computing:{zh:'正在执行命令',en:'Computing...'},
  processing:{zh:'正在处理',en:'Processing...'},
  generating:{zh:'正在生成图像',en:'Generating...'},
  finishing:{zh:'正在整理最终回复',en:'Almost...'},
};
function taskActivity(lane,turnId){
  if(isComposing(lane,turnId))return activityCopy.composing;
  const latest=latestTurnActivity.get(lane);
  if(lane.expansions?.[turnId]&&latest?.id===turnId&&(latest.imageGenerating||latest.activity==='generating'))return activityCopy.expanding;
  if(latest&&latest.id===turnId&&Object.hasOwn(activityCopy,latest.activity))return activityCopy[latest.activity];
  // Older history responses still expose image generation as a pending card.
  const generating=lane.nodes.some(n=>n.turnId===turnId&&n.kind==='generatedImage'&&
    awaitingResult(n.status)&&!n.assets.length&&n.reply==='正在生成…');
  return generating?activityCopy.generating:activityCopy.thinking;
}
function rememberTurnActivity(lane,next){
  if(!next?.id)return false;
  if(lane.turnControl?.confirmed&&lane.turnControl.turnId===next.id&&awaitingResult(next.status)){
    next={...next,status:'interrupted',canSteer:false,imageGenerating:false};
  }
  const previous=latestTurnActivity.get(lane);
  if(previous?.observedAt>(next.observedAt??0))return false;
  latestTurnActivity.set(lane,next);
  return previous?.id!==next.id||previous.status!==next.status||previous.canSteer!==next.canSteer||previous.activity!==next.activity||
    previous.imageGenerating!==next.imageGenerating||previous.imageStartedAtMs!==next.imageStartedAtMs||
    previous.note!==next.note||JSON.stringify(previous.stepStates)!==JSON.stringify(next.stepStates)||previous.steps?.join('\n')!==next.steps?.join('\n');
}
function pendingTitle(lane,turnId){return '已发送 · '+taskActivity(lane,turnId).zh;}
function projectLane(l){
  if(l.shareImport){
    const reason=l.shareImport.error;
    return [{id:l.id+'~pending~import',pending:true,assets:[],title:reason?'导入失败':'导入中',settled:Boolean(reason),reason}];
  }
  const job=l.generation, turns=new Map(), rows=[];
  const active=latestTurnActivity.get(l);
  const stopped=l.turnControl?.confirmed?l.turnControl:null;
  for(const node of l.nodes){
    if(!node.turnId)continue;
    if(!turns.has(node.turnId))turns.set(node.turnId,{});
    const turn=turns.get(node.turnId);
    turn.last=node;
    if(node.file||node.kind==='assistantText'&&isConversationContent(node)&&node.reply?.trim())turn.output=true;
    if(node.kind==='generatedImage'){
      // One Sunburst render per turn. A stale activity poll must not add a
      // second spinner after the image or its explicit error has arrived.
      if(node.title?.startsWith('Sunburst')&&(node.assets.length||node.imageFailed))turn.sunburstSettled=true;
      if(node.assets.length||node.expansionIssue)turn.output=true;
      else if(node.imageFailed)turn.imageFailed=true;
      else if(node.reply==='正在生成…')turn.imagePending=true;
    }
  }
  function slot(key,title,turnId,queued=false){
    return {id:l.id+'~pending~'+key,title,turnId,queued,pending:true,assets:[]};
  }
  for(const node of l.nodes){
    const current=job?.turnId===node.turnId&&node.turnId;
    const status=current?job.status:node.status;
    const running=awaitingResult(status)&&node.turnId!==stopped?.turnId;
    const turn=turns.get(node.turnId);
    if(node.imageFailed){
      rows.push({...node,pending:true,settled:true,title:'图片生成失败',reason:node.title?.startsWith('Sunburst')?node.reply:node.reason});
      continue;
    }
    if(running&&node.kind==='generatedImage'&&!node.assets.length&&node.reply==='正在生成…'){
      rows.push({...node,pending:true,title:pendingTitle(l,node.turnId)});
    }else rows.push(node);
    if(!running||turn?.last!==node||turn.imagePending||turn.sunburstSettled||turn.output&&!(active?.id===node.turnId&&active.imageGenerating))continue;
    rows.push(slot((current&&job.slotKey)||node.turnId,pendingTitle(l,node.turnId),node.turnId));
  }
  if(job?.turnId&&job.turnId!==stopped?.turnId&&awaitingResult(job.status)&&!turns.has(job.turnId)){
    rows.push(slot(job.slotKey||job.turnId,pendingTitle(l,job.turnId),job.turnId));
  }
  const ended={failed:'处理失败',interrupted:'处理已中断',completed:'本轮已结束，暂无输出'};
  if(stopped){
    rows.push({id:stopped.nodeId,title:stopped.mode==='pause'?'已暂停':'处理已中断',
      turnId:stopped.turnId,paused:stopped.mode==='pause',pending:true,settled:true,assets:[]});
  }
  if(job?.turnId&&job.turnId!==stopped?.turnId&&ended[job.status]&&!turns.get(job.turnId)?.output&&!turns.get(job.turnId)?.imageFailed){
    rows.push({...slot(job.slotKey||job.turnId,ended[job.status],job.turnId),settled:true,reason:job.error});
  }
  for(const q of l.queued||[]){
    rows.push(slot(q.slotKey||q.at,'已发送 · 排队中',null,true));
  }
  return rows;
}
function allBoardNodes(l){return boardRows.get(l)||l.nodes;}
function isConversationContent(node){
  return node.kind!=='assistantText'||(node.title!=='Codex · 进度'&&node.title!=='Codex · 计划');
}
function layoutNodes(l){
  return allBoardNodes(l).filter(n=>isConversationContent(n)&&(l.kind==='upload'||!l.imagesOnly||n.assets.length||n.expansionIssue||filePreviewKind(n.file?.ext)==='image'||n.pending));
}
const inlineRows=new Map(), equivalentImages=new Map(), inlineUploads=new Set();
const recentNodeLimit=30;
const foldedRows=new Map();
function visibleNodes(l){
  return foldedRows.get(l)||(inlineRows.get(l)||layoutNodes(l)).filter(n=>!Object.hasOwn(state.removedNodes||{},n.id));
}
// Apply the window after filtering, inline references and removal, without
// changing source nodes, stable numbering, transcript or generation context.
function reconcileFoldedRows(){
  foldedRows.clear();
  for(const lane of state.lanes){
    if(!lane.folded||lane.kind==='upload')continue;
    const rows=visibleNodes(lane);
    if(rows.length<=recentNodeLimit)continue;
    foldedRows.set(lane,rows.slice(-recentNodeLimit));
    if(!state.draft&&state.selected.length){
      const hidden=new Set(rows.slice(0,-recentNodeLimit).map(n=>n.id));
      state.selected=state.selected.filter(r=>!hidden.has(r.id));
    }
  }
}
function reconcileBoardRows(l,pendingPositions){
  const rows=projectLane(l);
  boardRows.set(l,rows);
  if(!pendingPositions.length)return;
  const liveIds=new Set(rows.map(n=>n.id));
  const prefix=l.id+'~pending~';
  for(const id of pendingPositions){
    if(!id.startsWith(prefix)||liveIds.has(id))continue;
    const key=id.slice(prefix.length);
    const turn=l.generation?.slotKey===key?l.generation.turnId:key;
    const belongs=n=>n.turnId===turn;
    const result=rows.find(n=>belongs(n)&&n.kind==='generatedImage'&&(n.pending||n.assets.length))
      ||rows.findLast(n=>belongs(n)&&n.kind==='assistantText'&&isConversationContent(n));
    if(result&&(!l.grid||l.pinned?.includes(id))){
      state.positions[result.id]=position(id);
      if(l.pinned?.includes(id)&&!l.pinned.includes(result.id))l.pinned.push(result.id);
    }
    if(l.pinned)l.pinned=l.pinned.filter(p=>p!==id);
    delete state.positions[id];
  }
}
let collectionForNode=new Map();
function laneContents(l){
  const nodes=visibleNodes(l),group=collectionForNode.get(nodes[0]?.id);
  if(group&&!group.referenceGroup&&!group.colorTag&&nodes.every(n=>collectionForNode.get(n.id)===group))return nodes;
  return nodes.filter(n=>!collectionForNode.has(n.id));
}
const lanePitch=WIDTH+66;
const laneWidth=cols=>groupPad.x*2+cols*lanePitch-66;
const laneColumns=l=>clamp(Math.floor(((l.frameWidth||laneWidth(3))-2*groupPad.x+66)/lanePitch+.0001),3,6);
// A taller portrait can consume the gap between two single-image uploads.
// Compress only the facing margins, never shift a saved origin or pinned card.
let compactUploadTops=new Set(),compactUploadBottoms=new Set();
const tightUpload={top:44,bottom:16};
function fitUploadMargins(changed){
  if(changed&&!state.lanes.some(l=>l.kind==='upload'&&changed.has(l.id)))return changed;
  const stack=[];
  for(const l of state.lanes){
    if(l.kind!=='upload'||l.nodes.length!==1)continue;
    const {id}=l.nodes[0],p=position(id);
    if(!p||!nodeElement(id)?.dataset.photoWidth||collectionForNode.has(id))continue;
    stack.push({lane:l,id,x:p.x,y:p.y});
  }
  stack.sort((a,b)=>a.y-b.y);
  const tops=new Set(),bottoms=new Set();
  for(let i=0;i<stack.length;i++){
    const a=stack[i],height=cardHeight(a.id);
    if(height<=PHOTO_HEIGHT+24)continue;
    for(let j=i+1;j<stack.length;j++){
      const b=stack[j],gap=b.y-a.y-height;
      if(gap>=groupPad.bottom+groupPad.uploadTop)break;
      if(gap<tightUpload.top+tightUpload.bottom||Math.abs(a.x-b.x)>=WIDTH+2*groupPad.x)continue;
      tops.add(b.lane.id);bottoms.add(a.lane.id);
    }
  }
  if(changed){
    changed=new Set(changed);
    for(const set of [tops,bottoms,compactUploadTops,compactUploadBottoms]){
      for(const id of set)changed.add(id);
    }
  }
  compactUploadTops=tops;compactUploadBottoms=bottoms;
  return changed;
}
function groupBounds(l,nodes=laneContents(l)){
  const topPad=l.kind==='upload'?(compactUploadTops.has(l.id)?tightUpload.top:groupPad.uploadTop):groupPad.top;
  const bottomPad=compactUploadBottoms.has(l.id)?tightUpload.bottom:groupPad.bottom;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const n of nodes){
    const p=position(n.id);if(!p)continue;
    left=Math.min(left,p.x);top=Math.min(top,p.y);
    right=Math.max(right,p.x+WIDTH);bottom=Math.max(bottom,p.y+(cardHeight(n.id)||155));
  }
  if(!Number.isFinite(left)){const a=l.origin||{x:0,y:0};return {x:a.x-groupPad.x,y:a.y-topPad,w:l.frameWidth||WIDTH+2*groupPad.x,h:topPad+43};}
  if(l.frameWidth&&l.origin){left=Math.min(left,l.origin.x);right=Math.max(right,l.origin.x+l.frameWidth-2*groupPad.x);}
  return {x:left-groupPad.x,y:top-topPad,w:right-left+groupPad.x*2,h:bottom-top+topPad+bottomPad};
}
function newGroupOrigin(){
  return {x:boardBoxes().reduce((right,b)=>Math.max(right,b.x+b.w+100),0),y:55};
}
function imageCopyOrigin(id,source){
  // Inline uploads may be displayed in a different lane from the stored asset.
  const displayed=nodeElement(id)?.dataset.lane;
  const owner=state.lanes.find(l=>l.id===displayed)||source;
  const collection=[...$('collections').children].find(el=>!el.hidden&&el.members.includes(id));
  const anchor=collection
    ?{x:collection.offsetLeft,y:collection.offsetTop,w:collection.offsetWidth,h:collection.offsetHeight}
    :groupBounds(owner);
  const width=WIDTH+2*groupPad.x;
  // Reserve the full caption and maximum preview height before the image decodes.
  const height=groupPad.uploadTop+24+MAX_PHOTO_HEIGHT+groupPad.bottom;
  const boxes=boardBoxes().sort((a,b)=>a.y-b.y);
  const top=anchor.y+anchor.h+collectionGap;
  let best;
  for(let x=anchor.x;x+width<=anchor.x+Math.max(width,anchor.w);x+=width+collectionGap){
    let y=top;
    for(const b of boxes){
      if(b.y>=y+height+collectionGap)break;
      if(x+width+collectionGap<=b.x||x>=b.x+b.w+collectionGap)continue;
      y=Math.max(y,b.y+b.h+collectionGap);
    }
    if(!best||y<best.y)best={x,y};
    if(y===top)break;
  }
  return {x:best.x+groupPad.x,y:best.y+groupPad.uploadTop};
}
function boardBoxes(){
  const boxes=state.lanes.filter(l=>!frames.get(l.id)?.hidden).map(l=>groupBounds(l));
  for(const frame of $('collections').children){
    if(!frame.hidden)boxes.push({x:frame.offsetLeft,y:frame.offsetTop,w:frame.offsetWidth,h:frame.offsetHeight});
  }
  return boxes;
}
function generationBadge(l){
  const job=l.generation;
  if(!job||job.outputId)return '';
  if(job.status==='completed'&&!job.outputId&&l.nodes.some(n=>n.turnId===job.turnId&&n.kind==='assistantText'&&isConversationContent(n)&&n.reply))return '';
  const prefix=l.nodes.filter(n=>n.turnId===job.turnId&&n.kind==='inputImage'&&n.assets.length).length;

  const labels={confirming:'正在同步状态…',inProgress:'Codex 处理中…',queued:'已发送 · 排队中',completed:'本轮已结束 · 未收到输出',failed:'本轮生成失败',interrupted:'本轮生成已中断'};
  if(isComposing(l,job.turnId))labels.inProgress=labels.confirming='正在合成扩图…';
  return '<span class="group-count" role="status" title="'+escape(job.error||'')+'">'+(prefix?prefix+' 张参考图 · ':'')+escape(labels[job.status]||'等待生成')+'</span>';
}
const groupIcon=name=>'<span class="group-icon" aria-hidden="true"><img src="assets/group-'+name+'.svg" alt=""></span>';
// Snapshot origins are navigation only. Never use them for sync, rename or sends.
const conversationOrigin=l=>l.threadId||(l.kind==='real'&&l.snapshotThreadId);
function frameHtml(l,displayName){
  const upload=l.kind==='upload';
  const title=escape(displayName),original=escape(l.title);
  const heading=l.threadId
    ?'<button type="button" class="group-title-button" data-rename-thread title="'+original+' · 点击重命名" aria-label="重命名对话：'+title+'">'+title+'</button>'
    :'<strong title="'+original+'">'+title+'</strong>';
  const remove='<button type="button" data-remove-group aria-label="从画布移除「'+title+'」">移出画布</button>';
  const sourceId=conversationOrigin(l);
  const source=sourceId?'<a href="codex://threads/'+encodeURIComponent(sourceId)+'" aria-label="打开 Codex 原对话">'+groupIcon('terminal')+'Codex</a>':'';
  const stream=l.threadId||l.kind==='real'||l.kind==='chatgpt'?'<button data-stream>'+groupIcon('chat')+'对话流</button>':'';
  const empty=l.imagesOnly?'这条对话暂无可展示的图片':'暂无消息';
  const actions=l.shareImport
    ?(l.shareImport.error?'<button data-retry-share>重新导入</button>':'')
    :stream+'<button data-images-only aria-pressed="'+Boolean(l.imagesOnly)+'" title="切换当前对话的文字显示">'+groupIcon('image')+'只看图片</button>'+source;
  const foldLabel=l.folded?'展开全部节点':'折叠对话，仅显示最新 '+recentNodeLimit+' 个节点';
  const fold='<button type="button" data-fold-lane aria-pressed="'+Boolean(l.folded)+'" aria-label="折叠对话" title="'+foldLabel+'"><span aria-hidden="true"></span></button>';
  return '<section class="group-frame'+(upload?' upload-frame':'')+'" aria-label="'+title+'" data-group="'+escape(l.id)+'"><div class="group-bar" data-grip><span class="group-mark" aria-hidden="true">⠿</span>'+heading+generationBadge(l)+(upload?remove:fold)+'</div>'+
    (upload?'':'<div class="group-actions">'+actions+remove+'</div>')+
    (!visibleNodes(l).length?'<span class="group-empty">'+empty+'</span>':'')+
    (upload?'':['left','right'].map(side=>'<button class="lane-resize '+side+'" data-resize-lane="'+side+'" aria-label="'+(side==='left'?'左':'右')+'侧调整会话宽度" title="拖动调整宽度 · 每行 3–6 个节点"></button>').join(''))+'</section>';
}
function positionFrames(movedLanes){
  movedLanes=fitUploadMargins(movedLanes);
  for(const frame of $('collections').children){
    const refs=frame.classList.contains('reference-group');
    const units=collectionUnits(frame.members,refs||Boolean(frame.dataset.colorTag));
    frame.hidden=!units.length;
    if(!units.length)continue;
    const b=enclosingBox(units.map(unit=>unit.box)),pad=20;
    if(refs)frame.style.setProperty('--group-layer',Math.max(...units.flatMap(unit=>unit.members.map(id=>laneLayers.get(nodeElement(id)?.dataset.lane)||0))));
    const top=refs?64:pad;
    Object.assign(frame.style,{left:b.x-pad+'px',top:b.y-top+'px',width:b.w+2*pad+'px',height:b.h+top+pad+'px'});
  }
  for(const l of state.lanes){
    const el=frames.get(l.id);if(!el)continue;
    if(movedLanes&&!movedLanes.has(l.id))continue;
    const item=conversationIndex.get(l.id);if(item)item.bounds=null;
    el.classList.toggle('compact-upload-top',compactUploadTops.has(l.id));
    const nodes=laneContents(l);
    el.hidden=!nodes.length&&layoutNodes(l).length>0;
    const b=groupBounds(l,nodes);
    Object.assign(el.style,{left:b.x+'px',top:b.y+'px',width:b.w+'px',height:b.h+'px'});
  }
}
function detachGroup(l){
  const ids=new Set(allBoardNodes(l).map(n=>n.id));
  state.lanes=state.lanes.filter(other=>other.id!==l.id);
  state.selected=state.selected.filter(r=>!ids.has(r.id));
  if(ids.has(state.draft?.textSource)){state.draft=null;state.prompt='';}
  if(ids.has(state.parent)){state.parent=null;state.draft=null;}
  if(ids.has(state.last))state.last=null;
  for(const other of state.lanes){
    if(ids.has(other.parent))other.parent=null;
    if(other.sources)other.sources=other.sources.filter(r=>!ids.has(r.id));
  }
  for(const id of ids)delete state.positions[id];
}
function removeGroup(l){
  if(busy)return;
  const index=state.lanes.indexOf(l),ids=new Set(allBoardNodes(l).map(n=>n.id));
  const locations=Object.fromEntries([...ids].map(id=>[id,position(id)]).filter(([,p])=>p));
  const links=state.lanes.filter(x=>ids.has(x.parent)||x.sources?.some(r=>ids.has(r.id)))
    .map(x=>({id:x.id,parent:x.parent,sources:x.sources?.map(r=>({...r}))}));
  detachGroup(l);closeMenu();update();
  notice('已从画布移除「'+l.title+'」',()=>{
    if(state.lanes.some(x=>x.id===l.id||l.threadId&&x.threadId===l.threadId||l.shareId&&x.shareId===l.shareId)){notice('这条对话已在画布上');return;}
    if(state.lanes.some(x=>x.code===l.code))l.code=nextCode();
    state.lanes.splice(Math.min(index,state.lanes.length),0,l);Object.assign(state.positions,locations);
    for(const link of links){
      const other=state.lanes.find(x=>x.id===link.id);if(!other)continue;
      if(link.parent&&ids.has(link.parent))other.parent=link.parent;
      if(link.sources)other.sources=link.sources.filter(r=>findNode(r.id));
    }
    update();notice('已恢复「'+l.title+'」');
    if(l.shareImport&&!l.shareImport.error)void readShareIntoLane(l);
  });
}
function undoNodeRemoval(entry=nodeUndo.at(-1)){
  if(!entry||!nodeUndo.includes(entry)||busy||gesture||state.draft)return;
  nodeUndo.splice(nodeUndo.indexOf(entry),1);
  const entries=entry.filter(({id})=>findNode(id)&&Object.hasOwn(state.removedNodes,id));
  if(!entries.length)return;
  for(const {id,dust} of entries){
    delete state.removedNodes[id];
    if(dust)dustRestoring.add(id);
  }
  update();
  for(const {id,dust} of entries){
    if(!dust)continue;
    const card=nodeElement(id);
    const reveal=()=>{dustRestoring.delete(id);nodeElement(id)?.classList.remove('dust-restoring');};
    if(card)dust.play(true,card,reveal);else reveal();
  }
  notice(entries.length===1?'已恢复节点':'已恢复 '+entries.length+' 个节点');
}
function removeSelectedNodes(){
  if(busy||gesture||state.draft)return false;
  const ids=state.selected.length?state.selected.map(r=>r.id):[document.activeElement?.dataset.node];
  const cards=[...new Set(ids)].filter(id=>findNode(id)&&nodeElement(id)&&!dustRestoring.has(id));
  const view=viewport.getBoundingClientRect();
  const onScreen=new Set(cards.filter(id=>{
    const box=nodeElement(id).getBoundingClientRect();
    return box.right>view.left&&box.left<view.right&&box.bottom>view.top&&box.top<view.bottom;
  }));
  const particleLimit=Math.min(3500,12000/Math.max(1,onScreen.size));
  const entry=[];
  for(const id of cards){
    const card=nodeElement(id);
    const dust=onScreen.has(id)?captureCardDust(card,particleLimit):null;
    (state.removedNodes||={})[id]=card.offsetHeight;
    entry.push({id,dust});
  }
  if(!entry.length)return false;
  const removed=new Set(entry.map(e=>e.id));
  state.selected=state.selected.filter(r=>!removed.has(r.id));
  if(removed.has(state.last))state.last=null;
  lastTap=null;
  nodeUndo.push(entry);
  if(nodeUndo.length>12)nodeUndo.shift();
  closeMenu();update();viewport.focus({preventScroll:true});
  for(const {dust} of entry)dust?.play();
  notice(entry.length===1?'已从画布移除节点':'已从画布移除 '+entry.length+' 个节点',()=>undoNodeRemoval(entry));
  return true;
}
$('groups').addEventListener('click',e=>{
  const button=e.target.closest('.group-actions button,[data-remove-group],[data-rename-thread],[data-fold-lane]');if(!button)return;
  const l=state.lanes.find(x=>x.id===button.closest('[data-group]').dataset.group);
  if(!l)return;
  if(button.hasAttribute('data-rename-thread')){renameThread(l);return;}
  if(button.hasAttribute('data-fold-lane')){
    l.folded=!l.folded;
    closeMenu();update();
    if(e.detail===0)frames.get(l.id)?.querySelector('[data-fold-lane]')?.focus({preventScroll:true});
    return;
  }
  if(button.hasAttribute('data-retry-share')){void readShareIntoLane(l);return;}
  if(button.hasAttribute('data-stream')){showTranscript(l);return;}
  if(button.hasAttribute('data-images-only')){
    setGroupFilter(l,!l.imagesOnly);closeMenu();update();return;
  }
  removeGroup(l);
});
const renamingThreads=new Set();
function renameThread(lane){
  const id=lane.threadId;
  if(!id||renamingThreads.has(id))return;
  closeCanvasMenus();
  showDialog('重命名对话',`<form id="threadRenameForm">
    <div class="project-name-field"><label for="threadRenameName">对话名称</label>
    <input id="threadRenameName" autocomplete="off" required></div>
    <div class="project-actions"><button class="project-primary" type="submit">保存</button>
    <button class="dialog-secondary" type="button">取消</button></div>
    <p id="threadRenameStatus" role="status"></p></form>`,'canvas-dialog project-dialog');
  const modal=$('modal'),form=$('threadRenameForm'),input=$('threadRenameName'),status=$('threadRenameStatus');
  const submit=form.querySelector('[type=submit]');
  input.value=lane.title;input.focus();input.select();
  form.querySelector('[type=button]').onclick=()=>modal.close();
  input.oninput=()=>{input.setCustomValidity('');status.textContent='';};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(renamingThreads.has(id))return;
    const name=input.value.trim();
    if(!name){input.setCustomValidity('请输入对话名称');input.reportValidity();return;}
    if(name===lane.title){modal.close();return;}
    renamingThreads.add(id);
    input.readOnly=true;submit.disabled=true;status.textContent='正在保存到 Codex…';
    try{
      const result=await api('thread-rename',{id,name});
      for(const linked of state.lanes)if(linked.threadId===id)linked.title=result.name;
      renderBoard(true);renderPanel();
      if(modal.open&&form.isConnected){
        modal.close();
        frames.get(lane.id)?.querySelector('[data-rename-thread]')?.focus({preventScroll:true});
      }
      notice(await save()?'名称已保存到 Codex。侧栏若仍显示旧名，可重新打开 Codex。':'Codex 已改名，画布保存失败');
    }catch(error){
      if(modal.open&&form.isConnected){status.textContent='同步失败，请重试。'+error.message;input.focus();}
      else notice('对话改名失败：'+error.message);
    }finally{
      renamingThreads.delete(id);input.readOnly=false;submit.disabled=false;
    }
  };
}
function setGroupFilter(l,imagesOnly){
  const frame=groupBounds(l);
  l.origin={x:frame.x+groupPad.x,y:frame.y+groupPad.top};
  l.grid=true;l.pinned=[];l.imagesOnly=imagesOnly;
}
// CSS serializes fractional coordinates with reduced precision. Comparing
// those strings on every refresh dirties stationary cards and their wires.
const paintedPositions=new WeakMap();
function paintCardPosition(card,x,y){
  const last=paintedPositions.get(card);
  if(last?.x===x&&last?.y===y)return false;
  if(last?.x!==x)card.style.left=x+'px';
  if(last?.y!==y)card.style.top=y+'px';
  paintedPositions.set(card,{x,y});
  return true;
}
function placeNode(id,x,y){
  const pos=state.positions[id]||={x,y};pos.x=x;pos.y=y;
  const el=nodeElement(id);
  if(el)paintCardPosition(el,x,y);
}
function pinNode(id){
  const lane=state.lanes.find(l=>l.id===nodeElement(id)?.dataset.lane)||findNode(id)?.lane;
  if(!lane?.grid)return;
  lane.pinned||=[];
  if(!lane.pinned.includes(id))lane.pinned.push(id);
}
function enclosingBox(boxes){
  const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
  return {x,y,w:Math.max(...boxes.map(b=>b.x+b.w))-x,h:Math.max(...boxes.map(b=>b.y+b.h))-y};
}
function cardBox(id){
  return {...position(id),w:WIDTH,h:cardHeight(id)+12}; // Include the connector below the card.
}
function collectionUnits(ids,flat=false){
  const selected=new Set(ids),lanes=new Map();
  for(const id of ids){
    const lane=findNode(id)?.lane;
    if(!lane||!nodeElement(id))continue;
    if(!lanes.has(lane))lanes.set(lane,[]);
    lanes.get(lane).push(id);
  }
  const units=[];
  for(const [lane,members] of lanes){
    const nodes=visibleNodes(lane);
    if(!flat&&nodes.every(n=>selected.has(n.id)))units.push({members,lane,box:groupBounds(lane,nodes)});
    else for(const id of members)units.push({members:[id],box:cardBox(id)});
  }
  return units;
}
const collectionGap=32;
function tooClose(boxes){
  for(let i=0;i<boxes.length;i++){
    const a=boxes[i];
    for(let j=i+1;j<boxes.length;j++){
      const b=boxes[j];
      if(a.x<b.x+b.w+collectionGap-.5&&b.x<a.x+a.w+collectionGap-.5&&
         a.y<b.y+b.h+collectionGap-.5&&b.y<a.y+a.h+collectionGap-.5)return true;
    }
  }
  return false;
}
function gridLayout(items,origin,place,downColumns=false){
  if(!items.length)return;
  const cols=Math.ceil(Math.sqrt(items.length)),widths=Array(cols).fill(0);
  const rows=Array.from({length:Math.ceil(items.length/cols)},()=>[]);
  items.forEach((item,i)=>{
    const row=rows[downColumns?i%rows.length:Math.floor(i/cols)];
    const col=row.length;
    widths[col]=Math.max(widths[col],item.box.w);
    row.push(item);
  });
  let y=origin.y;
  for(const row of rows){
    let x=origin.x;
    row.forEach((item,col)=>{place(item,x,y);x+=widths[col]+collectionGap;});
    y+=Math.max(...row.map(item=>item.box.h))+collectionGap;
  }
}
function arrangeCollection(ids,force=false,flat=false){
  const units=collectionUnits(ids,flat);
  if(!units.length)return;
  const origin=enclosingBox(units.map(u=>u.box));
  let changed=false;
  for(const unit of units){
    const items=unit.members.map(id=>({id,box:cardBox(id)}));
    if(items.length<2||!force&&!tooClose(items.map(i=>i.box)))continue;
    gridLayout(items,enclosingBox(items.map(i=>i.box)),({id},x,y)=>{pinNode(id);placeNode(id,x,y);});
    unit.box=groupBounds(unit.lane,visibleNodes(unit.lane));changed=true;
  }
  if(!force&&!changed&&!tooClose(units.map(u=>u.box)))return;
  gridLayout(units,origin,(unit,x,y)=>{
    for(const id of unit.members){
      const p=position(id);pinNode(id);placeNode(id,p.x+x-unit.box.x,p.y+y-unit.box.y);
    }
  });
  return true;
}
function arrangeGroups(resized){
  const lanes=resized&&new Set([...resized].map(id=>nodeElement(id)?.dataset.lane));
  if(lanes&&(state.collections||[]).some(group=>group.members.some(id=>lanes.has(nodeElement(id)?.dataset.lane))))return arrangeGroups();
  for(const l of state.lanes){
    if((lanes&&!lanes.has(l.id))||!l.grid||!l.origin)continue;
    const pinned=new Set(l.pinned||[]);
    const nodes=l.tidied||inlineRows.has(l)||foldedRows.has(l)?visibleNodes(l).filter(n=>!collectionForNode.has(n.id)):layoutNodes(l);
    let y=l.origin.y;
    const cols=laneColumns(l);
    for(let i=0;i<nodes.length;i+=cols){
      let height=0;
      for(let col=0;col<cols&&i+col<nodes.length;col++){
        const id=nodes[i+col].id;
        const removedHeight=state.removedNodes?.[id];
        if(!removedHeight&&!pinned.has(id)&&!collectionForNode.has(id)){
          const x=l.origin.x+col*(WIDTH+66),p=position(id);
          if(!resized||p?.x!==x||p?.y!==y){placeNode(id,x,y);resized?.add(id);}
        }
        height=Math.max(height,cardHeight(id)||removedHeight||155);
      }
      y+=height+65;
    }
  }
  if(resized){positionFrames(lanes);updateMovedEdges(resized);return;}
  let changed=false;
  for(const group of state.collections||[])if(arrangeCollection(group.members,false,group.referenceGroup||group.colorTag))changed=true;
  positionFrames();
  drawEdges();
  if(changed)save();
}
function copyAssetNode(lane,node){
  const {title,kind,assets,activeAsset,pin,file,attachments,skills,part,parts,prompt,reply,createdAt}=node;
  return {...structuredClone({title,kind,assets,activeAsset,pin,file,attachments,skills,part,parts,prompt,reply,createdAt}),
    id:uid(),status:'asset',copiedAuthor:nodeAuthor(lane,node)};
}
function copyColorCollections(){
  if(!state.nodeBorderColors)return;
  const lanes=new Map(state.lanes.filter(lane=>lane.colorTag).map(lane=>[lane.colorTag,lane]));
  const copied=new Map([...lanes].map(([color,lane])=>[color,new Set(lane.nodes.map(node=>node.colorSourceId))]));
  const sources=new Map();
  for(const lane of state.lanes){
    for(const node of visibleNodes(lane)){
      const color=state.nodeBorderColors[node.id];
      if(node.pending||node.colorSourceId||!Object.hasOwn(borderColors,color)||copied.get(color)?.has(node.id))continue;
      if(!sources.has(color))sources.set(color,new Map());
      sources.get(color).set(node.id,node);
    }
  }
  let count=0;
  for(const [color,nodes] of sources){
    const name=borderColors[color][0]+'素材组';
    let lane=lanes.get(color);
    if(!lane){
      lane={id:uid(),code:nextCode(),kind:'upload',title:name,colorTag:color,nodes:[]};
      // Keep the existing source lanes ahead of these copies when choosing a project cover.
      state.lanes.unshift(lane);
    }
    const groups=state.collections||=[];
    let group=groups.find(group=>group.colorTag===color);
    if(!group){
      group={id:uid(),name,colorTag:color,members:[]};
      groups.push(group);
    }
    for(const [sourceId,node] of nodes){
      const owner=findNode(sourceId)?.lane;
      if(!owner)continue;
      const copy=copyAssetNode(owner,node);
      copy.colorSourceId=sourceId;
      lane.nodes.push(copy);
      group.members.push(copy.id);
      state.nodeBorderColors[copy.id]=color;
      count++;
    }
  }
  return {count,groups:sources.size};
}
function tidyBoard(){
  if(!state.lanes.length)return;
  absorbReferenceGroups();
  const copied=copyColorCollections();
  state.relatedLayout=true;
  renderBoard();
  for(const lane of state.lanes){
    lane.origin||={x:0,y:0};
    lane.grid=true;lane.tidied=true;
    lane.pinned=(lane.pinned||[]).filter(id=>collectionForNode.has(id));
  }
  for(const group of state.collections||[])arrangeCollection(group.members,true,group.referenceGroup||group.colorTag);
  arrangeGroups();
  layoutRelatedGroups();
  fit();
  if(copied?.count)notice('已将 '+copied.count+' 个节点复制到 '+copied.groups+' 个颜色素材组');
}
function nodeLayoutTime(node){
  const asset=node.file||node.assets[0];
  return node.createdAt||asset?.createdAt||projectAssetTimes[asset?.url]||0;
}
function laneLayoutTime(lane){
  return lane.lastRunAt||lane.importedAt||lane.nodes.reduce((latest,node)=>Math.max(latest,nodeLayoutTime(node)),0);
}
function layoutRelatedGroups(anchorLane){
  const units=[];
  for(const frame of $('collections').children){
    if(frame.hidden)continue;
    const group=collectionForNode.get(frame.members[0]);
    units.push({members:frame.members,owner:group?.referenceLaneId,box:{x:frame.offsetLeft,y:frame.offsetTop,w:frame.offsetWidth,h:frame.offsetHeight}});
  }
  for(const lane of state.lanes){
    const members=laneContents(lane).map(n=>n.id);
    if(frames.get(lane.id)?.hidden||members.some(id=>collectionForNode.has(id)))continue;
    units.push({lane,members,owner:lane.referenceLaneId,box:groupBounds(lane)});
  }
  function move({lane,members,box},x,y){
    const dx=x-box.x,dy=y-box.y;
    if(lane)lane.origin={x:lane.origin.x+dx,y:lane.origin.y+dy};
    for(const id of members){
      const p=position(id);
      if(p)placeNode(id,p.x+dx,p.y+dy);
    }
  }
  const conversations=units.filter(u=>u.lane&&u.lane.kind!=='upload');
  const byId=new Map(units.flatMap(u=>u.members.map(id=>[id,u])));
  const owners=new Map(conversations.map(u=>[u.lane.id,u]));
  const nearby=new Map(conversations.map(u=>[u,[]]));
  for(const unit of conversations){
    const l=unit.lane;
    for(const ref of [{id:l.parent},...(l.sources||[]),...Object.values(l.turnSources||{}).flat()]){
      const source=byId.get(ref.id);
      if(source&&!source.owner&&!nearby.has(source))source.owner=l.id;
    }
  }
  const loose=[];
  for(const unit of units){
    if(nearby.has(unit))continue;
    const memberLane=state.lanes.find(l=>l.kind!=='upload'&&l.nodes.some(n=>unit.members.includes(n.id)));
    const owner=owners.get(unit.owner)||owners.get(memberLane?.id);
    (owner?nearby.get(owner):loose).push(unit);
  }
  let x=0;
  const placements=[];
  const place=(unit,x,y)=>placements.push({unit,x,y});
  conversations.sort((a,b)=>laneLayoutTime(a.lane)-laneLayoutTime(b.lane));
  for(const unit of conversations){
    const refs=nearby.get(unit);
    const positions=[];
    gridLayout(refs,{x:0,y:0},(ref,rx,ry)=>positions.push({ref,rx,ry}));
    const w=Math.max(0,...positions.map(({ref,rx})=>rx+ref.box.w));
    const h=Math.max(0,...positions.map(({ref,ry})=>ry+ref.box.h));
    const width=Math.max(w,unit.box.w);
    place(unit,x+(width-unit.box.w)/2,0);
    for(const {ref,rx,ry} of positions)place(ref,x+(width-w)/2+rx,ry-h-collectionGap);
    x+=width+2*collectionGap;
  }
  const looseTime=unit=>unit.lane?laneLayoutTime(unit.lane):unit.members.reduce((latest,id)=>{
    const hit=findNode(id);
    return hit?Math.max(latest,hit.lane.importedAt||nodeLayoutTime(hit.node)):latest;
  },0);
  const assets=loose.map(unit=>({unit,box:unit.box,time:looseTime(unit)})).sort((a,b)=>a.time-b.time);
  gridLayout(assets,{x,y:0},({unit},left,top)=>place(unit,left,top),true);
  const anchor=anchorLane&&placements.find(p=>p.unit.lane===anchorLane);
  const dx=anchor?anchor.unit.box.x-anchor.x:0,dy=anchor?anchor.unit.box.y-anchor.y:0;
  for(const p of placements)move(p.unit,p.x+dx,p.y+dy);
  positionFrames();drawEdges();
}
// Project reference images into the consuming turn while preserving their source IDs.
function reconcileInlineImages(){
  inlineRows.clear();equivalentImages.clear();inlineUploads.clear();
  if(!state.relatedLayout&&!state.lanes.some(l=>l.inlineImages))return;
  const sources=new Map(state.lanes.flatMap(l=>l.nodes.map(n=>[n.id,{lane:l,node:n}])));
  const moved=inlineUploads;
  for(const lane of conversationLanes()){
    if(!lane.inlineImages&&!state.relatedLayout)continue;
    const own=layoutNodes(lane),byTurn=new Map(),before=new Map();
    for(const n of own){
      if(!byTurn.has(n.turnId))byTurn.set(n.turnId,[]);
      byTurn.get(n.turnId).push(n);
    }
    const batches=new Map(Object.entries(lane.turnSources||{}));
    const first=lane.startTurn||own[0]?.turnId;
    if(lane.sources?.length)batches.set(first,[...lane.sources,...(batches.get(first)||[])]);
    for(const ref of lane.legacyImageRefs||[]){
      const turn=ref.turnId||first;
      if(!batches.has(turn))batches.set(turn,[]);
      if(!batches.get(turn).some(r=>r.id===ref.id))batches.set(turn,[...batches.get(turn),ref]);
    }
    for(const [turn,refs] of batches){
      const nodes=byTurn.get(turn)||[],native=nodes.filter(n=>n.kind==='inputImage'&&!state.removedNodes?.[n.id]);
      const extra=[];
      for(const id of new Set(refs.map(r=>r.id))){
        const source=sources.get(id);
        if(!source||source.lane===lane||state.removedNodes?.[id]||collectionForNode.has(id))continue;
        const n=source.node,key=n.assets[0]?.key||n.file?.url;
        if(!key||!n.assets.length&&filePreviewKind(n.file?.ext)!=='image')continue;
        const match=native.find(img=>!equivalentImages.has(img.id)&&(img.assets[0]?.key===key||img.file?.url===key));
        if(source.lane.kind==='upload'&&!moved.has(id)){
          moved.add(id);
          if(match)equivalentImages.set(match.id,id);
          extra.push(n);
        }else if(!match){
          const copies=lane.referenceCopies||=[];
          let copy=copies.find(c=>c.sourceId===id&&c.refTurn===turn);
          if(!copy){
            copy={id:uid(),sourceId:id,refTurn:turn,kind:'inputImage',title:n.title,assets:n.assets,file:n.file,status:'asset',prompt:n.title};
            copies.push(copy);
          }
          extra.push(copy);
        }
      }
      if(extra.length){
        const anchor=nodes.find(n=>n.kind==='inputImage')||nodes[0]||own[0];
        const at=anchor?.id;
        before.set(at,[...(before.get(at)||[]),...extra]);
      }
    }
    inlineRows.set(lane,own.flatMap(n=>[...(before.get(n.id)||[]),...(equivalentImages.has(n.id)?[]:[n])]).concat(before.get(undefined)||[]));
  }
  for(const lane of state.lanes)if(lane.kind==='upload'&&lane.nodes.some(n=>moved.has(n.id)))inlineRows.set(lane,layoutNodes(lane).filter(n=>!moved.has(n.id)));
}
function absorbReferenceGroups(){
  for(const group of state.collections||[]){
    if(!group.referenceGroup)continue;
    const owner=state.lanes.find(l=>l.id===group.referenceLaneId)||conversationLanes().find(l=>
      [...(l.sources||[]),...Object.values(l.turnSources||{}).flat()].some(r=>group.members.includes(r.id)));
    if(!owner)continue;
    const legacy=owner.legacyImageRefs||=[];
    const known=new Set([...(owner.sources||[]),...Object.values(owner.turnSources||{}).flat(),...legacy].map(r=>r.id));
    for(const id of group.members)if(!known.has(id)&&findNode(id)?.lane.kind==='upload')legacy.push({id,index:0});
  }
  for(const lane of state.lanes.filter(l=>l.kind==='upload'&&l.referenceLaneId)){
    const owner=state.lanes.find(l=>l.id===lane.referenceLaneId);
    if(!owner)continue;
    const legacy=owner.legacyImageRefs||=[];
    for(const n of lane.nodes)if(!legacy.some(r=>r.id===n.id))legacy.push({id:n.id,index:0});
  }
  state.collections=(state.collections||[]).filter(g=>!g.referenceGroup);
}
let resizeFrame=0;
const measuredHeights=new WeakMap();
// Cards have fixed width. Read their border boxes together before positioning
// any row. ResizeObserver keeps this current as images, fonts and panels settle.
function cardHeight(id){
  const el=nodeElement(id);
  return el?(measuredHeights.get(el)??el.offsetHeight):0;
}
const resizedNodes=new Set();
const observeSizes=new ResizeObserver(entries=>{
  for(const {target,borderBoxSize} of entries){
    const id=target.dataset.node;
    if(nodeElement(id)!==target)continue;
    const height=Math.round(borderBoxSize?.[0]?.blockSize??target.offsetHeight);
    if(measuredHeights.get(target)===height)continue;
    measuredHeights.set(target,height);resizedNodes.add(id);
  }
  if(resizeFrame||!resizedNodes.size)return;
  resizeFrame=requestAnimationFrame(()=>{
    resizeFrame=0;
    const changed=new Set(resizedNodes);resizedNodes.clear();
    arrangeGroups(changed);
    if(conversationPreview)previewConversation(conversationPreview.laneId,conversationPreview.overview);
  });
});
function ensurePositions(){
  for(const [li,l] of state.lanes.entries()){
    const rows=[...allBoardNodes(l),...(l.referenceCopies||[])];
    for(const [i,n] of rows.entries()){
      if(position(n.id))continue;
      const preset=INITIAL[n.id];
      const prev=i?position(rows[i-1].id):null;
      state.positions[n.id]=preset?{x:preset[0],y:preset[1]}:
        prev?{x:prev.x+WIDTH+78,y:prev.y}:{x:0,y:li*325+55};
    }
  }
}
let cameraFrame=0,paintedCameraTransform='';
let overviewZoomTimer=0,panIdleTimer=0;
function panActive(){
  return gesture?.kind==='pan'||panIdleTimer!==0||Boolean(conversationPreview?.frame);
}
// A short gap between strokes is still part of the same pan. Keep result
// reads and edits live, then paint all ready lanes once before camera save.
function settlePan(){
  clearTimeout(panIdleTimer);
  panIdleTimer=setTimeout(()=>{
    panIdleTimer=0;
    if(readyLanes.size)scheduleHistoryPaint();
    warmNearbyPreviews();
  },140);
}
function finishOverviewZoom(){
  clearTimeout(overviewZoomTimer);overviewZoomTimer=0;
  world.style.removeProperty('will-change');
  warmNearbyPreviews();
}
function prepareOverviewZoom(){
  if(camera.z>1||camera.z===syncedZoom)return;
  // Reuse the world layer during a pinch. Release it at rest so text and
  // images rasterize at the exact final scale, including after a reversal.
  if(!overviewZoomTimer)world.style.willChange='transform';
  clearTimeout(overviewZoomTimer);
  overviewZoomTimer=setTimeout(finishOverviewZoom,140);
}
function scheduleCameraPaint(){
  if(!cameraFrame)cameraFrame=requestAnimationFrame(syncCamera);
}
function paintCamera(view){
  const transform='translate('+view.x+'px,'+view.y+'px) scale('+view.z+')';
  if(paintedCameraTransform!==transform){
    if(conversationArrival){conversationArrival.cancel();conversationArrival=null;}
    if(!conversationPreview)imageLens.reset();
    world.style.transform=paintedCameraTransform=transform;cutDraftWire.hidden=true;
  }
  if(paintedZoom!==view.z){
    paintedZoom=view.z;
    let spacing=gridStep*view.z;
    while(spacing<16)spacing*=2;
    while(spacing>48)spacing/=2;
    viewport.style.backgroundSize=spacing+'px '+spacing+'px';
    const zoomLabel=Math.max(1,Math.round(view.z*100))+'%';
    // Keep the label node so descendant selectors remain valid.
    const label=$('zoom').firstChild;
    if(label.data!==zoomLabel)label.data=zoomLabel;
  }
  viewport.style.backgroundPosition=view.x+'px '+view.y+'px';
}
function syncCamera(){
  if(overviewZoomTimer&&camera.z>1)finishOverviewZoom();
  cancelAnimationFrame(cameraFrame);cameraFrame=0;
  paintCamera(conversationPreview?.view||camera);
  const scale=String(composerScale());
  if(composerFrame.style.getPropertyValue('--composer-scale')!==scale)composerFrame.style.setProperty('--composer-scale',scale);
  positionPopups();
  if(syncedZoom!==camera.z&&!conversationImageTimer)for(const image of nearbyImages)loadBoardImage(image);
  if(syncedZoom!==camera.z&&state.draft){
    if(state.draft.textSource)drawDraftEdges();
    paintPromptMentions();
  }
  syncedZoom=camera.z;
  coachPanel?.position();
}
function fit(initial=false){
  if(!state.lanes.length)return;
  const boxes=boardBoxes();
  if(!boxes.length)return;
  const minX=Math.min(...boxes.map(b=>b.x)),minY=Math.min(...boxes.map(b=>b.y));
  const maxX=Math.max(...boxes.map(b=>b.x+b.w)),maxY=Math.max(...boxes.map(b=>b.y+b.h));
  const w=viewport.clientWidth,h=viewport.clientHeight,small=w<650;
  const z=Math.min(1.18,(w-(small?32:130))/(maxX-minX),(h-(small?122:155))/(maxY-minY));
  const minZoom=initial ? .76 : .1;
  camera.z=clamp(z,minZoom,2);
  const overflowX=(maxX-minX)*camera.z>w-32,overflowY=(maxY-minY)*camera.z>h-120;
  camera.x=initial&&overflowX?(small?24:60)-minX*camera.z:(w-(maxX-minX)*camera.z)/2-minX*camera.z;
  camera.y=initial&&overflowY?75-minY*camera.z:(h-(maxY-minY)*camera.z)/2-minY*camera.z;
  syncCamera();if(!initial)save();
}
function zoomTo(z,point={x:viewport.clientWidth/2,y:viewport.clientHeight/2},continuous=false){
  const anchor=worldAt(point.x,point.y);
  camera.z=clamp(z,.1,MAX_ZOOM);camera.x=point.x-anchor.x*camera.z;camera.y=point.y-anchor.y*camera.z;
  if(continuous)prepareOverviewZoom();
  syncCamera();
  if(continuous)scheduleCameraSave();else save();
}
function cameraForNode(id,zoom,center){
  const p=position(id),el=nodeElement(id);if(!p||!el)return;
  return {z:zoom,x:viewport.scrollLeft+center.x-(p.x+WIDTH/2)*zoom,
    y:viewport.scrollTop+center.y-(p.y+el.offsetHeight/2)*zoom};
}
function locate(id,zoom=camera.z,center=visibleCanvasCenter(),persist=true){
  const destination=cameraForNode(id,zoom,center);
  if(!destination)return;
  Object.assign(camera,destination);
  syncCamera();if(persist)save();
}
function focusGroup(l){
  const b=groupBounds(l),w=viewport.clientWidth,h=viewport.clientHeight;
  const z=Math.min(1,(w-64)/b.w,(h-136)/b.h);
  if(z<.42&&visibleNodes(l).length){locate(visibleNodes(l)[0].id);return;}
  camera.z=clamp(z,.1,1);
  camera.x=(w-b.w*camera.z)/2-b.x*camera.z;camera.y=(h-b.h*camera.z)/2-b.y*camera.z;
  syncCamera();save();
}
const conversationLanes=()=>state.lanes.filter(l=>l.kind!=='upload');
const conversationRunning=l=>awaitingResult(latestTurnActivity.get(l)?.status)||awaitingResult(l.latestTurnStatus)||awaitingResult(l.generation?.status);
const graphemes=new Intl.Segmenter('zh',{granularity:'grapheme'});
const botTypes=['ghost','cat','star','cloud'];
const reducedWireMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
const botDismissKey='codex-canvas.bot-completion-only'+(preferencePrefix?'.'+storageScope:'');
const botStatus=$('botStatus'),botStack=botStatus.firstElementChild;
const botAssignments=new WeakMap(),botNotifiedTurns=new WeakMap(),botCards=new Map();
const botCompletionKey='codex-canvas.completed-tasks.'+preferencePrefix+projectId;
const botCompletions=new Map(JSON.parse(sessionStorage.getItem(botCompletionKey)||'[]'));
const botTaskKey=(lane,turnId)=>JSON.stringify([lane.id,turnId]);
function saveBotCompletions(){
  sessionStorage.setItem(botCompletionKey,JSON.stringify([...botCompletions]));
}
let botCompletionOnly=sessionStorage.getItem(botDismissKey)==='true';
let botDrag=null,botSwiped=false;
const botActivityLevel=lane=>conversationRunning(lane)?2:lane.queued?.length?1:0;
function botActivityText(lane,level){
  if(level===2){
    const job=lane.generation;
    const snapshot=latestTurnActivity.get(lane);
    const turnId=(awaitingResult(snapshot?.status)&&snapshot.id)||(awaitingResult(job?.status)&&job.turnId)||
      lane.nodes.findLast(n=>awaitingResult(n.status))?.turnId;
    return taskActivity(lane,turnId).en;
  }
  return level===1?'Queued…':'Completed';
}
function renderBotActivity(card,message,active,animate){
  const label=card.querySelector('.bot-label'),line=card.querySelector('.bot-activity');
  if(label.textContent===message)return;
  const previous=line.lastElementChild;
  const word=document.createElement('span');
  word.className='bot-word';
  word.classList.toggle('is-active',active);
  for(const [i,char] of Array.from(message).entries()){
    const letter=document.createElement('span'),ink=document.createElement('span');
    letter.style.setProperty('--i',i);
    ink.textContent=char;letter.append(ink);word.append(letter);
  }
  label.textContent=message;
  if(previous&&animate&&!reducedWireMotion.matches){
    line.querySelector('.is-leaving')?.remove();
    previous.classList.add('is-leaving');
    const exit=previous.animate([{opacity:1},{opacity:0,transform:'translateY(-6px)',filter:'blur(3px)'}],
      {duration:150,easing:'cubic-bezier(.23,1,.32,1)',fill:'both'});
    exit.finished.then(()=>previous.remove(),()=>previous.remove());
    word.classList.add('is-entering');
    line.append(word);
  }else line.replaceChildren(word);
}
function preferredBotType(lane){
  let index=0;
  for(const letter of lane.code||'A')index=(index*26+letter.charCodeAt(0)-64)%botTypes.length;
  return botTypes.at(index-1);
}
function assignBotTypes(lanes){
  const remaining=new Set(botTypes);
  const unassigned=lanes.filter(lane=>!remaining.delete(botAssignments.get(lane)));
  const waiting=unassigned.filter(lane=>{
    const preferred=preferredBotType(lane);
    if(!remaining.delete(preferred))return true;
    botAssignments.set(lane,preferred);
    return false;
  });
  for(const lane of waiting){
    const available=remaining.values().next().value;
    botAssignments.set(lane,available||botAssignments.get(lane)||preferredBotType(lane));
    remaining.delete(available);
  }
}
function renderBotStatus(){
  if(botDrag)return;
  const now=Date.now(),tasks=new Map(),lanes=conversationLanes();
  const activeKeys=new Map();
  for(const lane of lanes){
    const level=botActivityLevel(lane);
    if(!level)continue;
    const snapshot=latestTurnActivity.get(lane);
    const turnId=awaitingResult(snapshot?.status)?snapshot.id:lane.generation?.turnId;
    const key=botTaskKey(lane,turnId);
    activeKeys.set(lane.id,key);
    if(botCompletionOnly)continue;
    tasks.set(key,{key,lane,level,at:botCards.get(key)?.at||now});
  }
  const retainedLanes=new Set();
  let pruned=false;
  // Entries are appended in completion order. Older tabs can contain several per lane.
  for(const [key,completion] of [...botCompletions].reverse()){
    const lane=lanes.find(l=>l.id===completion.laneId);
    if(!lane)continue;
    if(retainedLanes.has(lane.id)||activeKeys.has(lane.id)&&(activeKeys.get(lane.id)!==key||lane.queued?.length)){
      botCompletions.delete(key);pruned=true;continue;
    }
    retainedLanes.add(lane.id);
    tasks.set(key,{key,lane,level:0,at:completion.at});
  }
  if(pruned)saveBotCompletions();
  const ordered=[...tasks.values()].sort((a,b)=>b.at-a.at||(b.lane.lastRunAt||0)-(a.lane.lastRunAt||0));
  const expanded=botStatus.matches(':hover,:has(:focus-visible)');
  assignBotTypes([...new Set(ordered.map(t=>t.lane))]);
  for(const [key,entry] of botCards)if(!tasks.has(key)){
    entry.avatar?.remove();entry.card.remove();botCards.delete(key);
  }
  botStatus.hidden=!ordered.length;
  coachPanel?.tasks(activeKeys.size>0);
  botStatus.classList.toggle('is-expanded',expanded);
  const heights=ordered.map(({key,lane,level,at},i)=>{
    let entry=botCards.get(key);
    if(!entry){
      const card=$('botTemplate').content.firstElementChild.cloneNode(true);
      card.dataset.task=key;entry={at,card};botCards.set(key,entry);botStack.append(card);
      card.onclick=e=>{if(!e.detail||!botSwiped)locateConversation(lane,.8);};
    }
    const {card}=entry;
    card.style.zIndex=ordered.length-i;card.inert=!expanded&&i>0;
    card.classList.toggle('is-behind',!expanded&&i>0);
    card.style.visibility=expanded||i<=3?'visible':'hidden';
    card.querySelector('.bot-label').id=i===0?'botActivityLabel':'';
    const name=lane.title||'画布助手';
    const chars=Array.from(graphemes.segment(name),s=>s.segment);
    card.querySelector('strong').textContent=chars.length>8?chars.slice(0,8).join('')+'…':name;
    card.title=name+' · 左拖关闭';
    renderBotActivity(card,botActivityText(lane,level),level>0,true);
    if(i===0||expanded){
      entry.avatar??=mountTaskAvatar(card.querySelector('.bot-avatar'));
      entry.avatar.update(botAssignments.get(lane),level===2?'working':'default',document.hidden||reducedWireMotion.matches);
    }else if(entry.avatar){entry.avatar.remove();entry.avatar=null;}
    return card.offsetHeight;
  });
  let height=0;
  ordered.forEach(({key},i)=>{
    const card=botCards.get(key).card;
    const offset=expanded?height:Math.min(i,3)*11;
    card.style.bottom=offset+'px';
    card.style.transform='scale('+(expanded?1:1-.05*Math.min(i,3))+')';
    height+=heights[i]+10;
  });
  const h=expanded?Math.max(0,height-10):(heights[0]||0)+Math.min(3,Math.max(0,ordered.length-1))*11;
  if(botStatus.style.getPropertyValue('--stack-height')!==h+'px'){
    botStatus.style.setProperty('--stack-height',h+'px');
    botStatus.scrollTop=0;
  }

}
function notifyBotCompletion(lane,turnId){
  let notified=botNotifiedTurns.get(lane);
  if(!notified){notified=new Set();botNotifiedTurns.set(lane,notified);}
  if(notified.has(turnId))return;
  notified.add(turnId);
  const key=botTaskKey(lane,turnId);
  if(botCompletions.has(key))return;
  botCompletions.set(key,{laneId:lane.id,at:Date.now()});
  saveBotCompletions();
  $('botAnnouncement').textContent=(lane.title||'画布任务')+'已完成';
}
function dismissBot(card){
  if(botCompletions.delete(card.dataset.task))saveBotCompletions();
  else{botCompletionOnly=true;sessionStorage.setItem(botDismissKey,'true');}
  renderBotStatus();
}
botStatus.onkeydown=e=>{const card=e.target.closest('.bot-pill');if(card&&e.key==='Escape'){e.stopPropagation();dismissBot(card);}};
botStatus.onpointerdown=e=>{
  const card=e.target.closest('.bot-pill');
  if(!card||e.button!==0||!e.isPrimary)return;
  botSwiped=false;botDrag={card,id:e.pointerId,start:e.clientX,x:0};
  card.setPointerCapture(e.pointerId);
};
botStatus.onpointermove=e=>{
  if(botDrag?.id!==e.pointerId)return;
  botDrag.x=Math.min(0,e.clientX-botDrag.start);
  botSwiped||=Math.abs(botDrag.x)>6;
  botDrag.card.style.translate=botDrag.x+'px';
};
function releaseBot(e){
  if(botDrag?.id!==e.pointerId)return;
  const {x,card}=botDrag;botDrag=null;
  const dismiss=e.type==='pointerup'&&x<-card.offsetWidth*.35;
  card.style.translate='';
  if(dismiss){
    if(!reducedWireMotion.matches){
      const edge=botStatus.getBoundingClientRect().left;
      const exit=Math.min(x,edge-card.getBoundingClientRect().right-1);
      card.animate([{translate:x+'px'},{translate:exit+'px'}],{duration:160,easing:'ease-out',fill:'forwards'})
        .finished.then(()=>dismissBot(card),()=>{});
    }else dismissBot(card);
  }else{
    if(x&&!reducedWireMotion.matches)card.animate([{translate:x+'px'},{translate:'0px'}],{duration:220,easing:'ease-out'});
    renderBotStatus();
  }
}
botStatus.onpointerup=botStatus.onpointercancel=botStatus.onlostpointercapture=releaseBot;
for(const event of ['pointerenter','pointerleave','focusin','focusout'])botStatus.addEventListener(event,()=>queueMicrotask(renderBotStatus));
document.addEventListener('visibilitychange',renderBotStatus);
reducedWireMotion.addEventListener('change',renderBotStatus);
const beaconDots=Array.from({length:25},(_,index)=>{
  const x=index%5-2,y=Math.floor(index/5)-2;
  if(!x&&!y)return '<i class="beacon-center"></i>';
  // The angular phase makes dots on the same ray light up together.
  const turns=(Math.atan2(-y,x)/(2*Math.PI)+1)%1;
  const phase=-((1.065-turns)%1);
  return '<i style="--beacon-phase:'+phase.toFixed(4)+'"></i>';
}).join('');
const conversationIndex=new Map();
function conversationPicture(node){
  return node.assets.some(asset=>asset.url)&&!node.pending&&!node.imageFailed&&
    !['failed','interrupted','unlinked'].includes(node.status);
}
function conversationOutput(node){
  return conversationPicture(node)&&!node.sourceId&&
    (node.kind==='generatedImage'||!node.kind&&/^(Codex|ChatGPT) · 生成图/.test(node.title));
}
// Index the same filtered rows the renderer uses. Neither opening the list
// nor moving between entries should walk the entire board.
function prepareConversations(visible){
  conversationIndex.clear();
  const lanes=conversationLanes().filter(l=>visible.get(l).length);
  lanes.reverse().sort((a,b)=>(b.lastRunAt||0)-(a.lastRunAt||0));
  for(const lane of lanes){
    const rows=visible.get(lane);
    // The cover helps identify the conversation, even when its latest turns are text.
    const picture=rows.findLast(conversationOutput)||rows.findLast(conversationPicture);
    conversationIndex.set(lane.id,{lane,rows,picture});
  }
  return lanes;
}
function renderConversationList(){
  const list=$('conversationRows');
  const prior=new Map([...list.children].map(row=>[row.dataset.conversation,row]));
  let cursor=list.firstElementChild;
  let index=0;
  const focused=list.contains(document.activeElement)?document.activeElement.dataset.conversation:null;
  for(const {lane, picture} of conversationIndex.values()){
    const cover=picture&&(picture.assets[picture.activeAsset]||picture.assets[0]);
    const info=cover&&!cover.previewUrl&&boardImageSizes.get(cover.url);
    const src=cover&&(cover.previewUrl||(info?.preview?cover.url+'?board-preview='+info.version:cover.url));
    const title=frames.get(lane.id).getAttribute('aria-label');
    const running=conversationRunning(lane);
    const warm=index++<8&&(info?.preview||cover?.previewUrl);
    const html='<span class="project-cover" aria-hidden="true">'+(cover?'<img loading="'+(warm?'eager':'lazy')+'" fetchpriority="low" decoding="async" src="'+escape(src)+'" alt="">':escape(lane.title.slice(0,1)))+'</span>'+
      '<span class="entry-name" title="'+escape(lane.title)+'">'+escape(title)+'</span>'+
      '<span class="conversation-light" title="'+(running?'运行中':'闲置')+'"><span class="'+(running?'conversation-beacon':'conversation-idle')+'" aria-hidden="true">'+(running?beaconDots:'')+'</span></span>'+
      '<span data-conversation-overview title="查看全貌" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2H2v4m8-4h4v4M2 10v4h4m8-4v4h-4"/></svg></span>'+
      '<span class="sr">'+(running?'运行中':'闲置')+'</span>';
    let row=prior.get(lane.id);
    if(!row){
      row=document.createElement('button');row.type='button';
      row.className='library-entry conversation-entry';row.dataset.conversation=lane.id;
    }
    prior.delete(lane.id);
    if(boardMarkup.get(row)!==html){
      row.innerHTML=html;boardMarkup.set(row,html);
      const image=row.querySelector('img');
      if(image)image.onerror=()=>{
        if(info?.preview&&image.getAttribute('src')===src)image.src=cover.url;
        else image.replaceWith(lane.title.slice(0,1));
      };
    }
    if(row===cursor)cursor=cursor.nextElementSibling;
    else list.insertBefore(row,cursor);
  }
  for(const row of prior.values())row.remove();
  if(!conversationIndex.size)list.innerHTML='<p class="menu-caption">画布暂无对话</p>';
  if(focused&&document.activeElement.dataset.conversation!==focused)
    [...list.children].find(b=>b.dataset.conversation===focused)?.focus({preventScroll:true});
}
function locateConversation(l,zoom=camera.z){
  const visible=visibleNodes(l);
  if(!visible.length)return;
  const isImage=n=>n.assets.length&&(n.kind==='generatedImage'||!n.kind&&n.title?.startsWith('Codex · 生成图'));
  const isOutput=n=>isImage(n)||n.file||n.kind==='assistantText'&&isConversationContent(n)&&n.reply?.trim();
  const rows=l.imagesOnly?allBoardNodes(l).filter(n=>isConversationContent(n)&&!Object.hasOwn(state.removedNodes||{},n.id)):visible;
  let target=rows.findLast(n=>n.pending&&!n.settled);
  if(!target){
    const last=rows.findLast(isOutput);
    target=(last?.turnId&&rows.findLast(n=>n.turnId===last.turnId&&isImage(n)))||last||visible.at(-1);
  }
  let id=equivalentImages.get(target.id)||target.id;
  if(!nodeElement(id)&&l.imagesOnly){setGroupFilter(l,false);renderBoard();id=equivalentImages.get(target.id)||target.id;}
  if(!nodeElement(id))id=visibleNodes(l).at(-1)?.id;
  const element=nodeElement(id);
  if(!element)return;
  locate(id,zoom);
  flashConversationNode(element);
}
function flashConversationNode(element){
  if(!reducedWireMotion.matches)element.animate([{outline:'2px solid #8aaaff',outlineOffset:'4px'},{outline:'2px solid transparent',outlineOffset:'4px'}],{duration:650});
}
function revealImportedGroup(l){
  focusGroup(l);
  const before={...camera};
  const images=visibleNodes(l).flatMap(n=>[...nodeElement(n.id).querySelectorAll('img')]).filter(img=>!img.complete);
  if(images.length)Promise.allSettled(images.map(img=>img.decode())).then(()=>{
    if(!state.lanes.includes(l)||gesture||state.draft||camera.x!==before.x||camera.y!==before.y||camera.z!==before.z)return;
    arrangeGroups();focusGroup(l);
  });
}
function pendingContents(title,queued=false){
  return '<div class="cap"><span class="pending-indicator" aria-hidden="true"></span><strong role="status">'+escape(title)+'</strong></div><div class="ripple-tile'+(queued?' queued':'')+'" aria-hidden="true"></div>';
}
const expandedProgress=new WeakMap();
let openTurnControls=null;
const turnControlRequests=new Set();
const readOnlyTurnMessage='这轮由 Codex 运行，画布只能查看进度';
function turnControls(lane,turnId){
  if(!lane.threadId)return '';
  const hidden=openTurnControls?.lane!==lane||openTurnControls.turnId!==turnId;
  const disabled=turnControlRequests.has(lane.threadId)?' disabled':'';
  const activity=latestTurnActivity.get(lane);
  const readOnly=activity?.id===turnId&&activity.canSteer===false;
  const contents=readOnly?'<span class="turn-readonly">'+readOnlyTurnMessage+'</span>':
    '<button type="button" class="progress-guide" data-turn-control="pause"'+disabled+'>暂停</button>'+
    '<button type="button" class="progress-guide turn-stop" data-turn-control="interrupt"'+disabled+'>中断</button>';
  return '<div class="turn-controls" role="group" aria-label="当前轮次控制"'+(hidden?' hidden':'')+'>'+contents+'</div>';
}
function showTurnControls(card){
  const lane=state.lanes.find(l=>l.id===card?.dataset.lane);
  const turnId=lane&&allBoardNodes(lane).find(n=>n.id===card.dataset.node)?.turnId;
  openTurnControls=lane?.threadId&&turnId&&card.querySelector('.turn-progress')?{lane,turnId}:null;
  for(const el of $('nodes').querySelectorAll('.turn-progress .turn-controls'))el.hidden=el.closest('.card')!==card;
}
const turnContinuePrompt='请根据原对话中已经完成的内容，从暂停的地方继续完成上一轮任务。保留已有成果，避免重复执行。';
async function controlTurn(card,mode){
  const lane=state.lanes.find(l=>l.id===card.dataset.lane);
  const turnId=lane&&allBoardNodes(lane).find(n=>n.id===card.dataset.node)?.turnId;
  const id=lane?.threadId;
  if(!id||!turnId||turnControlRequests.has(id))return;
  const setControl=(confirmed=false)=>{
    lane.turnControl={mode,turnId,nodeId:card.dataset.node,requestId:uid(),confirmed};
    save();
  };
  turnControlRequests.add(id);renderBoard(true);
  try{
    if(mode==='continue'){
      const control=lane.turnControl;
      if(!control?.confirmed||control.mode!=='pause'||control.turnId!==turnId)return;
      const result=await api('text',{threadId:id,resumeTurnId:turnId,requestId:control.requestId,prompt:turnContinuePrompt,refs:[]});
      if(!result.turnId)throw Error('继续请求未确认，请重试。');
      delete lane.turnControl;
      lane.lastRunAt=Date.now();
      lane.generation={turnId:result.turnId,status:'inProgress',textMode:true};
      lane.pendingText={turnId:result.turnId,status:'inProgress',kind:'inputText',eventId:'sending',title:'你 · 文字',prompt:turnContinuePrompt,assets:[]};
      lane.nodes.push({...lane.pendingText,id:lane.id+'_'+result.turnId+'#sending'});
      save();notice('已从原对话继续');
    }else{
      const result=await api('turn-stop',{id,turnId,mode});
      if(result.desktop){
        notice(readOnlyTurnMessage);
        scheduleTurnActivity(0);
        return;
      }
      if(!result.stopped)throw Error('停止请求未确认，请重试。');
      setControl(result.confirmed);
      notice(result.confirmed?(mode==='pause'?'已暂停':'已中断'):(mode==='pause'?'正在确认暂停…':'正在确认中断…'));
    }
    activityHistoryRefresh.add(lane);
    scheduleTurnActivity(0);
  }catch(error){
    notice(error.message);
    if(mode==='continue'){activityHistoryRefresh.add(lane);scheduleTurnActivity(0);}
  }finally{
    turnControlRequests.delete(id);renderBoard(true);
  }
}
function progressBody(lane,turnId){
  if(isComposing(lane,turnId))return '<div class="turn-progress"><div class="progress-heading">'+
    '<div class="progress-toggle" role="status"><i class="step-spinner" aria-hidden="true"></i><b>正在合成扩图</b></div></div>'+
    '<div class="progress-details"><p>底图已生成，正在本机处理扩图结果。</p></div></div>';
  const latest=latestTurnActivity.get(lane);
  const progress=latest?.id===turnId?latest:null;
  const note=progress?.note||lane.nodes.findLast(n=>n.turnId===turnId&&n.title==='Codex · 进度')?.reply||'';
  const steps=progress?.stepStates||(progress?.steps||[]).map(label=>({label,status:'recorded'}));
  const open=expandedProgress.get(lane)===turnId;
  const current=steps.find(s=>s.status==='error')||steps.find(s=>s.status==='running')||steps.at(-1);
  const summary=current?.label||note;
  const title=taskActivity(lane,turnId).zh;
  const guide=lane.threadId?'<button type="button" class="progress-guide" data-guide="'+escape(turnId)+'">补充要求</button>':'';
  const notes=lane.guidanceNotes?.[turnId]||[];
  return '<div class="turn-progress"><div class="progress-heading"><button type="button" class="progress-toggle" aria-expanded="'+open+'"><i class="step-spinner" aria-hidden="true"></i><b>'+escape(title)+'</b><span class="progress-chevron" aria-hidden="true"></span></button>'+guide+'</div>'+
    (summary&&summary!==title?'<p class="progress-summary" title="'+escape(summary)+'">'+escape(summary)+'</p>':'')+
    '<div class="progress-details"'+(open?'':' hidden')+'>'+
    (note?'<p title="'+escape(note)+'">'+escape(note)+'</p>':'')+
    (steps.length?'<ol>'+steps.map(step=>'<li data-state="'+escape(step.status)+'"><i aria-hidden="true">'+
      ({done:'✓',error:'×',recorded:'·'}[step.status]||'')+'</i><span>'+escape(step.label)+'</span></li>').join('')+'</ol>':'')+
    (notes.length?'<details class="guide-notes"><summary>已收到补充 · '+notes.length+'</summary>'+notes.map(n=>'<p>'+escape(n)+'</p>').join('')+'</details>':'')+'</div>'+turnControls(lane,turnId)+'</div>';
}
function nodeAuthor(l,n){
  if(n.copiedAuthor)return n.copiedAuthor;
  if(n.kind==='conversationImage'||n.status==='unlinked')return '会话附件';
  if(l.kind==='upload'||inlineUploads.has(n.id)||n.kind?.startsWith('input')||n.title?.startsWith('你 ·'))return 'User';
  return l.kind==='chatgpt'?'ChatGPT':'Codex';
}
const replyPreviews=new WeakMap();
function messageCard(html){
  return '<div class="textpic message-card"><div class="node-excerpt">'+html+'</div></div>';
}
function textCard(lane,node){
  if(node.clarification)return clarificationPanel(node);
  const text=displayExcerpt(lane,node)||'';
  if(node.kind==='canvasText')return '<div class="textpic"><div class="node-excerpt">'+escape(text)+'</div></div>';
  if(nodeAuthor(lane,node)==='User'&&text)return messageCard(formatSkillReferences(text,node.skills));
  let cached=replyPreviews.get(node);
  if(cached?.text!==text||cached.attachments!==node.attachments){
    const resolveAsset=node.attachments?.length?replyAssetResolver([node]):undefined;
    const resolveSvgAsset=replySvgAssetResolver(node);
    const preview=renderReply(text,{compact:true,resolveAsset,resolveSvgAsset,renderMessage:messageCard,
      renderRich:html=>'<div class="textpic rich-message"><div class="node-excerpt reply-prose">'+html+'</div></div>'});
    cached={text,attachments:node.attachments,html:preview};
    replyPreviews.set(node,cached);
  }
  return cached.html;
}
// The node number belongs to the accessible card name, references and detail view.
const authorPaths=new Map([
  ['ChatGPT','M21 11.5c0 4.6-4 8-9 8a11 11 0 0 1-3.6-.6L3.5 21l1.2-4.8A7.4 7.4 0 0 1 3 11.5c0-4.5 4-8 9-8s9 3.5 9 8Z M8 10h8 M8 13.5h5']
]);
function authorIcon(author){
  if(author==='User')return '<svg class="author-icon" role="img" data-author="User" aria-label="User" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="9.5" r="3.2"/><path d="M5.2 18.4c1.1-2.5 3.6-3.65 6.8-3.65s5.7 1.15 6.8 3.65"/></svg>';
  // OpenAI Codex mark. Its 20-unit outline is already part of the filled artwork.
  if(author==='Codex')return '<svg class="author-icon" data-author="Codex" role="img" aria-label="Codex" viewBox="0 0 20 20" fill="none"><path d="M13.333 11.418C13.7002 11.418 13.9978 11.7159 13.998 12.083C13.998 12.4503 13.7003 12.748 13.333 12.748H10.833C10.4657 12.748 10.168 12.4503 10.168 12.083C10.1682 11.7159 10.4659 11.418 10.833 11.418H13.333Z" fill="currentColor"/><path d="M6.74121 7.34668C7.0561 7.15796 7.46442 7.26036 7.65332 7.5752L8.90332 9.6582C9.02949 9.86874 9.02961 10.1323 8.90332 10.3428L7.65332 12.4258C7.46441 12.7403 7.05597 12.8427 6.74121 12.6543C6.42637 12.4654 6.32396 12.0561 6.5127 11.7412L7.55664 10L6.5127 8.25879C6.324 7.94395 6.4265 7.53562 6.74121 7.34668Z" fill="currentColor"/><path fill-rule="evenodd" clip-rule="evenodd" d="M9.00195 1.75C10.1157 1.75021 11.1362 2.15467 11.9238 2.82227C12.1849 2.77516 12.455 2.74903 12.7295 2.74902C15.2262 2.74978 17.2507 4.77449 17.251 7.27148C17.2509 7.54581 17.2238 7.81473 17.1768 8.0752C17.8448 8.86317 18.2499 9.88479 18.25 10.999C18.2496 12.9609 16.9996 14.6284 15.2549 15.2549C14.6285 16.9998 12.9608 18.2497 10.999 18.25C9.88486 18.25 8.86411 17.8448 8.07617 17.1768C7.8155 17.2239 7.54592 17.2509 7.27148 17.251C4.77445 17.2507 2.7504 15.2257 2.75 12.7285C2.75003 12.4539 2.77608 12.1848 2.82324 11.9238C2.20237 11.1913 1.80895 10.2574 1.75684 9.23438L1.75 9.00098C1.75022 7.03932 2.99952 5.36992 4.74414 4.74316C5.37104 2.99851 7.04034 1.75002 9.00195 1.75ZM9.00195 3.07812C7.52474 3.07814 6.27967 4.08156 5.91504 5.44531C5.85362 5.67419 5.67418 5.85363 5.44531 5.91504C4.08208 6.27984 3.07836 7.52408 3.07812 9.00098C3.07826 9.88321 3.43594 10.682 4.01465 11.2607C4.1816 11.4283 4.24663 11.6728 4.18555 11.9014C4.11505 12.1653 4.07719 12.4429 4.07715 12.7285C4.07755 14.4925 5.50753 15.9225 7.27148 15.9229C7.55712 15.9228 7.83548 15.886 8.09961 15.8154L8.18652 15.7979C8.38833 15.7722 8.59297 15.8403 8.73926 15.9863C9.31801 16.5649 10.1168 16.9218 10.999 16.9219C12.4759 16.9216 13.7203 15.9183 14.085 14.5547L14.1133 14.4707C14.1918 14.2821 14.3542 14.1386 14.5547 14.085C15.9181 13.7203 16.9225 12.4758 16.9229 10.999C16.9228 10.1168 16.5648 9.31802 15.9863 8.73926C15.819 8.57175 15.7544 8.3274 15.8154 8.09863C15.886 7.83454 15.9238 7.5568 15.9238 7.27148C15.9235 5.50751 14.4924 4.07762 12.7285 4.07715C12.4424 4.0772 12.164 4.11412 11.9004 4.18457C11.672 4.24541 11.4282 4.18048 11.2607 4.01367C10.7183 3.47141 9.98306 3.12271 9.16699 3.08105L9.00195 3.07812Z" fill="currentColor"/></svg>';
  const path=authorPaths.get(author)||'M20 11 11 20a5.7 5.7 0 0 1-8-8l9-9a4 4 0 0 1 5.7 5.7L9 17.4a2.2 2.2 0 0 1-3.1-3.1l8-8';
  return '<svg class="author-icon" data-author="'+escape(author)+'" role="img" aria-label="'+escape(author)+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
}
function cardHtml(l,n){
  if(n.pending){
    if(n.paused)return '<article class="card delivery-card paused-card" data-node="'+escape(n.id)+'" data-lane="'+escape(l.id)+'"><strong role="status">已暂停</strong>'+
      '<div class="turn-controls"><button type="button" class="progress-guide" data-turn-control="continue"'+(turnControlRequests.has(l.threadId)?' disabled':'')+'>继续</button></div></article>';
    if(n.settled)return '<article class="card delivery-card" data-node="'+escape(n.id)+'" data-lane="'+escape(l.id)+'" role="status"><strong>'+escape(n.title)+'</strong>'+(n.reason?'<p>'+escape(n.reason)+'</p>':'')+'</article>';
    return '<article class="card pending-card" data-node="'+escape(n.id)+'" data-lane="'+escape(l.id)+'">'+(n.turnId&&!n.queued?'<div class="cap"><span class="pending-indicator"></span><strong role="status">'+escape(n.title)+'</strong></div>'+progressBody(l,n.turnId):pendingContents(n.title,n.queued))+'</article>';
  }
  const code=nodeCode(l,n),index=n.activeAsset||0,asset=n.assets[index]||n.assets[0];
  const selectedHere=state.selected.some(r=>r.id===n.id)||state.parent===n.id;
  const family=l.parent||l.sources?.length?'output':l.code==='B'?'scene':'';
  const size=asset?.key?.startsWith('sample/')?sampleSize[asset.key.slice(7)]:null;
  const info=asset&&!asset.previewUrl&&boardImageSizes.get(asset.url);
  const imageSize=size||(info?[info.width,info.height]:asset?.width>0&&asset?.height>0?[Number(asset.width),Number(asset.height)]:null);
  const dimensions=imageSize?' width="'+imageSize[0]+'" height="'+imageSize[1]+'"':'';
  const deferred=imageObserver&&imageSize&&!asset.previewUrl&&/^\/(uploads|media)\//.test(asset.url);
  const localPreview=imageObserver&&asset?.previewUrl&&/^\/(uploads|media)\//.test(asset.previewUrl);
  const source=deferred?' data-board-src="'+escape(asset.url)+'" data-version="'+(info?.version||'')+'"'+
    ' style="aspect-ratio:'+imageSize[0]+'/'+imageSize[1]+'"'+
    (info?.previewZoom?' data-preview-zoom="'+info.previewZoom+'"':'')+
    (info?.preview?' data-board-preview="'+escape(asset.url+'?board-preview='+info.version)+'" data-preview-edge="'+info.preview+'"':''):
    asset?(localPreview?' data-board-preview="'+escape(asset.previewUrl)+'"':'')+' src="'+escape(asset.previewUrl||asset.url)+'"':'';
  const canRedo=l.kind==='real'&&l.threadId&&n.turnId&&n.status==='completed'&&n.kind==='generatedImage';
  const inlineRetry=canRedo&&n.expansionIssue&&!asset;
  const text=inlineRetry?'<div class="textpic reply-prose"><p>'+escape(n.expansionIssue.issue)+'</p>'+
    '<button type="button" class="progress-guide" data-redo>重试扩图</button></div>':
    n.pin?pinMedia(n.pin,n.title):n.file?fileCard(n.file):asset?'<img draggable="false" alt="'+escape(n.title)+'"'+dimensions+source+'>':textCard(l,n);
  const author=nodeAuthor(l,n);
  const title=n.title+(n.parts?' · 图 '+n.part:'');
  const spec=l.expansions?.[n.turnId];
  const legacy=asset&&(asset.expansionVersion||0)<3&&Object.values(spec?.results||{}).some(a=>a.key===asset.key);
  const redoBar=canRedo&&asset?
    '<div class="redo-bar">'+(legacy?'<button type="button" data-recompose>重新合成</button>':'')+
    '<button type="button" data-redo'+(n.expansionIssue?' title="'+escape(n.expansionIssue.issue)+'"':'')+'>'+(n.expansionIssue?'重试扩图':'重新编辑')+'</button></div>':'';
  return '<article tabindex="0" aria-label="'+escape(code+' '+title)+'" data-node="'+escape(n.id)+'" data-lane="'+escape(l.id)+'" class="card '+family+' '+(selectedHere?'selected':'')+(dustRestoring.has(n.id)?' dust-restoring':'')+'"><div class="card-surface"><div class="cap">'+authorIcon(author)+'<button class="details" data-detail title="'+(n.kind==='canvasText'?'阅读文本':'查看轮次与大图')+'" aria-label="'+(n.kind==='canvasText'?'阅读文本':'查看轮次')+'">···</button></div><div class="pic">'+text+'</div></div><button class="port" title="拖出连线，或点按选择操作" aria-label="'+escape('从 '+code+' 拉线')+'">＋</button>'+redoBar+'</article>';
}
const fileTypeLabel=file=>file.ext==='file'?'文件':file.ext.toUpperCase();
function pinterestMediaURL(value){
  if(typeof value!=='string'||value.length>8192)return '';
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&url.hostname.endsWith('.pinimg.com')&&!url.username&&!url.password&&!url.port?url.href:'';
  }catch{return '';}
}
function normalizePin(data){
  if(!data||typeof data.source!=='string')return null;
  const pinPage=/^https:\/\/www\.pinterest\.com\/pin\/(?:\d+|e1_[A-Za-z0-9_-]{8,160})\/$/.test(data.source);

  if(!pinPage&&(!pinterestMediaURL(data.source)||data.source!==data.url&&data.source!==data.poster))return null;
  return {source:data.source,type:data.type==='video'?'video':'image',url:pinterestMediaURL(data.url),poster:pinterestMediaURL(data.poster),title:String(data.title||'Pinterest').slice(0,300)};
}
const frameButton='<button type="button" class="dialog-secondary" data-capture-frame>截取当前帧</button>';
function pinMedia(data,title,full=false){
  const pin=normalizePin(data);
  if(!pin)return '<span class="pin-media">链接无效</span>';
  const original=pin.source.startsWith('https://www.pinterest.com/');
  const link='<a href="'+escape(pin.source)+'" target="_blank" rel="noopener noreferrer">'+(original?'在 Pinterest 查看':'打开素材链接')+' ↗</a>';
  const label=escape(title),poster=escape(pin.poster),url=escape(pin.url);
  let media='';
  const hls=pin.type==='video'&&/\.m3u8(?:[?#]|$)/i.test(pin.url);
  const resolve=pin.type==='video'&&(hls||(!url&&original));
  if(pin.type==='video'&&(url||resolve)){
    media='<video controls playsinline preload="none" aria-label="'+label+'" data-pin-url="'+url+'" data-pin-source="'+escape(pin.source)+'"'+(poster?' poster="'+poster+'"':'')+
      '></video>';
    media+='<button class="dialog-secondary pin-play" type="button" data-pin-play data-source="'+escape(pin.source)+'">播放视频</button>';
  }else if(url||poster)media='<img loading="lazy" decoding="async" draggable="false" referrerpolicy="no-referrer" alt="'+label+'" src="'+(poster||url)+'">';
  return '<div class="pin-media'+(full?' pin-full':'')+'">'+media+'<span class="pin-fallback"'+(media&&(url||resolve||pin.type!=='video')?' hidden':'')+'>'+link+'</span></div>';
}
document.addEventListener('error',e=>{
  const root=e.target.parentElement;
  if(!root?.matches('.pin-media'))return;
  if(e.target.matches('video'))return;
  e.target.hidden=true;root.querySelector('.pin-fallback').hidden=false;
},true);
const pinStreams=new Map();
const pinStreamObserver=new MutationObserver(()=>{
  for(const [video,stream] of pinStreams){
    if(!video.isConnected){stream.destroy();pinStreams.delete(video);}
  }
  if(!pinStreams.size)pinStreamObserver.disconnect();
});
document.addEventListener('click',async event=>{
  const play=event.target.closest('[data-pin-play]');
  if(!play||play.disabled)return;
  const root=play.parentElement,video=root.querySelector('video');
  const original=video.dataset.pinUrl;
  const url=/\.m3u8(?:[?#]|$)/i.test(original)?original:'';
  const fallback=root.querySelector('.pin-fallback');
  const fail=()=>{
    if(!video.isConnected)return;
    video.hidden=true;fallback.hidden=false;
    play.textContent='重试播放';play.hidden=false;play.disabled=false;
  };
  async function playFile(src){
    // Only the preview needs pixel access. A CDN may allow normal playback
    // while declining CORS for frame capture.
    for(const cors of root.classList.contains('pin-full')?[true,false]:[false]){
      if(!video.isConnected)return false;
      if(cors)video.crossOrigin='anonymous';else video.removeAttribute('crossorigin');
      video.src=src;
      try{await video.play();return true;}
      catch(error){if(error.name==='NotAllowedError')return true;}
    }
    return false;
  }
  play.disabled=true;video.hidden=false;fallback.hidden=true;
  try{
    const stored=url?'':original;
    if(stored&&await playFile(stored)){play.hidden=true;return;}
    const direct=await api('pinterest-playback',{source:play.dataset.source}).catch(()=>null);
    if(!video.isConnected)return;
    const mp4=pinterestMediaURL(direct?.url);
    if(mp4&&mp4!==stored&&await playFile(mp4)){play.hidden=true;return;}
    video.removeAttribute('crossorigin');
    if(!url){
      fail();return;
    }else if(video.canPlayType('application/vnd.apple.mpegurl')){
      video.src=url;
      await video.play();
    }else{
      const {default:Hls}=await import('../../assets/pin-hls.js');
      if(!video.isConnected)return;
      if(!Hls.isSupported())throw Error('暂时无法播放此视频');
      const stream=new Hls({progressive:true,enableWorker:false,fetchSetup:(request,init)=>{
        if(!pinterestMediaURL(request.url))throw Error('视频链接无效');
        return new Request(request.url,{...init,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
      }});
      pinStreams.set(video,stream);
      pinStreamObserver.observe(document.body,{childList:true,subtree:true});
      stream.on(Hls.Events.ERROR,(_,data)=>{
        if(!data.fatal)return;
        stream.destroy();pinStreams.delete(video);fail();
      });
      stream.once(Hls.Events.MANIFEST_PARSED,()=>void video.play().catch(()=>{}));
      stream.loadSource(url);stream.attachMedia(video);
    }
    play.hidden=true;
  }catch{fail();}
});
function showPin(pin,heading,id){
  pin=normalizePin(pin);if(!pin)return;
  const action=id?(pin.type==='video'?'截取视频':pin.url?'编辑图片':''):'';
  showDialog(heading,'<div class="detail-scroll"><figure class="detail-image-view">'+pinMedia(pin,pin.title,true)+
    '<figcaption>'+escape(pin.title)+'</figcaption></figure></div><footer class="node-actions">'+
    (id&&pin.type==='video'?frameButton:'')+(action?'<button class="dialog-secondary" type="button" data-pin-edit>'+action+'</button>':'')+
    '<a class="detail-primary" target="_blank" rel="noopener noreferrer" href="'+escape(pin.source)+'">'+(pin.source.startsWith('https://www.pinterest.com/')?'打开 Pinterest 原帖':'打开素材链接')+' ↗</a></footer>','node-detail image-preview-detail');
  const frame=$('dialogBody').querySelector('[data-capture-frame]');
  if(frame)frame.onclick=()=>captureFrame(id,$('dialogBody').querySelector('video'),frame);
  const edit=$('dialogBody').querySelector('[data-pin-edit]');
  if(edit)edit.onclick=async()=>{
    if(pin.type!=='video'){editImage(id);return;}
    edit.disabled=true;
    try{await trimNode(id,edit);}finally{edit.disabled=false;}
  };
}
async function addPinterestPin(input,point){
  const pin=normalizePin(input);
  if(!pin)throw Error('Pin 链接无效');
  if(!point){
    const existing=state.lanes.flatMap(visibleNodes).find(node=>node.pin?.source===pin.source);
    if(existing){
      if(!(existing.pin.type==='video'&&pin.type!=='video')&&(pin.url||!existing.pin.url))Object.assign(existing,{pin,title:pin.title});
      renderBoard();locate(existing.id);
      if(!await save())throw Error(saveError);
      return '这条 Pin 已在画布中';
    }
  }
  const node={id:uid(),title:pin.title,prompt:pin.source,kind:'pinterest',status:'asset',createdAt:Date.now(),assets:[],pin};
  const lane={id:uid(),code:nextCode(),kind:'upload',title:'Pinterest',grid:true,importedAt:Date.now(),origin:point||newGroupOrigin(),nodes:[node]};
  state.lanes.push(lane);renderBoard();renderPanel();
  if(!point)locate(node.id);
  animatePlacement(lane);
  if(!await save())throw Error(saveError);
  if(!assetPanel.inert&&assetPanel.dataset.mode!=='pinterest')refreshCurrentAssets();
  notice('已加入画布');return '已加入画布';
}
// Fetch the page count only after a lazy cover has actually loaded.
async function mountDocumentCard(cover){
  const button=cover.nextElementSibling.querySelector('.doc-next');
  const src=cover.getAttribute('src').split('?')[0];
  try{
    const response=await fetch(src+'?view=pages');
    if(!response.ok||!cover.isConnected)return;
    const {count}=await response.json();
    if(!Number.isInteger(count)||count<2)return;
    let page=1;
    function label(){
      cover.dataset.page=String(page);
      button.hidden=false;
      button.textContent=page+' / '+count;
      button.title=(page===count?'回到封面':'下一页')+' · Shift 点击上一页';
      button.setAttribute('aria-label','第 '+page+' 页，共 '+count+' 页，'+button.title);
    }
    async function flip(step){
      if(button.disabled)return;
      const n=(page-1+step+count)%count+1;
      const next=new Image();
      button.disabled=true;
      next.src=src+(n===1?'?view=cover':'?view=page&page='+n);
      try{
        await next.decode();
        if(!cover.isConnected)return;
        page=n;cover.src=next.src;
        cover.alt=button.previousElementSibling.title+' · 第 '+n+' 页';
        label();
      }catch{if(cover.isConnected)notice('此页暂时无法预览');}
      finally{button.disabled=false;}
    }
    button.onclick=e=>flip(e.shiftKey?-1:1);
    button.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();void flip(e.key==='ArrowLeft'?-1:1);
    };
    label();
  }catch{/* A failed page count still leaves the cover and detail action available. */}
}
function fileCard(file){
  const label='<div class="textpic artifact-card"><small>'+escape(fileTypeLabel(file))+'</small><strong title="'+escape(file.name)+'">'+escape(file.name)+'</strong></div>';
  if(!artifactFilename(file.url))return label;
  const preview=filePreviewKind(file.ext);
  if(preview==='document')return '<img class="file-image-preview doc-cover" loading="lazy" draggable="false" alt="'+escape(file.name+' · 封面')+'" src="'+escape(file.url)+'?view=cover">'+
    '<div class="textpic artifact-card doc-caption"><strong title="'+escape(file.name)+'">'+escape(file.name)+'</strong><button type="button" class="doc-next" hidden></button></div>';
  if(preview==='image')return '<img class="file-image-preview" draggable="false" alt="'+escape(file.name)+'" src="'+escape(filePreviewURL(file))+'">'+label;
  if(preview==='audio')return audioCardMarkup(escape(file.name),escape(fileTypeLabel(file)),escape(filePreviewURL(file)));
  if(preview!=='video'){
    const name=escape(file.name);
    return '<div class="textpic artifact-card file-summary"><small>'+escape(fileTypeLabel(file))+'</small><strong title="'+name+'">'+name+'</strong>'+
      '<a class="file-download" href="'+escape(file.url)+'" download="'+name+'" draggable="false" title="下载文件" aria-label="下载 '+name+'"></a></div>';
  }
  return '<div class="video-card"><div class="video-stage"><video playsinline preload="metadata" aria-label="'+escape(file.name)+'" src="'+escape(file.url)+'"></video><button type="button" data-video-play aria-label="'+escape('播放 '+file.name)+'"></button><span class="video-duration"></span></div><div class="textpic artifact-card"><strong title="'+escape(file.name)+'">'+escape(file.name)+'</strong></div></div>';
}
function updateLaneLayers(raise){
  const ids=new Set(state.lanes.map(l=>l.id));
  const order=new Set((state.laneStack||[]).filter(id=>ids.has(id)));
  for(const id of ids)order.add(id);
  if(raise&&ids.has(raise)){order.delete(raise);order.add(raise);}
  state.laneStack=[...order];
  laneLayers=new Map(state.laneStack.map((id,i)=>[id,i*5]));
  for(const [id,frame] of frames)frame.style.setProperty('--group-layer',laneLayers.get(id));
  for(const el of elements.values())el.style.setProperty('--group-layer',laneLayers.get(el.dataset.lane));
  // A collection can span lanes. Keep its members above every participating lane frame.
  for(const group of state.collections||[]){
    const cards=group.members.map(nodeElement).filter(Boolean);
    const layer=Math.max(...cards.map(el=>laneLayers.get(el.dataset.lane)));
    for(const card of cards)card.style.setProperty('--group-layer',layer);
  }
}
function bringLaneForward(id){
  if(!id||state.laneStack?.at(-1)===id)return;
  updateLaneLayers(id);
  for(const plane of $('edges').querySelectorAll('[data-edge-lane]')){
    plane.style.zIndex=(laneLayers.get(plane.dataset.edgeLane)||0)+1;
  }
  save();
}
const progressBeams=new WeakMap();
const filmWaiting=new WeakMap();
function setCardFilmWait(card,visible,activity){
  const current=filmWaiting.get(card);
  if(current&&visible&&activity?.imageStartedAtMs)current.started=activity.imageStartedAtMs;
  if(visible===Boolean(current))return false;
  if(current){
    current.unmount();
    current.tile.remove();filmWaiting.delete(card);
  }else{
    const tile=document.createElement('div');
    tile.className='film-wait';
    card.append(tile);
    const stopTray=mountFilmTray(tile);
    const badge=document.createElement('span');
    badge.className='film-status';
    badge.title='根据生成耗时估算，实际进度以出图为准';
    tile.append(badge);
    const wait={tile,started:activity?.imageStartedAtMs||Date.now(),unmount(){clearInterval(timer);stopTray();}};
    let percent=0;
    const tick=()=>{
      // Only a completed image can end the wait. Ease toward 99% while the tool runs.
      const elapsed=Math.max(0,Date.now()-wait.started);
      const estimate=Math.max(1,Math.min(99,Math.floor(100*(1-Math.exp(-elapsed/90000)))));
      if(estimate<=percent)return;
      percent=estimate;
      badge.textContent='生成中 '+percent+'%';
      badge.setAttribute('aria-label','生成中，预估进度 '+percent+'%');
    };
    tick();
    const timer=setInterval(tick,1000);
    filmWaiting.set(card,wait);
  }
  return true;
}
function pendingFilm(lane,node){
  if(isComposing(lane,node.turnId))return false;
  const activity=latestTurnActivity.get(lane);
  return Boolean(node.pending&&!node.settled&&!node.queued&&
    (node.kind==='generatedImage'||activity?.id===node.turnId&&activity?.imageGenerating));
}
// Keep the board's 216px grid and saved coordinates. Fit the visible surface
// and its incoming/outgoing connections to the image within that column.
function fitPhotoCard(card,image){
  const w=Number(image.getAttribute('width'))||image.naturalWidth;
  const h=Number(image.getAttribute('height'))||image.naturalHeight;
  if(!w||!h)return;
  // Raise the height only for narrow portraits. The cap wins for long strips.
  const ratio=w/h;
  const height=Math.min(MAX_PHOTO_HEIGHT,Math.max(PHOTO_HEIGHT,PORTRAIT_WIDTH/ratio));
  const width=Math.min(WIDTH,height*ratio);
  image.dataset.displayEdge=Math.ceil(Math.max(width,width/ratio));
  card.style.setProperty('--photo-height',height+'px');
  card.dataset.photoWidth=width;
  card.style.setProperty('--photo-width',width+'px');
  card.classList.toggle('strip-photo',Math.max(w/h,h/w)>=3);
}
const boardMarkup=new WeakMap();
function parseBoardItem(html){
  const template=document.createElement('template');
  template.innerHTML=html;
  return template.content.firstElementChild;
}
function orderBoardItems(container,items){
  const keep=new Set(items);
  let changed=false;
  for(const child of [...container.children]){
    if(keep.has(child))continue;
    observeSizes.unobserve(child);
    const image=child.querySelector('img[data-board-src],img[data-board-preview]');
    if(image){imageObserver.unobserve(image);nearbyImages.delete(image);}
    progressBeams.get(child)?.();
    setCardFilmWait(child,false);
    child.querySelector('video,audio')?.pause();
    child.remove();changed=true;
  }
  let cursor=container.firstElementChild;
  for(const child of items){
    if(child===cursor)cursor=cursor.nextElementSibling;
    else{container.insertBefore(child,cursor);changed=true;}
  }
  return changed;
}
function paintNodeBorder(card,id){
  const key=state.nodeBorderColors?.[id];
  const color=Object.hasOwn(borderColors,key)?borderColors[key][1]:'';
  if(card.style.getPropertyValue('--node-border')!==color)card.style.setProperty('--node-border',color);
}
function reconcileCards(rows){
  const mounted=[],changed=new Set();
  // Start a few visible originals before the first observer callback. Cap
  // decoded pixels on dense boards and leave all prefetches to the observer.
  let slots=!firstVisit&&!elements.size?3:0,pixels=12_000_000;
  const right=slots?(innerWidth-camera.x)/camera.z:0,bottom=slots?(innerHeight-camera.y)/camera.z:0;
  const children=rows.map(([lane,node])=>{
    const html=cardHtml(lane,node),old=nodeElement(node.id);
    let card=old;
    if(!old||boardMarkup.get(old)!==html){
      const next=parseBoardItem(html);
      // Mark the actual table parent once. A :has(>table) rule targeting
      // arbitrary children restyles the whole board on menu state changes.
      if(html.includes('<table'))next.querySelector('.rich-message .node-excerpt>table')?.parentElement.classList.add('table-excerpt');
      const player=old?.querySelector('video,audio'),incoming=next.querySelector('video,audio');
      const progress=old?.querySelector('.turn-progress')&&next.querySelector('.turn-progress');
      const editing=old?.querySelector('[data-clarification-text]:focus')&&next.querySelector('[data-clarification-text]:not(:disabled)')&&
        old.querySelector('.clarification-question').textContent===next.querySelector('.clarification-question').textContent;
      const samePlayer=player&&incoming&&(player.dataset.pinSource?
        player.dataset.pinSource===incoming.dataset.pinSource&&player.dataset.pinUrl===incoming.dataset.pinUrl:
        player.getAttribute('src')===incoming.getAttribute('src'));
      const doc=old&&node.file&&old.querySelector('.doc-cover');
      const sameDocument=doc&&doc.getAttribute('src').split('?')[0]===node.file.url&&
        old.querySelector('.doc-caption strong').title===node.file.name;
      if(progress||editing||samePlayer||sameDocument){
        old.className=next.className;
        if(!progress)old.setAttribute('aria-label',next.getAttribute('aria-label'));
        for(const selector of progress?['.cap','.turn-progress']:editing||sameDocument?['.cap','.port']:['.cap','.artifact-card,.audio-heading','.port']){
          const previous=old.querySelector(selector),current=next.querySelector(selector);
          if(previous&&current&&previous.outerHTML!==current.outerHTML)previous.replaceWith(current);
        }
      }else{
        card=next;mounted.push(card);
        // Re-rendering a selected card must not blank the image for a frame.
        const prior=old?.querySelector('img[data-board-src][src]');
        const image=prior&&card.querySelector('img[data-board-src]');
        if(image&&prior.dataset.boardSrc===image.dataset.boardSrc&&prior.dataset.version===image.dataset.version)
          loadBoardImage(image,prior.getAttribute('src')===prior.dataset.boardSrc);
        if(card.matches('.pending-card'))card.style.setProperty('--ripple-delay',-(performance.now()%2353)+'ms');
      }
      boardMarkup.set(card,html);
      changed.add(node.id);
    }
    paintNodeBorder(card,node.id);
    const activity=latestTurnActivity.get(lane);
    if(setCardFilmWait(card,pendingFilm(lane,node),activity?.id===node.turnId?activity:null))changed.add(node.id);
    const {x,y}=position(node.id);
    if(slots&&x<right&&y<bottom&&x+WIDTH>-camera.x/camera.z&&y+MAX_PHOTO_HEIGHT+40>-camera.y/camera.z){
      const image=card.querySelector('img[data-board-src]');
      if(image){
        const size=Number(image.getAttribute('width'))*Number(image.getAttribute('height'));
        if(size<=pixels){slots--;pixels-=size;loadBoardImage(image,true);}
      }
    }
    if(paintCardPosition(card,x,y))changed.add(node.id);
    return card;
  });
  const previousIds=[...elements.keys()];
  const structureChanged=children.length!==previousIds.length||children.some((el,i)=>el.dataset.node!==previousIds[i]);
  const domChanged=orderBoardItems($('nodes'),children);
  for(const child of mounted){
    const photo=child.querySelector('.card-surface > .pic > img:not(.doc-cover,.file-image-preview)');
    if(photo){
      fitPhotoCard(child,photo);
      if(!child.dataset.photoWidth)photo.addEventListener('load',()=>fitPhotoCard(child,photo),{once:true});
    }
    const image=child.querySelector('img[data-board-src],img[data-board-preview]');
    if(image)imageObserver.observe(image);
    const cover=child.querySelector('.doc-cover');
    if(cover){
      if(cover.naturalWidth)void mountDocumentCard(cover);
      else cover.addEventListener('load',()=>mountDocumentCard(cover),{once:true});
    }
    const audioCard=child.querySelector('.audio-card');
    if(audioCard)mountAudioCard(audioCard,notice);
    const video=child.querySelector('.video-stage video');
    if(video){
      const metadata=()=>{
        if(!video.videoWidth)return;
        video.style.aspectRatio=video.videoWidth+'/'+video.videoHeight;
        if(Number.isFinite(video.duration))video.parentElement.querySelector('.video-duration').textContent=
          Math.floor(video.duration/60)+':'+String(Math.floor(video.duration%60)).padStart(2,'0');
      };
      video.addEventListener('loadedmetadata',metadata);
      metadata();
      void setVideoCardPoster(video);
    }
    if(child.querySelector('.turn-progress')){
      const host=document.createElement('div');
      host.className='progress-beam';
      host.setAttribute('aria-hidden','true');
      child.append(host);
      progressBeams.set(child,mountProgressBeam(host));
    }
    observeSizes.observe(child,{box:'border-box'});
  }
  if(domChanged)elements=new Map(children.map(el=>[el.dataset.node,el]));
  return {changed,structureChanged};
}
function reconcileFrames(){
  const titles=displayedTitles(state.lanes);
  const children=state.lanes.map(lane=>{
    const html=frameHtml(lane,titles.get(lane)),old=frames.get(lane.id);
    if(old&&boardMarkup.get(old)===html)return old;
    const frame=parseBoardItem(html);
    if(old){
      frame.style.cssText=old.style.cssText;
      frame.hidden=old.hidden;
    }
    boardMarkup.set(frame,html);
    return frame;
  });
  if(orderBoardItems($('groups'),children))frames=new Map(children.map(el=>[el.dataset.group,el]));
}
let collectionMarkup='',boardGeometry='';
function renderBoard(incremental=false){
  const groups=state.collections||[];
  collectionForNode=new Map(groups.flatMap(group=>group.members.map(id=>[id,group])));
  // A history refresh after a pan should scan the position table only once.
  const pendingPositions=Object.keys(state.positions).filter(id=>id.includes('~pending~'));
  for(const l of state.lanes)reconcileBoardRows(l,pendingPositions);
  reconcileInlineImages();
  reconcileFoldedRows();
  ensurePositions();
  const visible=new Map(state.lanes.map(l=>[l,visibleNodes(l)]));
  const {changed,structureChanged}=reconcileCards(state.lanes.flatMap(l=>visible.get(l).map(n=>[l,n])));
  if(changed.size||structureChanged)imageLens.refresh();
  for(const [id,springs] of cardMagnets)if(changed.has(id))paintCardMagnet(id,springs);
  reconcileFrames();
  const collections=JSON.stringify(groups.map(({id,name,referenceGroup,colorTag,members})=>[id,name,referenceGroup,colorTag,members]));
  if(collections!==collectionMarkup){
    $('collections').replaceChildren(...groups.map(group=>{
      const frame=document.createElement('div'),label=document.createElement('button');
      frame.className='collection-frame';frame.classList.toggle('reference-group',Boolean(group.referenceGroup));frame.members=group.members;
      if(group.colorTag)frame.dataset.colorTag=group.colorTag;
      label.textContent=group.name;label.dataset.collection=group.id;label.title='拖动移动素材组，右键管理';
      frame.append(label);return frame;
    }));
    collectionMarkup=collections;
  }
  updateLaneLayers();

  const conversations=prepareConversations(visible);
  const count=conversations.length+' 条对话';
  if($('laneCount').textContent!==count)$('laneCount').textContent=count;
  renderBotStatus();
  watchImageEvents();
  renderConversationList();
  if (!$('assetPanel').inert&&$('assetPanel').dataset.mode!=='pinterest') refreshCurrentAssets();
  syncCamera();
  const geometry=JSON.stringify([collections,state.removedNodes,[...equivalentImages],state.lanes.map(l=>
    [l.id,l.grid,l.origin,l.frameWidth,l.pinned,l.tidied,l.imagesOnly,l.folded,l.parent,l.sources,l.turnSources])]);
  for(const id of changed){
    const el=nodeElement(id);
    if(el)measuredHeights.set(el,el.offsetHeight);
  }
  if(!incremental||structureChanged||geometry!==boardGeometry)arrangeGroups();
  else if(changed.size)arrangeGroups(changed);
  if(conversationPreview)previewConversation(conversationPreview.laneId,conversationPreview.overview);
  boardGeometry=geometry;
  for(const id of pendingResultWaves)animateResult(id);
  pendingResultWaves.clear();
  coachPanel?.reconcile();
}
function endpoint(id,edge){
  id=equivalentImages.get(id)||id;
  const el=nodeElement(id),p=position(id);if(!el||!p)return null;
  const height=cardHeight(id);
  const inset=(WIDTH-Number(el.dataset.photoWidth||WIDTH))/2;
  const y=p.y+height*.5+(el.dataset.photoWidth?12:0);
  if(edge==='right')return {x:p.x+WIDTH-inset,y};
  if(edge==='left')return {x:p.x+inset,y};
  return {x:p.x+WIDTH/2,y:p.y+height+8};
}
reducedWireMotion.addEventListener('change',drawEdges);
const sequenceLinks=new Map(),referenceGroups=new Map();
const edgeMarkup=new WeakMap();
let highlightedLinks=new Set(),draftWireHits=[];
function wireGradientVector(a,b){
  const dx=b.x-a.x,dy=b.y-a.y;
  return {x1:a.x,y1:a.y,x2:dx||dy?b.x:a.x+1,y2:b.y,dx,dy};
}
function wireGradient(id,a,b){
  const {x1,y1,x2,y2,dx,dy}=wireGradientVector(a,b);
  const motion=reducedWireMotion.matches?'':'<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="'+dx+' '+dy+'" dur="2.4s" repeatCount="indefinite"/>';
  return '<linearGradient id="'+id+'" gradientUnits="userSpaceOnUse" spreadMethod="repeat" x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'">'+
    '<stop stop-color="#3159ad"/><stop offset=".38" stop-color="#457eff"/><stop offset=".54" stop-color="#75bbff"/><stop offset=".62" stop-color="#c5eeff"/><stop offset=".73" stop-color="#548eff"/><stop offset="1" stop-color="#3159ad"/>'+motion+'</linearGradient>';
}
function highlightOutgoingEdges(ids){
  const next=new Set();
  for(const id of ids){
    const key=equivalentImages.get(id)||id;
    for(const link of sequenceLinks.get(key)||[]){
      if((equivalentImages.get(link.from)||link.from)===key)next.add(link);
    }
  }
  for(const link of highlightedLinks){
    if(next.has(link))continue;
    link.path.classList.remove('selected-edge');
    link.path.style.removeProperty('stroke');
    link.gradient.remove();link.gradient=null;
  }
  for(const link of next){
    if(highlightedLinks.has(link))continue;
    const defs=link.path.ownerSVGElement.querySelector('defs');
    defs.insertAdjacentHTML('beforeend',wireGradient(link.gradientId,link.a,link.b));
    link.gradient=defs.lastElementChild;
    link.path.style.stroke='url(#'+link.gradientId+')';
    link.path.classList.add('selected-edge');
  }
  highlightedLinks=next;
}
function sequenceGeometry(l,from,to){
  const a=endpoint(from,'right'),b=endpoint(to,'left');
  if(!a||!b)return null;
  const gutter=position(to).y-27;
  if(l.grid&&b.x<a.x&&gutter>a.y)return {a,b,wrap:true,d:'M '+a.x+' '+a.y+' h 16 V '+gutter+' H '+(b.x-16)+' V '+b.y+' H '+b.x};
  const d=Math.min(125,Math.max(5,Math.abs(b.x-a.x)*.44));
  return {a,b,wrap:false,d:'M '+a.x+' '+a.y+' C '+[a.x+d,a.y,b.x-d,b.y].join(' ')+' '+b.x+' '+b.y};
}
function scheduleDragGeometry(g){
  if(!g.geometryFrame)g.geometryFrame=requestAnimationFrame(()=>updateDragGeometry(g));
}
function updateDragGeometry(g){
  g.geometryFrame=0;
  const moved=g.movedIds||=new Set(g.members.map(m=>m.id));
  const lanes=g.movedLanes||=new Set(g.members.map(m=>nodeElement(m.id)?.dataset.lane));
  positionFrames(lanes);updateMovedEdges(moved);
}
function updateMovedEdges(moved){
  const links=new Set(),groups=new Set();
  for(const id of moved){
    for(const link of sequenceLinks.get(id)||[])links.add(link);
    for(const group of referenceGroups.get(id)||[])groups.add(group);
  }
  for(const group of groups)routeReferences(group);
  if(state.draft||pendingMenu||gesture?.kind==='wire')drawDraftEdges();
  for(const link of links){
    const geom=sequenceGeometry(link.lane,link.from,link.to);
    if(!geom||link.path.getAttribute('d')===geom.d)continue;
    link.a=geom.a;link.b=geom.b;
    edgeMarkup.delete(link.path.ownerSVGElement);
    link.path.setAttribute('d',geom.d);link.path.classList.toggle('row-wrap',geom.wrap);
    if(link.gradient)moveGradient(link.gradient,geom.a,geom.b);
  }
}
function moveGradient(gradient,a,b){
  const {dx,dy,...coords}=wireGradientVector(a,b);
  for(const [name,value] of Object.entries(coords))gradient.setAttribute(name,value);
  gradient.querySelector('animateTransform')?.setAttribute('to',dx+' '+dy);
}
function verticalCurve(a,b){
  const d=Math.min(125,Math.max(22,Math.abs(b.y-a.y)*.44));
  return 'M '+a.x+' '+a.y+' C '+[a.x,a.y+d,b.x,b.y-d].join(' ')+' '+b.x+' '+b.y;
}
// Reuse the transient SVG while dragging. Neither the static planes nor the
// animation clocks of the live gradients need to restart as the cursor moves.
let draftPlane;
function drawDraftEdges(){
  const wires=[];
  function draftWires(ids,target,type='live',removable=false){
    for(const id of new Set(ids.filter(Boolean).map(id=>equivalentImages.get(id)||id))){
      const a=endpoint(id,'bottom');
      if(a)wires.push({a,b:target,type,source:removable?id:null});
    }
  }
  if(state.draft){
    const target=state.draft.textSource?{x:state.draft.x,y:state.draft.y+26*composerScale()/camera.z}:state.draft;
    draftWires([state.draft.textSource,state.parent,...state.selected.map(r=>r.id)],target,state.draft.textSource?'text-wire':'live',!busy);
  }
  if(gesture?.kind==='wire'&&previewEnd){
    const refs=state.draft?[]:gesture.refs;
    draftWires([gesture.id,...refs.map(r=>r.id)],previewEnd);
  }
  if(pendingMenu){
    draftWires([pendingMenu.id,...pendingMenu.refs.map(r=>r.id)],pendingMenu.point);
  }
  if(!wires.length){
    draftPlane?.remove();draftPlane=null;draftWireHits=[];
  }else{
    const signature=JSON.stringify(wires.map(w=>[w.type,w.source]));
    if(draftPlane?.dataset.signature!==signature){
      draftPlane?.remove();
      draftPlane=document.createElementNS('http://www.w3.org/2000/svg','svg');
      draftPlane.setAttribute('width','1');draftPlane.setAttribute('height','1');
      draftPlane.dataset.signature=signature;
      draftPlane.innerHTML=wires.map(({a,b,type,source},i)=>{
        const id='draft-wire-'+i;
        return '<defs>'+wireGradient(id,a,b)+'</defs><path class="edge '+type+'" style="stroke:url(#'+id+')"/>'+
          (source?'<path class="draft-wire-hit" data-source="'+escape(source)+'"/>':'');
      }).join('');
      $('edges').append(draftPlane);
      draftWireHits=[...draftPlane.querySelectorAll('.draft-wire-hit')];
    }
    draftPlane.style.zIndex=laneLayers.size*5;
    let el=draftPlane.firstElementChild;
    for(const {a,b,source} of wires){
      moveGradient(el.firstElementChild,a,b);
      const path=verticalCurve(a,b);
      el=el.nextElementSibling;
      el.setAttribute('d',path);
      if(source){el=el.nextElementSibling;el.setAttribute('d',path);}
      el=el.nextElementSibling;
    }
  }
  if(!draftWireHits.some(path=>path.dataset.source===cutDraftWire.dataset.source))cutDraftWire.hidden=true;
}
// Siblings share side slots. Moving one reference can change the routing of
// the other paths entering the same target, but not any unrelated group.
function routeReferences(group){
  const p=position(group.to);
  let side=0;
  for(const link of group.links){
    const a=endpoint(link.from,'bottom');
    if(Math.abs(p.x+WIDTH/2-a.x)>WIDTH&&p.y<a.y+70){
      const left=a.x<p.x+WIDTH/2;
      const b={x:left?p.x:p.x+WIDTH,y:p.y+58+side++*24};
      const dx=Math.min(155,Math.abs(a.x-b.x)*.45);
      link.d='M '+a.x+' '+a.y+' C '+a.x+' '+(a.y+55)+' '+(b.x+(left?-dx:dx))+' '+b.y+' '+b.x+' '+b.y;
    }else link.d=verticalCurve(a,{x:p.x+WIDTH/2,y:p.y});
    if(link.path&&link.path.getAttribute('d')!==link.d){
      edgeMarkup.delete(link.path.ownerSVGElement);
      link.path.setAttribute('d',link.d);
    }
  }
}
function drawEdges(){
  highlightOutgoingEdges([]);
  sequenceLinks.clear();referenceGroups.clear();
  const links=[],references=[],layers=[];
  let paths=[],arrow='';
  // A new result changes the sequence in its lane. Retain the other SVG
  // subtrees when their paths, markers and dependencies still match.
  const container=$('edges');
  draftPlane?.remove();draftPlane=null;
  const previous=new Map([...container.children].map(el=>[el.dataset.edgeLane,el]));
  function plane(z,content,id){
    const markup=content.join('');
    let el=previous.get(id);
    previous.delete(id);
    if(!el){
      el=document.createElementNS('http://www.w3.org/2000/svg','svg');
      el.setAttribute('width','1');el.setAttribute('height','1');
      if(id)el.dataset.edgeLane=id;
    }
    if(edgeMarkup.get(el)!==markup){
      el.innerHTML=markup;
      edgeMarkup.set(el,markup);
    }
    el.style.zIndex=z;
    return el;
  }
  function referenceWires(ids,first,visibleOrder,drawn,parent){
    const targetIndex=visibleOrder.get(first.id);
    const group={to:first.id,links:[]};
    const sources=new Set(ids.filter(Boolean).map(id=>equivalentImages.get(id)||id));
    for(const id of sources){
      // The sequence already connects earlier cards and the adjacent inline reference.
      if((visibleOrder.get(id)??Infinity)<=targetIndex+1)continue;
      const key=JSON.stringify([id,first.id]);
      if(drawn.has(key))continue;
      const a=endpoint(id,'bottom');if(!a)continue;
      drawn.add(key);
      const type=id===(equivalentImages.get(parent)||parent)?'branch':'reference';
      group.links.push({from:id,type});
    }
    if(!group.links.length)return;
    for(const id of [group.to,...group.links.map(link=>link.from)]){
      if(!referenceGroups.has(id))referenceGroups.set(id,[]);
      referenceGroups.get(id).push(group);
    }
    routeReferences(group);
    for(const link of group.links){
      paths.push('<path class="edge '+link.type+'" d="'+link.d+'"/>');
      references.push(link);
    }
  }
  for(const [i,l] of state.lanes.entries()){
    const nodes=visibleNodes(l);
    if(!nodes.length)continue;
    const sequence=nodes.filter(n=>n.status!=='unlinked');
    arrow='sequence-arrow-'+i;
    paths=[];
    for(let i=1;!l.colorTag&&i<sequence.length;i++){
      const from=sequence[i-1].id,to=sequence[i].id,geom=sequenceGeometry(l,from,to);
      if(!geom)continue;
      paths.push('<path class="edge sequence'+(geom.wrap?' row-wrap':'')+'" marker-end="url(#'+arrow+')" d="'+geom.d+'"/>');
      links.push({lane:l,from,to,a:geom.a,b:geom.b});

    }
    const visibleOrder=new Map(sequence.map((node,index)=>[node.id,index]));
    const drawnReferences=new Set();
    if(sequence.length&&(!foldedRows.has(l)||l.startTurn&&sequence[0].turnId===l.startTurn))
      referenceWires([l.parent,...(l.sources||[]).map(r=>r.id)],sequence[0],visibleOrder,drawnReferences,l.parent);
    for(const [turnId,refs] of Object.entries(l.turnSources||{})){
      const first=sequence.find(n=>n.turnId===turnId);
      if(first)referenceWires(refs.map(r=>r.id),first,visibleOrder,drawnReferences);
    }
    if(paths.length){
      if(nodes.length>1)paths.unshift('<defs><marker id="'+arrow+'" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L6,3 L0,6 Z"/></marker></defs>');
      layers.push(plane((laneLayers.get(l.id)||0)+1,paths,l.id));
    }
  }
  if(links.length)layers.unshift(plane(0,['<defs><marker id="selected-sequence-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z"/></marker></defs>']));
  for(const el of previous.values())el.remove();
  let cursor=container.firstElementChild;
  for(const el of layers){
    if(el===cursor)cursor=el.nextElementSibling;
    else container.insertBefore(el,cursor);
  }
  drawDraftEdges();
  const referencePaths=$('edges').querySelectorAll('path.reference,path.branch');
  references.forEach((link,i)=>link.path=referencePaths[i]);
  const pathsInOrder=$('edges').querySelectorAll('path.sequence');
  links.forEach((link,i)=>{
    link.path=pathsInOrder[i];
    link.gradientId='selected-wire-'+i;
    for(const id of [link.from,link.to]){
      const key=equivalentImages.get(id)||id;
      if(!sequenceLinks.has(key))sequenceLinks.set(key,[]);
      sequenceLinks.get(key).push(link);
    }
  });
  highlightOutgoingEdges(state.selected.map(r=>r.id));
}
function showDraftWireCut(event,p){
  if(!draftWireHits.length)return;
  if(event.target===cutDraftWire)return;
  cutDraftWire.hidden=true;
  if(!state.draft||busy||hand||space||event.target.closest('.card,.popup,button,a[href]'))return;
  const {x,y}=worldAt(p.x,p.y);
  const point=new DOMPoint(x,y);
  const hit=draftWireHits.find(path=>path.isPointInStroke(point));
  if(!hit)return;
  const source=hit.dataset.source;
  cutDraftWire.dataset.source=source;
  cutDraftWire.setAttribute('aria-label','断开 '+targetCode(source)+' 的连线');
  cutDraftWire.style.left=p.x+'px';cutDraftWire.style.top=p.y+'px';
  cutDraftWire.hidden=false;
}
cutDraftWire.onclick=()=>{
  if(!state.draft||busy||cutDraftWire.hidden)return;
  const source=cutDraftWire.dataset.source;
  const matches=id=>(equivalentImages.get(id)||id)===source;
  state.selected=state.selected.filter(ref=>!matches(ref.id));
  if(matches(state.parent))state.parent=null;
  if(matches(state.draft.textSource)){
    delete state.draft.textSource;delete state.draft.textRoute;
  }
  if(!state.parent&&!state.draft.textSource&&!state.selected.length&&!state.draft.guide)state.draft.localOnly=true;
  cutDraftWire.hidden=true;
  update();$('prompt').focus({preventScroll:true});
};
function positionPopups(){
  for(const [el,p] of [[menu,pendingMenu?.point],[composerFrame,!imageComposer&&state.draft],[$('sendingNode'),state.draft],[textEditor,textDraft?.point]]){
    if(!p||el.hidden)continue;
    const s=screenAt(p,conversationPreview?.view);el.style.left=s.x+'px';el.style.top=s.y+'px';
  }
  composerTools.position();positionPicker();skillPicker.position();positionReferencePreview();promptLibrary.position();
}
function revealPopup(el,p){
  const s=screenAt(p),pad=12;
  const {width,height}=el.getBoundingClientRect();
  const x=clamp(s.x,pad,Math.max(pad,viewport.clientWidth-width-pad));
  const y=clamp(s.y,pad,Math.max(pad,viewport.clientHeight-height-pad));
  if(x===s.x&&y===s.y)return;
  camera.x+=x-s.x;camera.y+=y-s.y;syncCamera();save();
}
const nativePromptSizing=CSS.supports('field-sizing','content');
function sizePrompt(){
  if(nativePromptSizing||composer.hidden)return;
  const prompt=$('prompt'),scrollTop=prompt.scrollTop;
  prompt.style.height='0';
  prompt.style.height=prompt.scrollHeight+'px';
  prompt.scrollTop=scrollTop;
}
new ResizeObserver(([entry])=>{
  if(composer.hidden||!composerContext().draft)return;
  composerFrame.style.setProperty('--composer-height',entry.borderBoxSize[0].blockSize+'px');
  const floor=clamp(456/composer.offsetWidth,.8,1);
  if(minComposerScale!==floor){
    minComposerScale=floor;
    syncCamera();
    paintPromptMentions();
  }
  if(imageComposer)return positionPopups();
  revealPopup(composer,state.draft);
  composerTools.position();positionPicker();skillPicker.position();positionReferencePreview();promptLibrary.position();
}).observe(composer);
new ResizeObserver(()=>paintPromptMentions()).observe($('prompt'));
let modelCatalog=null, modelRequest=null, modelLoadError=false;
function loadModels(){
  if(modelRequest)return modelRequest;
  modelLoadError=false;
  modelRequest=api('models',{}).then(data=>{modelCatalog=data.models;})
    .catch(()=>{modelLoadError=true;}).finally(()=>{
      modelRequest=null;
      if(composerContext().draft)renderPanel();
    });
  return modelRequest;
}
// The project dropdown and coach details share the reveal and row springs.
const menuHeightSpring=[240,22];
const menuRowMotion={stiffness:260,damping:22,distance:18,delay:80,stagger:50};
const picker=$('composerPicker'),pickerChoices=$('composerChoices');
const pickerHome=picker.parentElement,choiceControls=new WeakMap(),choiceDialogs=new WeakSet();
let pickerButton=null,pickerAnchor=null,activeValue=null;
const pickerMotion=attachMenuMotion({
  menu:picker,anchor:()=>pickerAnchor,rowSelector:'.choice-row',radius:'var(--composer-radius)',
  surface:picker.querySelector('.picker-surface'),scrollPane:pickerChoices,stretchSurface:true,
  clipContents:()=>Boolean(choiceControls.get(pickerAnchor)?.detail),
  hideAtOrigin:()=>pickerAnchor===$('effortModel'),
  opensUp:()=>picker.dataset.direction==='up',
  onFinish(open){
    if(open)return;
    const detail=choiceControls.get(pickerAnchor)?.detail;
    if(detail)detail.panel.hidden=true;
    if(picker.parentElement!==pickerHome)pickerHome.append(picker);
  }
});
function controlFor(button){
  return choiceControls.get(button).control();
}
function updateChoice(button,select){
  button.hidden=!select;
  if(!select)return;
  const label=button.firstElementChild||button.appendChild(document.createElement('span'));
  label.textContent=select.selectedOptions[0]?.text||select.dataset.placeholder||'';
  button.setAttribute('aria-label',select.getAttribute('aria-label')+'，'+label.textContent);
  button.disabled=select.disabled;
}
function closePicker(){
  if(!pickerButton)return;
  pickerButton.setAttribute('aria-expanded','false');
  pickerButton.removeAttribute('aria-activedescendant');
  pickerButton=null;activeValue=null;pickerMotion.set(false);
}
function positionPicker(){
  if(!pickerButton)return;
  const rect=pickerButton.getBoundingClientRect(),edge=8,gap=3;
  if(!rect.width||!rect.height){closePicker();return;}
  const above=rect.top-edge-gap,below=innerHeight-rect.bottom-edge-gap;
  const {preferAbove,maxHeight,detail}=choiceControls.get(pickerButton);
  // Reserve the expanded side before the detail opens. Anchor its near edge
  // with CSS so the height transition doesn't require a layout read per frame.
  const height=detail?maxHeight:Math.min(maxHeight,pickerChoices.scrollHeight+picker.offsetHeight-pickerChoices.clientHeight);
  const up=preferAbove?above>=height||above>=below:below<height&&above>below;
  picker.dataset.direction=up?'up':'down';
  picker.style.maxHeight=clamp(up?above:below,0,maxHeight)+'px';
  alignPickerRows(pickerChoices);
  picker.style.left=clamp(rect.left,edge,innerWidth-picker.offsetWidth-edge)+'px';
  picker.style.bottom=detail&&up?innerHeight-rect.top+gap+'px':'';
  picker.style.top=detail&&up?'auto':(up?rect.top-gap-picker.offsetHeight:rect.bottom+gap)+'px';
}
function markOption(value,scroll){
  activeValue=value;
  for(const row of pickerChoices.children){
    const active=row.dataset.value===value;
    row.classList.toggle('active',active);
    if(active){
      pickerButton.setAttribute('aria-activedescendant',row.id);
      if(scroll){
        const top=row.offsetTop,bottom=top+row.offsetHeight;
        if(top<pickerChoices.scrollTop)pickerChoices.scrollTop=top;
        else if(bottom>pickerChoices.scrollTop+pickerChoices.clientHeight)pickerChoices.scrollTop=bottom-pickerChoices.clientHeight;
      }
    }
  }
}
function drawPicker(){
  if(!pickerButton)return;
  const dialog=choiceControls.get(pickerButton).dialog||pickerButton.closest('dialog');
  const select=controlFor(pickerButton);
  if(!select||pickerButton.hidden||pickerButton.disabled||!pickerButton.isConnected||
    (dialog?!dialog.open:composer.contains(pickerButton)&&composer.hidden)){closePicker();return;}
  picker.setAttribute('aria-label',select.getAttribute('aria-label'));
  const {detail}=choiceControls.get(pickerButton);
  const expanded=detail&&select.value===detail.value;
  if(detail)detail.panel.hidden=!expanded;
  picker.setAttribute('role',expanded?'group':'listbox');
  pickerChoices.setAttribute('role',expanded?'listbox':'presentation');
  const rows=new Map([...pickerChoices.children].map(row=>[row.dataset.value,row]));
  for(const [i,opt] of [...select.options].entries()){
    const row=rows.get(opt.value)||document.createElement('div');
    rows.delete(opt.value);
    row.classList.add('choice-row');row.id='draft-option-'+i;
    row.dataset.value=opt.value;row.setAttribute('role','option');
    row.setAttribute('aria-selected',String(opt.selected));row.setAttribute('aria-disabled',String(opt.disabled));
    const copy=row.firstElementChild||row.appendChild(document.createElement('div'));
    copy.className='choice-copy';copy.dataset.menuSlide='';
    const label=copy.firstElementChild||copy.appendChild(document.createElement('span'));
    if(label.textContent!==opt.text)label.textContent=opt.text;
    if(opt.dataset.note){
      const note=label.nextElementSibling||copy.appendChild(document.createElement('small'));
      if(note.textContent!==opt.dataset.note)note.textContent=opt.dataset.note;
    }else label.nextElementSibling?.remove();
    if(pickerChoices.children[i]!==row)pickerChoices.insertBefore(row,pickerChoices.children[i]||null);
  }
  for(const row of rows.values())row.remove();
  positionPicker();
  const available=Array.from(select.options).filter(o=>!o.disabled);
  const active=available.find(o=>o.value===activeValue)||available.find(o=>o.selected)||available[0];
  if(active)markOption(active.value,true);
  pickerMotion.refreshRows();
}
function openPicker(button){
  closePicker();button.focus({preventScroll:true});pickerButton=button;
  const dialog=choiceControls.get(button).dialog||button.closest('dialog');
  const home=dialog||pickerHome;
  if(pickerAnchor!==button||picker.parentElement!==home)pickerMotion.finish();
  if(picker.parentElement!==home)home.append(picker);
  picker.classList.toggle('model-options',button===$('effortModel'));
  picker.classList.toggle('image-options',button===$('imageMode'));
  pickerAnchor=button;
  button.setAttribute('aria-expanded','true');picker.hidden=false;drawPicker();
  if(pickerButton)pickerMotion.set(true);
}
function chooseOption(value){
  const select=controlFor(pickerButton),option=Array.from(select.options).find(o=>o.value===value);
  if(!option||option.disabled)return;
  const trigger=pickerButton;
  if(choiceControls.get(trigger).detail?.value!==value)closePicker();
  else activeValue=value;
  select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
  trigger.focus({preventScroll:true});
}
function bindChoice(button,control,{preferAbove=false,dialog=null,maxHeight=preferAbove?280:320,detail}={}){
  choiceControls.set(button,{control,preferAbove,dialog,maxHeight,detail});
  button.onclick=()=>pickerButton===button?closePicker():openPicker(button);
  button.onkeydown=e=>{
    if(e.key==='Tab'&&pickerButton===button){
      if(!e.shiftKey&&detail&&!detail.panel.hidden){
        e.preventDefault();detail.panel.querySelector('button').focus();
      }else closePicker();
      return;
    }
    if(e.key==='Escape'&&pickerButton===button){e.preventDefault();e.stopPropagation();closePicker();return;}
    if(e.isComposing||e.metaKey||e.ctrlKey||!['ArrowDown','ArrowUp','Home','End','Enter',' '].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    if(pickerButton!==button){openPicker(button);return;}
    if(e.key==='Enter'||e.key===' '){chooseOption(activeValue);return;}
    const enabled=Array.from(controlFor(button).options).filter(o=>!o.disabled);
    if(!enabled.length)return;
    const i=enabled.findIndex(o=>o.value===activeValue);
    const next=e.key==='Home'?0:e.key==='End'?enabled.length-1:clamp(i+(e.key==='ArrowDown'?1:-1),0,enabled.length-1);
    markOption(enabled[next].value,true);
  };
  if(dialog&&!choiceDialogs.has(dialog)){
    choiceDialogs.add(dialog);
    dialog.addEventListener('scroll',positionPicker);
    dialog.addEventListener('close',()=>{
      if(choiceControls.get(pickerButton)?.dialog===dialog)closePicker();
      if(picker.parentElement===dialog)pickerMotion.finish();
    });
  }
  return ()=>{
    updateChoice(button,control());
    if(pickerButton===button)drawPicker();
  };
}
// Static option lists keep their values in a hidden select. Use the same
// trigger and listbox in toolbars, dialogs and the composer.
function mountChoice(select){
  const button=document.createElement('button');
  button.type='button';button.className='choice-trigger';button.hidden=true;
  button.setAttribute('role','combobox');
  button.setAttribute('aria-haspopup','listbox');
  button.setAttribute('aria-controls',picker.id);
  button.setAttribute('aria-expanded','false');
  if(select.title)button.title=select.title;
  select.after(button);
  const refresh=bindChoice(button,()=>select,{dialog:select.closest('dialog'),preferAbove:true,maxHeight:320});
  return (visible=true)=>visible?refresh():updateChoice(button,null);
}
const refreshEngineChoice=mountChoice($('engine'));
const imageProvider=mountSunburst({api,attachMenuMotion,context:composerContext,changed:renderPanel,bindChoice,notice,storageScope,closePicker,openPicker});
bindChoice($('effortModel'),()=>$('textModel'),{preferAbove:true});
bindChoice($('guideChoice'),()=>$('guideMode'),{preferAbove:true});
$('guideMode').onchange=()=>{
  const draft=state.draft;
  if(!draft?.guide)return;
  draft.guide.nextRound=$('guideMode').value==='next';
  delete draft.deliveryIssue;
  renderPanel();save();
};
bindChoice($('routeChoice'),()=>$('draftRoute').querySelector('select'));
// A press in the padding would focus the enclosing dialog and dismiss the picker.
picker.onmousedown=e=>{
  if(!e.target.closest('button,input,textarea,select,[contenteditable]'))e.preventDefault();
};
picker.onclick=e=>{
  const row=e.target.closest('[role="option"]');
  if(row&&pickerButton)chooseOption(row.dataset.value);
};
document.addEventListener('pointerdown',e=>{
  if(pickerButton&&!picker.contains(e.target)&&!pickerButton.contains(e.target))closePicker();
},true);
document.addEventListener('focusin',e=>{
  if(pickerButton&&!picker.contains(e.target)&&e.target!==pickerButton)closePicker();
});
composer.addEventListener('scroll',positionPicker);
// Only reasoning depths belong on the slider. Delegation and persistence are
// independent capabilities even when the underlying catalog lists them here.
// Ultra is the display name for max. The separate API value "ultra" enables delegation.
const effortLabels=new Map([['low','轻度'],['medium','中'],['high','高'],['xhigh','极高'],['max','Ultra']]);
let modelContext;
function followModel(threadId){
  const draft=composerContext().draft;
  if(modelContext?.draft===draft&&modelContext.threadId===threadId)return;
  const current=modelContext={draft,threadId};
  if(threadId)api('composer-model',{threadId}).then(info=>{
    if(current!==modelContext||composerContext().draft!==draft)return;
    current.info=info;
    if(!draft.model){renderModelControl();composerTools.refresh();composerTools.position();}
  }).catch(()=>{}); // Still offer the common levels when metadata isn't available.
}
function modelTitle(name){
  return name.replace(/^(GPT-\d+(?:\.\d+)?)-/i,'$1 ');
}
function renderModelControl(){
  const draft=composerContext().draft,select=$('textEffort'),button=$('modelChoice'),models=$('textModel');
  if(!draft||button.hidden)return;
  const inherited=!draft.model&&modelContext?.threadId;
  const modelId=draft.model||(inherited?modelContext.info?.model:null);
  const catalog=modelCatalog||[];
  const model=catalog.find(m=>modelId?m.id===modelId:!inherited&&m.isDefault);
  const candidates=model?[model]:catalog;
  const levels=[...effortLabels.keys()].filter(key=>candidates.length&&candidates.every(m=>m.efforts?.includes(key)));
  const fallback=inherited?modelContext.info?.effort:model?.defaultEffort;
  const auto=inherited?'沿用':'默认';
  if(draft.effort&&(!effortLabels.has(draft.effort)||modelCatalog&&!levels.includes(draft.effort)))delete draft.effort;
  const fast=candidates.length>0&&candidates.every(m=>m.fast);
  if(modelCatalog&&!fast)delete draft.fast;
  $('effortFast').disabled=!fast;
  const accelerated=Boolean(draft.fast);
  $('effortFast').setAttribute('aria-pressed',String(accelerated));
  $('effortFast').title=!fast?'当前模型不支持加速':accelerated?'本轮加速已开启，点击关闭':'本轮加速已关闭，点击开启会增加用量';
  button.classList.toggle('fast-turn',accelerated);
  select.replaceChildren(new Option(auto,''),...levels.map(k=>new Option(effortLabels.get(k),k)));
  select.value=draft.effort||'';
  select.dataset.defaultEffort=levels.includes(fallback)?fallback:'';
  const name=modelTitle(model?.name||modelId||models.selectedOptions[0]?.text||'模型');
  const effort=draft.effort||select.dataset.defaultEffort;
  const strength=levels.length?(effortLabels.get(effort)||auto):'';
  composerFrame.toggleAttribute('data-ultra',levels.length>0&&effort==='max');
  const sub=$('effortModel');
  sub.firstElementChild.textContent=name;
  sub.setAttribute('aria-label','选择模型，'+name);
  $('modelChoiceName').textContent=name;
  $('modelChoiceEffort').textContent=strength;
  button.disabled=models.disabled;
  button.setAttribute('aria-label',['模型与推理强度',name,strength,draft.fast&&'本轮加速'].filter(Boolean).join('，'));
  button.title=(inherited?'沿用会话模型':'模型与推理强度')+(draft.fast?' · 本轮加速，用量较高':'');
}
$('textEffort').onchange=e=>{
  const {draft}=composerContext();
  if(e.target.value)draft.effort=e.target.value;
  else delete draft.effort;
  renderModelControl();if(!imageComposer)save();
};
function renderModels(refs,inherit){
  const select=$('textModel'),current=composerContext().draft.model||'';
  if(!modelCatalog&&!modelLoadError&&!modelRequest)loadModels();
  const options=[new Option(inherit?'沿用会话模型':'Codex 默认模型','')];
  options[0].dataset.note=inherit?'与当前对话保持一致':'使用本机 Codex 的默认模型';
  for(const model of modelCatalog||[]){
    const item=new Option(modelTitle(model.name),model.id);
    item.disabled=Boolean(refs.some(r=>r.asset)&&!model.images);options.push(item);
  }
  if(current&&!options.some(o=>o.value===current)){
    const saved=new Option(current,current);saved.disabled=true;options.push(saved);
  }
  if(modelLoadError)options.push(new Option('重新加载模型列表','@retry'));
  if(modelRequest)options.push(Object.assign(new Option('正在读取模型…','@loading'),{disabled:true}));
  select.replaceChildren(...options);select.value=current;select.disabled=composerBusy();
  return !current||options.some(o=>o.value===current&&!o.disabled);
}
$('textModel').onchange=e=>{
  if(e.target.value==='@retry'){loadModels();renderPanel();return;}
  composerContext().draft.model=e.target.value;composerChanged();
};
const loadingAttachments=new WeakSet();
function imageReferenceNumber(draft,ref){
  draft.imageMentions||=[];
  let index=draft.imageMentions.findIndex(r=>r.id===ref.id&&r.index===ref.index);
  if(index===-1)index=draft.imageMentions.push({id:ref.id,index:ref.index})-1;
  return index+1;
}
function referencesUseTextEndpoint(refs){
  return refs.some(r=>r.file)||refs.some(r=>r.text)&&!refs.some(r=>r.asset);
}
const mentionToken=/(?<![\w$\\])@(图|文本|视频|音频|文件)(\d+)(?![\w:.\-])/g;
function referenceName(draft,ref){
  if(ref.asset)return '图'+imageReferenceNumber(draft,ref);
  const media=filePreviewKind(ref.file?.ext);
  const kind=ref.text?'文本':media==='video'?'视频':media==='audio'?'音频':'文件';
  const mentions=draft.referenceMentions||=[];
  const sameKind=mentions.filter(r=>r.kind===kind);
  const index=sameKind.findIndex(r=>r.id===ref.id&&r.index===ref.index);
  if(index!==-1)return kind+(index+1);
  mentions.push({kind,id:ref.id,index:ref.index});
  return kind+(sameKind.length+1);
}
let pickedMentionAt=-1,activeMentionPop=null;
function stopMentionPop(){
  const pop=activeMentionPop;
  if(!pop)return;
  activeMentionPop=null;
  for(const animation of pop.animations)animation.cancel();
  for(const chip of $('promptMarks').querySelectorAll('.is-popping')){
    chip.classList.remove('is-popping');chip.textContent='';
  }
  $('promptMirror').querySelector('.is-popping')?.classList.remove('is-popping');
}
function mentionFragment(span,rect){
  const text=span.firstChild,range=document.createRange();
  let fragment='';
  for(let i=0;i<text.length;i++){
    range.setStart(text,i);range.setEnd(text,i+1);
    const glyph=range.getBoundingClientRect();
    const x=(glyph.left+glyph.right)/2,y=(glyph.top+glyph.bottom)/2;
    if(x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom)fragment+=text.data[i];
  }
  return fragment;
}
function paintPromptMentions(animateAt=-1){
  const input=$('prompt'),layer=$('promptHighlights'),mirror=$('promptMirror'),marks=$('promptMarks');
  if(composer.hidden||!composerContext().draft)return;
  if(animateAt>=0)stopMentionPop();
  const names=new Set(composerRefs().map(ref=>referenceName(composerContext().draft,ref)));
  const measure=document.createDocumentFragment(),tokens=[];
  let end=0;
  for(const match of input.value.matchAll(mentionToken)){
    if(!names.has(match[0].slice(1)))continue;
    measure.append(input.value.slice(end,match.index));
    const span=document.createElement('span');
    span.textContent=match[0];measure.append(span);
    tokens.push({span,start:match.index});
    end=match.index+match[0].length;
  }
  if(!tokens.length){stopMentionPop();mirror.replaceChildren();marks.replaceChildren();return;}
  measure.append(input.value.slice(end));
  mirror.style.width=input.clientWidth+'px';
  mirror.style.top=-input.scrollTop+'px';
  mirror.replaceChildren(measure);
  const bounds=layer.getBoundingClientRect(),scale=composerScale();
  const existing=new Map([...marks.children].map(chip=>[chip.dataset.key,chip]));
  const chosen=tokens.find(token=>token.start===animateAt);
  const motion=chosen&&!reducedWireMotion.matches?springPath(.58,1,0,390,12.5):null;
  if(motion)activeMentionPop={start:animateAt,text:chosen.span.textContent,animations:[]};
  const pop=activeMentionPop;
  const popping=tokens.find(({span,start})=>start===pop?.start&&span.textContent===pop.text);
  if(pop&&!popping)stopMentionPop();
  popping?.span.classList.add('is-popping');
  const fragments=tokens.flatMap(({span,start})=>[...span.getClientRects()].map((rect,index)=>({span,start,rect,index})));
  const sameLine=(a,b)=>b&&Math.abs(a.top-b.top)<2*scale;
  for(const [i,{span,start,rect,index}] of fragments.entries()){
    const key=span.textContent+'-'+start+'-'+index;
    const chip=existing.get(key)||document.createElement('span');
    existing.delete(key);
    const before=fragments[i-1]?.rect,after=fragments[i+1]?.rect;
    const leftPad=sameLine(rect,before)?clamp(((rect.left-before.right)/scale-4)/2,0,4):4;
    const rightPad=sameLine(rect,after)?clamp(((after.left-rect.right)/scale-4)/2,0,4):4;
    const animating=span===popping?.span;
    chip.className=animating?'prompt-mention is-popping':'prompt-mention';chip.dataset.key=key;
    chip.textContent=animating?mentionFragment(span,rect):'';
    Object.assign(chip.style,{
      left:((rect.left-bounds.left)/scale-leftPad)+'px',
      top:((rect.top-bounds.top)/scale-2)+'px',
      width:(rect.width/scale+leftPad+rightPad)+'px',height:(rect.height/scale+4)+'px',
      paddingLeft:leftPad+'px',paddingRight:rightPad+'px',
    });
    if(!chip.isConnected)marks.append(chip);
    if(animating&&motion){
      pop.animations.push(chip.animate(motion.map((value,i)=>({
        transform:'scale('+(1+(value-1)*.65)+','+(1+(value-1)*1.25)+')',
        translate:'0 '+((1-value)*12)+'px',opacity:Math.min(1,.28+i*.17),
      })),{duration:(motion.length-1)*springStepMs}));
    }
  }
  for(const chip of existing.values())chip.remove();
  if(motion)Promise.allSettled(pop.animations.map(animation=>animation.finished)).then(()=>{
    if(activeMentionPop===pop)stopMentionPop();
  });
}
$('prompt').addEventListener('scroll',()=>paintPromptMentions(),{passive:true});
$('prompt').addEventListener('compositionstart',stopMentionPop);
$('prompt').addEventListener('pointerdown',stopMentionPop);
const referenceShelf=$('context'),referencePreview=$('referencePreview'),referenceImage=referencePreview.querySelector('img');
let previewAnchor,previewTimer,referenceMarkup;
function hideReferencePreview(){
  clearTimeout(previewTimer);
  previewTimer=null;
  previewAnchor=null;
  referencePreview.hidden=true;
}
function positionReferencePreview(){
  if(!previewAnchor||previewTimer||!referenceImage.complete||!referenceImage.naturalWidth)return;
  if(composer.hidden||!previewAnchor.isConnected||!previewAnchor.matches(':hover')){hideReferencePreview();return;}
  placeReferencePreview(previewAnchor,referenceImage,referencePreview);
}
function placeReferencePreview(anchor,image,panel){
  const {left,right,top,bottom}=anchor.getBoundingClientRect();
  const edge=12,gap=8;
  const availableAbove=top-edge-gap,availableBelow=innerHeight-bottom-edge-gap;
  const {naturalWidth,naturalHeight}=image;
  const preferred=Math.min(1,340/naturalWidth,360/naturalHeight,(innerWidth-2*edge)/naturalWidth);
  const above=availableAbove>=Math.min(200,naturalHeight*preferred)||availableAbove>=availableBelow;
  const scale=Math.min(preferred,(above?availableAbove:availableBelow)/naturalHeight);
  if(scale<=0){panel.hidden=true;return;}
  const width=naturalWidth*scale,height=naturalHeight*scale;
  // Keep the popover shadow off the hovered thumbnail's focus ring.
  if(panel.classList.contains('quote-preview')){
    panel.style.clipPath=above?'inset(-48px -48px -6px)':'inset(-6px -48px -48px)';
  }
  Object.assign(panel.style,{
    left:clamp((left+right-width)/2,edge,innerWidth-edge-width)+'px',
    top:(above?top-gap-height:bottom+gap)+'px',
    width:width+'px',height:height+'px'
  });
  panel.hidden=false;
}
// A native dialog sits above the composer preview. Give it its own transient image.
let quotePreviewTimer,quotePreview;
function hideQuotePreview(){
  clearTimeout(quotePreviewTimer);
  quotePreview?.remove();
  quotePreview=null;
}
$('dialogBody').addEventListener('pointerover',e=>{
  const img=e.target.closest('.quote-thumbnail img');
  if(!img||e.pointerType!=='mouse')return;
  hideQuotePreview();
  quotePreviewTimer=setTimeout(()=>{
    if(!img.isConnected||!img.matches(':hover')||!img.naturalWidth||!$('modal').open)return;
    quotePreview=new Image();
    quotePreview.className='quote-preview';
    quotePreview.alt='';
    quotePreview.src=img.currentSrc||img.src;
    $('modal').append(quotePreview);
    placeReferencePreview(img,img,quotePreview);
  },180);
});
$('dialogBody').addEventListener('pointerout',e=>{if(e.target.closest('.quote-thumbnail'))hideQuotePreview();});
$('dialogBody').addEventListener('pointerdown',hideQuotePreview);
$('dialogBody').addEventListener('scroll',hideQuotePreview,{capture:true,passive:true});
$('modal').addEventListener('close',hideQuotePreview);
window.addEventListener('blur',hideQuotePreview);
referenceImage.onload=positionReferencePreview;
referenceImage.onerror=hideReferencePreview;
referenceShelf.addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  const ref=e.target.closest('.ref');
  const img=!e.target.closest('button')&&ref?.querySelector('img');
  if(!img){hideReferencePreview();return;}
  if(previewAnchor===ref)return;
  hideReferencePreview();
  previewAnchor=ref;
  previewTimer=setTimeout(()=>{
    previewTimer=null;
    if(referenceImage.src!==img.src)referenceImage.src=img.src;
    positionReferencePreview();
  },140);
});
referenceShelf.addEventListener('pointerout',e=>{
  if(previewAnchor&&!previewAnchor.contains(e.relatedTarget))hideReferencePreview();
});
referenceShelf.addEventListener('pointerdown',hideReferencePreview);
composer.addEventListener('scroll',positionReferencePreview,{capture:true,passive:true});
window.addEventListener('blur',hideReferencePreview);
function renderPanel(){
  const sending=$('sendingNode');
  sending.hidden=!busy||!state.draft;
  sending.classList.toggle('pending-card',!sending.hidden);
  if(!sending.hidden){
    if(!sending.firstChild)sending.innerHTML=pendingContents('正在发送…');
    positionPopups();
  }else if(sending.firstChild)sending.replaceChildren();
  renderComposer(composerContext(),composerBusy());
}
function renderComposer(ctx,busy){
  composerFrame.hidden=composer.hidden=!ctx.draft||(imageComposer?imageComposer.hidden:busy);
  if(composer.hidden){
    refreshPrediction();
    hideReferencePreview();
    if(pickerButton&&composer.contains(pickerButton))closePicker();
    modelContext=null;composerTools.close();skillPicker.close();promptLibrary.closeFor($('promptLibraryToggle'));stopMentionPop();return;
  }
  const issue=$('deliveryIssue');
  issue.textContent=ctx.draft.deliveryIssue||'';issue.hidden=!issue.textContent;
  const textMode=Boolean(ctx.draft.textSource),source=textMode?findNode(ctx.draft.textSource):null;
  const sourceRef=!imageComposer&&source&&resolveReference({id:source.node.id,index:0});
  if(sourceRef?.text&&ctx.selected.length<12&&!selected(sourceRef.id))ctx.selected.unshift({id:sourceRef.id,index:0});
  const parent=ctx.parent&&findNode(ctx.parent),refs=composerRefs();
  ctx.draft.localOnly??=!textMode&&!parent&&!ctx.selected.length;
  const guide=ctx.draft.guide;
  const paid=imageProvider.active(ctx.draft);
  const hasModelPicker=!guide&&(textMode||ctx.draft.localOnly||ctx.engine==='real'||paid);
  imageProvider.render(ctx.draft,Boolean(guide),busy);
  composer.classList.toggle('text-node',textMode);
  $('prompt').disabled=$('voiceInput').disabled=$('promptLibraryToggle').disabled=busy;
  $('dismiss').disabled=Boolean(imageComposer?.locked);
  $('dismiss').title=imageComposer?'关闭图片编辑':'关闭草稿';
  $('dismiss').setAttribute('aria-label',$('dismiss').title);
  const placeholder=imageComposer?.placeholder||(guide?'补充想法，或用 @ 引用素材…':textMode?'输入想接着聊的内容…':refs.length?'输入要求，或用 @ 引用素材…':'描述你想生成的画面…');
  $('prompt').setAttribute('aria-label',imageComposer?'编辑要求':textMode?'消息':'创作要求');
  if(guide)$('prompt').setAttribute('aria-label','补充要求');
  const textRequest=Boolean(ctx.draft.plan||ctx.draft.goal||ctx.draft.pluginRefs?.length)||referencesUseTextEndpoint(refs);
  const routeSlot=$('draftRoute');
  routeSlot.textContent=parent?'从 '+targetCode(ctx.parent)+' 分支':'新建独立对话';
  const tiles=refs.map(r=>{
    const code=r.asset?imageReferenceNumber(ctx.draft,r):targetCode(r.id);
    const label=r.missing?'缺失附件 · '+r.title:r.asset?'参考图 '+code:r.file?.name||r.text?.slice(0,320)||r.node.title;
    const content=r.asset&&!r.missing?'<img src="'+escape(r.asset.previewUrl||r.asset.url)+'" alt="'+escape(label)+'">':
      '<b class="ref-type">'+escape(r.missing?'缺失':r.file?fileTypeLabel(r.file):'文字')+'</b>';
    const pinned=r===imageComposer?.source||source?.node.id===r.id&&r.text;
    const remove=pinned?'':'<button type="button" data-remove="'+escape(r.id)+'" data-index="'+r.index+'" aria-label="'+escape('移除'+(r.text?r.node.title:label))+'"></button>';
    return '<div class="ref'+(r.asset?'':' file-ref')+'" title="'+escape(label)+'">'+content+'<span>'+escape(code)+'</span>'+remove+'</div>';
  });
  if(!imageComposer&&source&&!source.node.assets.length&&!source.node.file&&!refs.some(r=>r.id===source.node.id)){
    const quote=source.node.reply||source.node.prompt||source.node.title;
    tiles.unshift('<span class="text-ref" tabindex="0" aria-label="'+escape('引用文字：'+quote)+'" title="'+escape(quote)+'">'+escape(targetCode(source.node.id))+' · 文字</span>');
  }
  const markup='<div class="refs" aria-label="参考附件">'+tiles.join('')+'<button type="button" class="add-ref" title="添加本地素材" aria-label="添加本地素材"></button></div>';
  if(markup!==referenceMarkup){
    hideReferencePreview();
    referenceShelf.innerHTML=referenceMarkup=markup;
  }
  const loading=loadingAttachments.has(ctx.draft);
  $('draftAdd').disabled=busy||loading;
  referenceShelf.querySelector('.add-ref').disabled=busy||loading||refs.length>=attachmentLimit();
  referenceShelf.setAttribute('aria-busy',String(loading));
  const origins=refs.map(r=>({id:r.id,node:r.node,origin:chatOrigin(r.id)})).filter(r=>r.origin);
  const destinations=[...new Map(origins.map(r=>[r.origin.threadId,r.origin])).values()];
  const dest=destinations.find(o=>o.laneId===ctx.draft.continueLane);
  const textOrigin=textMode&&chatOrigin(ctx.draft.textSource);
  if(!dest)delete ctx.draft.continueLane;
  if(destinations.length&&!textMode&&!guide&&!ctx.draft.redo){
    const choice=document.createElement('select');choice.className='branch-mode';choice.setAttribute('aria-label','对话起点');
    choice.add(new Option('新建独立对话',''));
    for(const l of destinations)choice.add(new Option('引用并继续当前对话 · '+l.title,'continue:'+l.laneId));
    for(const r of origins.filter(r=>r.origin.turnId))choice.add(new Option('从 '+targetCode(r.id)+' · '+r.node.title+' 分支',r.id));
    choice.value=dest?'continue:'+dest.laneId:ctx.parent||'';
    choice.onchange=()=>{
      const target=destinations.find(l=>choice.value==='continue:'+l.laneId);
      ctx.draft.continueLane=target?.laneId;ctx.parent=target?null:choice.value||null;
      ctx.engine='real';update();
    };
    routeSlot.replaceChildren(choice);
  }
  if($('prompt').value!==ctx.prompt)$('prompt').value=ctx.prompt;
  paintPromptMentions();
  $('engine').value=textRequest||paid?'real':ctx.engine;
  $('engine').disabled=paid||Boolean(dest)||textRequest||busy;
  let sendLabel=textRequest?'发送':dest?'继续生成':parent?'创建分支':'生成';
  if(textMode&&source){
    const route=document.createElement('select');route.className='text-route';route.setAttribute('aria-label','对话去向');
    route.add(new Option('继续当前对话','continue'));
    route.add(new Option('从 '+targetCode(findNode(textOrigin?.sourceId)?textOrigin.sourceId:source.node.id)+' 所在轮次分支','fork'));
    route.add(new Option('新建独立对话','new'));
    route.options[0].dataset.note='从最新一轮继续';
    route.options[1].dataset.note='继承截至所选轮次的上下文';
    route.options[2].dataset.note='使用当前输入和参考素材';
    route.options[0].disabled=!textOrigin;
    route.options[1].disabled=!textOrigin?.turnId;
    route.value=ctx.draft.textRoute||(textOrigin?'continue':'new');
    if(route.selectedIndex<0||route.selectedOptions[0].disabled)route.value='new';
    ctx.draft.textRoute=route.value;
    route.disabled=busy;
    route.onchange=()=>{
      ctx.draft.textRoute=route.value;
      if(!imageComposer)return update();
      if(route.value==='new'&&!ctx.draft.model)void api('prepare-image',{}).catch(()=>{});
      renderPanel();
    };
    route.title=route.value==='continue'?'继续「'+textOrigin.title+'」的最新一轮':route.selectedOptions[0].text;
    routeSlot.replaceChildren(route);
    sendLabel=imageComposer?.sendLabel||'发送文本';
  }
  const parentOrigin=parent&&chatOrigin(ctx.parent);
  const inheritModel=ctx.draft.redo|| (textMode?Boolean(textOrigin&&ctx.draft.textRoute!=='new'):Boolean(dest||parentOrigin));
  const modelValid=!hasModelPicker||renderModels(refs,inheritModel);
  const desktop=guide&&!guide.nextRound&&usesDesktopGuide(guide);
  if(guide){
    routeSlot.textContent='补充要求';
    const mode=$('guideMode'),steer=mode.options[0];
    const unavailable=steeringUnavailable(guide);
    steer.disabled=Boolean(unavailable);
    steer.dataset.note=unavailable||(usesDesktopGuide(guide)?'复制补充内容，到 Codex 原会话粘贴发送':'立即补充到正在运行的轮次');
    mode.value=guide.nextRound?'next':'steer';
    sendLabel=guide.nextRound?'作为下一轮发送':desktop?'复制并打开 Codex':'发送补充';
  }
  const redo=ctx.draft.redo;
  if(redo){
    const route=document.createElement('select');
    route.setAttribute('aria-label','生图重做方式');
    route.add(new Option('替换后续对话','replace'));
    route.add(new Option('分支生成','branch'));
    route.value=redo.mode;route.disabled=busy;
    route.onchange=()=>{redo.mode=route.value;renderPanel();save();};
    routeSlot.replaceChildren(route);
    sendLabel=redo.mode==='branch'?'分支生成':'替换并生成';
  }
  $('run').classList.toggle('desktop-guide',Boolean(desktop));
  updateChoice($('guideChoice'),guide?$('guideMode'):null);
  $('run').dataset.label=sendLabel;
  $('run').disabled=busy||loading||!modelValid||(imageComposer?!imageComposer.canSend:!ctx.prompt.trim())||refs.some(r=>r.missing)||guideSendBlocked(guide);
  $('run').setAttribute('aria-label',sendLabel);
  $('run').title=sendLabel+'（⌘/Ctrl + Enter）';
  const routeSelect=routeSlot.querySelector('select');
  routeSlot.hidden=Boolean(routeSelect);
  updateChoice($('routeChoice'),routeSelect);
  $('modelChoice').hidden=!hasModelPicker;
  if(hasModelPicker){
    followModel(inheritModel?(ctx.draft.redo?.threadId||textOrigin?.threadId||dest?.threadId||parentOrigin?.threadId):null);
    renderModelControl();
  }else composerFrame.removeAttribute('data-ultra');
  composerTools.refresh();
  refreshEngineChoice(!textMode&&!ctx.draft.localOnly&&!guide&&!paid&&!dest);
  refreshPrediction(placeholder);
  drawPicker();
  positionPopups();
}
function update(incremental=false){renderBoard(incremental);renderPanel();save();}
function closeMenu(){
  if(!pendingMenu&&menu.hidden)return;
  pendingMenu=null;menu.hidden=true;drawDraftEdges();
  if(readyLanes.size)scheduleHistoryPaint();
}
function beginDraft(point,refs=[],parent=null,textSource=null,guide=null){
  if(busy)return;
  if(refs.length>12){notice('一次最多引用 12 个素材，请缩小选区。');return;}
  pendingMenu=null;menu.hidden=true;
  if(readyLanes.size)scheduleHistoryPaint();
  state.draft={...point,textSource,guide,draftId:uid(),localOnly:!textSource&&!parent&&!refs.length};state.parent=parent;
  state.selected=refs;state.prompt='';if(parent)state.engine=chatOrigin(parent)?'real':'demo';else if(refs.some(r=>['real','upload'].includes(findNode(r.id)?.lane.kind)))state.engine='real';
  update();revealPopup(composer,point);$('prompt').focus({preventScroll:true});
  if(!guide&&!textSource&&!parent&&(state.draft.localOnly||state.engine==='real'))void api('prepare-image',{}).catch(()=>{});
}
function steeringUnavailable(guide){
  const snapshot=latestTurnActivity.get(state.lanes.find(l=>l.id===guide.laneId));
  if(!snapshot)return '正在确认任务状态';
  if(snapshot.id!==guide.turnId||!awaitingResult(snapshot.status))return '该轮任务已结束';
  if(snapshot.status==='confirming'&&!snapshot.canSteer)return '正在确认本轮是否仍在运行';
  return '';
}
function usesDesktopGuide(guide){
  const snapshot=latestTurnActivity.get(state.lanes.find(l=>l.id===guide.laneId));
  return snapshot?.id===guide.turnId&&snapshot.status==='inProgress'&&(!snapshot.canSteer||guide.steerRejected);
}
function guideSendBlocked(guide){
  return Boolean(guide&&!guide.nextRound&&steeringUnavailable(guide));
}
function cancelDraft(){if(busy)return;state.draft=null;state.parent=null;state.selected=[];state.prompt='';update();}
function selectRef(id,index,addOnly=false){
  if(busy)return;
  if(!resolveReference({id,index}))return;
  if(state.draft&&state.parent===id&&selected(id,index))return;
  if(state.draft&&!state.selected.length&&['upload','real'].includes(findNode(id)?.lane.kind))state.engine='real';
  if(selected(id,index)){if(!addOnly)state.selected=state.selected.filter(r=>r.id!==id||r.index!==index);}
  else if(state.selected.length<12)state.selected.push({id,index});else notice('一次最多引用 12 个素材');
  update();
}
function refsFor(id,other){
  if(!id)return [];
  const source={id,index:findNode(id)?.node.activeAsset||0};
  const refs=state.selected.some(r=>r.id===id)?state.selected.filter(resolveReference).map(r=>({...r})):resolveReference(source)?[source]:[];
  const target={id:other,index:findNode(other)?.node.activeAsset||0};
  if(other!==id&&resolveReference(target)&&!refs.some(r=>r.id===other&&r.index===target.index))refs.push(target);
  return refs;
}
function openSourceActions(id,point,other=null){
  if(busy)return;
  if(state.draft){notice('当前已有草稿，可把线拖到草稿上添加参考。');return;}
  const refs=refsFor(id,other);
  if(findNode(id)?.lane.kind==='chatgpt'){
    beginDraft(point,refs,null,id);
    return;
  }
  const hasNonImages=refs.some(r=>!resolveReference(r)?.asset);
  const roots=[...new Set([id,...refs.map(r=>r.id)].filter(Boolean))].filter(canBranch);
  pendingMenu={id,point,refs};menu.hidden=false;
  menu.innerHTML='<small>'+escape(id?targetCode(id)+' · 后续操作':'画布操作')+'</small>'+
    '<button data-action="generate" '+(id&&!refs.length?'disabled':'')+'>'+(!id?'新建生成节点':hasNonImages?'引用 '+refs.length+' 个素材':refs.length>1?'组合 '+refs.length+' 张参考图':'引用图片生成')+'<small>'+(!id?'从新的创作要求开始':'使用选中的参考素材')+'</small></button>'+
    (id?'<button data-action="text">文本<small>'+(chatOrigin(id)?'继续当前 Codex 对话':'使用这张卡片开始对话')+'</small></button>':'')+
    roots.map(root=>'<button data-action="fork" data-root="'+escape(root)+'">从 '+escape(targetCode(root))+' 分支<small>继承到该轮，并带入所选参考素材</small></button>').join('');
  revealPopup(menu,point);drawDraftEdges();
}
function promptForNode(id){
  const hit=findNode(id);
  if(!hit)return '';
  const {lane,node}=hit;
  if(node.kind==='inputText'||node.kind==='canvasText')return cardPreview(lane,node);
  if(lane.kind==='upload')return '';
  // Earlier boards stored the user's prompt and the reply together on a turn.
  if(!node.kind&&!node.file&&node.turnId&&node.status!=='unlinked'&&node.prompt!=='生成任务')return node.prompt?.trim()||'';
  return '';
}
// Use the image displayed by each selected node, never a card thumbnail,
// a video's poster, or the inline illustrations of a text reply.
function selectedImages(ids){
  const images=[];
  for(const id of ids){
    const node=findNode(id)?.node;
    if(!node)continue;
    let image;
    if(node.pin){
      const pin=normalizePin(node.pin);
      if(pin?.type==='image'&&pin.url)image=pin;
    }else if(node.file){
      if(artifactFilename(node.file.url)&&filePreviewKind(node.file.ext)==='image')image=node.file;
    }else image=node.assets[node.activeAsset||0]||node.assets[0];
    if(!image?.url)continue;
    const {x=0,y=0}=position(id)||{};
    const info=boardImageSizes.get(image.url);
    // A zoomed board can already be displaying the original. Reuse that
    // resource instead of asking the server to create a preview on entry.
    const displayed=info?.preview&&nodeElement(id)?.querySelector('img[data-board-src]');
    const loaded=displayed?.complete&&displayed.naturalWidth&&displayed.naturalWidth*displayed.naturalHeight<=4000000&&
      displayed.getAttribute('src')===image.url;
    const preview=image.previewUrl||(info?.preview&&!loaded?image.url+'?board-preview='+info.version:image.poster);
    images.push({x,y,url:image.url,name:image.name||node.title,preview});
  }
  return images.sort((a,b)=>a.y-b.y||a.x-b.x);
}
async function clipboardPNG(url){
  if(artifactFilename(url)&&/\.(heic|heif|tiff?)$/.test(url))return api('clipboard-attachment',{url});
  let blob;
  if(url.startsWith('https://'))blob=await api('pinterest-edit-image',{url});
  else{
    if(!/^(?:\/(?:uploads|media|artifacts)\/|assets\/[a-z]+\.jpg$|data:image\/jpeg;base64,)/.test(url))throw Error();
    const response=await fetch(artifactFilename(url)&&url.endsWith('.svg')?url+'?preview=1':url);
    if(!response.ok)throw Error();
    blob=await response.blob();
  }
  if(blob.type==='image/png')return blob;
  const image=new Image(),canvas=document.createElement('canvas');
  image.src=URL.createObjectURL(blob);
  try{
    await image.decode();
    canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    canvas.getContext('2d').drawImage(image,0,0);
    const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!png)throw Error();
    return png;
  }finally{
    URL.revokeObjectURL(image.src);
    canvas.width=canvas.height=0;
  }
}
async function copyImage(url){
  if(!window.ClipboardItem||!navigator.clipboard?.write)return notice('当前浏览器不支持复制图片');
  try{
    // Safari requires write() in the original click, before awaiting the image.
    const png=clipboardPNG(url);
    await Promise.all([png,navigator.clipboard.write([new ClipboardItem({'image/png':png})])]);
    notice('已复制图片');
  }catch(error){
    notice(error.name==='NotAllowedError'?'请允许当前页面使用剪贴板后重试':'无法复制图片，请检查原图或在 Finder 中显示');
  }
}
let exportingImages=false;
async function exportImages(action,images){
  if(exportingImages)return notice('正在处理图片，请稍候');
  exportingImages=true;
  const folder=action==='folder';
  if(folder)notice('正在收集 '+images.length+' 张图片…');
  else if(images[0].url.startsWith('https://'))notice('正在下载原图…');
  try{
    const result=await api('image-export',{action,images:images.map(({url,name})=>({url,name})),projectName:projectMeta.name});
    const missing=images.length-result.saved;
    const summary='已导出 '+result.saved+' 张图片'+(missing?'，'+missing+' 张原图不可用':'');
    if(!result.opened){
      const destination=result.downloaded?'，已保存到「下载」中的「'+result.name+'」':'';
      notice((folder?summary+'，':'')+'未能打开 Finder'+destination);
    }else if(folder)notice(summary);
    else if(result.downloaded)notice('原图已保存到「下载」');
  }catch(error){notice(error.message);}
  finally{exportingImages=false;}
}
viewport.addEventListener('contextmenu',e=>{
  if(gesture?.kind==='lens'){e.preventDefault();return;}
  if(e.target.closest(cardCaption)){e.preventDefault();return;}
  if(busy||state.draft||e.target.closest('.popup'))return;
  const id=e.target.closest('[data-node]')?.dataset.node;
  const group=(state.collections||[]).find(g=>g.id===e.target.closest('[data-collection]')?.dataset.collection);
  if(group)selectCollection(group);
  else if(id&&!state.selected.some(r=>r.id===id))state.selected=[{id,index:findNode(id)?.node.activeAsset||0}];
  const refs=state.selected.filter(resolveReference),members=[...new Set(state.selected.map(r=>r.id))];
  const images=refs.map(resolveReference).filter(r=>r.asset);
  const memberGroup=group||(state.collections||[]).find(g=>id&&g.members.includes(id));
  const markable=members.filter(id=>findNode(id)&&nodeElement(id)?.querySelector('.pic'));
  if(!members.length)return;
  e.preventDefault();highlightSelection(state.selected);
  const pos=pointerAt(e),point=worldAt(pos.x,pos.y);
  const originals=selectedImages(members);
  pendingMenu={point,refs,members,group:memberGroup,images,originals};menu.hidden=false;
  const actions=[];
  const pin=members.length===1?normalizePin(findNode(members[0])?.node.pin):null;
  if(members.length===1&&(images.length===1||(pin?.type==='image'&&pin.url)))actions.push(['crop','编辑图片']);
  if(pin?.type==='video'||(refs.length===1&&resolveReference(refs[0]).file?.ext==='mp4'))actions.push(['trim','截取视频']);
  if(originals.length>=2)actions.push(['browse','浏览']);
  if(images.length>=2)actions.push(['compare','比对图片']);
  if(originals.length){
    if(members.length===1)actions.push(['copyImage','复制图片'],['revealImage','在 Finder 中显示']);
    else actions.push(['imageFolder','打包成文件夹（'+originals.length+' 张）']);
  }
  if(members.length===1&&findNode(id)?.node.kind==='canvasText')actions.push(['editText','编辑文本']);
  if(refs.length)actions.push(['generate','新建会话']);
  if(id&&members.length===1&&promptForNode(id)){
    const saved=sharedPrompts.entries.some(entry=>entry.projectId===projectId&&entry.nodeId===id);
    actions.push([saved?'unsavePrompt':'savePrompt',saved?'取消保存 Prompt':'存为 Prompt']);
  }
  if(members.length>=2)actions.push(['group','编组']);
  if(memberGroup)actions.push(['rename','重命名编组'],['ungroup','取消编组']);
  if(!actions.length&&!markable.length){closeMenu();return;}
  const palette=markable.length?'<div class="node-border-picker"><span>边框颜色</span><div role="group" aria-label="边框颜色">'+
    [...Object.entries(borderColors),['',['清除颜色','']]].map(([key,[label,color]])=>
      '<button type="button" data-action="nodeBorder" data-color="'+key+'"'+(color?' style="--swatch:'+color+'"':'')+
      ' aria-label="'+label+'" title="'+label+'" aria-pressed="'+markable.every(id=>(state.nodeBorderColors?.[id]||'')===key)+'"></button>').join('')+
    '</div></div>':'';
  pendingMenu.markable=markable;
  menu.innerHTML=actions.map(([action,label])=>'<button data-action="'+action+'">'+label+'</button>').join('')+palette;
  positionPopups();revealPopup(menu,point);
});
function selectCollection(group){
  state.selected=group.members.filter(id=>elements.has(id)).map(id=>({id,index:findNode(id).node.activeAsset||0}));
  highlightSelection(state.selected);
}
function renameCollection(group){
  showDialog('重命名素材组',`<form id="collectionForm">
    <div class="project-name-field"><label for="collectionName">素材组名称</label>
    <input id="collectionName" autocomplete="off" required></div>
    <div class="project-actions"><button class="project-primary" type="submit">保存</button>
    <button class="dialog-secondary" type="button">取消</button></div></form>`,'canvas-dialog project-dialog');
  const input=$('collectionName'),form=$('collectionForm');
  input.value=group.name;input.focus();input.select();
  form.querySelector('[type=button]').onclick=()=>$('modal').close();
  input.oninput=()=>input.setCustomValidity('');
  form.onsubmit=e=>{
    e.preventDefault();
    const name=input.value.trim();
    if(!name){input.setCustomValidity('请输入素材组名称');input.reportValidity();return;}
    group.name=name;$('modal').close();update();
  };
}
menu.onclick=async e=>{const btn=e.target.closest('[data-action]'),m=pendingMenu;if(!btn||!m)return;
  const action=btn.dataset.action;
  if(action==='browse'){
    closeMenu();
    const board=nodeElement(m.members[0])||viewport;
    try{
      const {browseImages}=await import('./image-gallery.js');
      if(!document.querySelector('dialog[open]'))browseImages(m.originals,board,api);
    }catch{notice('无法打开图片浏览，请重试');}
    return;
  }
  if(action==='copyImage'||action==='revealImage'||action==='imageFolder'){
    closeMenu();
    if(action==='copyImage')return copyImage(m.originals[0].url);
    return exportImages(action==='revealImage'?'reveal':'folder',m.originals);
  }
  if(action==='nodeBorder'){
    const color=btn.dataset.color;
    for(const id of m.markable){
      if(color)(state.nodeBorderColors||={})[id]=color;
      else if(state.nodeBorderColors)delete state.nodeBorderColors[id];
      const card=nodeElement(id);
      if(card)paintNodeBorder(card,id);
    }
    closeMenu();save();return;
  }
  if(action==='editText'){editCanvasText(m.members[0]);return;}
  if(action==='savePrompt'||action==='unsavePrompt'){
    const id=m.members[0],text=promptForNode(id);
    closeMenu();
    try{
      await refreshPromptLibrary();
      const {entries,categories}=sharedPrompts;
      const matches=entry=>entry.projectId===projectId&&entry.nodeId===id;
      if(action==='savePrompt'){
        if(text&&!entries.some(matches))await writePromptLibrary({entries:[...entries,{id:uid(),projectId,nodeId:id,text,createdAt:Date.now()}],categories});
      }else await writePromptLibrary({entries:entries.filter(entry=>!matches(entry)),categories});
      notice(action==='savePrompt'?'已存入 Prompt':'已取消保存 Prompt');
    }catch(error){notice(error.message);}
    return;
  }
  if(['group','rename','ungroup','compare','trim','crop'].includes(action)){
    closeMenu();
    if(action==='compare'){compareImages(m.images.map(r=>({url:r.asset.url,label:targetCode(r.id)+' · '+r.node.title})),mountChoice);return;}
    if(action==='trim'){void trimNode(m.refs[0]?.id||m.members[0]);return;}
    if(action==='crop'){editImage(m.refs[0]?.id||m.members[0],m.refs[0]?.index);return;}
    state.collections||=[];
    if(action==='group'){
      arrangeCollection(m.members,true);
      for(const g of state.collections)g.members=g.members.filter(id=>!m.members.includes(id));
      state.collections=state.collections.filter(g=>g.members.length>=(g.colorTag?1:2));
      state.collections.push({id:uid(),name:'素材组 '+(state.collections.length+1),members:m.members});
    }else if(action==='ungroup')state.collections=state.collections.filter(g=>g!==m.group);
    else{renameCollection(m.group);return;}
    update();return;
  }
  if(btn.dataset.action==='text'){beginDraft(m.point,m.refs,null,m.id);return;}
  if(btn.dataset.action==='fork')beginDraft(m.point,branchRefs(btn.dataset.root,m.refs),btn.dataset.root);else beginDraft(m.point,m.refs);};
function canBranch(id){const h=findNode(id);return Boolean(chatOrigin(id)?.turnId)||(h?.lane.kind==='demo'&&h.node.status==='completed');}
function branchRefs(id,refs){const ref={id,index:findNode(id)?.node.activeAsset||0};return resolveReference(ref)&&!refs.some(r=>r.id===id)?[ref,...refs]:refs;}
function fork(id){const a=endpoint(id,'bottom');if(a)beginDraft({x:a.x+18,y:a.y+45},branchRefs(id,refsFor(id)),id);}
$('dismiss').onclick=()=>imageComposer?imageComposer.close():cancelDraft();
$('context').onclick=e=>{
  const b=e.target.closest('[data-remove]');
  if(composerBusy())return;
  if(e.target.closest('.add-ref'))return $('draftFiles').click();
  if(!b)return;
  const {remove:id,index}=b.dataset;
  if(!imageComposer)return selectRef(id,Number(index));
  imageComposer.selected=imageComposer.selected.filter((r,i)=>!i||r.id!==id||r.index!==Number(index));
  renderPanel();
};
const composerTools=mountComposerTools({
  api,notice,attachMenuMotion,sliderSpring:axis(0,560,29),advance,
  draft:()=>composerContext().draft,changed:composerChanged,
  canAttach:()=>!composerBusy()&&!loadingAttachments.has(composerContext().draft)&&composerContext().selected.length<attachmentLimit(),
  attach:attachDraftFiles,
  closeNested(){if(pickerButton===$('effortModel'))closePicker();},
  beforeOpen(){closePicker();skillPicker.close();promptLibrary.closeFor($('promptLibraryToggle'));hideReferencePreview();}
});
const skillMenu=$('skillPicker'),skillChoices=$('skillChoices');
const skillPicker=attachSkillPicker({
  input:$('prompt'),menu:skillMenu,choices:skillChoices,
  motion:attachMenuMotion({
    menu:skillMenu,anchor:$('prompt'),rowSelector:'.skill-option,.skill-status',radius:'var(--composer-radius)',
    surface:skillMenu.querySelector('.picker-surface'),scrollPane:skillChoices,stretchSurface:true,
    opensUp:()=>skillMenu.dataset.direction==='up'
  }),
  getContext(trigger){
    const {draft,selected,parent,engine}=composerContext();
    if(trigger==='@'){
      const refs=composerRefs();
      if(!draft||composerBusy()||!refs.length)return null;
      return {key:'references/'+draft.draftId+'/'+JSON.stringify(selected),rows:refs.map(r=>{
        const name=referenceName(draft,r);
        const image=r.asset?.url||(filePreviewKind(r.file?.ext)==='image'?filePreviewURL(r.file):null);
        return {name,label:name,image,description:r.file?.name||r.text?.trim().slice(0,120)||r.node.title,source:targetCode(r.id)};
      })};
    }
    if(!draft||composerBusy()||(!draft.textSource&&!draft.localOnly&&engine!=='real'))return null;
    const dest=draft.continueLane&&composerRefs().map(r=>chatOrigin(r.id)).find(o=>o?.laneId===draft.continueLane);
    const threadId=dest?.threadId||(draft.textSource&&draft.textRoute!=='new'?chatOrigin(draft.textSource)?.threadId:chatOrigin(parent)?.threadId)||null;
    return {threadId,key:draft.draftId+'/'+(threadId||'')};
  },
  load:async ctx=>ctx.rows||(await api('skills',{threadId:ctx.threadId})).skills,
  onPick(skill,trigger,start){
    if(trigger==='@'){pickedMentionAt=start;return;}
    const {draft}=composerContext(),skills=draft.skills||[];
    draft.skills=[...skills.filter(s=>s.name!==skill.name),{name:skill.name,path:skill.path}];
  }
});
const promptLibrary=mountPromptLibrary({
  motion:attachMenuMotion({
    menu:$('promptLibraryPicker'),anchor:()=>promptLibrary.anchor(),
    rowSelector:'.prompt-picker-heading,#promptPickerSearch,#promptPickerCategories,.prompt-picker-entry,.prompt-picker-actions',
    radius:'var(--prompt-picker-radius)',surface:$('promptLibraryPicker').querySelector('.prompt-picker-panel'),scrollPane:$('promptPickerResults'),
    stretchSurface:true,opensUp:()=>$('promptLibraryPicker').dataset.direction==='up',
    onFinish:open=>promptLibrary.finishMotion(open)
  }),
  beforeOpen(){closePicker();skillPicker.close();hideReferencePreview();return refreshPromptLibrary();},
  bindChoice,springPath,positionMenu:positionRowOptions,
  read:()=>sharedPrompts,
  write:writePromptLibrary
});
promptLibrary.bind($('promptLibraryToggle'),$('prompt'));
void refreshPromptLibrary().catch(()=>{});
composer.addEventListener('scroll',promptLibrary.position);
for(const id of ['promptPickerCategories','assetPromptCategories'])bindPromptCategoryDrag($(id));
const finishVoiceInput=mountVoiceInput({button:$('voiceInput'),prompt:$('prompt'),form:composer,status:$('voiceStatus'),notify:notice,transcribe:async pcm=>(await (await postImage('voice-transcribe',pcm)).json()).text});
// The hint stays out of the textarea value, the saved board and outgoing payloads.
function mountPrediction({input,hint,voice,target,load,resize}){
  let pending,timer,expiry,current,shown,composing=false,ordinary=input.placeholder;
  const field=$('promptField'),line=$('predictionLine'),copy=$('predictionText');
  let offered='',accepting,frames;
  // DesignBookmark Ghost suggestion. The canvas spring uses the same four
  // integration steps per frame. Reuse sampled paths across all characters.
  function paths(){
    const key=value=>({
      opacity:clamp(value,0,1),
      transform:'scale('+(.6+.4*clamp(value,0,1.2))+')'
    });
    return frames??={
      enter:springPath(0,1,0,520,24).map(key),
      leave:springPath(1,0,-9,520,24).map(key),
      fade:springPath(0,1,0,300,30).map(v=>({opacity:clamp(v,0,1)})),
      hop:springPath(0,0,-70,520,16).map(v=>({top:v+'px'}))
    };
  }
  function play(el,path,delay=0){
    return el.animate(path,{duration:(path.length-1)*springStepMs,delay,fill:'backwards'});
  }
  function clearLine(){
    accepting?.caret.cancel();
    accepting=null;offered='';
    line.hidden=true;delete field.dataset.prediction;
    for(const animation of line.getAnimations({subtree:true}))animation.cancel();
    copy.replaceChildren();
    hint.disabled=false;
  }
  function showLine(text){
    if(text===offered)return;
    clearLine();
    if(!text)return;
    offered=text;
    // Inline glyphs preserve native word and punctuation wrapping. Bound the
    // number of animations for unusually long suggestions.
    const chars=Array.from(graphemes.segment(text),x=>x.segment);
    const group=Math.ceil(chars.length/96);
    for(let i=0;i<chars.length;i+=group){
      const part=chars.slice(i,i+group).join('');
      if(!part.trim()){copy.append(part);continue;}
      const glyph=document.createElement('span');
      glyph.textContent=part;
      copy.append(glyph);
    }
    field.dataset.prediction='offered';
    line.hidden=false;
    if(reducedWireMotion.matches)return;
    const {enter,fade}=paths();
    play(hint,enter);
    Array.from(copy.children).forEach((el,i)=>play(el,fade,i*8));
  }
  function animateAcceptance(){
    if(reducedWireMotion.matches||!copy.childElementCount){clearLine();return;}
    const caret=input.animate({caretColor:['transparent','transparent']},copy.childElementCount*16);
    accepting={text:offered,draft:composerContext().draft,caret};
    field.dataset.prediction='accepting';
    hint.disabled=true;
    const {leave,hop}=paths();
    for(const animation of hint.getAnimations())animation.cancel();
    play(hint,leave);
    let last;
    for(const [i,el] of Array.from(copy.children).entries()){
      const delay=i*16;
      // Start resolving just before the spring lifts each glyph.
      const start=Math.max(0,delay-24),fade=Math.min(95,start);
      const strength=fade/95,duration=start+210;
      const soft={opacity:1-.82*strength,filter:'blur('+3.5*strength+'px)'};
      el.animate([
        {offset:0,opacity:1,filter:'blur(0px)'},
        {...soft,offset:fade/duration},
        {...soft,offset:start/duration,easing:'cubic-bezier(.22,.7,.28,1)'},
        {offset:1,opacity:1,filter:'blur(0px)'}
      ],duration);
      el.animate([{color:'#898989'},{color:'#eee'}],{delay,duration:180,easing:'ease',fill:'backwards'});
      last=play(el,hop,delay);
    }
    const active=accepting;
    last.onfinish=()=>{if(active===accepting)clearLine();};
  }
  function stopAcceptance(){if(accepting)clearLine();}
  for(const event of ['keydown','pointerdown','compositionstart','blur','scroll']){
    input.addEventListener(event,stopAcceptance);
  }
  input.addEventListener('scroll',()=>{if(!line.hidden)line.scrollTop=input.scrollTop;},{passive:true});
  reducedWireMotion.addEventListener('change',()=>{
    if(accepting)clearLine();
    else for(const animation of line.getAnimations({subtree:true}))animation.cancel();
  });
  window.addEventListener('resize',stopAcceptance);
  function paint(){
    input.placeholder=shown?.text||ordinary;
    if(!accepting)showLine(shown?.text||'');
    if(shown)input.setAttribute('aria-describedby',hint.id);
    else input.removeAttribute('aria-describedby');
    resize();
  }
  function eligible(){
    if(input.value||input.disabled||composing||document.hidden||voice.getAttribute('aria-pressed')==='true')return null;
    return target();
  }
  function same(a,b){
    return a===b||Boolean(a&&b&&a.draft===b.draft&&a.id===b.id&&a.turnId===b.turnId);
  }
  async function read(origin){
    if(current!==origin||!same(origin,eligible()))return refresh();
    const task=pending=new AbortController();
    let result;
    try{result=await load({id:origin.id,turnId:origin.turnId},task.signal);}catch{}
    if(task!==pending||task.signal.aborted)return;
    pending=null;
    if(!same(origin,eligible()))return refresh();
    const matched=result?.id===origin.id&&result.turnId===origin.turnId&&typeof result.text==='string'&&result.text.trim();
    clearTimeout(expiry);
    shown=matched?{text:result.text,at:Date.now()}:null;
    if(shown)expiry=setTimeout(()=>{shown=null;paint();},12000);
    paint();
    // Allow late desktop decisions without starting any prediction ourselves.
    const elapsed=Date.now()-origin.started;
    const delay=shown?4000:elapsed<10000?2000:5000;
    timer=setTimeout(()=>read(origin),delay);
  }
  function refresh(placeholder){
    if(accepting&&(document.hidden||composer.hidden||accepting.draft!==composerContext().draft||accepting.text!==input.value))clearLine();
    if(typeof placeholder==='string')ordinary=placeholder;
    const next=eligible();
    const changed=!same(next,current);
    if(changed){
      clearTimeout(timer);
      clearTimeout(expiry);
      pending?.abort();pending=null;
      current=next;shown=null;
      if(next){
        next.started=Date.now();
        timer=setTimeout(()=>read(next),240);
      }
    }
    if(changed||typeof placeholder==='string')paint();
  }
  function accept(){
    if(!shown||!same(current,eligible())||Date.now()-shown.at>12000)return false;
    input.value=shown.text;
    input.focus({preventScroll:true});
    input.setSelectionRange(input.value.length,input.value.length);
    animateAcceptance();
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  }
  input.addEventListener('keydown',e=>{
    if(e.key!=='Tab'||e.defaultPrevented||e.shiftKey||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||e.keyCode===229)return;
    if(accept())e.preventDefault();
  });
  input.addEventListener('input',()=>refresh());
  input.addEventListener('compositionstart',()=>{composing=true;refresh();});
  input.addEventListener('compositionend',()=>{composing=false;refresh();});
  hint.addEventListener('pointerdown',e=>e.preventDefault());
  hint.addEventListener('click',accept);
  document.addEventListener('visibilitychange',()=>refresh());
  new MutationObserver(()=>refresh()).observe(voice,{attributes:true,attributeFilter:['aria-pressed']});
  return refresh;
}

const refreshPrediction=mountPrediction({
  input:$('prompt'),hint:$('acceptPrediction'),voice:$('voiceInput'),resize:sizePrompt,
  load:(body,signal)=>api('composer-prediction',body,true,signal),
  target(){
    const {draft,parent}=composerContext();
    if(!draft||composerBusy()||composer.hidden||draft.guide||draft.redo||parent||loadingAttachments.has(draft))return null;
    const origin=draft.textSource&&draft.textRoute==='continue'?chatOrigin(draft.textSource):null;
    const lane=origin?state.lanes.find(l=>l.threadId===origin.threadId):
      draft.continueLane&&!draft.textSource?state.lanes.find(l=>l.id===draft.continueLane):null;
    if(!lane?.threadId||lane.pendingText||lane.queued?.length||conversationRunning(lane))return null;
    const turn=latestTurnActivity.get(lane);
    if(turn?.status!=='completed')return null;
    return {draft,id:lane.threadId,turnId:turn.id};
  }
});
composer.addEventListener('scroll',skillPicker.position);
$('prompt').oninput=e=>{
  const ctx=composerContext();
  ctx.prompt=e.target.value;
  sizePrompt();
  paintPromptMentions(pickedMentionAt);
  pickedMentionAt=-1;
  if(ctx.draft?.pluginRefs)ctx.draft.pluginRefs=ctx.draft.pluginRefs.filter(r=>ctx.prompt.includes(r.ref));
  if(ctx.draft?.skills)ctx.draft.skills=ctx.draft.skills.filter(s=>mentionsSkill(ctx.prompt,s.name));
  if(imageComposer)return imageComposer.onInput();
  $('run').disabled=busy||loadingAttachments.has(ctx.draft)||!ctx.prompt.trim()||selection().some(r=>r.missing)||guideSendBlocked(ctx.draft?.guide)||(!$('modelChoice').hidden&&$('textModel').selectedOptions[0]?.disabled);
  schedulePromptSave();
};
$('prompt').onkeydown=e=>{
  if(!e.isComposing&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!$('run').disabled){
    e.preventDefault();composer.requestSubmit();
  }
};
$('engine').onchange=e=>{
  if(state.parent&&e.target.value==='real'&&!chatOrigin(state.parent)){notice('演示轮次可创建演示分支，真实分支需选择 Codex 轮次。');e.target.value=state.engine;return;}
  state.engine=e.target.value;save();renderPanel();
};
const detailIcon=name=>'<img class="detail-icon" src="assets/detail-'+name+'.svg" alt="">';
const skillReferenceTokens=/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\r\n]+`|(?<!\\)\[\$(?<linked>[\p{L}\p{N}_:.-]+)\]\([ \t]*(?:<(?<angle>[^>\r\n]+)>|(?<path>[^()\r\n]+?))[ \t]*\)|(?<![\w$\\])\$(?<named>[\p{L}\p{N}_:.-]+)/gu;
const skillInitialisms=new Set(['ai','api','cli','css','html','mcp','pdf','sdk','svg','ui','url','ux','uxp']);
const skillHeaderPrefix='本轮使用的技能：';
const skillHeader=/^本轮使用的技能：(?<links>[^\r\n]+)(?<gap>\r?\n[ \t]*\r?\n|$)/m;
function skillReferencesIn(text){
  return [...text.matchAll(skillReferenceTokens)].filter(({groups:{linked,named,angle,path}})=>{
    if(named)return true;
    const destination=angle||path||'';
    return linked&&/^(?:file:\/\/\/|\/(?!\/)|~\/|\.{1,2}\/|[a-z]:[\\/])/i.test(destination)&&/[\\/]skill\.md$/i.test(destination);
  });
}
function formatSkillReferences(text,skills=[],renderText=escape){
  if(!text.includes('$'))return renderText(text);
  const catalog=new Map(skills.map(skill=>[skill.name,skill]));
  let mentions=skillReferencesIn(text);
  const header=skillHeader.exec(text);
  if(header){
    const after=header.index+header[0].length;
    const links=mentions.filter(m=>m.index>=header.index&&m.index<after&&m.groups.linked);
    if(links.length&&links.map(m=>m[0]).join(' ')===header.groups.links.trim()){
      // Desktop delivery prefixes linked skills even when the original prompt already mentions them.
      const inline=new Set(mentions.filter(m=>m.index<header.index||m.index>=after).map(m=>m.groups.named||m.groups.linked));
      for(const {groups:{linked}} of links)if(!catalog.has(linked))catalog.set(linked,{name:linked});
      const kept=links.filter(m=>!inline.has(m.groups.linked));
      if(kept.length!==links.length){
        const remaining=kept.length?skillHeaderPrefix+kept.map(m=>m[0]).join(' ')+header.groups.gap:'';
        text=text.slice(0,header.index)+remaining+text.slice(after);
        mentions=skillReferencesIn(text);
      }
    }
  }
  const parts=[];let end=0;
  for(const match of mentions){
    const {linked,named}=match.groups;
    const name=linked||named;
    const skill=catalog.get(name);
    if(!linked&&!skill)continue;
    const label=skill?.label||name.replace(/[-_]+/g,' ').replace(/(^|[ .:])([a-z][a-z0-9]*)/gi,(_,prefix,word)=>
      prefix+(skillInitialisms.has(word.toLowerCase())?word.toUpperCase():word[0].toUpperCase()+word.slice(1)));
    parts.push(renderText(text.slice(end,match.index)),'<span class="skill-reference">'+escape(label)+'</span>');
    end=match.index+match[0].length;
  }
  return parts.length?parts.join('')+renderText(text.slice(end)):renderText(text);
}
// Recognize links without rendering raw HTML from a conversation.
const replyLinks = /```[\s\S]*?```|`[^`\r\n]+`|!?\[(?<label>[^\]\r\n]*)\]\(\s*(?:<(?<enclosed>[^>\r\n]+)>|(?<imagePath>[^\s()<>][^()<>\r\n]*?\.(?:png|jpe?g|gif|webp|md|markdown|mp4|zip))|(?<destination>(?:[^\s()<>]|\([^()\r\n]*\))+))\s*(?:"[^"\r\n]*"|'[^'\r\n]*')?\)|<(?<autolink>https?:\/\/[^\s<>]+)>|(?<bare>https?:\/\/(?:[^\s()<>\[\]`"'，。！？；：（）【】《》]|\([^()\s]*\))+)/gi;
function replyWebLink(path,label){
  if(!/^https?:\/\//i.test(path))return '';
  let url;
  try{url=new URL(path).href;}catch{return '';}
  return '<a class="reply-link" href="'+escape(url)+'" target="_blank" rel="noopener noreferrer" title="'+escape(url)+'">'+escape(label)+'</a>';
}
const quotePrefix=/^引用卡片原文[：:]\s*/;
const queuedReferences=/^画布参考图：请读取以下本机原图，用作本轮参考。\r?\n(?:参考图 \d+：[^\r\n]+\r?\n)+\r?\n/;
const canvasFileReferences=/^画布参考文件：按需读取以下本机文件作为参考。\r?\n(?:参考文件 \d+：[^\r\n]+\r?\n)+\r?\n/;
const canvasTextReferences=/^画布参考文本：请将以下节点原文作为参考。\r?\n(?:参考文本 \d+：[^\r\n]+\r?\n)+\r?\n/;
function stripCanvasReferences(text){
  return text.replace(queuedReferences,'').replace(canvasFileReferences,'').replace(canvasTextReferences,'');
}
function cardPreview(l,n,board=state){
  if(n.kind==='canvasText')return n.prompt;
  if(n.kind!=='inputText'&&nodeAuthor(l,n)!=='User')return n.reply||n.prompt;
  const prompt=n.prompt||'';
  const body=quotePrefix.test(prompt)?detailMessage(l,n,board).body:(prompt||n.reply||'');
  const preview=stripCanvasReferences(body).trim();
  return preview.replace(/^# Files mentioned by the user:[\s\S]*?\r?\n#{1,2} My request:[ \t]*(?:\r?\n|$)/i,'').trim();
}
// Display summaries are never used as the source of a new prompt or reference.
function displayExcerpt(l,n){
  const context=n.kind==='inputText'&&parseUserContext(n.prompt||'');
  return context?contextExcerpt(context):cardPreview(l,n);
}
function detailMessage(l,n,board=state){
  const input=n.kind==='inputText',text=n.prompt||'',index=l.nodes.indexOf(n);
  let body=text,quote='';
  if(input&&quotePrefix.test(text)){
    const tail=text.replace(quotePrefix,'');
    // Queued messages may combine the quoted node and the new request in one text block.
    const matchQuote=nodes=>{
      let longest='';
      for(const node of nodes){
        const text=(node.reply||node.prompt||'').slice(0,2000).trimStart();
        if(text.length>longest.length&&tail.startsWith(text)&&(!tail[text.length]||/\s/.test(tail[text.length])))longest=text;
      }
      return longest;
    };
    const source=matchQuote(l.nodes.slice(0,index))||matchQuote(board.lanes.filter(lane=>lane!==l).flatMap(lane=>lane.nodes));
    const next=l.nodes[index+1];
    if(source){quote=source;body=tail.slice(source.length).trim();}
    else if(next?.kind==='inputText'&&n.turnId&&next.turnId===n.turnId){quote=tail;body='';}
    else {body=tail;} // Unknown boundary: keep the entire message readable.
    if(!body&&next?.kind==='inputText'&&n.turnId&&next.turnId===n.turnId)body=next.prompt;
  }else if(input&&n.turnId){
    const prev=l.nodes[index-1];
    if(prev?.kind==='inputText'&&prev.turnId===n.turnId&&quotePrefix.test(prev.prompt))quote=prev.prompt.replace(quotePrefix,'');
  }
  return {body:stripCanvasReferences(body),quote};
}
// Older edited copies carry only the immediate board edge. Follow edit edges,
// never generation references, to recover the Codex turn that owns the image.
function chatOrigin(id){
  const visited=new Set();
  while(id&&!visited.has(id)){
    visited.add(id);
    const hit=findNode(id);
    if(!hit)return null;
    const {lane,node}=hit;
    if(lane.threadId)return {threadId:lane.threadId,laneId:lane.id,title:lane.title,
      turnId:node.status==='completed'?node.turnId:null,sourceId:id};
    if(node.editOrigin)return node.editOrigin;
    if(lane.kind!=='upload'||lane.title!=='图片编辑'||lane.sources?.length!==1)return null;
    id=lane.sources[0].id;
  }
  return null;
}
function animatePlacement(lane){
  playPlacementWave(()=>frames.get(lane.id));
}
async function animateResult(id){
  const result=nodeElement(id)?.querySelector('.pic > img[data-board-src]');
  if(result)loadBoardImage(result,true);
  if(findNode(id)?.node.kind==='generatedImage'){
    void playFilmDevelop(()=>nodeElement(id)?.querySelector('.pic > img'));
    return;
  }
  const image=nodeElement(id)?.querySelector('.pic img');
  if(image&&!image.complete)await image.decode().catch(()=>{});
  playPlacementWave(()=>nodeElement(id));
}
function resetComposerUI(){
  closePicker();pickerMotion.finish();
  composerTools.finish();skillPicker.close();promptLibrary.closeFor($('promptLibraryToggle'),true);
  hideReferencePreview();stopMentionPop();finishVoiceInput.cancel();
  composer.scrollTop=0;
}
function mountImageComposer(session,{dialog,host,close,submit,onInput}){
  Object.assign(session,{close,submit,onInput});
  resetComposerUI();
  const input=$('prompt'),caret=[input.selectionStart,input.selectionEnd,input.selectionDirection];
  imageComposer=session;
  input.value='';
  // Modal dialogs make external popovers inert. Restore each original DOM slot on close.
  const homes=[composerFrame,$('draftTools'),$('draftSources'),$('effortPop'),skillMenu,referencePreview,$('toast')].map(node=>{
    const slot=document.createComment(node.id);
    node.before(slot);
    (node===composerFrame?host:dialog).append(node);
    return ()=>slot.replaceWith(node);
  });
  dialog.addEventListener('scroll',positionPopups);
  if(session.draft.textRoute==='new')void api('prepare-image',{}).catch(()=>{});
  return {
    instruction:input,
    refresh(settings){
      if(imageComposer!==session)return;
      const changed=Object.keys(settings).some(key=>settings[key]!==session[key]);
      if(changed){Object.assign(session,settings);renderPanel();}
    },
    dispose(){
      resetComposerUI();
      for(const restore of homes)restore();
      imageComposer=null;
      input.value=state.prompt||'';
      input.setSelectionRange(...caret);
      renderPanel();sizePrompt();
    }
  };
}
function editImage(id,index=0,detailImage){
  if(imageComposer)return;
  const hit=findNode(id),pin=normalizePin(hit?.node.pin);
  const linked=pin?.type==='image'&&pin.url;
  const asset=hit?.node.assets[index]||(linked?{url:pin.url}:null);
  if(!asset)return;
  let sourceBlob;
  const title=targetCode(id)+' · '+hit.node.title;
  const origin=chatOrigin(id);
  const editDraft={draftId:uid(),textSource:id,textRoute:origin?.threadId?'continue':'new'};
  const session={draft:editDraft,source:{...hit,id,index,asset},selected:[{id,index}],prompt:'',engine:'real'};
  let storedOriginal;
  const originalImage=async()=>{
    if(storedOriginal)return storedOriginal;
    if(sourceBlob)return storedOriginal=await uploadFile(sourceBlob);
    if(asset.key?.startsWith('upload/')||asset.key?.startsWith('sample/')||
       (asset.key&&asset.url==='/media/'+asset.key.split('/').map(encodeURIComponent).join('/')))return asset;
    const response=await fetch(asset.url);
    if(!response.ok)throw Error('原图读取失败。');
    return storedOriginal=await uploadFile(await response.blob());
  };
  // The detail viewer can be on a different asset than the node's cover.
  function imageSource(){
    const image=detailImage||nodeElement(id)?.querySelector('.pic > img,.pin-media img');
    const src=image?.getAttribute('src');
    if(!src)return {};
    const preview=image.dataset.boardSrc===asset.url&&src===image.dataset.boardPreview;
    if(!preview&&src!==asset.url&&src!==asset.previewUrl&&!(linked&&src===pin.poster))return {};
    return {image,preview};
  }
  const {image,preview}=imageSource();
  const openingImage=image?.complete&&image.naturalWidth?image:null;
  const sourceSize=preview?boardImageSizes.get(asset.url):
    openingImage&&image.getAttribute('src')===asset.url?{width:image.naturalWidth,height:image.naturalHeight}:null;
  openImageEditor({asset,title,openingImage,sourceSize,mountChoice,comments:asset.comments||[],
    // The board may have replaced the card while the editor was open.
    sourceImage:()=>imageSource().image,
    mountComposer:options=>mountImageComposer(session,options),
    loadPreview:async()=>{
      if(asset.previewUrl&&asset.width&&asset.height)return {width:asset.width,height:asset.height,preview:{url:asset.previewUrl}};
      return api('expansion-preview',{key:(await originalImage()).key});
    },
    loadImage:linked?async()=>sourceBlob=await api('pinterest-edit-image',{url:pin.url}):undefined,
    async cutout(blob){
      const response=await postImage('remove-background',blob);
      return response.blob();
    },
    async upscale(blob,scale,signal){
      const source=blob?await uploadFile(blob):await originalImage();
      const result=await api('image-upscale',{key:source.key,scale},true,signal);
      return {source,result};
    },
    async sendEdits(blob,prompt,expansion){
      const {textRoute:route,model}=editDraft;
      if(loadingAttachments.has(editDraft))throw Error('请等待附件加载完成。');
      const extra=session.selected.slice(1).map(resolveReference);
      if(extra.some(r=>!r||r.missing))throw Error('请移除缺失的附件再试。');
      if(extra.length+(blob?2:1)>12)throw Error('编辑图需占用一个附件位置，请移除一个参考素材。');
      if(busy)throw Error('请等待当前消息发送完成。');
      busy=true;
      try{
        const source=expansion?uploadFile(expansion.source):originalImage();
        const assets=await Promise.all(blob?[source,uploadFile(blob)]:[source]);
        const refs=assets.map((a,i)=>({id,index,asset:a,lane:{kind:'upload'},editGuide:i===1}));
        refs.push(...extra);
        const pos=newGroupOrigin();
        const drop={...pos,x:pos.x+WIDTH/2,textSource:id,textRoute:route,model};
        if(expansion){
          const full=expansion.geometry.working&&expansion.geometry.mode!=='whole'?
            (expansion.editedSource?await uploadFile(expansion.editedSource):await originalImage()):assets[0];
          drop.expansion={...expansion.geometry,source:full,...(expansion.geometry.working?{proxy:assets[0]}:{})};
        }
        await submitToLane(originLane(origin)||hit.lane,refs,prompt,drop,'text','',editDraft);
        if($('modal').open)$('modal').close();
      }finally{busy=false;renderPanel();}
    },
    async saveCopy(blob,comments,upscaled){
      const copy=upscaled?.result||await uploadFile(blob);
      const name=hit.node.title+' · '+(upscaled?'高清放大 '+upscaled.scale+'×':'编辑');
      const editOrigin=chatOrigin(id);
      const node={id:uid(),createdAt:Date.now(),title:name,prompt:name,reply:'',status:'asset',editOrigin,assets:[{...copy,comments}]};
      const lane={id:uid(),code:nextCode(),kind:'upload',title:'图片编辑',origin:imageCopyOrigin(id,hit.lane),grid:true,
        sources:[{id,index}],nodes:[node]};
      state.lanes.push(lane);
      if(!await save()){state.lanes=state.lanes.filter(l=>l!==lane);throw Error('画布保存失败，编辑内容仍在窗口中。');}
      if($('modal').open)$('modal').close();
      renderBoard();locate(node.id);animatePlacement(lane);notice(upscaled?'已将高清图片添加到画布。':'已保存图片副本，可从加号继续引用。');
    }
  });
}
async function trimNode(id,previewAction){
  const node=findNode(id)?.node;if(!node)return;
  const pin=normalizePin(node.pin);
  let file=node.file;
  if(pin?.type==='video'){
    try{
      const saved=/\.mp4(?:[?#]|$)/i.test(pin.url)?pin.url:'';
      const url=saved||pinterestMediaURL((await api('pinterest-playback',{source:pin.source})).url);
      if(!/\.mp4(?:[?#]|$)/i.test(url))throw Error('这条 Pin 暂未提供可截取的 MP4 视频。');
      file={name:pin.title.replace(/\.mp4$/i,'')+'.mp4',ext:'mp4',url};
      if(previewAction){
        if(!previewAction.isConnected||!$('modal').open)return;
        $('modal').close();
      }
    }catch(error){notice(error.message);return;}
  }
  if(file?.ext!=='mp4')return;
  editVideo(file,async(start,end)=>{
    const clip=await api('trim-video',{url:file.url,start,end,pinterest:pin?.type==='video'});
    const name=file.name.replace(/\.mp4$/i,'')+' · '+start.toFixed(2)+'–'+end.toFixed(2)+'s.mp4';
    const node={id:uid(),createdAt:Date.now(),kind:'artifact',status:'asset',title:name,prompt:name,assets:[],file:{...clip,name}};
    const lane={id:uid(),kind:'upload',title:'视频截取',code:nextCode(),origin:newGroupOrigin(),grid:true,sources:[{id,index:0}],nodes:[node]};
    state.lanes.push(lane);
    if(!await save()){state.lanes=state.lanes.filter(l=>l!==lane);throw Error('片段保存失败，请重试');}
    renderBoard();locate(node.id);animatePlacement(lane);notice('已保存视频片段');
  });
}
function detailImageFigure(url,label,caption,index){
  const image='<img class="details-img" alt="'+escape(label)+'" src="'+escape(url)+'">';
  const preview=index===undefined?image:'<button type="button" class="detail-edit-image" data-edit-image="'+index+
    '" aria-label="打开图片编辑" title="打开图片编辑">'+image+'</button>';
  return '<figure class="detail-image-view">'+preview+
    (caption?'<figcaption>'+escape(caption)+'</figcaption>':'')+'</figure>';
}
async function captureFrame(id,video,button){
  const hit=findNode(id);
  if(!hit||button.disabled)return;
  const dialog=button.closest('dialog');
  function report(message){
    if(!dialog){notice(message);return;}
    let status=dialog.querySelector('.frame-status');
    if(!status){
      status=document.createElement('p');status.className='frame-status';
      status.setAttribute('role','status');button.closest('footer').before(status);
    }
    status.textContent=message;
  }
  if(!video||video.readyState<2||video.seeking){
    report('请先播放视频，等画面就绪后再截帧');return;
  }
  video.pause();
  const time=video.currentTime,width=video.videoWidth,height=video.videoHeight;
  dialog?.querySelector('.frame-status')?.remove();
  button.disabled=true;button.textContent='正在截帧…';assetLoads++;
  try{
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    canvas.getContext('2d').drawImage(video,0,0,width,height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw Error('截帧失败，请重试');
    const asset=await uploadFile(blob);
    const name=(hit.node.file?.name||hit.node.title)+' · '+time.toFixed(2)+'s.png';
    const node={id:uid(),createdAt:Date.now(),title:name,prompt:name,status:'asset',assets:[{...asset,width,height}]};
    const lane={id:uid(),code:nextCode(),kind:'upload',title:'视频截帧',origin:newGroupOrigin(),grid:true,sources:[{id,index:0}],nodes:[node]};
    state.lanes.push(lane);
    renderBoard();renderPanel();
    const saved=await save();
    if(dialog?.open&&button.isConnected)dialog.close();
    locate(node.id);animatePlacement(lane);
    notice(saved?'已将当前帧保存为图片节点':'已截帧，工程未保存：'+saveError);
  }catch(error){
    const message=error.name==='SecurityError'?'视频来源限制截帧，可导入本地视频后再试':error.message;
    report(message);
  }finally{
    assetLoads--;button.disabled=false;
    button.textContent='截取当前帧';
  }
}
// Read only the ZIP directory. Do not extract or run archive contents.
async function zipDirectory(url){
  async function range(spec){
    const res=await fetch(url,{headers:{Range:'bytes='+spec}});
    if(res.status!==206)throw Error('无法读取压缩包目录');
    return new DataView(await res.arrayBuffer());
  }
  const tail=await range('-65557'); // Footer plus the maximum ZIP comment.
  let end=tail.byteLength-22;
  while(end>=0&&(tail.getUint32(end,true)!==0x06054b50||end+22+tail.getUint16(end+20,true)!==tail.byteLength))end--;
  if(end<0||tail.getUint32(end+4,true)!==0)throw Error('不支持的压缩包');
  const count=tail.getUint16(end+10,true),length=tail.getUint32(end+12,true),start=tail.getUint32(end+16,true);
  if(!count)return '空压缩包';
  if(count===65535||start===0xffffffff||length>2097152||!length)throw Error('不支持的目录');
  const directory=length<=end?new DataView(tail.buffer,end-length,length):await range(start+'-'+(start+length-1));
  const rows=[],decoder=new TextDecoder();
  let offset=0;
  while(rows.length<Math.min(count,80)){
    if(directory.getUint32(offset,true)!==0x02014b50)throw Error('无法读取目录');
    const size=directory.getUint32(offset+24,true),n=directory.getUint16(offset+28,true);
    const name=decoder.decode(new Uint8Array(directory.buffer,directory.byteOffset+offset+46,n));
    offset+=46+n+directory.getUint16(offset+30,true)+directory.getUint16(offset+32,true);
    if(offset>directory.byteLength)throw Error('目录不完整');
    rows.push('<li><bdi>'+escape(name)+'</bdi><span>'+(name.endsWith('/')?'文件夹':formatFileSize(size))+'</span></li>');
  }
  return '<p>共 '+count+' 项'+(count>rows.length?'，显示前 '+rows.length+' 项':'')+'</p><ul class="zip-list">'+rows.join('')+'</ul>';
}
async function loadFilePreview(file,viewer){
  try{
    if(file.ext==='zip'){viewer.innerHTML=await zipDirectory(file.url);return;}
    const limit=256*1024;
    const response=await fetch(file.url,{headers:{Range:'bytes=0-'+(limit-1)}});
    const size=file.size??Number(response.headers.get('Content-Range')?.split('/').pop());
    if(response.status===416&&size===0){viewer.textContent='空文件';return;}
    if(!response.ok)throw Error();
    const source=await response.text();
    if(!viewer.isConnected)return;
    if(file.ext==='md'||file.ext==='markdown'){
      viewer.classList.add('reply-prose');
      viewer.innerHTML=renderReply(source,{codeActions:true});
    }else viewer.textContent=source;
    if(size>limit)viewer.append(document.createTextNode('… 下载可查看全文'));
  }catch{
    viewer.textContent=file.ext==='zip'?'无法预览压缩包目录，请下载后查看。':'无法读取预览，请下载原文件查看。';
  }
}
// Keep the reply mounted underneath, including its scroll position and live controls.
function showLinkedFile(title,html,variant){
  const dialog=document.createElement('dialog');
  dialog.className=variant+' linked-file';
  dialog.classList.add('reading-detail');
  dialog.setAttribute('aria-label',title);
  dialog.autofocus=true;
  dialog.innerHTML='<div class="dialog-head"><h2></h2><button aria-label="关闭预览" class="preview-close"></button></div>'+html;
  dialog.querySelector('h2').textContent=title;
  dialog.querySelector('.preview-close').onclick=()=>dialog.close();
  dialog.addEventListener('click',handleReplyBlockClick);
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  });
  dialog.onclose=()=>{dialog.querySelector('audio')?.pause();dialog.remove();};
  document.body.append(dialog);
  dialog.showModal();
  dialog.focus({preventScroll:true});
  return dialog;
}
function showFileDetail(file,title,heading,openTrimmer,nodeId,present=showDialog){
  if(!artifactFilename(file.url))return;
  const kind=filePreviewKind(file.ext),url=escape(filePreviewURL(file));
  if(kind==='video'){previewVideo(file,openTrimmer,nodeId?(video,button)=>captureFrame(nodeId,video,button):null);return;}
  const download='<footer class="node-actions"><a class="detail-primary" download="'+escape(file.name)+'" href="'+escape(file.url)+'">下载文件</a></footer>';
  if(kind==='image'){
    present(title===file.name?'图片预览':title,'<div class="detail-scroll">'+
      detailImageFigure(filePreviewURL(file),file.name,file.name)+heading+'</div>'+download,'node-detail image-preview-detail');
    return;
  }
  if(kind==='document'){
    const body=present(title,'<div class="detail-scroll">'+heading+'<section class="doc-view"><img hidden alt=""><p role="status">正在载入预览…</p></section></div>'+
      '<footer class="node-actions"><nav class="doc-pages" aria-label="文档翻页"><button disabled aria-label="上一页">‹</button><span aria-live="polite"></span><button disabled aria-label="下一页">›</button></nav>'+
      '<a class="detail-primary" download="'+escape(file.name)+'" href="'+url+'">下载文件</a></footer>','node-detail');
    const viewer=body.querySelector('.doc-view'),nav=body.querySelector('.doc-pages');
    const [back,forward]=nav.querySelectorAll('button'),message=viewer.querySelector('p'),img=viewer.querySelector('img');
    let page=1,count=0;
    function showPage(n){
      page=n;back.disabled=n<=1;forward.disabled=n>=count;nav.querySelector('span').textContent=n+' / '+count;
      message.hidden=false;message.textContent='正在载入预览…';img.hidden=true;img.alt=file.name+' · 第 '+n+' 页';
      img.src=file.url+'?view=page&page='+n;
    }
    img.onload=()=>{img.hidden=false;message.hidden=true;};
    img.onerror=()=>{message.hidden=false;message.textContent='此页无法预览，可下载原文件查看。';};
    back.onclick=()=>showPage(page-1);forward.onclick=()=>showPage(page+1);
    fetch(file.url+'?view=pages').then(async response=>{
      if(!response.ok)throw Error();
      count=(await response.json()).count;
      const current=nodeId&&nodeElement(nodeId)?.querySelector('.doc-cover')?.dataset.page;
      if(viewer.isConnected)showPage(clamp(Number(current)||1,1,count));
    }).catch(()=>{message.textContent='无法生成文档预览，可下载原文件查看。';});
    return;
  }
  if(kind==='audio'){
    const player=audioCardMarkup(escape(file.name),escape(fileTypeLabel(file)),url);
    const body=present(title===file.name?'音频预览':title,'<div class="detail-scroll">'+player+
      '<p class="audio-detail-error" role="status" hidden></p></div>'+
      download,
      'node-detail audio-detail');
    const card=body.querySelector('.audio-card'),audio=card.querySelector('audio');
    mountAudioCard(card,message=>{
      const status=body.querySelector('.audio-detail-error');
      if(!card.isConnected)return;
      status.textContent=message;status.hidden=false;
    });
    audio.addEventListener('play',()=>{
      for(const other of $('nodes').querySelectorAll('.audio-card audio'))
        if(other.src===audio.src)other.pause();
    });
    return;
  }
  const preview=kind==='text'||file.ext==='zip';
  const content=preview?'<div class="artifact-preview" aria-live="polite">正在读取…</div>':'';
  const body=present(file.name,'<div class="detail-scroll">'+(nodeId?'':heading)+content+'</div>'+
    '<footer class="node-actions"><span class="file-info">'+escape(assetDescription(file))+'</span>'+
    '<a class="detail-primary" download="'+escape(file.name)+'" href="'+escape(file.url)+'">下载文件</a></footer>',
    'node-detail file-reader');
  if(preview)void loadFilePreview(file,body.querySelector('.artifact-preview'));
}
function readCanvasText(code,text){
  showDialog(code+' · 文本','<div class="lens-scroll" tabindex="0" aria-label="文本阅读"><div class="lens-page"><div class="lens-copy"></div></div></div>','text-reader');
  const copy=$('dialogBody').querySelector('.lens-copy'),scroll=copy.parentElement.parentElement;
  copy.textContent=text;
  if(reducedWireMotion.matches||!text.trim())return;
  const dialog=$('modal'),tokens=[],fragment=document.createDocumentFragment();
  const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
  for(const {segment} of segmenter.segment(text)){
    if(/^\s+$/u.test(segment)){fragment.append(segment);continue;}
    // Long unbroken filenames and URLs must still wrap on a narrow screen.
    const parts=segment.length>16?Array.from(segment):[segment];
    for(const part of parts){
      const el=document.createElement('span');el.textContent=part;fragment.append(el);tokens.push({el});
    }
  }
  copy.replaceChildren(fragment);
  const x=axis(0,46,13.6),y=axis(0,40,12.6),power=axis(0,36,12);
  let lines=[],frame=0,last=0,idleAfter=0,path=0,focus=-1,previous=new Set();
  function measure(){
    lines=[];
    for(const {el} of tokens)el.style.transform='';
    const base=copy.getBoundingClientRect();
    for(const w of tokens){
      const r=w.el.getBoundingClientRect();
      w.x=r.left-base.left;w.width=r.width;
      const cy=r.top-base.top+r.height/2;
      if(lines.at(-1)?.y!==cy)lines.push({y:cy,words:[],slide:0});
      w.line=lines.length-1;lines.at(-1).words.push(w);
    }
  }
  function aim(px,py){x.target=px;y.target=py;power.target=1;}
  scroll.onpointermove=e=>{
    if(e.pointerType!=='mouse'||e.buttons)return;
    const r=copy.getBoundingClientRect();aim(e.clientX-r.left,e.clientY-r.top);idleAfter=performance.now()+4000;
  };
  scroll.onpointerleave=()=>{power.target=0;idleAfter=performance.now()+1200;};
  scroll.onkeydown=e=>{
    if(!['ArrowDown','ArrowUp','ArrowRight','ArrowLeft'].includes(e.key))return;
    e.preventDefault();
    if(focus<0)focus=0;
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight')focus=clamp(focus+(e.key==='ArrowLeft'?-1:1),0,tokens.length-1);
    else{
      const word=tokens[focus],row=lines[clamp(word.line+(e.key==='ArrowUp'?-1:1),0,lines.length-1)];
      const distance=w=>Math.abs(w.x+w.width/2-word.x-word.width/2);
      focus=tokens.indexOf(row.words.reduce((a,b)=>distance(a)<distance(b)?a:b));
    }
    const w=tokens[focus];aim(w.x+w.width/2,lines[w.line].y);w.el.scrollIntoView({block:'nearest'});idleAfter=performance.now()+6000;
  };
  function paint(now){
    if(!dialog.open)return;
    const dt=Math.min((now-(last||now-16))/1000,1/30);last=now;
    const top=scroll.scrollTop,height=scroll.clientHeight,width=copy.clientWidth;
    const visible=lines.filter(l=>l.y>top-80&&l.y<top+height+80);
    if(now>=idleAfter&&visible.length){
      path+=dt*.2;
      const i=Math.floor(path)%visible.length,k=path%1,t=Math.min(k/.8,1);
      const row=visible[k<.8?i:(i+1)%visible.length],first=row.words[0],end=row.words.at(-1);
      aim(first.x+(k<.8?t*t*(3-2*t):0)*(end.x+end.width-first.x),row.y);
      power.target=k<.8?1:.25;
    }
    for(const spring of [x,y,power])advance(spring,dt);
    const current=new Set(visible);
    for(const row of previous)if(!current.has(row))for(const w of row.words){w.el.style.transform='';w.el.style.opacity='';}
    previous=current;
    let extra=0;
    for(const row of visible){
      let max=1;
      for(const w of row.words){
        const dx=(w.x+w.width/2-x.value)/(58+w.width*.35),dy=(row.y-y.value)/24;
        w.scale=1+.9*power.value*Math.exp(-dx*dx-dy*dy);max=Math.max(max,w.scale);
      }
      row.growth=(max-1)*29.45*.8;extra+=row.growth;
    }
    let shift=-extra/2;
    for(const row of visible){
      const words=row.words,first=words[0],end=words.at(-1);
      const anchor=clamp(x.value,first.x,end.x+end.width);
      let cursor=first.x,mapped=first.x;
      for(const [i,w] of words.entries()){
        const prev=words[i-1];
        if(prev){
          const gap=(w.x-prev.x-prev.width)*(prev.scale+w.scale)/2;
          mapped+=Math.max(0,Math.min(anchor,w.x)-prev.x-prev.width)*(prev.scale+w.scale)/2;
          cursor+=gap;
        }
        w.at=cursor;mapped+=clamp(anchor-w.x,0,w.width)*w.scale;cursor+=w.width*w.scale;
      }
      const slide=clamp(anchor-mapped,8-first.x,Math.max(8-first.x,width-8-cursor));
      row.slide+=(slide-row.slide)*.12;
      for(const w of words){
        w.el.style.transform='translate('+(w.at-w.x+row.slide)+'px,'+(shift+row.growth/2)+'px) scale('+w.scale+')';
        w.el.style.opacity=.42+.58*Math.min(1,(w.scale-1)/.9*1.6);
      }
      shift+=row.growth;
    }
    frame=requestAnimationFrame(paint);
  }
  measure();x.value=x.target=tokens[0].x;y.value=y.target=lines[0].y;
  const observer=new ResizeObserver(measure);observer.observe(copy);
  frame=requestAnimationFrame(paint);
  dialog.addEventListener('close',()=>{observer.disconnect();cancelAnimationFrame(frame);},{once:true});
}
function readMessage(id){
  const card=nodeElement(id)?.querySelector('.message-card,.rich-message,.file-summary,.textpic:has([data-redo])');
  if(!card)return false;
  // Card excerpts are lossy. Share the complete node and its actions with the detail menu.
  detail(id,{reader:true});
  return true;
}
function previewNode(id){
  const node=findNode(id)?.node;
  if(!node||readMessage(id))return;
  // Follow the displayed asset, but always load the original rather than the card thumbnail.
  let url;
  if(node.pin){
    const pin=normalizePin(node.pin);
    if(pin?.type==='image')url=pin.url||pin.poster;
  }else if(node.file){
    if(filePreviewKind(node.file.ext)==='image')url=filePreviewURL(node.file);
  }else url=(node.assets[node.activeAsset||0]||node.assets[0])?.url;
  if(url)previewImage(url,node.title,notice,nodeElement(id)?.querySelector('.pic > img,.pin-media img'));
  else detail(id);
}
function quoteSources(references){
  const text=[],files=[],images=[];
  for(const r of references){
    const {lane,node}=findNode(r.id),asset=node.assets[r.index??0],file=node.file;
    const src=asset?.previewUrl||asset?.url||(file&&filePreviewKind(file.ext)==='image'?filePreviewURL(file):'')||
      (node.pin?.type==='image'&&(node.pin.url||node.pin.poster));
    const code=escape(targetCode(r.id)),label=code+' · '+escape(node.title||file?.name||'来源');
    const attrs='type="button" data-source="'+escape(r.id)+'"';
    if(src){
      images.push('<button class="quote-thumbnail" '+attrs+' aria-label="查看来源 '+label+'">'+
        '<img loading="lazy" src="'+escape(src)+'" alt="'+label+'"></button>');
    }else if(file){
      const name=escape(file.name);
      files.push('<div class="quote-file"><button '+attrs+' title="'+label+'"><small>'+escape(fileTypeLabel(file))+
        '</small><span>'+name+'</span></button>'+(artifactFilename(file.url)?
        '<a class="reply-download" href="'+escape(file.url)+'" download="'+name+'" aria-label="下载 '+name+'" title="下载原文件"></a>':'')+'</div>');
    }else{
      const author=nodeAuthor(lane,node);
      const kind=node.pin?'Pinterest':node.kind==='canvasText'?'画布文字':author==='User'?'你的消息':author+' 回复';
      const excerpt=replyExcerpt(displayExcerpt(lane,node))||node.title||'查看来源';
      text.push('<button class="quote-text" '+attrs+' title="查看来源 '+code+'"><span class="quote-byline">'+
        escape(kind)+'<small>'+code+'</small><span aria-hidden="true">↗</span></span><span class="quote-excerpt">'+
        escape(excerpt)+'</span></button>');
    }
  }
  return '<div class="quote-sources">'+text.join('')+files.join('')+
    (images.length?'<div class="quote-images">'+images.join('')+'</div>':'')+'</div>';
}
function contextMarkup(l,n,context,format,transcript=false){
  const {request,files,comments,original}=context;
  const stills=files.filter(f=>f.image);
  const count=stills.length+comments.filter(c=>c.screenshot).length;
  // The transcript already has dedicated, interactive image entries.
  const images=transcript?[]:contextImages(l,n,count);
  const captions=numberedCaptions(request,stills.length);
  function thumbnail(i,label){
    if(transcript)return '';
    const node=images[i],asset=node?.assets[0];
    if(!asset||state.removedNodes?.[node.id]||!/^\/(?:uploads|media|artifacts)\//.test(asset.url)){
      return '<span class="context-missing">'+(label.startsWith('图片 ')?escape(label)+' · ':'截图')+'暂不可用</span>';
    }
    return '<button type="button" class="context-thumb quote-thumbnail" data-context-image="'+escape(node.id)+
      '" aria-label="预览'+escape(label)+'"><img loading="lazy" src="'+escape(asset.previewUrl||asset.url)+'" alt="'+escape(label)+'"></button>';
  }
  const row=(label,text,image)=>'<div class="context-row">'+image+'<div><strong>'+escape(label)+'</strong><div class="context-text">'+format(text)+'</div></div></div>';
  let html=captions?captions.map(({label,text},i)=>row(label,text,thumbnail(i,label))).join(''):
    request?'<div class="context-text">'+format(request)+'</div>':'';
  if(!transcript&&!captions&&stills.length)html+='<div class="context-images">'+stills.map((_,i)=>thumbnail(i,'图片 '+(i+1))).join('')+'</div>';
  let index=stills.length;
  for(const c of comments){
    const label='标注 '+c.number;
    html+=row(label,c.text,c.screenshot?thumbnail(index++,label):'');
  }
  const others=files.filter(f=>!f.image);
  if(others.length)html+='<div class="context-files">'+others.map(f=>'<span>提及文件 · '+escape(f.name)+'</span>').join('')+'</div>';
  return '<div class="user-context'+(transcript?'':' detail-copy')+'">'+html+
    '<details class="context-original"><summary>查看原始消息</summary><div>'+escape(original)+'</div></details></div>';
}
$('dialogBody').addEventListener('click',e=>{
  const button=e.target.closest('[data-context-image]');
  if(!button)return;
  const asset=findNode(button.dataset.contextImage)?.node.assets[0];
  if(!asset)return;
  const img=button.querySelector('img'),url=asset.url;
  previewImage(url,img.alt,notice,img,{url,name:img.alt+'.'+fileExtension(url)});
});
function detail(id,{reader=false}={}){
  const hit=findNode(id);if(!hit)return;
  const {node:n,lane:l}=hit,code=targetCode(id);
  if(n.pin){showPin(n.pin,code+' / Pinterest',id);return;}
  if(n.kind==='canvasText'){readCanvasText(code,n.prompt);return;}
  if(n.file){
    const file=n.file;
    const heading=filePreviewKind(file.ext)==='image'?'':'<h3>'+escape(file.name)+'</h3>';
    showFileDetail(file,code+' / '+fileTypeLabel(file),heading,file.ext==='mp4'?()=>trimNode(id):null,id);
    return;
  }
  const isUser=nodeAuthor(l,n)==='User';
  const attachment=n.kind==='conversationImage'||n.status==='unlinked';
  const hasImage=n.assets.length>0,role=attachment?'会话附件':isUser?'你的消息':l.kind==='chatgpt'?'ChatGPT 回复':'Codex 回复';
  const message=detailMessage(l,n);
  const main=[message.body,n.reply].filter((s,i,a)=>s?.trim()&&a.indexOf(s)===i).join('\n\n');
  const userContext=isUser&&n.kind==='inputText'&&parseUserContext(main);
  const phrase=(userContext?contextExcerpt(userContext):message.body||n.reply||message.quote||'').trim().split(/\r?\n/)[0].slice(0,64);
  const resolveAsset=replyAssetResolver([n,...l.nodes.filter(node=>node!==n)]);
  function formatMessage(text){
    if(!text)return '';
    const parts=[];
    let start=0;
    for(const match of text.matchAll(replyLinks)){
      parts.push(escape(text.slice(start,match.index)));
      start=match.index+match[0].length;
      const {label,enclosed,imagePath,destination,autolink,bare}=match.groups;
      const path=enclosed||imagePath||destination||autolink||bare?.replace(/[.,;:!?]+$/,'');
      if(!path){parts.push(escape(match[0]));continue;}
      const web=replyWebLink(path,label||path);
      if(web){parts.push(web,bare?escape(bare.slice(path.length)):'');continue;}
      if(label!==undefined&&/\.(png|jpe?g|gif|webp|md|markdown|mp4|zip)$/i.test(path)){
        const name=path.split('/').at(-1)||label;
        const asset=resolveAsset(path);
        parts.push(asset?'<a class="detail-file download-label" href="'+escape(asset.url)+'" download="'+escape(name)+'">'+detailIcon('image')+'<span>'+escape(name)+'</span></a>':'<span class="detail-file" title="'+escape(path)+'">'+detailIcon('image')+'<span>'+escape(name)+'</span></span>');
      }else parts.push(escape(match[0]));
    }
    parts.push(escape(text.slice(start)));return parts.join('');
  }
  let heading=attachment?'会话图片':hasImage?(l.kind==='upload'?n.title:isUser?'参考图':'生成图'):(isUser?'本轮要求':'回复内容'),body=main;
  if(n.clarification){
    heading='需求澄清';
    const questionText=n.clarification.questions.map(q=>[q.title,...(q.options||[]).map(option=>'- '+option)].join('\n')).join('\n\n');
    if(body.trim()===questionText)body='';
  }
  const titled=main.match(/^(?:#{1,4}\s+|\*\*)([^\n]{1,70}?)(?:\*\*)?\n+([\s\S]+)$/);
  if(isUser&&titled){heading=titled[1];body=titled[2];}
  if(l.kind==='upload'&&body===heading)body='';
  const references=[...new Map([...(l.sources||[]),...(l.turnSources?.[n.turnId]||[])].filter(r=>findNode(r.id)).map(r=>[JSON.stringify([r.id,r.index??0]),r])).values()];
  const context=message.quote||references.length;
  const sourceId=conversationOrigin(l),locateEnabled=sourceId&&n.turnId;
  const button=(name,label,icon)=>'<button type="button" id="'+name+'">'+(icon?detailIcon(icon):'')+label+'</button>';
  const footer=(locateEnabled?button('modalLocate','定位','locate'):'')+(canBranch(id)?button('modalFork','分支','branch'):'')+
    (hasImage?button('modalReference',state.draft?'加入草稿':'引用图片',''):'')+
    (sourceId?'<a class="detail-primary" id="modalNative" href="codex://threads/'+encodeURIComponent(sourceId)+'" title="'+(phrase?'复制原句后，可在 Codex 中查找这条消息':'打开原对话')+'">'+detailIcon('open')+(phrase?'复制并打开 Codex':'打开 Codex')+'</a>':l.kind==='chatgpt'?gptChatLink(l):'');
  const readingReply=!isUser&&!hasImage&&!n.clarification;
  const plainReader=!context&&!userContext&&!nodeElement(id)?.querySelector('.rich-message');
  const variant=reader||readingReply?'message-reader'+(reader?'':' node-detail')+(plainReader?' compact-reader':' rich-reader'):
    'node-detail'+(hasImage?' image-preview-detail':'');
  const replyOptions={resolveAsset,resolveSvgAsset:replySvgAssetResolver(n),codeActions:true};
  showDialog(reader||readingReply?code+' · '+nodeAuthor(l,n):code+' / '+role,
    '<div class="detail-scroll" data-detail-node="'+escape(id)+'">'+(n.clarification||(!hasImage&&isUser&&!userContext&&(!reader||titled))?'<h3>'+escape(heading)+'</h3>':'')+
    n.assets.map((a,i)=>detailImageFigure(a.previewUrl||a.url,n.title,i===0&&!n.clarification?heading:'',i)+
      (a.previewUrl?'<a class="detail-file download-label" href="'+escape(a.url)+'" download="'+escape(n.title+'.'+a.url.split('.').at(-1))+'">下载原图 · '+Number(a.width)+' × '+Number(a.height)+'</a>':'')).join('')+
    (userContext?contextMarkup(l,n,userContext,text=>formatSkillReferences(text,n.skills,formatMessage)):
      body?(isUser?'<div class="detail-copy">'+formatSkillReferences(body,n.skills,formatMessage):'<div class="detail-copy reply-prose">'+renderReply(body,replyOptions))+'</div>':'')+
    (n.clarification?clarificationPanel(n,true):'')+
    (n.missing?.length?'<p class="context-note">有 '+n.missing.length+' 个附件暂时无法读取。</p>':'')+
    (context?'<aside class="detail-quote"><div class="quote-label">'+detailIcon('quote')+'引用内容</div>'+
      (message.quote?'<div class="detail-copy">'+formatSkillReferences(message.quote,undefined,formatMessage)+'</div>':'')+
      quoteSources(references)+'</aside>':'')+
    '</div>'+(footer?'<footer class="node-actions">'+footer+'</footer>':''),variant);
  if(!reader&&!readingReply)$('dialogTitle').innerHTML=escape(code)+'<span aria-hidden="true">/</span>'+escape(role);
  if(readingReply){
    const prose=$('dialogBody').querySelector('.detail-copy.reply-prose');
    if(prose){
      const modal=$('modal'),length=prose.textContent.trim().length;
      if(nodeAuthor(l,n)==='Codex')mountReplyGalleries(modal,prose);
      const wide=prose.querySelector('tr>:nth-child(3)')||prose.querySelectorAll('.reply-code').length>1;
      const long=length>=300||prose.querySelector('table,pre');
      modal.classList.toggle('compact-reader',!wide&&!long&&!context&&length<=110&&!prose.querySelector('img'));
      if(wide||long)modal.classList.add(wide?'wide-reader':'long-reader');
      disposeReader=mountReaderNavigation(modal,prose,JSON.stringify([projectId,id]),body);
    }
  }
  $('dialogBody').scrollTop=0;
  $('dialogBody').querySelectorAll('[data-edit-image]').forEach(b=>b.onclick=()=>editImage(id,Number(b.dataset.editImage),b.querySelector('img')));
  if($('modalLocate'))$('modalLocate').onclick=()=>showTranscript(l,n);
  if($('modalFork'))$('modalFork').onclick=()=>{$('modal').close();fork(id);};
  if($('modalReference'))$('modalReference').onclick=()=>{
    $('modal').close();
    if(state.draft){selectRef(id,n.activeAsset||0,true);return;}
    const at=endpoint(id,'bottom')||worldAt(viewport.clientWidth/2,viewport.clientHeight/2);
    beginDraft({x:at.x+14,y:at.y+36},refsFor(id));
  };
  if(phrase&&$('modalNative'))$('modalNative').onclick=()=>navigator.clipboard?.writeText(phrase).catch(()=>notice('可从详情复制本轮原句'));
  $('dialogBody').querySelectorAll('[data-source]').forEach(b=>b.onclick=()=>detail(b.dataset.source));
}
const replyCopyTimers=new WeakMap();
async function copyReplySvg(button){
  try{
    const clipboard=navigator.clipboard;
    if(!clipboard)throw Error('剪贴板暂不可用');
    if(button.hasAttribute('data-reply-svg-code'))await clipboard.writeText(button.dataset.replySvgCode);
    else{
      const source=fetch(button.dataset.replySvgUrl).then(response=>{
        if(!response.ok)throw Error('SVG 文件读取失败');
        return response.text();
      });
      if(clipboard.write&&typeof ClipboardItem==='function'){
        await clipboard.write([new ClipboardItem({'text/plain':source.then(text=>new Blob([text],{type:'text/plain'}))})]);
      }else await clipboard.writeText(await source);
    }
    button.dataset.copyStatus='success';
    notice('已复制 SVG 源码');
  }catch{
    button.dataset.copyStatus='error';
    notice('无法复制 SVG 源码');
  }
  clearTimeout(replyCopyTimers.get(button));
  replyCopyTimers.set(button,setTimeout(()=>{delete button.dataset.copyStatus;},1600));
}
function previewReplyLink(e,link){
  if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  const url=link.getAttribute('href');
  if(link.origin!==location.origin||!/^\/?(?:uploads|media|artifacts|assets)\//.test(url))return;
  const ext=fileExtension(url),name=link.download||url.split('/').pop();
  const file={url,name,ext};
  if(filePreviewKind(ext)==='image'){
    e.preventDefault();
    previewImage(filePreviewURL(file),name,notice,link.querySelector('img'),file);
  }else if(artifactFilename(url)){
    e.preventDefault();
    const heading=filePreviewKind(ext)||ext==='zip'?'':'<p>此格式暂不支持预览，可下载原文件查看。</p>';
    showFileDetail(file,name,heading,null,null,showLinkedFile);
  }
}
async function handleReplyBlockClick(e){
  const link=e.target.closest('.reply-prose a.detail-file[download],.reply-prose a.reply-image-link');
  if(link){previewReplyLink(e,link);return;}
  const svg=e.target.closest('.reply-svg-copy');
  if(svg){await copyReplySvg(svg);return;}
  const button=e.target.closest('[data-reply-wrap],[data-reply-copy]');
  if(!button)return;
  const block=button.closest('.reply-code');
  if(button.hasAttribute('data-reply-wrap')){
    button.setAttribute('aria-pressed',String(block.classList.toggle('wrap-lines')));
    return;
  }
  const status=block.querySelector('.reply-code-status');
  try{
    await navigator.clipboard.writeText(block.querySelector('code').textContent);
    status.textContent='已复制';
  }catch{
    status.textContent=block.closest('.reply-card-preview')?'复制失败':'复制失败，请手动复制';
  }
  clearTimeout(replyCopyTimers.get(status));
  replyCopyTimers.set(status,setTimeout(()=>{status.textContent='';},2200));
}
$('dialogBody').addEventListener('click',handleReplyBlockClick);
$('nodes').addEventListener('click',handleReplyBlockClick);
const clarificationDrafts=new Map();
function clarificationDraft(node){
  let draft=clarificationDrafts.get(node.id);
  if(!draft){
    draft={index:0,answers:node.clarification.questions.map(()=>''),sending:false,error:''};
    clarificationDrafts.set(node.id,draft);
  }
  return draft;
}
function clarificationPanel(node,expanded=false){
  const {questions,status,answers}=node.clarification,draft=clarificationDraft(node);
  const index=Math.min(draft.index,questions.length-1),question=questions[index];
  const sent=draft.submitted||status==='answered';
  const queued=!sent&&findNode(node.id)?.lane.queued?.some(q=>q.clarificationItemId===node.clarification.itemId);
  const active=!sent&&!queued&&status==='open';
  const action=(name,label,disabled=false)=>'<button type="button" data-clarification-action="'+name+'"'+(disabled?' disabled':'')+'>'+label+'</button>';
  const root='<form class="clarification-panel" data-clarification-node="'+escape(node.id)+'"'+(expanded?' data-expanded':'')+'>';
  if(!active){
    const summary=sent?'已提交答案':queued?'答案已排队':status==='waiting'?'等待当前轮次结束':'这组问题已结束';
    const saved=draft.submitted?draft.answers:answers;
    return root+'<div class="clarification-head">'+summary+'</div>'+
      (expanded?questions:questions.slice(0,1)).map(({title},i)=>'<p class="clarification-question">'+escape(title)+'</p>'+
        (saved?.[i]?'<p class="clarification-answer">'+escape(saved[i])+'</p>':'')).join('')+'</form>';
  }
  const available=question.options||[],value=draft.answers[index]||'',last=index===questions.length-1;
  const disabled=draft.sending?' disabled':'';
  const canAdvance=last?draft.answers.some(a=>a.trim()):Boolean(value.trim());
  return root+'<div class="clarification-head"><span>需求澄清</span>'+
    (questions.length>1?'<span class="clarification-nav">'+action('prev','<span aria-hidden="true">‹</span><span class="sr">上一题</span>',index===0||draft.sending)+
      '<span>'+(index+1)+' / '+questions.length+'</span>'+action('next','<span aria-hidden="true">›</span><span class="sr">下一题</span>',last||draft.sending)+'</span>':'')+'</div>'+
    '<p class="clarification-question" tabindex="-1">'+escape(question.title)+'</p>'+
    (available.length?'<div class="clarification-options">'+available.map((option,i)=>
      '<button type="button" data-clarification-option="'+i+'" aria-pressed="'+(value===option)+'"'+disabled+'>'+escape(option)+'</button>').join('')+'</div>':'')+
    '<textarea data-clarification-text aria-label="自行填写答案" placeholder="自行填写答案" rows="2" maxlength="2000"'+disabled+'>'+
      escape(available.includes(value)?'':value)+'</textarea>'+
    '<div class="clarification-actions">'+(questions.length>1?action('skip','跳过此题',draft.sending):'')+
      '<button type="submit"'+(!canAdvance||draft.sending?' disabled':'')+'>'+(draft.sending?'正在提交…':last?'提交答案':'下一题')+'</button></div>'+
    (draft.error?'<p class="clarification-answer" role="alert">'+escape(draft.error)+'</p>':'')+'</form>';
}
function refreshClarificationPanels(node,focusPanel){
  for(const panel of document.querySelectorAll('[data-clarification-node]')){
    if(panel.dataset.clarificationNode!==node.id)continue;
    const next=parseBoardItem(clarificationPanel(node,panel.hasAttribute('data-expanded')));
    panel.replaceWith(next);
    if(panel===focusPanel)next.querySelector('.clarification-question[tabindex]')?.focus({preventScroll:true});
  }
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-clarification-action],[data-clarification-option]');
  if(!button)return;
  const panel=button.closest('[data-clarification-node]');
  const node=findNode(panel.dataset.clarificationNode)?.node;
  if(node?.clarification?.status!=='open')return;
  const draft=clarificationDraft(node);
  if(draft.sending||draft.submitted)return;
  const questions=node.clarification.questions,last=questions.length-1,index=draft.index;
  const option=button.dataset.clarificationOption,action=button.dataset.clarificationAction;
  if(option!==undefined)draft.answers[index]=questions[index].options[Number(option)];
  if(action==='skip')draft.answers[index]='';
  if(action==='next'||action==='skip')draft.index=Math.min(last,index+1);
  if(action==='prev')draft.index=Math.max(0,index-1);
  draft.error='';
  refreshClarificationPanels(node,action?panel:null);
  if(option!==undefined){
    const target=panel.hasAttribute('data-expanded')?$('dialogBody'):nodeElement(node.id);
    target?.querySelector('[data-clarification-option="'+option+'"]')?.focus({preventScroll:true});
  }
});
document.addEventListener('input',e=>{
  if(!e.target.matches('[data-clarification-text]'))return;
  const panel=e.target.closest('[data-clarification-node]'),node=findNode(panel.dataset.clarificationNode)?.node;
  if(!node?.clarification)return;
  const draft=clarificationDraft(node),{questions}=node.clarification;
  draft.answers[draft.index]=e.target.value;
  const options=questions[draft.index].options||[];
  panel.querySelectorAll('[data-clarification-option]').forEach((button,i)=>button.setAttribute('aria-pressed',String(options[i]===e.target.value)));
  const relevant=draft.index===questions.length-1?draft.answers:[e.target.value];
  panel.querySelector('[type="submit"]').disabled=!relevant.some(answer=>answer.trim());
});
document.addEventListener('submit',async e=>{
  const panel=e.target;
  if(!panel.matches('[data-clarification-node]'))return;
  e.preventDefault();
  const hit=findNode(panel.dataset.clarificationNode);
  if(hit?.node.clarification?.status!=='open')return;
  const {node,lane}=hit,draft=clarificationDraft(node);
  if(draft.sending||draft.submitted)return;
  if(draft.index<node.clarification.questions.length-1){
    if(!draft.answers[draft.index].trim())return;
    draft.index++;
    refreshClarificationPanels(node,panel);
    return;
  }
  if(!draft.answers.some(a=>a.trim()))return;
  const answers=draft.answers.map(a=>a.trim()),signature=JSON.stringify(answers);
  if(signature!==draft.signature){draft.signature=signature;draft.requestId=uid();}
  draft.sending=true;draft.error='';
  refreshClarificationPanels(node);
  let result;
  try{
    result=await api('clarification',{id:lane.threadId,turnId:node.turnId,itemId:node.clarification.itemId,answers,requestId:draft.requestId});
    if(result.queued){
      lane.queued||=[];
      if(!lane.queued.some(q=>q.clarificationItemId===node.clarification.itemId))lane.queued.push({
        slotKey:draft.requestId,clarificationItemId:node.clarification.itemId,message:result.message,after:node.turnId,at:Date.now()
      });
      notice('答案已排入原对话');
    }else{
      draft.submitted=true;
      if(result.turnId!==node.turnId)lane.generation={turnId:result.turnId,status:'inProgress',textMode:true};
      notice('答案已发送到原对话');
    }
  }catch(e){
    draft.error=e.message;
  }finally{
    draft.sending=false;
    const current=findNode(node.id)?.node;
    if(current?.clarification)refreshClarificationPanels(current);
  }
  if(result||/已更新|已经提交/.test(draft.error)){
    try{await refreshLane(lane,false);update(true);}catch{/* The ordinary history sync will retry. */}
    const current=findNode(node.id)?.node;
    if(current?.clarification)refreshClarificationPanels(current);
  }
});
function showTranscript(l,n){
  const rounds=new Map(),resolveAsset=replyAssetResolver(l.nodes);
  const rows=l.nodes.filter(isConversationContent).map(x=>{
    if(x.turnId&&!rounds.has(x.turnId))rounds.set(x.turnId,rounds.size+1);
    const turn=x.turnId?'第 '+rounds.get(x.turnId)+' 轮':x.kind==='conversationImage'?'所属轮次未标明':'轮次待归位';
    const current=x.id===n?.id;
    const resolveMessageAsset=x.attachments?.length?replyAssetResolver([x],resolveAsset):resolveAsset;
    const context=x.kind==='inputText'&&parseUserContext(x.prompt||'');
    const images=x.assets.map(a=>'<button class="flow-image" data-flow-node="'+escape(x.id)+'" aria-label="查看图片与引用选项"><img loading="lazy" alt="'+escape(x.title)+'" src="'+escape(a.previewUrl||a.url)+'"></button>').join('');
    return '<section class="turn-entry '+(current?'current-turn':'')+'"><strong>'+turn+' · '+escape(x.title)+'</strong>'+
      (context?contextMarkup(l,x,context,text=>formatSkillReferences(text,x.skills),true)+(x.reply?'<p>'+formatSkillReferences(x.reply,x.skills)+'</p>':''):
        nodeAuthor(l,x)==='User'?((x.prompt?'<p>'+formatSkillReferences(x.prompt,x.skills)+'</p>':'')+(x.reply?'<p>'+formatSkillReferences(x.reply,x.skills)+'</p>':'')):
        '<div class="reply-prose">'+renderReply([...new Set([x.prompt,x.reply].filter(Boolean))].join('\n\n'),{resolveAsset:resolveMessageAsset,resolveSvgAsset:replySvgAssetResolver(x),codeActions:true})+'</div>')+images+'</section>';
  });
  showDialog(displayedTitles(state.lanes).get(l)+' · 对话流','<div class="turn-list" data-lane="'+escape(l.id)+'" data-node-id="'+escape(n?.id||'')+'">'+(rows.join('')||'暂无消息')+'</div>'+(n?'<button id="backDetail" class="subtle">返回节点</button>':''));
  $('dialogBody').querySelector('.current-turn')?.scrollIntoView({block:'center'});
  if(n)$('backDetail').onclick=()=>detail(n.id);
  $('dialogBody').querySelectorAll('[data-flow-node]').forEach(b=>b.onclick=()=>detail(b.dataset.flowNode));
}
function codeAt(i){let s='';do{s=String.fromCharCode(65+i%26)+s;i=Math.floor(i/26)-1;}while(i>=0);return s;}
function nextCode(){let i=0;const codes=new Set(state.lanes.map(l=>l.code));while(codes.has(codeAt(i)))i++;return codeAt(i);}
function expandImages(l){
  const split=new Map();
  l.nodes=l.nodes.flatMap(n=>{
    if(n.assets.length<2)return [n];
    const tiles=n.assets.map((asset,i)=>({...n,id:i?n.id+'~'+encodeURIComponent(asset.key)+'~'+i:n.id,
      assets:[asset],activeAsset:0,turnRoot:n.id,part:i+1,parts:n.assets.length}));
    split.set(n.id,tiles);
    return tiles;
  });
  if(!split.size)return;
  for(const refs of [state.selected,state.draft?.imageMentions||[],...state.lanes.map(other=>other.sources||[])]){
    for(const r of refs){
      const tile=split.get(r.id)?.[r.index];if(tile){r.id=tile.id;r.index=0;}
    }
  }
}
async function mockAsset(refs,parent,prompt){
  if(parent?.node.assets[0]?.key==='sample/fox' && /毛绒|毛茸|玩偶/.test(prompt))return sample('plush');
  const keys=refs.map(r=>r.asset.key);
  if(!parent&&keys.length===2&&keys.includes('sample/fox')&&keys.includes('sample/meadow')&&/春游/.test(prompt))return sample('poster');
  const assets=refs.length?refs.map(r=>r.asset):parent?.node.assets||[];
  const c=document.createElement('canvas');c.width=480;c.height=580;
  const ctx=c.getContext('2d');ctx.fillStyle='#eeefe4';ctx.fillRect(0,0,c.width,c.height);
  const cols=assets.length>1?2:1,rows=Math.max(1,Math.ceil(assets.length/cols));
  await Promise.all(assets.map(async(a,i)=>{
    const img=new Image();img.src=a.url;await img.decode();
    const width=(448-(cols-1)*8)/cols,height=(418-(rows-1)*8)/rows,scale=Math.max(width/img.width,height/img.height);
    ctx.drawImage(img,(img.width-width/scale)/2,(img.height-height/scale)/2,width/scale,height/scale,16+(i%cols)*(width+8),16+Math.floor(i/cols)*(height+8),width,height);
  }));
  ctx.fillStyle='#28392b';ctx.font='bold 28px sans-serif';const chars=Array.from(prompt);for(let i=0;i<3;i++)ctx.fillText(chars.slice(i*15,(i+1)*15).join(''),18,478+i*33,444);
  return {key:'layout/'+uid(),url:c.toDataURL('image/jpeg',.74)};
}
const redoRevision=new WeakMap();
function removeRedoHistory(lane,turns){
  redoRevision.set(lane,(redoRevision.get(lane)||0)+1);
  if(turns.has(lane.startTurn))lane.redoAwaitingStart=true;
  const removed=lane.nodes.filter(n=>turns.has(n.turnId));
  const ids=new Set([...removed,...allBoardNodes(lane).filter(n=>turns.has(n.turnId))].map(n=>n.id));
  lane.redoOldAssets=[...new Set([...(lane.redoOldAssets||[]),...removed.filter(n=>n.kind==='generatedImage').flatMap(n=>n.assets.map(a=>a.key))])];
  lane.nodes=lane.nodes.filter(n=>!turns.has(n.turnId));
  if(lane.pinned)lane.pinned=lane.pinned.filter(id=>!ids.has(id));
  for(const turn of turns){
    if(lane.turnSources)delete lane.turnSources[turn];
    if(lane.expansions){
      lane.redoOldAssets.push(...Object.keys(lane.expansions[turn]?.results||{}));
      delete lane.expansions[turn];
    }
    if(lane.guidanceNotes)delete lane.guidanceNotes[turn];
  }
  if(turns.has(lane.pendingText?.turnId))delete lane.pendingText;
  if(turns.has(lane.generation?.turnId))delete lane.generation;
  for(const id of ids){
    delete state.positions[id];
    if(state.nodeBorderColors)delete state.nodeBorderColors[id];
    if(state.removedNodes)delete state.removedNodes[id];
  }
  if(ids.has(state.last))state.last=null;
  for(const other of state.lanes){
    if(ids.has(other.parent))other.parent=null;
    if(other.sources)other.sources=other.sources.filter(r=>!ids.has(r.id));
    for(const [turn,refs] of Object.entries(other.turnSources||{}))other.turnSources[turn]=refs.filter(r=>!ids.has(r.id));
    if(other.referenceCopies)other.referenceCopies=other.referenceCopies.filter(n=>!ids.has(n.sourceId));
  }
  for(const group of state.collections||[])group.members=group.members.filter(id=>!ids.has(id));
  if(state.collections)state.collections=state.collections.filter(g=>g.members.length>=(g.colorTag?1:2));
  latestTurnActivity.delete(lane);
}
function mapHistory(l,data){
  if(l.redoAwaitingStart)return;
  let items=laneHistoryItems(l,data.nodes);
  const startState=l.startTurn&&data.turnStates?.find(t=>t.id===l.startTurn);
  if(startState&&!items.some(n=>n.turnId===l.startTurn)&&!awaitingResult(startState.status)&&(!l.generation?.turnId||l.generation.turnId===startState.id)){
    l.generation={turnId:startState.id,status:startState.status,error:startState.error};
    l.warning=startState.error||'';return;
  }
  if(l.startTurn){const i=items.findIndex(t=>t.turnId===l.startTurn);if(i>=0)items=items.slice(i);else if(!items.some(t=>t.assets.length&&!t.turnId))return;}
  const turns=new Map((data.turnStates||[]).map(turn=>[turn.id,turn]));
  const previous=new Map(l.nodes.map(n=>[n.id,n]));
  const nodes=items.map((t,i)=>{
    const root=l.id+'_'+(t.turnId||t.assets[0]?.key||i);
    const id=t.eventId?root+'#'+encodeURIComponent(t.eventId):root;
    const cached=previous.get(id);
    const restore=t.kind?.endsWith('Image')&&!t.assets.length&&!t.expansionIssue&&cached?.assets.length;
    const turn=turns.get(t.turnId);
    const isInput=t.kind==='inputImage'||t.kind==='inputText';
    const eventTime=isInput?turn?.startedAt:turn?.completedAt;
    const justArrived=awaitingResult(t.status)&&readyResult(t)&&!(cached&&readyResult(cached));
    const createdAt=t.createdAt||t.assets[0]?.createdAt||eventTime*1000||
      (justArrived?Date.now():cached?.createdAt)||turn?.startedAt*1000||undefined;
    return {id,turnId:t.turnId,createdAt,status:t.status,kind:t.kind,file:t.file,attachments:t.attachments,skills:t.skills,
      clarification:t.clarification,imageFailed:t.imageFailed,expansionIssue:t.expansionIssue,assets:restore?cached.assets:t.assets,
      prompt:t.kind?t.prompt:t.prompt||'生成任务',reply:restore?'':t.reply||'',
      title:t.title||(t.status==='unlinked'?'图片 · 轮次待归位':t.status==='failed'?'生成失败':t.status==='inProgress'?'正在生成…':(t.prompt||'第 '+(i+1)+' 轮').trim().slice(0,24))};
  });
  if(nodes.length || !l.startTurn){
    if(nodes.some(n=>n.kind)){
      const byTurn=new Map();
      for(const n of nodes){if(!byTurn.has(n.turnId))byTurn.set(n.turnId,[]);byTurn.get(n.turnId).push(n);}
      const remap=new Map();
      for(const old of l.nodes.filter(n=>n.turnId&&!n.kind)){
        const events=byTurn.get(old.turnId)||[];
        const dest=old.assets.length?events.find(e=>e.assets.some(a=>a.key===old.assets[0].key)):events[0];
        if(!dest||dest.id===old.id)continue;
        remap.set(old.id,dest.id);
        if(position(old.id)){state.positions[dest.id]||=position(old.id);delete state.positions[old.id];}
      }
      const resolve=id=>remap.get(id)||id;
      for(const [oldId,newId] of remap){
        if(Object.hasOwn(state.removedNodes||{},oldId)){
          state.removedNodes[newId]=state.removedNodes[oldId];
          delete state.removedNodes[oldId];
        }
        if(Object.hasOwn(state.nodeBorderColors||{},oldId)){
          state.nodeBorderColors[newId]??=state.nodeBorderColors[oldId];
          delete state.nodeBorderColors[oldId];
        }
      }
      for(const entry of nodeUndo)for(const node of entry)node.id=resolve(node.id);
      for(const r of state.selected)r.id=resolve(r.id);
      for(const refs of [state.draft?.imageMentions,state.draft?.referenceMentions])
        for(const r of refs||[])r.id=resolve(r.id);
      for(const group of state.collections||[])group.members=[...new Set(group.members.map(resolve))];
      for(const lane of state.lanes){
        if(lane.parent)lane.parent=resolve(lane.parent);
        for(const r of lane.sources||[])r.id=resolve(r.id);
        for(const refs of Object.values(lane.turnSources||{}))for(const r of refs)r.id=resolve(r.id);
      }
      if(l.pinned)l.pinned=l.pinned.map(resolve);
      state.last=resolve(state.last);state.parent=resolve(state.parent);
      if(state.draft?.textSource)state.draft.textSource=resolve(state.draft.textSource);
    }
    l.nodes=nodes;expandImages(l);
  }
  l.warning=data.warning;
  if(!l.generation&&l.startTurn&&l.nodes.some(n=>n.turnId===l.startTurn))l.generation={turnId:l.startTurn};
  if(!l.generation&&l.sources?.length){
    const source=l.nodes.findLast(n=>n.turnId&&(n.kind==='generatedImage'||awaitingResult(n.status)));
    if(source)l.generation={turnId:source.turnId,textMode:true};
  }
  const job=l.generation;
  if(job?.turnId){
    const turn=data.turnStates?.find(t=>t.id===job.turnId);
    const events=l.nodes.filter(n=>n.turnId===job.turnId);
    job.status=turn?.status||events[0]?.status||job.status||'inProgress';
    job.error=turn?.error||'';
    const output=events.findLast(n=>n.kind==='generatedImage'&&n.assets.length);
    if(output)job.outputId=output.id;
    else delete job.outputId;
  }
}
function readyResult(n){
  if(!n.turnId||n.status==='failed'||n.status==='interrupted')return false;
  if(n.kind==='generatedImage')return n.assets.length>0;
  if(n.kind==='artifact')return Boolean(n.file?.url);
  return n.status==='completed'&&n.kind==='assistantText'&&isConversationContent(n)&&Boolean(n.reply?.trim());
}
function groupTurnImages(lane,turnId,refs){
  if(state.relatedLayout||lane.inlineImages)return;
  const referenced=new Set((refs||[]).filter(ref=>{
    const r=resolveReference(ref);
    return r?.asset||filePreviewKind(r?.file?.ext)==='image';
  }).map(r=>r.id));
  if(referenced.size<2&&lane.nodes.filter(n=>n.turnId===turnId&&n.kind==='inputImage').length<2)return;
  lane.inlineImages=true;
  lane.origin||={...(position(lane.nodes[0]?.id)||{x:0,y:0})};
  lane.grid=true;
}
const missingQueuedSince=new WeakMap();
const queueGrace=8000;
async function reconcileQueue(l,data,watch){
  const confirmed=Array.isArray(data.queuedFingerprints);
  const fingerprints=new Map();
  for(const hash of data.queuedFingerprints||[])fingerprints.set(hash,(fingerprints.get(hash)||0)+1);
  const keep=[],consumed=new Set();
  let after;
  for(const q of l.queued){
    if(after)q.after=after;
    const start=q.after?data.nodes.findLastIndex(n=>n.turnId===q.after)+1:0;
    const text=q.message?.trim();
    const match=text&&data.nodes.slice(start).find(n=>n.kind==='inputText'&&(n.queuedAnswerText||n.prompt)?.trim()===text&&!consumed.has(n.turnId));
    if(match){
      after=match.turnId;consumed.add(after);watch?.turns.add(after);
      if(q.queuedInput){
        try{await api('bind-queued-input',{id:l.threadId,turnId:after,requestId:q.slotKey});}
        catch{keep.push(q);continue;}
      }
      if(awaitingResult(match.status))l.pendingText=match;
      l.generation={slotKey:q.slotKey||String(q.at),turnId:after,status:match.status,textMode:!q.generation};
      if(q.sources?.length)(l.turnSources||={})[after]=q.sources;
      if(q.expansion)(l.expansions||={})[after]=q.expansion;
      continue;
    }
    if(confirmed&&text){
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
      const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      const count=fingerprints.get(hash)||0;
      if(!count){
        const now=Date.now(),missingSince=missingQueuedSince.get(q)||now;
        if(now-Math.max(q.at||0,missingSince)>=queueGrace)continue;
        missingQueuedSince.set(q,missingSince);
      }else{
        fingerprints.set(hash,count-1);
        missingQueuedSince.delete(q);
      }
    }else missingQueuedSince.delete(q);
    keep.push(q);
  }
  l.queued=keep;
  if(!keep.length&&l.generation?.status==='queued')delete l.generation;
}
function laneHistoryItems(l,nodes){
  return l.redoOldAssets?.length?nodes.filter(n=>n.turnId||!n.assets.some(a=>l.redoOldAssets.includes(a.key))):nodes;
}
async function finishExpansion(spec,generatedKey){
  const {source,width,height,x,y,sourceWidth,sourceHeight,originalWidth,originalHeight,replaceMargins,repair,mode,aspectWidth,aspectHeight}=spec;
  return api('expansion-finish',{sourceKey:source.key,generatedKey,width,height,x,y,sourceWidth,sourceHeight,originalWidth,originalHeight,replaceMargins,repair,mode,aspectWidth,aspectHeight});
}
async function applyExpandedResults(lane,data){
  if(!lane.expansions)return;
  for(const node of data.nodes){
    const spec=lane.expansions[node.turnId];
    if(!spec||node.kind!=='generatedImage'||!node.assets.length)continue;
    const results=spec.results||={};
    const composed=[];
    for(const asset of node.assets){
      try{
        if(!results[asset.key]&&!spec.rejected?.[asset.key]){
          composingTurns.set(lane,node.turnId);
          if(boardRows.has(lane)&&!gesture)renderBoard(true);
          const value=await finishExpansion(spec,asset.key);
          if(value.issue)(spec.rejected||={})[asset.key]={...value,rawKey:asset.key};
          else{
            const result={...asset,...value,expansionVersion:3};
            if(spec.mode==='whole'&&!value.previewUrl)result.previewUrl=result.url;
            results[asset.key]=result;
          }
        }
        if(spec.rejected?.[asset.key]){
          node.expansionIssue=spec.rejected[asset.key];node.reply=node.expansionIssue.issue;
        }
        if(results[asset.key])composed.push(results[asset.key]);
      }catch(error){
        data.warning='扩图合成失败，将在下次同步重试。'+error.message;
        node.reply=data.warning;
      }finally{composingTurns.delete(lane);}
    }
    node.assets=composed;
    if(spec.mode==='whole'&&composed.length){
      node.title='Codex · 整体扩图';
      node.reply=composed.map(a=>{
        const size=`模型输出 ${a.nativeWidth} × ${a.nativeHeight} px`;
        return a.cropped?`${size}，外沿裁切后为 ${a.width} × ${a.height} px。`:
          size+(a.ratioMismatch?'，画幅与目标比例不同，保留实际画幅。':'。');
      }).join('\n');
    }else node.title=node.expansionIssue?'扩图未通过检查':composed.length?'Codex · 扩图':'扩图待合成';
  }
}
const latestHistoryRead=new WeakMap();
async function refreshLane(l,includeTitle=true){
  const revision=redoRevision.get(l);
  const request={},thread=l.threadId,job=l.generation,mounted=state.lanes.includes(l);
  latestHistoryRead.set(l,request);
  const stale=()=>latestHistoryRead.get(l)!==request||redoRevision.get(l)!==revision||
    l.threadId!==thread||(mounted&&!state.lanes.includes(l));
  const previousTitle=l.title;
  const data=await api('history',{id:l.threadId,includeTitle,includeQueue:Boolean(l.queued?.length),imageSizes:true});
  if(stale()||l.generation!==job)return;
  rememberImageSizes(data.imageSizes);
  // Historical imports are read before their lane mounts. Only watch work
  // that ran on the open board, including a queued turn resolved in one poll.
  let watch;
  if(boardRows.has(l)){
    watch=liveGenerations.get(l)||{turns:new Set(),shown:new Set()};
    liveGenerations.set(l,watch);
    if(awaitingResult(l.generation?.status)&&l.generation.turnId)watch.turns.add(l.generation.turnId);
    for(const n of l.nodes)if(n.turnId&&awaitingResult(n.status))watch.turns.add(n.turnId);
    for(const t of data.turnStates||[]){
      if(awaitingResult(t.status)||t.completedAt>=boardOpenedAt)watch.turns.add(t.id);
    }
    for(const n of l.nodes)if(watch.turns.has(n.turnId)&&readyResult(n))watch.shown.add(n.id);
  }
  if(data.turnStates){
    const latest=data.turnStates.at(-1);
    const control=l.turnControl,controlled=control&&data.turnStates.find(t=>t.id===control.turnId);
    if(control?.confirmed&&controlled&&awaitingResult(controlled.status)){
      controlled.status='interrupted';
      for(const node of data.nodes)if(node.turnId===controlled.id)node.status='interrupted';
    }
    if(controlled&&latest?.id!==controlled.id)delete l.turnControl;
    else if(controlled?.status==='interrupted')control.confirmed=true;
    else if(controlled&&!awaitingResult(controlled.status))delete l.turnControl;
    rememberTurnActivity(l,latest);
    l.latestTurnStatus=latest?.status;
    l.lastRunAt=Math.max(l.lastRunAt||0,(latest?.startedAt||latest?.completedAt||data.updatedAt||0)*1000);
  }
  if(l.queued?.length)await reconcileQueue(l,data,watch);
  if(stale())return;
  if(l.expansions){
    const generation=l.generation;
    await applyExpandedResults(l,data);
    if(stale()||generation!==l.generation)return;
  }
  const pending=l.pendingText;
  if(pending&&!data.nodes.some(n=>n.turnId===pending.turnId))data.nodes.push(pending);
  mapHistory(l,data);
  l.clarificationsSynced=true;
  if(watch)for(const n of l.nodes){
    if(watch.turns.has(n.turnId)&&readyResult(n)&&!watch.shown.has(n.id)){
      watch.shown.add(n.id);pendingResultWaves.add(n.id);
    }
  }
  if(data.title&&l.title===previousTitle)l.title=data.title;
  const latestTurn=data.turnStates?.at(-1);
  for(const turn of data.turnStates||[]){
    if(turn.status==='completed'&&watch?.turns.has(turn.id)){
      groupTurnImages(l,turn.id,l.turnSources?.[turn.id]||(turn.id===l.startTurn?l.sources:null));
    }
  }
  if(latestTurn?.status==='completed'&&watch?.turns.has(latestTurn.id))notifyBotCompletion(l,latestTurn.id);
  if(pending){
    const first=l.nodes.find(n=>n.turnId===pending.turnId);
    if(first&&state.last===l.id+'_'+pending.turnId+'#sending')state.last=first.id;
    if(first&&!awaitingResult(first.status))delete l.pendingText;
  }
}
async function imageReady({data}){
  const active=state.lanes.filter(needsHistory);
  // Also accept the legacy unscoped signal and newly queued turns whose
  // server ID has not yet appeared in the local activity snapshot.
  if(active.length>1&&/^[a-f0-9]{64}$/.test(data)){
    const matches=await Promise.all(active.map(async lane=>{
      const id=latestTurnActivity.get(lane)?.id||lane.generation?.turnId||lane.pendingText?.turnId;
      if(!id)return false;
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(session+':'+id));
      return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')===data;
    }));
    const targets=active.filter((_,i)=>matches[i]);
    if(targets.length)return sync(true,targets);
  }
  return sync(true,active);
}
function watchImageEvents(){
  const needed=!document.hidden&&state.lanes.some(l=>l.threadId&&(conversationRunning(l)||l.queued?.length));
  if(!needed){imageEvents?.close();imageEvents=null;return;}
  if(imageEvents)return;
  imageEvents=new EventSource('/api/image-events');
  imageEvents.addEventListener('image-ready',imageReady);
  imageEvents.addEventListener('activity-ready',()=>scheduleTurnActivity(0));
}
function scheduleTurnActivity(delay){
  clearTimeout(activityTimer);
  if(document.hidden)return;
  if(activityPolling){activityRequested=true;return;}
  activityTimer=setTimeout(()=>void pollTurnActivity(),delay);
}
async function pollTurnActivity(){
  if(document.hidden)return;
  const now=performance.now();
  const threads=state.lanes.filter(lane=>lane.threadId);
  const sweep=lastActivitySweep===0||now-lastActivitySweep>=7000;
  const lanes=sweep?threads:threads.filter(lane=>conversationRunning(lane)||lane.queued?.length);
  if(sweep)lastActivitySweep=now;
  activityPolling=true;
  try{
    const requests=[];
    for(let i=0;i<lanes.length;i+=32)requests.push(api('turn-activity',{ids:lanes.slice(i,i+32).map(lane=>lane.threadId)}));
    const turns=Object.assign({},...(await Promise.allSettled(requests)).filter(r=>r.status==='fulfilled').map(r=>r.value.turns));
    let changed=false;
    for(const lane of lanes){
      if(!state.lanes.includes(lane))continue;
      const previous=latestTurnActivity.get(lane);
      if(!rememberTurnActivity(lane,turns[lane.threadId]))continue;
      const next=latestTurnActivity.get(lane);
      changed=true;
      if((awaitingResult(previous?.status)||awaitingResult(next.status))&&
         (previous?.id!==next.id||awaitingResult(previous?.status)!==awaitingResult(next.status)||
            Boolean(previous?.imageGenerating)!==Boolean(next.imageGenerating)))activityHistoryRefresh.add(lane);
      for(const node of allBoardNodes(lane)){
        if(!node.pending||node.settled||node.turnId!==next.id)continue;
        const label=nodeElement(node.id)?.querySelector('.cap strong');
        if(label&&awaitingResult(next.status)){
          const card=nodeElement(node.id);
          label.textContent=pendingTitle(lane,next.id);
          setCardFilmWait(card,pendingFilm(lane,node),next);
          boardMarkup.delete(card);
          const body=nodeElement(node.id).querySelector('.turn-progress');
          const html=progressBody(lane,next.id);
          if(body&&body.outerHTML!==html)body.outerHTML=html;
        }
      }
    }
    if(changed){renderBotStatus();watchImageEvents();if(composerContext().draft?.guide)renderPanel();else if(composerContext().draft)refreshPrediction();}
    const changedLanes=lanes.filter(lane=>activityHistoryRefresh.has(lane));
    if(changedLanes.length)void sync(true,changedLanes);
  }finally{
    activityPolling=false;
    const again=activityRequested;
    activityRequested=false;
    scheduleTurnActivity(again?0:1100);
  }
}
document.addEventListener('visibilitychange',()=>{
  watchImageEvents();
  lastActivitySweep=0;
  scheduleTurnActivity(0);
});
function needsHistory(l){
  return l.threadId&&(activityHistoryRefresh.has(l)||l.pendingText||conversationRunning(l)||
    l.nodes.some(n=>awaitingResult(n.status)&&n.turnId!==l.generation?.turnId)||l.queued?.length);
}
const historyJobs=new WeakMap(),readyLanes=new Set();
let historyFrame=0,historyRetry=0,sweeping=false;
function scheduleHistoryPaint(){
  if(!historyFrame&&!historyRetry&&!panActive())historyFrame=requestAnimationFrame(paintHistory);
}
function paintHistory(){
  cancelAnimationFrame(historyFrame);historyFrame=0;
  clearTimeout(historyRetry);historyRetry=0;
  if(!readyLanes.size)return;
  if(gesture||pendingMenu||panActive())return; // Resumed on release, menu close or pan idle.
  if(busy||overviewZoomTimer){historyRetry=setTimeout(paintHistory,80);return;}
  const lanes=state.lanes.filter(l=>readyLanes.has(l));
  readyLanes.clear();
  if(!lanes.length)return;
  update(true);
  const detailView=$('modal').open?$('dialogBody').querySelector('[data-detail-node]'):null;
  const detailId=detailView?.dataset.detailNode;
  if(detailId&&!detailView.querySelector('[data-clarification-node]')&&findNode(detailId)?.node.clarification)detail(detailId);
  const view=$('modal').open&&$('dialogBody').querySelector('.turn-list');
  const lane=view&&lanes.find(l=>l.id===view.dataset.lane);
  if(lane){
    const top=view.scrollTop,tail=view.scrollHeight-top-view.clientHeight<8;
    showTranscript(lane,findNode(view.dataset.nodeId)?.node);
    const next=$('dialogBody').querySelector('.turn-list');next.scrollTop=tail?next.scrollHeight:top;
  }
}
// A timer can reuse an in-flight read. An actual completion signal may
// postdate its snapshot, so coalesce such signals into one trailing read.
function syncLane(l,{includeTitle,urgent=false,signal=false}){
  activityHistoryRefresh.delete(l);
  const current=historyJobs.get(l);
  if(current){
    if(signal)current.again=true;
    return current.promise;
  }
  const job={again:false};
  historyJobs.set(l,job);
  job.promise=(async()=>{
    try{
      do{
        job.again=false;
        if(!state.lanes.includes(l))break;
        try{
          await refreshLane(l,includeTitle);
          if(l.startTurn&&state.last?.startsWith(l.id+'_')){
            const result=l.nodes.findLast(n=>n.assets.length&&n.kind!=='inputImage');
            if(result)state.last=result.id;
          }
        }catch(e){l.warning=e.message;}
        if(!state.lanes.includes(l))break;
        readyLanes.add(l);
        if(urgent||pendingResultWaves.size||job.again)scheduleHistoryPaint();
        urgent=true;
        includeTitle=false;
      }while(job.again);
    }finally{historyJobs.delete(l);}
  })();
  return job.promise;
}
async function sync(pendingOnly=false,targets){
  if(!targets&&(busy||gesture||pendingMenu||($('modal').open&&!$('dialogBody').querySelector('.turn-list'))))return;
  const active=targets||state.lanes.filter(needsHistory);
  const urgent=active.map(l=>syncLane(l,{includeTitle:!pendingOnly,urgent:true,signal:Boolean(targets)}));
  if(pendingOnly||sweeping){
    await Promise.all(urgent);
    return;
  }
  // Leave connections free for live results, image loading and the event
  // stream. A slow history read must not hold the paint of a different lane.
  sweeping=true;
  const pending=new Set(active);
  const idle=state.lanes.filter(l=>l.threadId&&!pending.has(l));
  let index=0;
  async function worker(){
    while(index<idle.length){
      const lane=idle[index++];
      await syncLane(lane,{includeTitle:true});
    }
  }
  try{
    await Promise.all([...urgent,...Array.from({length:Math.min(3,idle.length)},worker)]);
  }finally{
    sweeping=false;
    paintHistory();
  }
}
setInterval(()=>{if(!document.hidden)sync();},25000);
setInterval(()=>{if(!document.hidden&&state.lanes.some(l=>l.pendingText||conversationRunning(l)||l.nodes.some(n=>awaitingResult(n.status)&&n.turnId!==l.generation?.turnId)||l.queued?.some(q=>Date.now()-q.at<120000||missingQueuedSince.has(q))))sync(true);},3000);
let redoOpening=false;
async function openGenerationRedo(id){
  if(busy||redoOpening)return;
  if(state.draft){notice('请先发送或关闭当前草稿');return;}
  lastTap=null;
  const {lane,node}=findNode(id);
  redoOpening=true;
  try{
    const info=await api('redo-preview',{id:lane.threadId,turnId:node.turnId});
    if(state.draft||!nodeElement(id))return;
    const original=info.original||info.recovered;
    const issue=node.expansionIssue;
    const references=structuredClone(original.refs);
    for(const i of info.missing||[])if(references[i])references[i].missing=true;
    const priorGuide=lane.expansions?.[node.turnId]?.repair?.guideKey;
    if(issue&&priorGuide){
      const previous=references.findIndex(r=>r.asset?.key===priorGuide);
      if(previous>=0)references.splice(previous,1);
    }
    const seen=new Set();
    for(const r of references){
      const key=JSON.stringify([r.id,r.index]);
      if(seen.has(key))r.id=uid();
      seen.add(key);
    }
    if(issue?.guide)references.push({id:uid(),index:0,title:'待修复边缘的位置参考',asset:issue.guide});
    const point=position(id);
    const redo={threadId:lane.threadId,turnId:node.turnId,laneId:lane.id,source:id,ids:info.ids,index:info.index,
      references,original,mode:issue?'branch':'replace',...(issue?.guide&&issue.sides?{repair:{guideKey:issue.guide.key,sides:issue.sides}}:{})};
    state.parent=null;state.engine='real';state.prompt=original.prompt;
    if(issue)state.prompt=state.prompt.split('\n上次扩图的检查结果：')[0];
    if(issue)state.prompt+='\n上次扩图的检查结果：'+issue.issue+(issue.guide?' 最后一张是修复参考。仅补画其中透明的区域，沿着可见边缘的线条、纹理和颜色延续，保持已有区域和整张画幅的位置、比例不变。':' 请按原位置参考完整覆盖目标画幅，保留原图边缘的结构。');
    state.selected=references.map(({id,index})=>({id,index}));
    state.draft={x:point.x+WIDTH+24,y:point.y,draftId:uid(),localOnly:true,redo,
      model:original.model||'',effort:original.effort,skills:original.skills||[],imageMentions:structuredClone(original.imageMentions||[]),
      referenceMentions:structuredClone(original.referenceMentions||[])};
    closeMenu();update();revealPopup(composer,state.draft);
    $('prompt').focus({preventScroll:true});
  }finally{redoOpening=false;}
}
async function sendDraft(endpoint,payload,draft=state.draft,refs=selection()){
  const original=payload.prompt;
  const images=refs.filter(r=>r.asset),files=refs.filter(r=>r.file),texts=refs.filter(r=>r.text);
  const targets=new Map(refs.filter(r=>!r.editGuide).map(r=>[referenceName(draft,r),r]));
  payload.prompt=payload.prompt.replace(mentionToken,token=>{
    const ref=targets.get(token.slice(1));
    if(!ref)throw Error(token+' 已不在附件中，请重新引用。');
    if(ref.asset)return '第'+(images.indexOf(ref)+1)+'张参考图';
    if(ref.text)return '参考文本 '+(texts.indexOf(ref)+1);
    return '参考文件 '+(files.indexOf(ref)+1);
  });
  const skills=draft.skills?.filter(s=>mentionsSkill(payload.prompt,s.name));
  if(skills?.length)payload.skills=skills.map(s=>s.path);
  const plugins=draft.pluginRefs?.filter(p=>original.includes(p.ref));
  if(plugins?.length)payload.plugins=plugins.map(p=>p.id);
  if(endpoint==='text'&&!draft.guide){
    if(draft.plan)payload.plan=true;
    if(draft.goal)payload.goal=draft.goal;
  }
  if(files.length)payload.attachments=files.map(({file})=>({url:file.url,name:file.name}));
  if(texts.length)payload.textRefs=texts.map(({node,text})=>({title:node.title,text}));
  const notes=images.flatMap((ref,i)=>(ref.asset.comments||[]).map((n,j)=>
    '参考图 '+(i+1)+'，评论 '+(j+1)+'（从左 '+Math.round(n.x*100)+'%，从上 '+Math.round(n.y*100)+'%）：'+n.text));
  if(notes.length)payload.prompt+='\n\n图片标注评论：\n'+notes.join('\n');
  if(endpoint==='generate'||endpoint==='text'){
    if(imageProvider.checking(draft))throw Error('正在读取 API 设置，请稍后再发送。');
    if(imageProvider.active(draft)){
      payload.imageProvider='sunburst';
      payload.imageQuality=imageProvider.quality();
    }
    if(draft.effort&&!draft.guide&&effortLabels.has(draft.effort))payload.effort=draft.effort;
    if(draft.fast&&!draft.guide)payload.fast=true;
    payload.snapshot={prompt:original,model:payload.model||'',effort:payload.effort,skills:draft.skills||[],imageMentions:draft.imageMentions||[],
      referenceMentions:draft.referenceMentions||[],refs:refs.map(r=>{
        const asset=r.asset&&{...r.asset};
        if(asset?.key?.startsWith('layout/')){
          const key=payload.refs[images.indexOf(r)];
          if(key?.startsWith('upload/')){asset.key=key;asset.url='/uploads/'+key.slice(7);}
        }
        return {id:r.id,index:r.index,title:r.node?.title||r.file?.name||'参考素材',asset,file:r.file,text:r.text};
      })};
    if(payload.redo)draft.redo.references=structuredClone(payload.snapshot.refs);
  }
  const signature=JSON.stringify([endpoint,payload]);
  if(draft.signature!==signature){
    draft.signature=signature;draft.requestId=uid();save();
  }
  if(payload.redo&&!(await save()))throw Error('工程草稿未保存，无法开始重做');
  try{
    const result=await api(endpoint,{...payload,requestId:draft.requestId});
    if(result.goalWarning)alert(result.goalWarning);
    return result;
  }
  catch(e){
    if(e.rejected){if(!payload.redo)delete draft.signature;}
    else if(endpoint!=='guide-draft')e.unconfirmed=true;
    throw e;
  }
}
function originLane(origin){
  if(!origin)return null;
  return state.lanes.find(l=>l.threadId===origin.threadId)||{
    id:uid(),threadId:origin.threadId,title:origin.title,kind:'real',grid:true,nodes:[]
  };
}
async function referenceKeys(refs){
  const keys=[];
  for(const ref of refs.filter(r=>r.asset)){
    if(!ref.asset.key.startsWith('layout/')){keys.push(ref.asset.key);continue;}
    const blob=await (await fetch(ref.asset.url)).blob();
    keys.push((await uploadFile(blob)).key);
  }
  return keys;
}
async function submitToLane(sourceLane,refs,prompt,drop,endpoint,quote='',editorDraft){
  const keys=await referenceKeys(refs);
  const mode=endpoint==='text'?(drop.textRoute||(sourceLane.threadId?'continue':'new')):'continue';
  const branch=mode==='fork'?chatOrigin(drop.textSource):null;
  if(mode==='fork'&&!branch?.turnId)throw Error('请选择已完成的 Codex 轮次建立分支');
  const target=mode==='continue'?sourceLane.threadId:null;
  const payload={prompt,quote,refs:keys,threadId:target||null,...(endpoint==='steer'?{expectedTurnId:drop.guide.turnId}:{}),...(editorDraft?{imageEdit:true}:{}),
    ...(branch?{parent:{threadId:branch.threadId,turnId:branch.turnId}}:{}),...(drop.model?{model:drop.model}:{})};
  if(endpoint==='guide-draft')return (await sendDraft(endpoint,payload,state.draft,refs)).message;
  const result=await sendDraft(endpoint,payload,editorDraft||state.draft,refs);
  if(endpoint==='steer'){
    if(!result.steered){
      drop.guide.steerRejected=true;
      state.draft.deliveryIssue='本次补充未发送。请确认任务状态后选择发送方式。';
      save();return;
    }
    const notes=sourceLane.guidanceNotes||={};
    (notes[result.turnId]||=[]).push(prompt);
    if(refs.length){
      const turns=sourceLane.turnSources||={};
      const existing=turns[result.turnId]||(result.turnId===sourceLane.startTurn?sourceLane.sources:[])||[];
      turns[result.turnId]=[...new Map([...existing,...refs].map(r=>[r.id,{id:r.id,index:r.index}])).values()];
    }
    state.draft=null;state.selected=[];state.prompt='';state.parent=null;
    update();notice('当前任务已收到补充');return;
  }
  const sources=refs.filter(r=>!r.editGuide).map(r=>({id:r.id,index:r.index}));
  let lane=sourceLane;
  if(!target){
    lane={id:uid(),code:nextCode(),kind:'real',threadId:result.id,startTurn:result.turnId,parent:branch?drop.textSource:null,title:result.name||threadTitle(payload.prompt,branch?'branch':'new'),
      grid:true,origin:{x:drop.x-WIDTH/2,y:drop.y},sources,nodes:[]};
    state.lanes.push(lane);
  }else{
    if(!state.lanes.includes(lane)){lane.code=nextCode();lane.origin=newGroupOrigin();state.lanes.push(lane);}
    if(endpoint==='text'&&lane.imagesOnly)setGroupFilter(lane,false);
  }
  if(!result.queued)lane.lastRunAt=Date.now();
  if(result.queued){
    lane.queued||=[];
    lane.generation={status:'queued',textMode:endpoint==='text'};
    lane.queued.push({slotKey:(editorDraft||state.draft).requestId,generation:endpoint==='generate',message:result.message,queuedInput:result.queuedInput,after:lane.nodes.findLast(n=>n.turnId)?.turnId,at:Date.now(),sources,...(drop.expansion?{expansion:drop.expansion}:{})});
    if(!editorDraft){state.draft=null;state.parent=null;state.selected=[];state.prompt='';}
    update();locate(lane.id+'~pending~'+lane.queued.at(-1).slotKey);notice('已排入原 Codex 对话，回复会同步到这里。');return;
  }
  if(target&&sources.length)(lane.turnSources||={})[result.turnId]=sources;
  if(drop.expansion)(lane.expansions||={})[result.turnId]=drop.expansion;
  lane.generation={turnId:result.turnId,status:'inProgress',textMode:endpoint==='text'};
  lane.pendingText={turnId:result.turnId,status:'inProgress',kind:'inputText',eventId:'sending',title:'你 · 文字',prompt,assets:[]};
  const node={...lane.pendingText,id:lane.id+'_'+result.turnId+'#sending'};
  lane.nodes.push(node);state.last=node.id;
  if(!editorDraft){state.draft=null;state.parent=null;state.selected=[];state.prompt='';}
  update();locate(lane.id+'~pending~'+result.turnId);notice('已发送，回复会出现在这组对话里。');
}
composer.onsubmit=async(e)=>{
  e.preventDefault();
  if(imageProvider.checking(composerContext().draft)){notice('正在读取 API 设置，请稍后再发送。');return}
  if(imageComposer){
    if(!$('run').disabled&&!finishVoiceInput())return imageComposer.submit();
    return;
  }
  if(!state.draft||busy||$('run').disabled||!state.prompt.trim())return;
  if(finishVoiceInput())return;
  const drop={...state.draft};
  const prompt=state.prompt.trim(),refs=selection(),parent=state.parent&&findNode(state.parent);
  const textRequest=Boolean(state.draft.plan||state.draft.goal||state.draft.pluginRefs?.length)||referencesUseTextEndpoint(refs),engine=drop.localOnly||textRequest||imageProvider.active(state.draft)?'real':state.engine;
  const lane={id:uid(),code:nextCode(),title:parent?parent.lane.title+' · 分支':refs.length?'素材组合':'独立创作',kind:engine,nodes:[],
    parent:parent?.node.id||null,sources:refs.map(r=>({id:r.id,index:r.index}))};
  delete state.draft.deliveryIssue;busy=true;renderPanel();
  try{
    if(drop.redo){
      const redo=drop.redo,source=state.lanes.find(l=>l.id===redo.laneId);
      if(!source)throw Error('原会话分组已移出画布');
      const result=await sendDraft('generate',{prompt,refs:await referenceKeys(refs),model:drop.model||null,
        redo:{threadId:redo.threadId,turnId:redo.turnId,ids:redo.ids,mode:redo.mode}},state.draft,refs);
      const combined=redo.mode==='replace'?source:lane;
      const expansion=source.expansions?.[redo.turnId];
      const invalid=new Set(redo.ids.slice(redo.index));
      if(redo.mode==='replace'){
        for(const group of state.lanes.filter(l=>l.threadId===source.threadId)){
          removeRedoHistory(group,invalid);
          if(invalid.has(group.startTurn)){group.startTurn=result.turnId;delete group.redoAwaitingStart;}
        }
      }else{
        Object.assign(lane,{kind:'real',threadId:result.id,startTurn:result.turnId,title:result.name||threadTitle(prompt,'redo'),
          grid:true,origin:{x:drop.x,y:drop.y}});
        state.lanes.push(lane);
      }
      const sources=refs.filter(r=>findNode(r.id)).map(({id,index})=>({id,index}));
      (combined.turnSources||={})[result.turnId]=sources;
      if(expansion&&refs.some(r=>r.asset?.key===(expansion.proxy||expansion.source).key)){
        const repair=redo.repair&&refs.some(r=>r.asset?.key===redo.repair.guideKey)?redo.repair:undefined;
        (combined.expansions||={})[result.turnId]={...expansion,results:{},rejected:{},repair};
      }
      if(combined.startTurn===result.turnId)combined.sources=sources;
      combined.generation={turnId:result.turnId,status:'inProgress'};
      combined.lastRunAt=Date.now();
      state.draft=null;state.prompt='';state.parent=null;state.selected=[];
      update();await refreshLane(combined);update(true);
      notice('已提交生图重做');return;
    }
    if(drop.guide){
      const lane=state.lanes.find(l=>l.id===drop.guide.laneId&&l.threadId===drop.guide.threadId);
      if(!lane)throw Error('目标会话已移出画布');
      if(guideSendBlocked(drop.guide))return;
      if(!drop.guide.nextRound&&usesDesktopGuide(drop.guide)){
        if(!$('run').classList.contains('desktop-guide'))return;
        const message=submitToLane(lane,refs,prompt,drop,'guide-draft');
        try{
          if(window.ClipboardItem&&navigator.clipboard?.write){
            const blob=message.then(text=>new Blob([text],{type:'text/plain'}));
            await Promise.all([blob,navigator.clipboard.write([new ClipboardItem({'text/plain':blob})])]);
          }else{
            await navigator.clipboard.writeText(await message);
          }
        }catch(e){
          if(e.name!=='NotAllowedError')throw e;
          state.draft.deliveryIssue='浏览器未允许复制。请允许此页面使用剪贴板后重试，草稿已保留。';save();return;
        }
        notice('补充内容已复制，请在 Codex 原会话中粘贴并发送');
        location.href='codex://threads/'+encodeURIComponent(lane.threadId);
        return;
      }
      await submitToLane(lane,refs,prompt,drop,drop.guide.nextRound?'text':'steer');return;
    }
    if(drop.textSource){
      const source=findNode(drop.textSource);
      if(!source)throw Error('来源卡片已移出画布');
      const attachedText=refs.some(r=>r.id===drop.textSource&&r.text);
      const quote=source.node.assets.length||source.node.file||attachedText?'':(source.node.reply||source.node.prompt||'').slice(0,2000);
      await submitToLane(originLane(chatOrigin(drop.textSource))||source.lane,refs,prompt,drop,'text',quote);
      return;
    }
    if(drop.continueLane){
      const target=originLane(refs.map(r=>chatOrigin(r.id)).find(o=>o?.laneId===drop.continueLane));
      if(!target||!refs.length)throw Error('请重新选择目标对话和参考素材');
      await submitToLane(target,refs,prompt,drop,textRequest?'text':'generate');return;
    }
    if(engine==='real'){
      if(!parent&&refs.some(r=>r.asset?.key.startsWith('layout/')))throw Error('演示拼版为浏览器样张。请选用原始素材或已导入的真实图片。');
      const branch=chatOrigin(state.parent);
      if(parent&&!branch?.turnId)throw Error('请选择真实 Codex 对话的已完成轮次。');
      const endpoint=textRequest||drop.localOnly&&!parent&&drop.skills?.length?'text':'generate';
      const result=await sendDraft(endpoint,{prompt,refs:refs.filter(r=>r.asset).map(r=>r.asset.key),...(drop.model?{model:drop.model}:{}),
        parent:branch?{threadId:branch.threadId,turnId:branch.turnId}:null});
      lane.threadId=result.id;lane.startTurn=result.turnId;lane.generation={turnId:result.turnId,status:'inProgress',textMode:endpoint==='text'};lane.title=result.name||threadTitle(prompt,branch?'branch':'new');
      lane.grid=true;lane.origin={x:drop.x-WIDTH/2,y:drop.y};
      lane.nodes=[{id:lane.id+'_'+result.turnId,turnId:result.turnId,title:'你 · 文字',prompt,assets:[],status:'inProgress'}];
    }else{
      const art=await mockAsset(refs.filter(r=>r.asset),parent,prompt);
      lane.nodes=[{id:uid(),createdAt:Date.now(),title:parent?'分支探索':art.key==='sample/poster'?'春游海报':'创作样张',prompt,
        reply:art.key.startsWith('layout/')?'本地演示拼版，使用本次选中的素材与文字。':'本地预置样图，用于体验创作流程。',assets:[art],status:'completed'}];
    }
    lane.lastRunAt=Date.now();state.lanes.push(lane);state.last=lane.nodes[0].id;
    state.positions[state.last]={x:drop.x-WIDTH/2,y:drop.y};state.draft=null;state.parent=null;state.selected=[];state.prompt='';
    if(engine!=='real'){
      groupTurnImages(lane,lane.nodes[0].id,lane.sources);
      notifyBotCompletion(lane,lane.nodes[0].id);
    }
    update();if(engine==='real')locate(lane.id+'~pending~'+lane.startTurn);
    else animateResult(lane.nodes[0].id);
    notice(engine==='real'?'已提交至 Codex，生成结果将自动同步':'已放入对话 '+lane.code+'，点击「查看轮次」可追溯来源');
  }catch(e){
    if(state.draft){
      if(drop.redo&&e.message.includes('历史已变化')){
        try{
          const range=await api('redo-preview',{id:drop.redo.threadId,turnId:drop.redo.turnId});
          Object.assign(state.draft.redo,{ids:range.ids,index:range.index});
        }catch{/* Keep the draft when the source turn itself was removed. */}
      }
      if(drop.redo&&e.message.startsWith('已回退到')){
        const removed=new Set(drop.redo.ids.slice(drop.redo.index));
        for(const group of state.lanes.filter(l=>l.threadId===drop.redo.threadId))removeRedoHistory(group,removed);
        renderBoard();
      }
      state.draft.deliveryIssue=(e.unconfirmed?'发送状态未确认。':'发送未成功。')+e.message;
      save();
    }
    notice(state.draft?.deliveryIssue||e.message);
  }finally{
    busy=false;renderPanel();
    if(state.draft)revealPopup(composer,state.draft);
  }
};
function axis(value,stiffness,damping){return {value,target:value,velocity:0,stiffness,damping};}
const settled=s=>Math.abs(s.target-s.value)<.002&&Math.abs(s.velocity)<.02;
function advance(s,dt){
  if(settled(s)){s.value=s.target;s.velocity=0;return;}
  for(let i=0;i<4;i++){
    s.velocity+=((s.target-s.value)*s.stiffness-s.velocity*s.damping)*dt/4;
    s.value+=s.velocity*dt/4;
  }
}
const cardMagnets=new Map();
let magnetCard=null,magnetFrame=0,magnetTime=0;
function paintCardMagnet(id,[x,y]){
  const body=nodeElement(id)?.querySelector('.card-surface > .pic');
  if(!body)return false;
  body.style.translate=x.value||y.value?(x.value*1.5)+'px '+(y.value*1.5)+'px':'';
  imageLens.refresh();
  return true;
}
function animateCardMagnets(now){
  const dt=magnetTime?Math.min((now-magnetTime)/1000,.032):1/60;
  magnetTime=now;magnetFrame=0;
  let moving=false;
  for(const [id,springs] of cardMagnets){
    for(const spring of springs)advance(spring,dt);
    const atRest=springs.every(settled);
    if(atRest)for(const spring of springs){spring.value=spring.target;spring.velocity=0;}
    if(!paintCardMagnet(id,springs)||atRest&&id!==magnetCard)cardMagnets.delete(id);
    else moving||=!atRest;
  }
  if(moving)magnetFrame=requestAnimationFrame(animateCardMagnets);
  else magnetTime=0;
}
function releaseCardMagnet(){
  const springs=cardMagnets.get(magnetCard);
  magnetCard=null;
  if(!springs)return;
  for(const spring of springs)spring.target=0;
  if(!magnetFrame)magnetFrame=requestAnimationFrame(animateCardMagnets);
}
function resetCardMagnets(){
  cancelAnimationFrame(magnetFrame);
  magnetFrame=magnetTime=0;magnetCard=null;
  for(const [id,springs] of cardMagnets){
    for(const spring of springs)spring.value=0;
    paintCardMagnet(id,springs);
  }
  cardMagnets.clear();
}
const magnetReach=16;
const magneticCard='.card:not(.pending-card,.delivery-card,.dust-restoring)';
const cardCaption='.card-surface > .cap';
function nearbyMagneticCard(point){
  const {x,y}=worldAt(point.x,point.y),reach=magnetReach/camera.z;
  let nearest=null,best=reach;
  for(const card of elements.values()){
    const p=position(card.dataset.node);
    if(!p||x<p.x-reach||x>p.x+WIDTH+reach||y<p.y-reach||!card.matches(magneticCard))continue;
    const gap=Math.hypot(Math.max(p.x-x,x-p.x-WIDTH,0),Math.max(p.y-y,y-p.y-card.offsetHeight,0));
    if(gap<best){nearest=card;best=gap;}
  }
  return nearest;
}
function aimCardMagnet(event,point){
  if(event.pointerType!=='mouse'||event.buttons||hand||space||reducedWireMotion.matches)return;
  const target=event.target;
  if(target.closest(cardCaption)){releaseCardMagnet();return;}
  const background=target===viewport||!target.closest('button,a,.group-bar,.group-actions,.card')&&target.matches('.group-frame,.collection-frame');
  const card=target.closest(magneticCard)||(background?nearbyMagneticCard(point):null);
  const id=card?.dataset.node;
  if(id!==magnetCard)releaseCardMagnet();
  if(!card||card.classList.contains('strip-photo'))return;
  if(target.closest('.port,.file-download,.pin-media :is(video,a,button),.video-stage,.audio-controls,.doc-next,[data-reply-copy],.reply-svg-copy,.clarification-panel :is(button,textarea)')){
    // Keep any control beneath the pointer where it is until the pointer moves away.
    for(const spring of cardMagnets.get(id)||[]){spring.target=spring.value;spring.velocity=0;}
    return;
  }
  const rect=card.getBoundingClientRect();
  const dx=event.clientX-(rect.left+rect.width/2),dy=event.clientY-(rect.top+rect.height/2);
  const distance=Math.min(1,Math.hypot(2*dx/rect.width,2*dy/rect.height));
  const gap=Math.hypot(Math.max(rect.left-event.clientX,event.clientX-rect.right,0),Math.max(rect.top-event.clientY,event.clientY-rect.bottom,0));
  const falloff=Math.max(0,1-gap/magnetReach);
  const limit=clamp(Math.min(rect.width,rect.height)*.14,8,21);
  const pull=distance?limit*distance*(1-.25*distance)*falloff/(Math.hypot(dx,dy)*camera.z):0;
  magnetCard=id;
  const springs=cardMagnets.get(id)||[axis(0,200,18),axis(0,200,18)];
  cardMagnets.set(id,springs);
  springs[0].target=dx*pull;springs[1].target=dy*pull;
  if(!magnetFrame)magnetFrame=requestAnimationFrame(animateCardMagnets);
}
reducedWireMotion.addEventListener('change',resetCardMagnets);
function attachMenuMotion({menu,trigger,rowSelector,anchor=trigger,chevron,surface=menu,modal=false,radius='16px',opensUp,onFinish,scrollPane,stretchSurface=false,
  rowViewport,rowTiming=menuRowMotion,speed=1,hideAtOrigin,clipContents,animateModalClose=false}){
  const width=axis(0,320,26),height=axis(0,...menuHeightSpring),arrow=axis(0,380,24);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const springs=chevron?[width,height,arrow]:[width,height];
  let open=false,frame=0,last=0,rows=[],previousHeight=0;
  let knownRows=new WeakSet();
  const clampUnit=value=>Math.max(0,Math.min(1,value));
  function finish(){
    cancelAnimationFrame(frame);frame=0;last=0;
    previousHeight=stretchSurface&&open?menu.getBoundingClientRect().height:0;
    for(const s of [...springs,...rows]){
      s.value=s.target;s.velocity=0;
    }
    surface.style.clipPath='';
    if(clipContents)menu.style.clipPath='';
    if(stretchSurface){surface.style.transform='';surface.style.transformOrigin='';}
    if(chevron)chevron.style.transform='';
    for(const {el,slide} of rows){
      el.style.opacity='';
      if(slide)slide.style.transform='';
    }
    rows=[];
    if(!modal)menu.hidden=!open;
    onFinish?.(open);
  }
  function paint(){
    const bounds=(stretchSurface?menu:surface).getBoundingClientRect();
    const origin=(typeof anchor==='function'?anchor():anchor).getBoundingClientRect();
    const startWidth=Math.min(origin.width,bounds.width);
    const startLeft=Math.max(0,Math.min(bounds.width-startWidth,origin.left-bounds.left));
    const left=startLeft*(1-width.value),right=(bounds.width-startWidth-startLeft)*(1-width.value);
    if(previousHeight&&bounds.height&&bounds.height!==previousHeight){
      // Preserve the visible height when async content changes the layout mid-spring.
      height.value*=previousHeight/bounds.height;
      height.velocity*=previousHeight/bounds.height;
    }
    previousHeight=bounds.height;
    const insetY=bounds.height*(1-height.value)/(modal?2:1);
    const up=opensUp?.();
    const top=modal||up?insetY:-1,bottom=up?-1:insetY;
    // A separate surface keeps project controls outside the changing clip layer.
    const visibility=surface===menu?null:rows.map(({el})=>{
      const rect=el.getBoundingClientRect();
      const scroller=(scrollPane?.contains(el)?scrollPane:el.closest('#projectList'))?.getBoundingClientRect();
      const heightClearance=up?Math.max(rect.top,scroller?.top??-Infinity)-bounds.top-top:
        bounds.bottom-bottom-Math.min(rect.bottom,scroller?.bottom??Infinity);
      const clearance=Math.min(bounds.right-right-rect.right,
        heightClearance);
      const progress=clampUnit(clearance/6);
      return progress*progress*(3-2*progress);
    });
    // A negative inset lets the panel expand past its resting size during the bounce.
    // At the model trigger, the extra pixel of shadow would cross the effort label on rebound.
    const collapsed=bounds.height*height.value<1&&hideAtOrigin?.();
    surface.style.clipPath=collapsed?'circle(0px)':'inset('+top+'px '+right+'px '+bottom+'px '+(left-1)+'px round '+radius+')';
    // A detail panel is a sibling of the option list, outside the row timeline.
    // Clip the whole menu to the same reveal, including during reversals.
    if(clipContents)menu.style.clipPath=clipContents()?surface.style.clipPath:'';
    if(stretchSurface){
      // Let the shell visibly overshoot without moving the rows or changing the scroller's size.
      surface.style.transformOrigin=(startLeft+startWidth/2)+'px '+(up?'bottom':'top');
      surface.style.transform='scale('+(1+Math.max(0,width.value-1))+','+(1+1.2*Math.max(0,height.value-1))+')';
    }
    if(chevron)chevron.style.transform='rotate('+180*(1-arrow.value)+'deg)';
    for(const [i,row] of rows.entries()){
      row.el.style.opacity=clampUnit(stretchSurface?row.value/.92:row.value)*(visibility?.[i]??1);
      row.slide.style.transform='translateY('+(up?-1:1)*menuRowMotion.distance*(1-row.value)+'px)';
    }
  }
  function tick(now){
    const dt=(last?Math.min((now-last)/1000,1/30):1/60)*speed;last=now;
    for(const s of springs)advance(s,dt);
    // Release the modal when the clip closes, before the spring rebounds.
    if(animateModalClose&&!open&&height.value<=0){finish();return;}
    for(const row of rows){
      row.delay=Math.max(0,row.delay-dt);
      if(!row.delay)advance(row,dt);
    }
    if([...springs,...rows].every(s=>settled(s)&&!s.delay)){finish();return;}
    paint();frame=requestAnimationFrame(tick);
  }
  function run(){
    if(reduced.matches){finish();return;}
    paint();if(!frame)frame=requestAnimationFrame(tick);
  }
  function animateRows(entering,selector=rowSelector,onlyNew=false){
    const previous=new Map(rows.map(row=>[row.el,row]));
    let items=[...menu.querySelectorAll(selector)];
    if(rowViewport&&items.length){
      // Measure once, ignoring any translateY left by a reversing spring.
      const top=items[0].offsetTop+rowViewport.scrollTop,bottom=top+rowViewport.clientHeight;
      items=items.filter(el=>el.offsetTop<bottom&&el.offsetTop+el.offsetHeight>top);
    }
    const {stiffness,damping}=menuRowMotion,{delay,stagger}=rowTiming;
    const firstDelay=stretchSurface&&opensUp?.()?160:delay;
    let added=false;
    rows=items.flatMap((el,i)=>{
      const running=previous.get(el);
      if(onlyNew&&knownRows.has(el))return running?[running]:[];
      knownRows.add(el);
      added=true;
      return [Object.assign(running||axis(entering?0:1,stiffness,damping),{
        el,slide:el.querySelector('[data-menu-slide]')||el,
        target:Number(entering),delay:entering ? (firstDelay+Math.min(i,6)*stagger)/1000 : Math.min(items.length-1-i,6)*.03
      })];
    });
    for(const [el,row] of previous)if(el.isConnected&&!items.includes(el)){
      if(rowViewport){el.style.opacity='';row.slide.style.transform='';}
      else rows.push(row);
    }
    return added;
  }
  reduced.addEventListener('change',()=>{if(frame&&reduced.matches)finish();});
  menu.addEventListener('focusin',event=>{
    if(frame&&event.target.matches(':focus-visible'))finish();
  });
  return {
    get isOpen(){return open;},
    set(value){
      if(open===value)return;
      if(!frame)previousHeight=0;
      open=value;
      if(!modal){
        menu.hidden=false;menu.inert=!open;
        trigger?.setAttribute('aria-expanded',String(open));
      }
      for(const s of springs)s.target=Number(open);
      if(modal&&!open&&!animateModalClose){finish();return;}
      if(open)knownRows=new WeakSet();
      animateRows(open);run();
    },
    refreshRows(selector){
      if(open&&(animateRows(true,selector,true)||!stretchSurface))run();
    },
    finish
  };
}
const projectMotion=attachMenuMotion({
  menu:$('projectMenu'),trigger:$('projects'),anchor:$('projects').parentElement,
  rowSelector:'.menu-caption,.project-entry-row,#createProject',chevron:$('projects').querySelector('img'),
  surface:$('projectMenu').querySelector('.project-menu-surface')
});
function toolbarMenuMotion(trigger,options={}){
  const menu=$(trigger.getAttribute('aria-controls'));
  return attachMenuMotion({
    menu,trigger,surface:menu.querySelector('.menu-backplate'),stretchSurface:true,
    rowSelector:'.asset-menu-caption,button',...options
  });
}
const insertMotion=toolbarMenuMotion($('blank'),{opensUp:()=>true});
const assetMenuMotions=new Map([
  [$('assetCategoryButton'),toolbarMenuMotion($('assetCategoryButton'),{radius:'13px',chevron:$('assetCategoryButton').querySelector('img')})],
  [$('assetLayoutButton'),toolbarMenuMotion($('assetLayoutButton'),{radius:'13px'})]
]);
const conversationToggle=$('conversationToggle'),conversationArea=$('stats');
const conversationMotion=attachMenuMotion({
  menu:$('conversationList'),trigger:conversationToggle,rowSelector:'.conversation-entry,.menu-caption',
  rowViewport:$('conversationRows'),rowTiming:{delay:0,stagger:7},speed:1.7
});
function conversationBounds(item){
  if(item.bounds)return item.bounds;
  const {lane,rows}=item,frame=frames.get(lane.id);
  if(!frame)return;
  const box=frame.hidden?groupBounds(lane,rows):
    {x:frame.offsetLeft,y:frame.offsetTop,w:frame.offsetWidth,h:frame.offsetHeight};
  // Walk backwards by physical row. A reply alone on the last row can have
  // its question on the far side of the preceding one.
  const width=Math.max(laneWidth(laneColumns(lane)),lane.frameWidth||0);
  const pinned=lane.grid&&lane.pinned?.length?new Set(lane.pinned):null;
  const lines=[];
  let line,recent,complete=true;
  for(let i=rows.length-1;i>=0;i--){
    const node=rows[i],p=position(node.id);
    if(!p||!nodeElement(node.id))continue;
    // Ignore detached cards without losing the neighbouring rows. Clicking
    // the entry still follows the very last card, wherever it was moved.
    if(!frame.hidden&&(pinned?.has(node.id)||collectionForNode.has(node.id))){
      complete=false;continue;
    }
    const start=!line||Math.abs(line.y-p.y)>1;
    if(start&&lines.length===4){complete=false;break;}
    const card={...p,w:WIDTH,h:cardHeight(node.id)};
    const next=recent?enclosingBox([recent,card]):card;
    if(recent&&(next.w>width||next.h>recent.h+card.h+MAX_PHOTO_HEIGHT)){complete=false;break;}
    if(start){
      line={y:p.y,images:[]};
      lines.push(line);
    }
    if(node.assets.length)line.images.push(node);
    recent=line.bounds=next;
  }
  return item.bounds={box,lines,complete,width};
}
function conversationDestination(item,overview){
  const bounds=conversationBounds(item);
  if(!bounds)return;
  const {box,lines,complete,width}=bounds;
  const view=viewport.getBoundingClientRect(),menu=$('conversationList').getBoundingClientRect();
  const covered=coveredCanvasWidth(view);
  const cx=(covered+view.width)/2;
  const margin=Math.max(64,view.height*.067);
  const left=Math.max(covered+20,menu.right-view.left+16);
  const top=menu.bottom-view.top+16;
  const partial=!overview&&!complete&&lines.length>0;
  const tail=lines.at(-1)?.bounds;
  // Keep empty columns in the frame unless a detached card stretched it.
  const group=partial&&box.w>width+1?{x:tail.x-groupPad.x,w:tail.w+2*groupPad.x}:box;
  // Keep the preview's usual scale when the menu moves. Its actual edge
  // constrains placement, not the preferred zoom.
  const preferred=left>=cx?2:Math.max(.72,(view.width-covered-2*(menu.width+40))/group.w);
  function fit(xMin,yMin){
    const w=view.width-20-xMin,h=view.height-margin-yMin;
    const limit=Math.min(w/group.w,partial?1:2,preferred);
    const fitRows=n=>Math.min(limit,h/(lines[n-1].bounds.h+groupPad.bottom));
    let count=lines.length;
    if(partial&&count===4&&fitRows(3)>fitRows(4)*1.15)count=3;
    const z=partial?fitRows(count):Math.min(limit,h/box.h);
    return {xMin,yMin,h,z,count};
  }
  const side=fit(left,margin);
  const below=fit(Math.max(covered+16,78),top);
  // Keep the full-height composition when the extra space below the menu
  // does not significantly improve readability.
  const {xMin,yMin,h,z,count}=below.z>side.z*1.15?below:side;
  if(z<=0)return;
  const recent=partial?lines[count-1].bounds:null;
  const centerY=recent?recent.y+(recent.h+groupPad.bottom)/2:box.y+box.h/2;
  const x=Math.max(xMin,cx-group.w*z/2)-group.x*z;
  const y=yMin+h/2-centerY*z;
  const cards=overview?[]:lines.slice(0,count).flatMap(line=>line.images);
  const visible={left:-x/z,top:-y/z,right:(view.width-x)/z,bottom:(view.height-y)/z};
  return {box,cards,visible,z,x:viewport.scrollLeft+x,y:viewport.scrollTop+y};
}
// Keep the glow in screen space. Painting a shadow on a very long group
// invalidates the canvas tiles each time the hovered conversation changes.
const conversationOutline=document.createElement('div');
conversationOutline.className='conversation-outline';
conversationOutline.setAttribute('aria-hidden','true');
const conversationRing=document.createElement('div');
conversationRing.style.visibility='hidden';
conversationOutline.append(conversationRing);
world.after(conversationOutline);
function paintConversationOutline({view:{x,y,z},to:{box}}){
  Object.assign(conversationRing.style,{
    transform:'translate('+(x+box.x*z)+'px,'+(y+box.y*z)+'px)',
    width:box.w*z+'px',height:box.h*z+'px',borderRadius:20*z+'px'
  });
}
// The observer has a 240px prefetch margin for panning. During a temporary
// preview, avoid decoding neighbours outside the viewport on every switch.
function loadNearbyBoardImage(image){
  if(conversationPreview&&!conversationPreview.overview&&image.dataset.boardSrc){
    const id=image.closest('.card')?.dataset.node,p=position(id);
    const {left,top,right,bottom}=conversationPreview.to.visible;
    if(p&&(p.x+WIDTH<left||p.x>right||p.y>bottom||p.y+cardHeight(id)<top))return;
  }
  loadBoardImage(image);
}
let conversationImageTimer=0;
function settleConversationView(){
  // Let IntersectionObserver replace the in-flight set before upgrading any
  // previews. A click can take us from hundreds of thumbnails to a few cards.
  clearTimeout(conversationImageTimer);
  conversationImageTimer=setTimeout(()=>{
    conversationImageTimer=0;
    if(!conversationPreview?.frame)for(const image of nearbyImages)loadNearbyBoardImage(image);
  },50);
  settlePan();
}
function clearConversationPreview(){
  clearTimeout(conversationHoverTimer);
  if(!conversationPreview)return;
  cancelAnimationFrame(conversationPreview.frame);
  frames.get(conversationPreview.laneId)?.classList.remove('conversation-preview');
  conversationRing.style.visibility='hidden';
  conversationOutline.style.backgroundColor=conversationRing.style.opacity='';
  conversationPreview=null;
  settleConversationView();
  syncCamera();
}
function previewConversation(laneId,overview=false){
  const item=conversationIndex.get(laneId);
  const to=item&&conversationDestination(item,overview);
  if(!to)return clearConversationPreview();
  const previous=conversationPreview;
  const frame=frames.get(laneId);
  frame.classList.add('conversation-preview');
  if(previous?.laneId===laneId&&previous.overview===overview&&previous.to.x===to.x&&
    previous.to.y===to.y&&previous.to.z===to.z&&['x','y','w','h'].every(k=>previous.to.box[k]===to.box[k]))return;
  const from=previous?.view||camera;
  if(previous){
    cancelAnimationFrame(previous.frame);
    if(previous.laneId!==laneId)frames.get(previous.laneId)?.classList.remove('conversation-preview');
  }
  // Fetch only the cards of interest, before the camera reaches them.
  for(const {id} of to.cards){
    const image=nodeElement(id)?.querySelector('img[data-board-src]');
    if(image)loadBoardImage(image,false,to.z);
  }
  const preview=conversationPreview={laneId,overview,to,view:{...from},frame:0};
  conversationRing.style.visibility='visible';
  const ratio=from.z/to.z,cx=viewport.clientWidth/2,cy=viewport.clientHeight/2;
  const distance=Math.hypot(from.x+(cx-to.x)*ratio-cx,from.y+(cy-to.y)*ratio-cy);
  const far=ratio>2.2||ratio<1/2.2||distance>Math.max(cx,cy)*1.7;
  const start=performance.now(),duration=far?150:170;
  function move(now){
    const t=reducedWireMotion.matches?1:clamp((now-start)/duration,0,1);
    // Never fly through unrelated, image-heavy lanes on a distant jump.
    const progress=far?Number(t>=.3):t*t*(3-2*t);
    const shade=far&&t<1 ? .84*Math.sin(Math.PI/2*Math.min(t/.3,(1-t)/.7)) : 0;
    conversationOutline.style.backgroundColor=shade?'rgba(13,13,13,'+shade+')':'';
    conversationRing.style.opacity=shade?String(1-shade):'';
    if(t<1){
      preview.view.x=from.x+(to.x-from.x)*progress;
      preview.view.y=from.y+(to.y-from.y)*progress;
      preview.view.z=from.z+(to.z-from.z)*progress;
      preview.frame=requestAnimationFrame(move);
    }else{
      preview.view=to;
      preview.frame=0;
      settleConversationView();
    }
    paintCamera(preview.view);
    paintConversationOutline(preview);
    if(state.draft||pendingMenu||textDraft)positionPopups();
  }
  imageLens.reset();
  move(start);
}
const conversationRows=$('conversationRows');
function queueConversationPreview(){
  clearTimeout(conversationHoverTimer);
  if(!conversationMotion.isOpen)return;
  conversationHoverTimer=setTimeout(()=>{
    const row=conversationRows.querySelector('[data-conversation]:hover');
    if(row&&conversationMotion.isOpen)previewConversation(row.dataset.conversation,Boolean(row.querySelector('[data-conversation-overview]:hover')));
  },70);
}
conversationRows.addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse'||e.buttons)return;
  const row=e.target.closest('[data-conversation]');
  if(!row)return;
  const detail='[data-conversation-overview]';
  if(!row.contains(e.relatedTarget)||e.target.closest(detail)!==e.relatedTarget?.closest?.(detail))queueConversationPreview();
});
conversationRows.addEventListener('pointerleave',()=>clearTimeout(conversationHoverTimer));
conversationRows.addEventListener('scroll',queueConversationPreview);
const addDialogMotion=attachMenuMotion({
  menu:$('modal'),trigger:$('add'),rowSelector:'.thread-entry,.thread-sources,.thread-search-row,.share-import:not([hidden])',modal:true
});
$('modal').addEventListener('close',()=>{if(!$('modal').open)addDialogMotion.set(false);});
let conversationMenuTimer=0,openedByHover=false;
function cancelConversationMenuTimer(){
  clearTimeout(conversationMenuTimer);
  conversationMenuTimer=0;
}
function closeCanvasMenus(){
  cancelConversationMenuTimer();
  openedByHover=false;
  closeProjectOptions();
  projectMotion.set(false);
  if(insertMotion.isOpen)setInsertMenu(false);
  clearConversationPreview();
  conversationMotion.set(false);
}
function openConversationMenu(hover){
  closeCanvasMenus();
  openedByHover=hover;
  conversationMotion.set(true);
}
// Treat the trigger and the floating list as one hover area. Click, keyboard
// and touch opens keep their existing explicit dismissal behavior.
conversationArea.addEventListener('pointerenter',cancelConversationMenuTimer);
conversationToggle.addEventListener('pointerenter',e=>{
  if(e.pointerType!=='mouse'||e.buttons||gesture||conversationMotion.isOpen)return;
  conversationMenuTimer=setTimeout(()=>{
    if(conversationToggle.matches(':hover')&&!gesture)openConversationMenu(true);
  },60);
});
conversationToggle.addEventListener('pointerdown',cancelConversationMenuTimer);
conversationArea.addEventListener('pointerleave',e=>{
  if(e.pointerType!=='mouse')return;
  cancelConversationMenuTimer();
  if(openedByHover)conversationMenuTimer=setTimeout(closeCanvasMenus,240);
});
conversationArea.addEventListener('focusin',e=>{
  if(e.target.matches('.conversation-entry:focus-visible')){
    cancelConversationMenuTimer();
    openedByHover=false;
  }
});
conversationToggle.onclick=()=>{
  if(conversationMotion.isOpen)closeCanvasMenus();
  else openConversationMenu(false);
};
$('conversationList').onclick=e=>{
  const id=e.target.closest('[data-conversation]')?.dataset.conversation;
  const lane=conversationIndex.get(id)?.lane;
  if(!lane)return;
  if(e.target.closest('[data-conversation-overview]')||e.shiftKey){
    clearTimeout(conversationHoverTimer);
    previewConversation(id,true);return;
  }
  const last=visibleNodes(lane).at(-1)?.id;
  const center=visibleCanvasCenter(),to=cameraForNode(last,Math.max(.8,camera.z),center);
  if(!to)return;
  Object.assign(camera,to);
  const hadPreview=Boolean(conversationPreview);
  closeCanvasMenus();
  viewport.focus({preventScroll:true});
  if(!hadPreview)syncCamera();
  save();
  if(!reducedWireMotion.matches){
    const start='translate('+center.x*.035+'px,'+center.y*.035+'px) scale(.965) '+world.style.transform;
    conversationArrival=world.animate([{opacity:.2,transform:start},{opacity:1,transform:world.style.transform}],
      {duration:170,easing:'cubic-bezier(.2,.7,.3,1)'});
  }
  flashConversationNode(nodeElement(last));
};
async function navigateProject(id,{savedCopy=false}={}){
  await api('project-activate',{id});
  if(savedCopy)saveError='';
  openProject(id);
}
function openProject(id){
  const url=new URL(location.href);url.searchParams.set('project',id);url.searchParams.delete('source');location.assign(url);
}
let switching=false;
async function switchProject(id){
  if(switching||id===projectId)return;
  switching=true;
  try{
    if(!await save())throw Error(saveError||'当前画布保存失败，请先另存为工程。');
    await navigateProject(id);
  }catch(error){switching=false;notice(error.message);}
}
function createProjectDialog(){
  closeCanvasMenus();
  projectMotion.finish();
  showDialog('新建画布项目',`<form id="projectForm">
    <div class="project-name-field">
      <label for="newProjectName">项目名称</label>
      <input id="newProjectName" maxlength="80" required autocomplete="off" placeholder="未命名项目">
    </div>
    <div class="project-actions">
      <button type="submit" value="empty" class="project-primary">新建空白工程</button>
      <button type="submit" value="copy" class="dialog-secondary">将当前画布另存为工程</button>
    </div>
    <p id="projectMessage" role="status"></p>
  </form>`,'canvas-dialog project-dialog');
  $('newProjectName').focus();
  $('projectForm').onsubmit=async event=>{
    event.preventDefault();if(switching)return;
    const name=$('newProjectName').value.trim(),message=$('projectMessage');
    if(!name){message.textContent='请输入项目名称';return;}
    const copy=event.submitter?.value==='copy';switching=true;message.textContent='正在保存…';
    try{
      const saved=await save();if(!saved&&!copy)throw Error(saveError||'当前画布未能保存。');
      const board=copy?structuredClone(boardSnapshot()):{lanes:[],selected:[],positions:{},parent:null,last:null,engine:'real',prompt:'',camera:{x:60,y:75,z:1}};
      const meta=await writeProject({id:uid(),name,revision:0},JSON.stringify(board));
      await navigateProject(meta.id,{savedCopy:copy});
    }catch(error){switching=false;message.textContent=error.message||'项目保存失败';}
  };
}
let menuVersion=0;
let projectOption=null;
function positionRowOptions(menu,trigger){
  const rect=trigger.getBoundingClientRect();
  menu.style.left=clamp(rect.right-menu.offsetWidth,8,innerWidth-menu.offsetWidth-8)+'px';
  menu.style.top=(rect.bottom+4+menu.offsetHeight<=innerHeight-8?rect.bottom+4:Math.max(8,rect.top-menu.offsetHeight-4))+'px';
}
function closeProjectOptions(restoreFocus=false){
  const trigger=projectOption?.trigger;
  $('projectOptions').hidden=true;projectOption=null;
  trigger?.setAttribute('aria-expanded','false');
  if(restoreFocus)trigger?.focus({preventScroll:true});
}
function showProjectOptions(entry,trigger){
  finishAssetSlide();
  const toggle=projectOption?.trigger===trigger;
  closeProjectOptions();
  if(toggle)return;
  projectMotion.finish(); // Release clipping before positioning the fixed submenu.
  const menu=$('projectOptions');
  projectOption={entry,trigger};trigger.setAttribute('aria-expanded','true');menu.hidden=false;
  positionRowOptions(menu,trigger);
  $('copyProject').focus({preventScroll:true});
}
$('projectList').addEventListener('scroll',()=>closeProjectOptions());
window.addEventListener('resize',()=>closeProjectOptions());
$('copyProject').onclick=async()=>{
  const id=projectOption?.entry.id;
  if(!id||switching)return;
  switching=true;closeCanvasMenus();projectMotion.finish();
  try{
    if(id===projectId&&!await save())throw Error(saveError||'当前画布保存失败。');
    const {meta}=await api('project-copy',{id});
    notice('已复制为「'+meta.name+'」');
  }catch(error){notice(error.message);}
  finally{switching=false;$('projects').focus({preventScroll:true});}
};
$('deleteProject').onclick=()=>{
  const entry=projectOption?.entry;
  if(!entry||switching)return;
  closeCanvasMenus();
  projectMotion.finish();
  showDialog('删除项目',`<form id="deleteProjectForm">
    <p class="project-confirm-text">将「${escape(entry.name)}」移入本机回收站？项目中的原始对话和文件会保留。</p>
    <div class="project-actions">
      <button type="button" class="dialog-secondary" id="cancelProjectDelete" autofocus>取消</button>
      <button type="submit" class="project-primary project-delete">删除项目</button>
    </div><p id="projectMessage" role="status"></p>
  </form>`,'canvas-dialog project-dialog');
  $('cancelProjectDelete').onclick=()=>$('modal').close();
  $('deleteProjectForm').onsubmit=async event=>{
    event.preventDefault();if(switching)return;
    if(entry.id===projectId&&(busy||assetLoads||state.lanes.some(l=>activeShareImports.has(l)))){
      $('projectMessage').textContent='请等当前操作完成后再删除。';return;
    }
    switching=true;event.submitter.disabled=true;
    try{
      if(entry.id===projectId){
        flushScheduledSave();
        if(saving)await saving;
      }
      const {active}=await api('project-delete',{id:entry.id});
      try{
        for(const kind of ['opened','push'])localStorage.removeItem('codex-canvas.coach.'+kind+'.'+preferencePrefix+entry.id);
      }catch{}
      if(entry.id===projectId){saveError='';openProject(active);return;}
      $('modal').close();notice('项目已移入回收站');
    }catch(error){if($('projectMessage'))$('projectMessage').textContent=error.message;}
    finally{switching=false;event.submitter.disabled=false;}
  };
};
async function openProjects(){
  if(projectMotion.isOpen){closeCanvasMenus();return;}
  if(busy||assetLoads){notice('正在提交或读取素材，完成后即可切换工程。');return;}
  closeCanvasMenus();const version=++menuVersion;
  renderProjectEntries(projectEntries.length?projectEntries:[projectMeta]);
  projectMotion.set(true);
  try{
    const {entries}=await api('project-list',{});if(version!==menuVersion||!projectMotion.isOpen)return;
    projectEntries=entries;
    if(renderProjectEntries(entries))projectMotion.refreshRows();
  }catch(error){if(version===menuVersion&&projectMotion.isOpen)notice('读取项目列表失败：'+error.message);}
}
let renderedProjectEntries='';
function setProjectCover(cover,name,url){
  cover.dataset.url=url;
  cover.textContent=name.slice(0,1);
  if(!url)return;
  const image=new Image();image.alt='';
  image.onload=()=>{if(cover.dataset.url===url)cover.replaceChildren(image);};
  image.src=url;
}
function renderProjectEntries(entries){
    const coverURL=entry=>entry.id===projectId?projectCover(state):entry.cover;
    const signature=JSON.stringify(entries.map(entry=>[entry.id,entry.name,coverURL(entry)]));
    if(signature===renderedProjectEntries)return false;
    renderedProjectEntries=signature;
    const list=$('projectList'),rows=[];
    const existing=new Map([...list.children].map(row=>[row.dataset.projectId,row]));
    for(const entry of entries){
      const url=coverURL(entry)||'';
      const old=existing.get(entry.id);
      if(old?.dataset.title===entry.name){
        const cover=old.querySelector('.project-cover');
        if(cover.dataset.url!==url)setProjectCover(cover,entry.name,url);
        rows.push(old);continue;
      }
      const current=entry.id===projectId;
      const row=document.createElement('div');row.className='project-entry-row';
      Object.assign(row.dataset,{projectId:entry.id,title:entry.name});
      const button=document.createElement('button');button.className='library-entry';button.type='button';button.dataset.menuSlide='';
      if(current)button.setAttribute('aria-current','true');
      const cover=document.createElement('span');cover.className='project-cover';
      setProjectCover(cover,entry.name,url);
      const name=document.createElement('span');name.className='entry-name';name.textContent=entry.name;
      button.append(cover,name);
      button.onclick=()=>{closeCanvasMenus();if(!current)void switchProject(entry.id);};
      const controls=document.createElement('span');controls.className='project-entry-controls';
      if(current)controls.innerHTML='<svg class="project-entry-check" aria-hidden="true" viewBox="0 0 18.85 18.85"><path d="M.85 5.85l5 5 10-10" fill="none" stroke="#f5f5f5" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      const more=document.createElement('button');more.className='project-entry-more';more.type='button';more.textContent='⋯';
      more.setAttribute('aria-label',entry.name+'的更多操作');
      more.setAttribute('aria-controls','projectOptions');more.setAttribute('aria-expanded','false');
      more.onclick=()=>showProjectOptions(entry,more);
      controls.append(more);row.append(button,controls);rows.push(row);
    }
    for(const row of existing.values())if(!rows.includes(row))row.remove();
    rows.forEach((row,index)=>{
      if(list.children[index]!==row)list.insertBefore(row,list.children[index]||null);
    });
    return true;
}
$('createProject').onclick=createProjectDialog;
function setInsertMenu(open){
  insertMotion.set(open);
  updateToolSelection();
}
$('blank').onclick=()=>{const show=!insertMotion.isOpen;closeCanvasMenus();setInsertMenu(show);};
document.addEventListener('pointerdown',e=>{
  if(!nameEdit.hidden&&e.target!==nameEdit)nameEdit.blur();
  if(!e.target.closest('#projectOptions,.project-entry-more'))closeProjectOptions();
  if(conversationPreview&&viewport.contains(e.target)){
    // The card under the pointer will move away when the menu closes.
    // Consume the dismissing click instead of selecting or dragging it.
    e.preventDefault();e.stopPropagation();
    viewport.setPointerCapture(e.pointerId);
  }
  if(!e.target.closest('#projects,#projectMenu,#blank,#insertMenu,#conversationToggle,#conversationList'))closeCanvasMenus();
},true);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&projectOption){closeProjectOptions(true);e.stopImmediatePropagation();return;}
  if(e.key==='Escape'&&(projectMotion.isOpen||insertMotion.isOpen||conversationMotion.isOpen||conversationMenuTimer)){
    const opener=conversationMotion.isOpen||conversationMenuTimer?conversationToggle:projectMotion.isOpen?$('projects'):$('blank');
    closeCanvasMenus();opener.focus();e.stopImmediatePropagation();
  }
},true);
const projectButton=$('projects'),nameEdit=$('projectNameEdit');
const versionHint=$('canvasVersion');
let versionClick=0,versionFade;
$('projectLogo').onclick=async()=>{
  const click=++versionClick;
  versionFade?.cancel();
  let label='版本信息暂不可用';
  try{
    const response=await fetch('/api/version');
    if(response.ok){
      const {version,dirty}=await response.json();
      if(version)label='版本 '+version+(dirty?' · 本地修改':'');
    }
  }catch{}
  if(click!==versionClick)return;
  versionHint.textContent=label;
  versionHint.hidden=false;
  const fade=versionFade=versionHint.animate([{opacity:1},{opacity:0}],{
    delay:1000,duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:200,easing:'ease-out',fill:'forwards'
  });
  fade.onfinish=()=>{
    if(versionFade!==fade)return;
    versionHint.hidden=true;
    versionFade=null;
    fade.cancel();
  };
};
function displayProjectName(name){
  $('projectTitle').textContent=name;
  document.title=name+' · Snapin Canvas';
}
displayProjectName(projectMeta.name);
function editProjectName(){
  closeCanvasMenus();
  nameEdit.value=$('projectTitle').textContent;
  nameEdit.hidden=false;
  nameEdit.focus({preventScroll:true});nameEdit.select();
}
async function finishProjectName(commit,restoreFocus){
  if(nameEdit.hidden)return;
  const name=nameEdit.value.trim(),old=$('projectTitle').textContent;
  nameEdit.hidden=true;
  if(restoreFocus)$('projectTitle').focus({preventScroll:true});
  if(!commit||!name||name===old)return;
  try{
    const {meta}=await api('project-rename',{id:projectId,name});
    projectMeta.name=meta.name;
    displayProjectName(name);
  }catch(error){notice('项目改名失败：'+error.message);}
}
nameEdit.onblur=()=>finishProjectName(true,false);
nameEdit.onkeydown=e=>{
  if(e.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'||e.key==='Escape'){
    e.preventDefault();e.stopPropagation();void finishProjectName(e.key==='Enter',true);
  }
};
$('projectTitle').onclick=editProjectName;
$('projectTitle').onkeydown=e=>{
  if(e.key==='F2'){e.preventDefault();editProjectName();}
};
projectButton.onclick=openProjects;
// A one-use, tab-local handoff. No dialogue excerpts or report data go into the URL.
async function visitCoachProject(id,target){
  if(switching||busy||assetLoads)throw Error('请等当前画板操作完成后再查看。');
  switching=true;
  try{
    if(!await save())throw Error(saveError||'请先保存当前画布。');
    const {entries}=await api('project-list',{});
    if(!entries.some(p=>p.id===id))throw Error('来源项目已删除，请重新打开教练笔记。');
    const key=crypto.randomUUID();
    sessionStorage.setItem('coach-jump:'+storageScope+':'+key,JSON.stringify({...target,to:id}));
    const url=new URL(location.pathname,location.origin);
    url.searchParams.set('project',id);url.searchParams.set('coachJump',key);
    location.replace(url);
  }catch(error){switching=false;throw error;}
}
function takeCoachJump(){
  const key=pageUrl.searchParams.get('coachJump');
  if(!key)return;
  pageUrl.searchParams.delete('coachJump');history.replaceState(null,'',pageUrl);
  try{
    const target=JSON.parse(sessionStorage.getItem('coach-jump:'+storageScope+':'+key));
    sessionStorage.removeItem('coach-jump:'+storageScope+':'+key);
    if(target?.to===projectId)return target;
  }catch{}
}
function startCoach(){
  try{
    const cssSpring=(stiffness,damping,clampHeight=false)=>{
      const path=springPath(0,1,0,stiffness,damping);
      // Stop at full height so the spring doesn't tug on the following card.
      if(clampHeight)path.splice(path.findIndex(v=>v>=1),path.length,1);
      return (path.length-1)*springStepMs+'ms linear('+path.map(v=>v.toFixed(4)).join(',')+')';
    };
    $('coachDock').style.setProperty('--coach-pop',cssSpring(450,18));
    const {stiffness,damping,distance,delay,stagger}=menuRowMotion;
    const style=$('coachPanel').style;
    style.setProperty('--co-reveal-motion',cssSpring(...menuHeightSpring,true));
    style.setProperty('--co-row-motion',cssSpring(stiffness,damping));
    style.setProperty('--co-row-distance',distance+'px');
    style.setProperty('--co-row-delay',delay+'ms');
    style.setProperty('--co-row-stagger',stagger+'ms');
    coachPanel=mountCoach({
      visitCoachProject,jump:takeCoachJump(),projectId,preferencePrefix,state,camera,viewport,api,notice,findNode,nodeElement,nodeCode,locate,syncCamera,
      mountChoice,closePicker,refreshPromptLibrary,promptLibrary,coachPortrait,mountTaskAvatar,stripCanvasReferences,
      sidebar:sidebarMotion($('coachPanel'),'coach',-1,1000,[
        document.querySelector('.head-actions'),document.querySelector('.zoom-tools')
      ]),animateSidebarRow,springPath,
      occupied:()=>busy||gesture||pendingMenu||textDraft||botDrag||state.draft||!assetPanel.inert||
        !!document.querySelector('dialog[open],.canvas-menu:not([hidden])')||
        document.activeElement?.matches('input,textarea,[contenteditable=true]'),
      prepare(){closeCanvasMenus();if(!assetPanel.inert)setAssetsOpen(false,false);closeMenu();closePicker();}
    });
  }catch(error){
    $('coachToggle').onclick=()=>notice('蕉你做事未能载入，请刷新画布后重试。');
    console.error(error);
  }
}
function openAdd(initialSource,sharedURL=''){
  let source=initialSource==='chatgpt'?'chatgpt':'codex';
  showDialog('添加对话',`
    <div class="thread-sources" role="group" aria-label="对话来源">
      <button type="button" data-source-tab="codex">Codex</button>
      <button type="button" data-source-tab="chatgpt">ChatGPT</button>
    </div>
    <form class="share-import" id="shareImport" hidden>
      <label for="shareURL">分享链接</label>
      <div><input id="shareURL" type="url" placeholder="https://chatgpt.com/share/…" autocomplete="off" required><button type="submit" disabled>导入</button></div>
      <p id="shareStatus" role="status" aria-live="polite"></p>
    </form>
    <div class="thread-search-row">
      <div class="thread-search-field">
        <input id="threadSearch" type="search" placeholder="搜索本机 Codex 对话" aria-label="搜索本机 Codex 对话">
      </div>
      <div id="codexViews" role="group" aria-label="Codex 对话视图">
        <button type="button" data-view="recent" aria-label="最近对话" title="最近对话"><img src="assets/thread-clock.svg" alt=""></button>
        <button type="button" data-view="projects" aria-label="按项目" title="按项目"><img src="assets/thread-folder.svg" alt=""></button>
      </div>
    </div>
    <p id="gptLibraryInfo" hidden></p><div id="threadList"></div>
    <div id="threadBatch" hidden><span role="status" aria-live="polite"></span><button type="button" disabled>添加所选（0）</button></div>
  `,'canvas-dialog thread-dialog');
  const el=$('threadList'),search=$('threadSearch');
  const info=$('gptLibraryInfo'),tabs=$('dialogBody').querySelectorAll('[data-source-tab]');
  const share=$('shareImport'),link=$('shareURL'),submit=share.querySelector('button'),status=$('shareStatus');
  link.value=sharedURL;submit.disabled=!link.value;
  link.oninput=()=>{submit.disabled=!link.value.trim();status.textContent='';};
  share.onsubmit=e=>{
    e.preventDefault();if(submit.disabled)return;
    const match=link.value.trim().match(/^https:\/\/chatgpt\.com\/share\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?(?:[?#][^\s]*)?$/i);
    if(!match){status.textContent='请复制 ChatGPT「分享」里的链接，地址中包含 /share/。';return;}
    const id=match[1].toLowerCase();
    $('modal').close();
    const existing=state.lanes.find(l=>l.shareId===id);
    if(existing){
      revealImportedGroup(existing);
      if(existing.shareImport?.error)void readShareIntoLane(existing);
      else if(!existing.shareImport)notice('已定位到导入过的对话');
      return;
    }
    const lane={id:uid(),shareId:id,kind:'chatgpt',title:'ChatGPT 分享对话',nodes:[],grid:true,code:nextCode(),origin:newGroupOrigin(),shareImport:{}};
    state.lanes.push(lane);
    void readShareIntoLane(lane);
    focusGroup(lane);
  };
  let animateInitialRows=true;
  const views=$('codexViews'),footer=$('threadBatch'),confirm=footer.querySelector('button'),summary=footer.querySelector('span');
  const selectedThreads=new Map(),expanded=new Set(),collapsedMatches=new Set(),failures=new Map();
  let view='recent',catalog=null,catalogRequest=null,importing=false;
  const byProject=()=>source==='codex'&&view==='projects';
  const already=(id,gpt=false)=>state.lanes.some(l=>gpt?l.gptId===id:l.threadId===id);
  async function importThread(t,gpt=false){
    if(already(t.id,gpt))return;
    const lane={id:uid(),title:t.name,kind:gpt?'chatgpt':'real',nodes:[],grid:true};
    if(gpt){lane.gptId=t.id;await loadGPTSnapshot(lane);}
    else{lane.threadId=t.id;await refreshLane(lane);}
    if(already(t.id,gpt))return;
    lane.code=nextCode();lane.origin=newGroupOrigin();state.lanes.push(lane);
    renderBoard();renderPanel();
    if(!await save()){detachGroup(lane);renderBoard();renderPanel();throw Error('画布保存失败，请重试。');}
    return lane;
  }
  function renderProjects(){
    const q=search.value.trim().toLocaleLowerCase(),fragment=document.createDocumentFragment(),checks=[];
    const added=new Set(state.lanes.map(l=>l.threadId));
    function box(label,items){
      const input=document.createElement('input');input.type='checkbox';input.setAttribute('aria-label',label);
      checks.push(()=>{
        const count=items.filter(t=>selectedThreads.has(t.id)).length;
        input.disabled=importing||!items.length;input.checked=items.length>0&&count===items.length;
        input.indeterminate=count>0&&count<items.length;
      });
      input.onchange=()=>{
        for(const t of items){if(input.checked)selectedThreads.set(t.id,t);else selectedThreads.delete(t.id);}
        updateChecks();
      };
      return input;
    }
    function updateChecks(){
      checks.forEach(fn=>fn());
      confirm.textContent='添加所选（'+selectedThreads.size+'）';
      confirm.disabled=importing||!selectedThreads.size;
    }
    for(const project of catalog||[]){
      const nameMatches=project.name.toLocaleLowerCase().includes(q);
      const visible=nameMatches?project.threads:project.threads.filter(t=>t.name.toLocaleLowerCase().includes(q));
      if(!nameMatches&&!visible.length)continue;
      const open=nameMatches?expanded.has(project.id):!collapsedMatches.has(project.id);
      const header=document.createElement('div');header.className='thread-entry project-thread-head';
      const toggle=document.createElement('button');toggle.type='button';toggle.disabled=importing;
      toggle.setAttribute('aria-expanded',String(open));
      toggle.innerHTML='<span class="thread-title">'+escape(project.name)+'</span><span class="thread-state">'+project.threads.length+' 条</span>';
      toggle.onclick=()=>{
        if(nameMatches){if(open)expanded.delete(project.id);else expanded.add(project.id);}
        else if(open)collapsedMatches.add(project.id);else collapsedMatches.delete(project.id);
        renderProjects();el.querySelectorAll('.project-thread-head button')[headerIndex]?.focus();
      };
      const headerIndex=fragment.querySelectorAll('.project-thread-head').length;
      const eligible=visible.filter(t=>!added.has(t.id));
      const all=box('选择「'+project.name+'」中'+(nameMatches?'全部':'匹配的')+' '+eligible.length+' 条未添加对话',eligible);
      all.title=all.getAttribute('aria-label');header.append(all,toggle);fragment.append(header);
      if(!open)continue;
      if(!visible.length){
        const empty=document.createElement('p');empty.className='thread-message';empty.textContent='这个项目暂无可导入的对话。';fragment.append(empty);
      }
      for(const t of visible){
        const row=document.createElement('label');row.className='thread-entry project-thread-row';
        row.innerHTML='<span class="thread-title" title="'+escape(t.name)+'">'+escape(t.name)+'</span>';
        if(added.has(t.id)){row.dataset.state='added';row.insertAdjacentHTML('beforeend','<span class="thread-state">已添加</span>');}
        else{
          row.prepend(box(t.name,[t]));
          if(failures.has(t.id)){row.title=failures.get(t.id);row.insertAdjacentHTML('beforeend','<span class="thread-state">待重试</span>');}
        }
        fragment.append(row);
      }
    }
    if(!fragment.childElementCount){const p=document.createElement('p');p.className='thread-message';p.textContent=q?'没有匹配的项目或对话。':'没有可显示的 Codex 项目。';fragment.append(p);}
    el.replaceChildren(fragment);updateChecks();
  }
  confirm.onclick=async()=>{
    if(importing||!selectedThreads.size)return;
    importing=true;assetLoads++;
    const items=[...selectedThreads.values()];let count=0,first;
    const controls=[search,...tabs,...views.querySelectorAll('button')];
    controls.forEach(b=>b.disabled=true);renderProjects();
    try{
      for(const [i,t] of items.entries()){
        if(!el.isConnected||!$('modal').open)break;
        summary.textContent='正在添加 '+(i+1)+' / '+items.length;
        try{
          const lane=await importThread(t);
          if(lane){count++;first||=lane;}
          selectedThreads.delete(t.id);failures.delete(t.id);
        }catch(e){failures.set(t.id,e.message);}
      }
      const message='已添加 '+count+' 条对话';
      if(!el.isConnected||!$('modal').open){notice(message);return;}
      if(selectedThreads.size){summary.textContent=message+'，'+selectedThreads.size+' 条未成功，可重试';}
      else{$('modal').close();if(first)revealImportedGroup(first);notice(message);}
    }finally{
      importing=false;assetLoads--;controls.forEach(b=>b.disabled=false);
      if(el.isConnected&&$('modal').open)renderProjects();
    }
  };
  const listedIds=new Set();
  let debounce;const load=async(cursor='')=>{
    const seq=++searchSeq,q=search.value;
    const gpt=source==='chatgpt';
    if(!cursor){el.innerHTML='<p class="thread-message" role="status">正在读取对话…</p>';el.scrollTop=0;}
    try{
      if(byProject()){
        catalogRequest||=api('codex-projects',{}).then(r=>r.projects).catch(e=>{catalogRequest=null;throw e;});
        catalog=await catalogRequest;
        if(seq===searchSeq&&el.isConnected)renderProjects();
        return;
      }
      const page=await api(gpt?'gpt-list':'threads',{q,cursor});if(seq!==searchSeq||!el.isConnected)return;
      if(gpt){
        info.hidden=!page.preparedAt;
        info.textContent=page.preparedAt?'本机快照 · '+new Date(page.preparedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' 更新':'';
      }
      if(!cursor){el.innerHTML='';listedIds.clear();}
      el.querySelector('.more')?.remove();
      for(const t of page.data){
        if(listedIds.has(t.id))continue;
        listedIds.add(t.id);
        const btn=document.createElement('button');btn.className='thread-entry';btn.type='button';
        const alreadyAdded=()=>state.lanes.some(l=>gpt?l.gptId===t.id:l.threadId===t.id);
        btn.disabled=alreadyAdded();
        btn.dataset.state=btn.disabled?'added':'add';
        btn.innerHTML='<span class="thread-title" title="'+escape(t.name)+'">'+escape(t.name)+'</span><span class="thread-state">'+(btn.disabled?'已添加':'<span class="sr">添加</span>')+'</span>';
        btn.onclick=async()=>{btn.disabled=true;btn.dataset.state='loading';btn.lastElementChild.textContent='读取中…';assetLoads++;
          try{const lane=await importThread(t,gpt);if(!lane)return;
            if(el.isConnected&&$('modal').open)$('modal').close();
            revealImportedGroup(lane);notice(lane.warning||'对话已加入画布');}
          catch(e){btn.disabled=false;btn.dataset.state='retry';btn.lastElementChild.textContent='重试';notice(e.message);}finally{assetLoads--;}
        };el.append(btn);
      }
      if(page.next){const b=document.createElement('button');b.className='dialog-secondary more';b.textContent='加载更多';b.onclick=()=>load(page.next);el.append(b);}
      if(!el.childElementCount){
        const message=gpt&&!page.preparedAt?'此设备暂无已保存的 ChatGPT 对话。独立画布目前无法直接加载账号历史。'
          :gpt?'本机快照中没有找到匹配的对话。':'没有找到对话。';
        el.innerHTML='<p class="thread-message" role="status">'+message+'</p>';
      }
      if(animateInitialRows&&$('modal').open){
        animateInitialRows=false;addDialogMotion.refreshRows('.thread-entry');
      }
    }catch(e){
      if(seq!==searchSeq||!el.isConnected)return;
      el.innerHTML='<p class="thread-message" role="status">'+escape(e.message)+'</p><button class="dialog-secondary more">重新连接</button>';
      el.querySelector('button').onclick=()=>load();
    }
  };
  function chooseSource(value){
    source=value;clearTimeout(debounce);
    for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.sourceTab===value));
    share.hidden=value!=='chatgpt';info.hidden=value!=='chatgpt';info.textContent='';
    views.hidden=value!=='codex';footer.hidden=!byProject();
    for(const b of views.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
    search.value='';search.placeholder=value==='chatgpt'?'搜索本机 ChatGPT 快照':byProject()?'搜索项目或对话':'搜索本机 Codex 对话';
    search.setAttribute('aria-label',search.placeholder);void load();
  }
  for(const tab of tabs)tab.onclick=()=>chooseSource(tab.dataset.sourceTab);
  for(const b of views.querySelectorAll('button'))b.onclick=()=>{view=b.dataset.view;chooseSource('codex');};
  search.oninput=()=>{searchSeq++;clearTimeout(debounce);debounce=setTimeout(()=>{if(el.isConnected)load();},260);};chooseSource(source);
  addDialogMotion.set(true);
}
$('add').onclick=openAdd;
async function postImage(endpoint,file){
  async function send(){
    if(!session)await connectBoard();
    return fetch('/api/'+endpoint,{method:'POST',headers:{'X-Board-Token':session,'Content-Type':'application/octet-stream'},body:file});
  }
  let res=await send();if(res.status===403){session='';res=await send();}
  if(!res.ok)throw Error((await res.json()).error||'文件处理失败');
  return res;
}
async function uploadFile(file){
  if(file.size>40*1024*1024)return (await postImage('upload-original',file)).json();
  const data=await (await postImage('upload?board=1',file)).json();
  rememberImageSizes(data.imageSizes);
  return data.asset||data;
}
async function addImageFiles(files,point){
  if(!files.length)return;
  assetLoads++;
  try{return await importImageFiles(files,point);}finally{assetLoads--;}
}
async function placeCanvasFiles(files,point){
  const lane=await addImageFiles(files,point);
  if(lane?.nodes.length)animatePlacement(lane);
}
async function importImageFiles(files,point){
  const lane={id:uid(),kind:'upload',title:'上传图片',nodes:[],origin:point||{x:0,y:0},grid:true};
  const failed=[];
  if(files.some(file=>!isNativeImage(file)))lane.title='导入文件';
  for(const file of files){
    try{
      if(!isNativeImage(file)){
        if(file.size>128*1024*1024)throw Error('超过 128 MB');
        const ext=fileExtension(file.name);
        const result=await (await postImage('artifact?'+new URLSearchParams({ext}),file)).json();
        lane.nodes.push({id:uid(),createdAt:Date.now(),kind:'artifact',status:'asset',title:file.name,prompt:file.name,assets:[],file:{...result,name:file.name}});
        continue;
      }
      if(file.size>40*1024*1024)throw Error('超过 40 MB');
      const preview=URL.createObjectURL(file);
      const img=new Image();
      try{img.src=preview;await img.decode();}finally{URL.revokeObjectURL(preview);}
      const asset=await uploadFile(file);
      asset.width=img.naturalWidth;asset.height=img.naturalHeight;
      lane.nodes.push({id:uid(),createdAt:Date.now(),status:'asset',title:file.name,prompt:file.name,reply:'',assets:[asset]});
    }catch(e){failed.push(file.name+'（'+(e.name==='EncodingError'?'图片无法解码':e.message)+'）');}
  }
  if(lane.nodes.length){
    lane.code=nextCode();state.lanes.push(lane);
    renderBoard();
    if(!point){
      const center=visibleCanvasCenter(),view=viewport.getBoundingClientRect(),origin=world.getBoundingClientRect();
      const bounds=enclosingBox(lane.nodes.map(n=>{
        const el=nodeElement(n.id);
        return {...position(n.id),w:el.offsetWidth,h:el.offsetHeight};
      }));
      lane.origin.x+=(view.left+center.x-origin.left)/camera.z-bounds.x-bounds.w/2;
      lane.origin.y+=(view.top+center.y-origin.top)/camera.z-bounds.y-bounds.h/2;
      arrangeGroups();
    }
    renderPanel();save();
  }
  notice((lane.nodes.length?'已添加 '+lane.nodes.length+' 个素材。':'')+(failed.length?'未添加：'+failed.join('、'):''));
  return lane;
}
async function attachDraftFiles(files,point=newGroupOrigin()){
  const ctx=composerContext(),draft=ctx.draft;
  if(!draft||!files.length||composerBusy()||loadingAttachments.has(draft))return;
  const room=Math.max(0,attachmentLimit(ctx)-ctx.selected.length);
  if(files.length>room){notice('还可以添加 '+room+' 个参考素材');return;}
  loadingAttachments.add(draft);renderPanel();
  try{
    const lane=await addImageFiles(files,point);
    if(!lane?.nodes.length||ctx.draft!==draft||(ctx!==imageComposer&&ctx!==state))return;
    for(const n of lane.nodes)if(ctx.selected.length<attachmentLimit(ctx))ctx.selected.push({id:n.id,index:0});
    if(ctx===state)update();
    return true;
  }finally{
    loadingAttachments.delete(draft);renderPanel();
  }
}
$('draftFiles').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';void attachDraftFiles(files);};
$('addImages').onclick=()=>{closeCanvasMenus();$('imageFiles').click();};
$('imageFiles').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';addImageFiles(files,centerPoint());};

const assetPanel=$('assetPanel'),assetResults=$('assetResults'),assetStatus=$('assetStatus');
const assetLibrary=new Map();
let assetCategory='all',assetPromptCategory='',assetRequest=0,assetMessage='';
let assetEntrance=null;
// Bake the menu's spring steps once per travel so the compositor can play them.
const springStepMs=1000/60;
function springPath(from,to,velocity,stiffness,damping){
  const spring=axis(from,stiffness,damping),values=[from];
  spring.target=to;spring.velocity=velocity;
  while(!settled(spring)&&values.length<120){
    advance(spring,springStepMs/1000);
    values.push(spring.value);
  }
  values.push(to);return values;
}
const sidebarRowFrames=springPath(0,1,0,260,22).map((value,index)=>({
  opacity:1-(1-Math.min(1,index*springStepMs/220))**2,
  transform:'translate('+(-4*(1-value))+'px,'+(10*(1-value))+'px)'
}));
const sidebarRowDuration=(sidebarRowFrames.length-1)*springStepMs;
function animateSidebarRow(row,delay){
  if(!reducedWireMotion.matches)row.animate(sidebarRowFrames,{duration:sidebarRowDuration,delay,fill:'backwards'});
}
// Both edges share the same spring and carry velocity through a reversal.
function sidebarMotion(panel,name,direction,breakpoint,companions){
  let slide=null;
  function finish(){
    if(!slide)return;
    for(const animation of slide.animations)animation.cancel();
    slide=null;
    document.body.classList.remove(name+'-sliding');
  }
  function move(from,open){
    const width=panel.getBoundingClientRect().width,to=open?width:0;
    let velocity=0;
    if(slide){
      const {path,animations}=slide;
      const i=clamp(Math.floor((animations[0].currentTime||0)/springStepMs),0,path.length-2);
      velocity=(path[i+1]-path[i])*60;
      finish();
    }
    if(reducedWireMotion.matches||Math.abs(to-from)<.1)return;
    const path=springPath(from,to,velocity,320,29);
    if(name==='coach'&&!open){
      // The dock can return as soon as the last visible pixel leaves the screen.
      const edge=path.findIndex((x,i)=>i>0&&x<=.5);
      if(edge>0)path.splice(edge,path.length-edge,0);
    }
    const timing={duration:(path.length-1)*springStepMs,fill:'both'};
    document.body.classList.add(name+'-sliding');
    const animations=[panel.animate(path.map(x=>({transform:'translateX('+direction*(Math.max(0,x)-width)+'px)'})),timing)];
    if(innerWidth>=breakpoint){
      const travel=path.map(x=>({translate:direction*Math.max(0,x)+'px 0'}));
      for(const el of companions)animations.push(el.animate(travel,timing));
    }
    slide={path,animations};
    animations[0].finished.then(()=>{if(slide?.animations===animations)finish();},()=>{});
  }
  window.addEventListener('resize',finish);
  reducedWireMotion.addEventListener('change',()=>{
    if(!reducedWireMotion.matches)return;
    finish();
    for(const animation of panel.getAnimations({subtree:true}))animation.cancel();
  });
  return {move,finish,get active(){return !!slide;}};
}
const assetMotion=sidebarMotion(assetPanel,'asset',1,901,[
  viewport,document.querySelector('header .project'),document.querySelector('.bottom nav'),$('insertMenu'),$('botStatus')
]);
const finishAssetSlide=assetMotion.finish;
reducedWireMotion.addEventListener('change',()=>{
  if(reducedWireMotion.matches)assetEntrance=null;
});
const canvasAssetDragType='application/x-project-canvas-asset';
let draggedAsset=null,assetRenderDeferred=false;

const currentAssets=projectAssetIndex(projectAssetTimes);
function refreshCurrentAssets(opening=false){
  const items=currentAssets(state),previous=assetLibrary.get(projectId);
  if(!opening&&previous?.items===items&&previous.name===projectMeta.name)return;
  assetLibrary.set(projectId,{name:projectMeta.name,items});
  renderAssets();
}
const documentLabels=new Map(Object.entries({
  md:'Markdown 文档',markdown:'Markdown 文档',zip:'ZIP 压缩包',pdf:'PDF 文档',
  docx:'Word 文档',xlsx:'Excel 表格',pptx:'PowerPoint 演示文稿'
}));
function formatFileSize(size){
  if(size<1024)return size+' B';
  return new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(
    size>=1048576?size/1048576:Math.ceil(size/1024))+(size>=1048576?' MB':' KB');
}
function assetDescription(item){
  if(normalizePin(item.resource))return 'Pinterest · '+(item.resource.type==='video'?'视频':'图片');
  const ext=item.ext||fileExtension(item.name);
  const kind=({image:'图片',video:'视频',audio:'音频',text:'文本'})[filePreviewKind(ext)]||'文件';
  const type=documentLabels.get(ext)||(ext==='file'?'文件':ext.toUpperCase()+' '+kind);
  if(!Number.isFinite(item.size))return type;
  return type+' · '+formatFileSize(item.size);
}
function assetCard(item,project,projectKey){
  const button=document.createElement('button');
  button.className='asset-card asset-'+item.type;
  button.type='button';
  button.draggable=true;
  button.assetItem=item;
  button.assetProject=project;
  button.assetProjectId=projectKey;
  button.assetLayout=assetResults.dataset.layout;
  button.ondragstart=e=>{
    draggedAsset=button.assetItem;
    e.dataTransfer.setData(canvasAssetDragType,'copy');
    e.dataTransfer.effectAllowed='copy';
  };
  button.ondragend=finishAssetDrag;
  button.title=project+' · '+(item.title||item.name);
  button.setAttribute('aria-label',button.title);
  const list=assetResults.dataset.layout==='list';
  const fileImage=item.type==='file'&&artifactFilename(item.url)&&filePreviewKind(item.ext)==='image';
  const pin=normalizePin(item.resource);
  const preview=pin?(pin.poster||(pin.type==='image'?pin.url:'')):fileImage?filePreviewURL(item):item.type==='image'?(item.resource?.previewUrl||item.url):'';
  if(preview){
    if(fileImage)button.classList.add('asset-image');
    const image=new Image();image.alt=item.name;image.draggable=false;image.loading='lazy';image.decoding='async';
    if(fileImage)image.onerror=()=>{
      button.classList.remove('asset-image');
      if(list){
        const icon=document.createElement('span');icon.className='asset-list-icon';
        icon.append($('assetFileIcon').content.cloneNode(true));image.replaceWith(icon);
      }else image.remove();
    };
    image.src=preview;
    button.append(image);
  }else if(list){
    const icon=document.createElement('span');icon.className='asset-list-icon';
    if(item.type==='file')icon.append($('assetFileIcon').content.cloneNode(true));
    else icon.textContent='¶';
    icon.setAttribute('aria-hidden','true');button.append(icon);
  }
  if(list||item.type!=='image'){
    const title=document.createElement('span'),foot=document.createElement('small');
    title.className='asset-title';title.textContent=item.title||item.name;
    button.append(title);
    if(list){
      const type=item.type==='file'?assetDescription(item):item.type==='image'?'图片':'Prompt';
      foot.textContent=project+' · '+type;
    }else if(item.type==='file'){
      const description=document.createElement('span');description.className='asset-description';
      description.textContent=assetDescription(item);button.append(description);
      foot.append($('assetFileIcon').content.cloneNode(true),item.output?'产物':'文件');
    }else foot.textContent='Prompt';
    button.append(foot);
  }
  button.onclick=()=>{
    const current=button.assetItem,thumb=button.querySelector(':scope > img');
    if(thumb&&button.classList.contains('asset-image')){
      const source=normalizePin(current.resource);
      const url=source?(source.url||source.poster):fileImage?filePreviewURL(current):current.url;
      if(url){previewImage(url,current.name,notice,thumb);return}
    }
    showAssetDetails(current,project);
  };
  return button;
}
const promptAssetMenu=$('promptAssetMenu');
let promptAssetTarget=null;
function closePromptAssetMenu(restoreFocus=false){
  if(restoreFocus)promptAssetTarget?.focus({preventScroll:true});
  promptAssetTarget=null;promptAssetMenu.hidden=true;
}
assetResults.addEventListener('contextmenu',event=>{
  closePromptAssetMenu();
  const image=event.target.closest('.asset-card.asset-image');
  if(image){
    event.preventDefault();
    showAssetDetails(image.assetItem,image.assetProject);
    return;
  }
  const card=event.target.closest('.asset-prompt');
  if(!card)return;
  event.preventDefault();
  closeAssetOptions();closeCanvasMenus();
  promptAssetTarget=card;promptAssetMenu.hidden=false;
  const rect=card.getBoundingClientRect(),gap=6;
  const x=event.clientX||rect.left,y=event.clientY||rect.bottom;
  promptAssetMenu.style.left=clamp(x,gap,innerWidth-promptAssetMenu.offsetWidth-gap)+'px';
  promptAssetMenu.style.top=clamp(y,gap,innerHeight-promptAssetMenu.offsetHeight-gap)+'px';
  promptAssetMenu.querySelector('button').focus({preventScroll:true});
});
promptAssetMenu.onkeydown=event=>{
  if(event.key!=='Escape'&&event.key!=='Tab')return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();}
  closePromptAssetMenu(true);
};
document.addEventListener('pointerdown',event=>{
  if(promptAssetTarget&&!promptAssetMenu.contains(event.target))closePromptAssetMenu();
},true);
assetResults.addEventListener('scroll',()=>closePromptAssetMenu(),{passive:true});
window.addEventListener('resize',()=>closePromptAssetMenu());
promptAssetMenu.querySelector('button').onclick=async()=>{
  const card=promptAssetTarget;
  if(!card)return;
  const {promptId}=card.assetItem;
  closePromptAssetMenu();$('assetSearch').focus({preventScroll:true});
  try{
    const {entries,categories}=sharedPrompts;
    await writePromptLibrary({entries:entries.filter(entry=>entry.id!==promptId),categories});
    notice('已从资产库删除 Prompt');
  }catch(error){notice('删除 Prompt 失败：'+error.message);}
};
function showAssetDetails(item,project){
  if(item.resource?.source&&normalizePin(item.resource)){showPin(item.resource,'Pinterest');return;}
  if(item.type==='file'){
    showFileDetail(item,item.name,'<small>'+escape(project)+'</small><p>'+escape(assetDescription(item))+'</p>');
    return;
  }
  if(item.type==='image'){
    const preview=item.resource?.previewUrl;
    const download=preview?'<footer class="node-actions"><a class="detail-primary" download="'+escape(item.name+'.'+item.url.split('.').at(-1))+'" href="'+escape(item.url)+'">下载原图</a></footer>':'';
    showDialog('图片预览','<div class="detail-scroll">'+detailImageFigure(preview||item.url,item.name,item.name)+
      '<small>'+escape(project)+'</small></div>'+download,'node-detail image-preview-detail');
    return;
  }
  showDialog(item.title||'Prompt','<div class="detail-scroll"><small>'+escape(project)+'</small>'+
    '<p class="asset-full-prompt">'+escape(item.name)+'</p></div>','node-detail');
}
function selectAssetPromptCategory(category){
  if(assetPromptCategory===category)return;
  assetPromptCategory=category;
  closePromptAssetMenu();assetEntrance=null;assetResults.scrollTop=0;
  renderAssets();
}
function renderAssets(){
  // Replacing the source element would cancel an in-flight native drag.
  if(draggedAsset){assetRenderDeferred=true;return;}
  const promptChips=$('assetPromptCategories');
  const filterPrompts=assetCategory==='prompt';
  promptChips.hidden=!filterPrompts;
  if(filterPrompts){
    const {categories}=sharedPrompts;
    if(assetPromptCategory&&!categories.includes(assetPromptCategory))assetPromptCategory='';
    renderPromptCategoryChips(promptChips,categories,assetPromptCategory,selectAssetPromptCategory);
  }
  const query=$('assetSearch').value.trim().toLowerCase();
  const fragment=document.createDocumentFragment();
  const matches=[];
  const groups=[...assetLibrary,['prompt-library',{name:'提示词库',items:collectPromptAssets(sharedPrompts.entries)}]];
  for(const [id,{name,items}] of groups){
    const matchesProject=name.toLowerCase().includes(query);
    for(const item of items){
      const matchesCategory=assetCategory==='all'||assetCategory===item.type||
        (assetCategory==='image'&&item.type==='file'&&filePreviewKind(item.ext)==='image')||
        (assetCategory==='output'&&item.output);
      if(!matchesCategory)continue;
      if(filterPrompts&&assetPromptCategory&&promptCategoryOf(item)!==assetPromptCategory)continue;
      if(!matchesProject&&!item.search.includes(query))continue;
      matches.push({item,name,id});
    }
  }
  matches.sort((a,b)=>b.item.createdAt-a.item.createdAt);
  let index=0;
  for(const {item,name,id} of matches){
    const card=assetResults.children[index++],old=card?.assetItem;
    if(old&&card.assetProjectId===id&&card.assetProject===name&&card.assetLayout===assetResults.dataset.layout&&
       old.type===item.type&&old.name===item.name&&old.title===item.title&&old.promptId===item.promptId&&
       old.url===item.url&&old.ext===item.ext&&old.size===item.size&&old.output===item.output&&
       old.resource?.previewUrl===item.resource?.previewUrl&&old.resource?.poster===item.resource?.poster){
      card.assetItem=item;
    }else if(card)card.replaceWith(assetCard(item,name,id));
    else fragment.append(assetCard(item,name,id));
  }
  while(assetResults.childElementCount>index)assetResults.lastElementChild.remove();
  assetResults.append(fragment);
  const empty=index===0;
  assetStatus.textContent=assetMessage||(empty?(query?'没有找到匹配的资产':
    filterPrompts?(assetPromptCategory?'此分类暂无提示词':'右键点击自己的文字节点，选择「存为 Prompt」。'):'暂无此类资产'):'');
  assetStatus.hidden=!assetStatus.textContent||(!empty&&assetMessage==='正在读取项目资产…');
  animateAssetEntrance();
}
function animateAssetEntrance(){
  if(!assetEntrance||!assetResults.childElementCount||reducedWireMotion.matches)return;
  // Project reads can replace the grid mid-transition. Keep the same clock across renders.
  const now=document.timeline.currentTime??performance.now();
  assetEntrance.start??=now;
  const elapsed=now-assetEntrance.start,duration=sidebarRowDuration,maxDelay=260;
  if(elapsed>=duration+maxDelay){assetEntrance=null;return;}
  const style=getComputedStyle(assetResults),columns=Number(style.getPropertyValue('--columns'));
  const rowPitch=assetResults.firstElementChild.offsetHeight+parseFloat(style.rowGap);
  const firstRow=Math.floor(assetResults.scrollTop/rowPitch);
  const lastRow=Math.ceil((assetResults.scrollTop+assetResults.clientHeight)/rowPitch);
  const end=Math.min(lastRow*columns,assetResults.childElementCount);
  for(let index=firstRow*columns;index<end;index++){
    const row=Math.floor(index/columns)-firstRow,col=index%columns;
    const card=assetResults.children[index];
    const delay=Math.min(maxDelay,75+32*row+40*col)-elapsed;
    if(delay<=-duration||assetEntrance.seen.has(card))continue;
    assetEntrance.seen.add(card);
    animateSidebarRow(card,delay);
  }
}
async function loadAssets(){
  const request=++assetRequest;
  assetMessage='正在读取项目资产…';
  refreshCurrentAssets(true);
  const prompts=refreshPromptLibrary().then(()=>true,()=>false);
  try{
    const {entries}=await api('project-list',{assetVersions:true});
    if(request!==assetRequest)return;
    const live=new Set(entries.map(entry=>entry.id));
    for(const id of assetLibrary.keys())if(id!==projectId&&!live.has(id))assetLibrary.delete(id);
    let unavailable=0;
    const changed=entries.filter(meta=>meta.id!==projectId&&
      (!meta.assetVersion||assetLibrary.get(meta.id)?.version!==meta.assetVersion));
    // Limit simultaneous reads and apply each batch in list order so tied
    // timestamps do not reorder cards when a later response finishes first.
    for(let i=0;i<changed.length;i+=3){
      const batch=changed.slice(i,i+3);
      const results=await Promise.allSettled(batch.map(meta=>api('project-assets',{id:meta.id})));
      if(request!==assetRequest)return;
      for(const [index,result] of results.entries()){
        const {id,assetVersion}=batch[index];
        if(result.status==='rejected'){unavailable++;continue;}
        const {project}=result.value;
        if(project)assetLibrary.set(id,{name:project.meta.name,items:project.items,version:assetVersion});
        else assetLibrary.delete(id);
      }
    }
    assetMessage=unavailable?'部分项目读取失败，重新打开可重试。':'';
  }catch{
    if(request!==assetRequest)return;
    assetMessage='项目列表读取失败，重新打开可重试。';
  }
  const loaded=await prompts;
  if(request!==assetRequest)return;
  if(!loaded&&assetCategory==='prompt')assetMessage='提示词库读取失败，重新打开资产库可重试。';
  renderAssets();
}
const pinBrowser=mountPinterestPanel(body=>api('pinterest-browse',body),addPinterestPin,notice);
function setAssetsOpen(open,restoreTrigger=true,mode=assetPanel.dataset.mode||'assets'){
  if(open)coachPanel?.close(false);
  const previous=assetPanel.dataset.mode||'assets';
  if(open===!assetPanel.inert&&previous===mode)return;
  const pins=mode==='pinterest';
  const label=pins?'Pinterest':'资产库';
  const reversing=assetMotion.active;
  const from=assetPanel.getBoundingClientRect().right;
  closePromptAssetMenu();
  closeCanvasMenus();
  closeAssetOptions();
  if(!open)(restoreTrigger?$(pins?'pinterestToggle':'assetToggle'):viewport).focus({preventScroll:true});
  if(previous==='pinterest'&&(!open||!pins))pinBrowser.close();
  assetPanel.dataset.mode=mode;
  assetPanel.setAttribute('aria-label',label);$('libraryHeading').textContent=pins?'Pinterest':'Assets';
  $('assetBack').setAttribute('aria-label','收起'+label);$('assetBack').title='收起'+label;
  $('assetResize').setAttribute('aria-label','调整'+label+'宽度');
  $('pinPanel').hidden=!pins;
  if(!pins)$('pinCollect').hidden=true;
  document.body.classList.toggle('assets-open',open);
  assetPanel.inert=!open;assetPanel.setAttribute('aria-hidden',String(!open));
  $('assetToggle').setAttribute('aria-expanded',String(open&&!pins));
  $('pinterestToggle').setAttribute('aria-expanded',String(open&&pins));
  setHand(hand);
  assetMotion.move(from,open);
  if(open){
    if(!reversing||!assetEntrance)assetEntrance={seen:new WeakSet()};
    $('assetBack').focus({preventScroll:true});
    if(pins){assetRequest++;void pinBrowser.open();}else void loadAssets();
  }else{assetRequest++;if(!assetMotion.active)assetEntrance=null;}
}
for(const [id,mode] of [['pinterestToggle','pinterest'],['assetToggle','assets']]){
  $(id).onclick=e=>setAssetsOpen(assetPanel.inert||assetPanel.dataset.mode!==mode,e.detail===0,mode);
}
$('pinterestToggle').addEventListener('pointerenter',pinBrowser.prepare);
$('pinterestToggle').addEventListener('focus',pinBrowser.prepare);
$('assetBack').onclick=e=>setAssetsOpen(false,e.detail===0);
const assetHandle=$('assetResize');
function assetWidthLimits(){
  const style=getComputedStyle(assetPanel);
  return {min:Math.ceil(parseFloat(style.minWidth)),max:Math.round(parseFloat(style.maxWidth))};
}
function reportAssetWidth(){
  const {min,max}=assetWidthLimits();
  assetHandle.setAttribute('aria-valuemin',min);assetHandle.setAttribute('aria-valuemax',max);
  assetHandle.setAttribute('aria-valuenow',Math.round(assetPanel.getBoundingClientRect().width));
}
function setAssetWidth(width,{min,max}=assetWidthLimits()){
  document.body.style.setProperty('--asset-user-width',clamp(width,min,max)+'px');
}
new ResizeObserver(reportAssetWidth).observe(assetPanel);
window.addEventListener('resize',reportAssetWidth);
let assetDrag=null,assetDragFrame=0;
function paintAssetDrag(){
  assetDragFrame=0;
  if(assetDrag)setAssetWidth(assetDrag.width,assetDrag.limits);
}
assetHandle.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  finishAssetSlide();
  const width=assetPanel.getBoundingClientRect().width;
  assetDrag={width,offset:width-e.clientX,limits:assetWidthLimits()};
  if(assetPanel.dataset.mode==='pinterest')pinBrowser.beginResize();
  document.body.classList.add('asset-resizing');assetHandle.setPointerCapture(e.pointerId);
};
assetHandle.onpointermove=e=>{
  if(!assetDrag||!assetHandle.hasPointerCapture(e.pointerId))return;
  assetDrag.width=e.clientX+assetDrag.offset;
  if(!assetDragFrame)assetDragFrame=requestAnimationFrame(paintAssetDrag);
};
assetHandle.onlostpointercapture=()=>{
  if(assetDragFrame){cancelAnimationFrame(assetDragFrame);paintAssetDrag();}
  assetDrag=null;
  document.body.classList.remove('asset-resizing');
  pinBrowser.endResize();
};
assetHandle.onkeydown=e=>{
  finishAssetSlide();
  const {min,max}=assetWidthLimits(),width=assetPanel.getBoundingClientRect().width;
  const widths={ArrowLeft:width-24,ArrowRight:width+24,Home:min,End:max};
  if(!Object.hasOwn(widths,e.key))return;
  e.preventDefault();setAssetWidth(widths[e.key]);reportAssetWidth();
};
$('assetUpload').onclick=()=>$('imageFiles').click();
const assetToolbar=assetPanel.querySelector('.asset-toolbar');
let openAssetTrigger=null;
function closeAssetOptions(restoreFocus=false){
  if(!openAssetTrigger)return;
  const trigger=openAssetTrigger;openAssetTrigger=null;
  assetMenuMotions.get(trigger).set(false);
  if(restoreFocus)trigger.focus({preventScroll:true});
}
function openAssetOptions(trigger){
  closeAssetOptions();
  const options=$(trigger.getAttribute('aria-controls'));
  openAssetTrigger=trigger;assetMenuMotions.get(trigger).set(true);
  options.querySelector('[aria-checked="true"]').focus({preventScroll:true});
}
assetToolbar.onclick=e=>{
  const trigger=e.target.closest('.asset-menu-trigger');
  if(trigger){
    if(trigger===openAssetTrigger)closeAssetOptions(true);else openAssetOptions(trigger);
    return;
  }
  const option=e.target.closest('[role="menuitemradio"]');
  if(!option)return;
  for(const item of option.parentElement.querySelectorAll('button'))item.setAttribute('aria-checked',String(item===option));
  if(option.dataset.category){
    assetCategory=option.dataset.category;$('assetCategoryButton').querySelector('span').textContent=option.textContent;
  }else{
    assetResults.dataset.layout=option.dataset.layout;
    $('assetLayoutButton').querySelector('use').setAttribute('href','#asset-'+option.dataset.layout+'-icon');
  }
  closeAssetOptions(true);assetEntrance=null;assetResults.scrollTop=0;renderAssets();
};
assetToolbar.onkeydown=e=>{
  if(e.key==='Tab'&&openAssetTrigger){closeAssetOptions(true);return;}
  if(e.key==='Escape'&&openAssetTrigger){
    e.preventDefault();e.stopPropagation();closeAssetOptions(true);return;
  }
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  const trigger=e.target.closest('.asset-menu-trigger');
  if(trigger){e.preventDefault();openAssetOptions(trigger);return;}
  const menu=e.target.closest('[role="menu"]');if(!menu)return;
  e.preventDefault();
  const items=[...menu.querySelectorAll('button')],index=items.indexOf(e.target);
  const next=e.key==='Home'?0:e.key==='End'?items.length-1:(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
  items[next].focus();
};
assetToolbar.addEventListener('focusout',e=>{
  if(!assetToolbar.contains(e.relatedTarget))closeAssetOptions();
});
document.addEventListener('pointerdown',e=>{if(openAssetTrigger&&!assetToolbar.contains(e.target))closeAssetOptions();},true);
$('assetSearch').oninput=()=>{assetEntrance=null;assetResults.scrollTop=0;renderAssets();};
assetPanel.onkeydown=e=>{
  e.stopPropagation();
  if(e.key==='Escape'&&!e.isComposing){e.preventDefault();setAssetsOpen(false);}
};
function boardClipboardTarget(target){
  return !target.closest('input,textarea,select,[contenteditable],video,.audio-controls,[data-video-play],dialog')&&
    (target===document.body||viewport.contains(target));
}
document.addEventListener('copy',e=>{
  if(e.defaultPrevented||state.draft||document.querySelector('dialog[open]')||!e.clipboardData||!boardClipboardTarget(e.target)||!getSelection().isCollapsed)return;
  const entries=[];
  const ids=state.selected.length?state.selected.map(r=>r.id):[e.target.closest('.card')?.dataset.node];
  for(const id of new Set(ids)){
    const hit=findNode(id),card=nodeElement(id),pos=position(id);
    if(!hit||!card?.querySelector('.pic')||!pos)continue;
    const {lane,node}=hit;
    const asset=node.assets[node.activeAsset||0]||node.assets[0];
    entries.push({x:pos.x,y:pos.y,title:node.title,author:nodeAuthor(lane,node),text:cardPreview(lane,node)||'',
      canvasText:node.kind==='canvasText',pin:node.pin,asset,file:node.file,border:state.nodeBorderColors?.[id]});
  }
  if(!entries.length)return;
  e.clipboardData.setData(nodeClipboardType,JSON.stringify({origin:location.origin,entries}));
  e.clipboardData.setData('text/plain',entries.map(entry=>entry.text||entry.title).join('\n\n'));
  e.preventDefault();
  notice('已复制 '+entries.length+' 个节点');
});
function pasteOrigin(){
  const pointer=canvasPointer||visibleCanvasCenter();
  const origin=worldAt(pointer.x+24,pointer.y+24);
  const step=24/camera.z;
  const occupied=new Set([...elements.keys()].map(id=>Math.round(position(id).x)+','+Math.round(position(id).y)));
  while(occupied.has(Math.round(origin.x)+','+Math.round(origin.y))){origin.x+=step;origin.y+=step;}
  return origin;
}
function pasteBoardNodes(raw){
  let payload;
  try{payload=JSON.parse(raw);}catch{return false;}
  if(payload?.origin!==location.origin||!Array.isArray(payload.entries)||!payload.entries.length)return false;
  const entries=payload.entries;
  const assetURL=/^(?:assets\/[a-z]+\.jpg|\/uploads\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)|\/media\/[\w-]+\/[^/?#]+\.(?:png|jpe?g|webp|gif)|data:image\/jpeg;base64,[\w+/=]+)$/i;
  if(entries.some(entry=>!entry||!Number.isFinite(entry.x)||!Number.isFinite(entry.y)||
    typeof entry.title!=='string'||typeof entry.text!=='string'||!['User','Codex','ChatGPT','会话附件'].includes(entry.author)||
    (entry.pin&&!normalizePin(entry.pin))||
    (entry.asset&&(typeof entry.asset.key!=='string'||typeof entry.asset.url!=='string'||!assetURL.test(entry.asset.url)))||
    (entry.file&&(!artifactFilename(entry.file.url)||typeof entry.file.name!=='string'||typeof entry.file.ext!=='string'))))return false;

  const left=entries.reduce((x,entry)=>Math.min(x,entry.x),Infinity);
  const top=entries.reduce((y,entry)=>Math.min(y,entry.y),Infinity);
  const origin=pasteOrigin();
  const nodes=entries.map(({x,y,title,author,text,canvasText,pin,asset,file,border})=>{
    const id=uid();
    state.positions[id]={x:origin.x+x-left,y:origin.y+y-top};
    if(Object.hasOwn(borderColors,border))(state.nodeBorderColors||={})[id]=border;
    return {id,title,createdAt:Date.now(),status:'asset',copiedAuthor:author,
      pin:pin?normalizePin(pin):undefined,kind:pin?'pinterest':file?'artifact':canvasText?'canvasText':undefined,assets:asset?[asset]:[],file,
      prompt:canvasText||author==='User'?text:'',reply:canvasText||author==='User'?'':text};
  });
  const lane={id:uid(),code:nextCode(),kind:'upload',title:'粘贴的节点',origin,grid:true,pinned:nodes.map(n=>n.id),nodes};
  state.lanes.push(lane);state.selected=nodes.map(n=>({id:n.id,index:0}));
  closeMenu();update();viewport.focus({preventScroll:true});
  animatePlacement(lane);
  notice('已粘贴 '+nodes.length+' 个节点');
  return true;
}
document.addEventListener('paste',e=>{
  const inPrompt=e.target===$('prompt');
  if(e.defaultPrevented||!e.clipboardData)return;
  if(document.querySelector('dialog[open]')&&!(imageComposer&&inPrompt))return;
  if(!inPrompt&&e.target.closest('input,textarea,[contenteditable]'))return;
  const clipboard=e.clipboardData;
  const nodes=clipboard.getData(nodeClipboardType);
  if(nodes&&!state.draft&&!busy&&!gesture&&boardClipboardTarget(e.target)&&pasteBoardNodes(nodes)){
    e.preventDefault();return;
  }
  const files=Array.from(clipboard.files);
  // Some clipboard sources expose images only through the item list.
  if(!files.length){
    for(const item of clipboard.items){
      const file=item.kind==='file'&&item.getAsFile();
      if(file)files.push(file);
    }
  }
  if(!files.length){
    if(!state.draft&&!textDraft&&!busy&&!gesture&&boardClipboardTarget(e.target)){
      const content=clipboard.getData('text/plain');
      if(content.trim()){
        e.preventDefault();closeMenu();
        addCanvasText(content,pasteOrigin());update();
        viewport.focus({preventScroll:true});
      }
    }
    return;
  }
  e.preventDefault();
  if(inPrompt)void attachDraftFiles(files,null);
  else void placeCanvasFiles(files);
});
function finishAssetDrag(){
  draggedAsset=null;
  viewport.classList.remove('file-over');
  if(assetRenderDeferred){assetRenderDeferred=false;renderAssets();}
}
async function placeLibraryAsset(item,point){
  if(item.resource?.source&&normalizePin(item.resource))return addPinterestPin(item.resource,point);
  const node={id:uid(),createdAt:item.createdAt||undefined,title:item.name,prompt:item.name,status:'asset',assets:[]};
  let title='图片素材';
  if(item.type==='image'){
    let image=structuredClone(item.resource);
    if(!image.key){
      const r=await fetch(image.url);
      if(!r.ok)throw Error('原图读取失败');
      image={...image,...await uploadFile(await r.blob())};
    }
    node.assets.push(image);
  }else if(item.type==='file'){
    node.kind='artifact';
    node.file={...structuredClone(item.resource),name:item.name,ext:item.ext||item.url.split('.').pop().toLowerCase()};
    title=({video:'视频素材',audio:'音频素材',image:'图片素材'})[filePreviewKind(node.file.ext)]||'文件素材';
  }else{
    node.kind='inputText';node.title='Prompt';title='Prompt';
  }
  const lane={id:uid(),code:nextCode(),kind:'upload',title,origin:point,grid:true,importedAt:Date.now(),nodes:[node]};
  state.lanes.push(lane);
  renderBoard();renderPanel();
  animatePlacement(lane);
  if(await save())notice('已添加到画布');
  else notice('节点已添加，工程未保存：'+saveError);
}
viewport.addEventListener('dragover',e=>{
  if(!e.dataTransfer.types.includes('Files')&&!(draggedAsset&&e.dataTransfer.types.includes(canvasAssetDragType)))return;
  e.preventDefault();e.dataTransfer.dropEffect='copy';viewport.classList.add('file-over');
});
viewport.addEventListener('dragleave',e=>{if(!viewport.contains(e.relatedTarget))viewport.classList.remove('file-over');});
// The editor is a modal outside the viewport's drop target.
composer.addEventListener('dragover',e=>{
  if(imageComposer&&e.dataTransfer.types.includes('Files'))e.preventDefault();
});
composer.addEventListener('drop',e=>{
  if(!imageComposer||!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();void attachDraftFiles(Array.from(e.dataTransfer.files));
});
viewport.addEventListener('drop',e=>{
  viewport.classList.remove('file-over');
  if(draggedAsset&&e.dataTransfer.types.includes(canvasAssetDragType)){
    e.preventDefault();
    const item=draggedAsset,p=pointerAt(e),point=worldAt(p.x,p.y);
    finishAssetDrag();
    void placeLibraryAsset(item,point).catch(error=>notice('添加资产失败：'+error.message));
    return;
  }
  if(!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();const files=Array.from(e.dataTransfer.files);
  if(state.draft&&e.target.closest('#composer')){void attachDraftFiles(files);return;}
  const p=pointerAt(e);void placeCanvasFiles(files,worldAt(p.x,p.y));
});

function coveredCanvasWidth(view){
  return assetPanel.inert?0:clamp(assetPanel.getBoundingClientRect().right-view.left,0,view.width);
}
function visibleCanvasCenter(){
  const view=viewport.getBoundingClientRect();
  return {x:(coveredCanvasWidth(view)+view.width)/2,y:view.height/2};
}
function centerPoint(){return worldAt(viewport.clientWidth*.48,viewport.clientHeight*.4);}
function openCanvasText(point,id=null){
  if(!textDraft){
    textDraft={point:{...point},id};
    textInput.value=id?findNode(id).node.prompt:'';
    $('saveCanvasText').disabled=!textInput.value.trim();
    textEditor.hidden=false;
    positionPopups();revealPopup(textEditor,point);
  }
  textInput.focus({preventScroll:true});
}
function editCanvasText(id){
  if(findNode(id)?.node.kind!=='canvasText')return;
  closeMenu();openCanvasText(position(id),id);
}
function closeCanvasText(){
  textDraft=null;textEditor.hidden=true;textInput.value='';
  viewport.focus({preventScroll:true});
}
$('cancelCanvasText').onclick=closeCanvasText;
textInput.oninput=()=>{$('saveCanvasText').disabled=!textInput.value.trim();};
textEditor.onkeydown=event=>{
  if(event.isComposing)return;
  if(event.key==='Escape'){
    event.preventDefault();event.stopPropagation();closeCanvasText();
  }else if(event.key==='Enter'&&(event.metaKey||event.ctrlKey)){
    event.preventDefault();textEditor.requestSubmit();
  }
};
function addCanvasText(content,point){
  const node={id:uid(),createdAt:Date.now(),kind:'canvasText',title:'文本',prompt:content,status:'asset',assets:[]};
  state.lanes.push({id:uid(),code:nextCode(),kind:'upload',title:'文本',origin:point,grid:true,nodes:[node]});
  state.positions[node.id]=point;
  if(!state.draft)state.selected=[{id:node.id,index:0}];
}
textEditor.onsubmit=event=>{
  event.preventDefault();
  const content=textInput.value;
  if(!textDraft||!content.trim())return;
  const {id,point}=textDraft;
  closeCanvasText();
  if(id){
    const existing=findNode(id)?.node;
    if(!existing)return;
    existing.prompt=content;
  }else{
    addCanvasText(content,point);
  }
  update();
};
const toolHighlight=document.createElement('span');
toolHighlight.className='tool-highlight';toolHighlight.setAttribute('aria-hidden','true');
document.querySelector('.bottom nav').prepend(toolHighlight);
const toolHighlightSpring=axis(0,380,28);
let highlightedTool,toolHighlightFrame=0,toolHighlightTime=0;
function paintToolHighlight(){
  toolHighlight.style.transform='translateY('+toolHighlightSpring.value.toFixed(2)+'px)';
}
function animateToolHighlight(now){
  const dt=toolHighlightTime?Math.min((now-toolHighlightTime)/1000,1/30):1/60;
  toolHighlightTime=now;
  advance(toolHighlightSpring,dt);
  paintToolHighlight();
  if(settled(toolHighlightSpring)){
    finishToolHighlight();
    return;
  }
  toolHighlightFrame=requestAnimationFrame(animateToolHighlight);
}
function finishToolHighlight(){
  cancelAnimationFrame(toolHighlightFrame);
  toolHighlightFrame=toolHighlightTime=0;
  toolHighlightSpring.value=toolHighlightSpring.target;
  toolHighlightSpring.velocity=0;
  paintToolHighlight();
}
reducedWireMotion.addEventListener('change',event=>{if(event.matches)finishToolHighlight();});
function updateToolSelection(){
  let active=hand||space?'hand':textTool?'textTool':'pointer';
  if(!assetPanel.inert)active=assetPanel.dataset.mode==='pinterest'?'pinterestToggle':'assetToggle';
  if(insertMotion.isOpen)active='blank';
  viewport.classList.toggle('text-tool',active==='textTool');
  for(const id of ['pinterestToggle','assetToggle','pointer','hand','textTool','blank']){
    $(id).classList.toggle('active',id===active);
    if(id==='pointer'||id==='hand'||id==='textTool')$(id).setAttribute('aria-pressed',String(id===active));
  }
  if(active===highlightedTool)return;
  toolHighlightSpring.target=$(active).offsetTop;
  if(!highlightedTool||reducedWireMotion.matches)finishToolHighlight();
  else if(!toolHighlightFrame)toolHighlightFrame=requestAnimationFrame(animateToolHighlight);
  highlightedTool=active;
}
updateToolSelection();
function setHand(value){
  if(value||space)resetCardMagnets();
  hand=value;viewport.classList.toggle('hand',hand||space);
  updateToolSelection();
}
function chooseCanvasTool(value){
  textTool=false;
  if(!assetPanel.inert)setAssetsOpen(false);
  setHand(value);viewport.focus({preventScroll:true});
}
for(const [button,value] of [[$('pointer'),false],[$('hand'),true]])button.onclick=()=>chooseCanvasTool(value);
function chooseTextTool(){
  if(textDraft){textInput.focus({preventScroll:true});return;}
  closeCanvasMenus();
  if(!assetPanel.inert)setAssetsOpen(false);
  textTool=!textTool;setHand(false);viewport.focus({preventScroll:true});
}
$('textTool').onclick=chooseTextTool;
function placeCanvasText(point){
  textTool=false;setHand(false);
  openCanvasText(point);
}
$('newNode').onclick=()=>{closeCanvasMenus();if(state.draft){revealPopup(composer,state.draft);$('prompt').focus();}else beginDraft(centerPoint(),state.selected.filter(resolveReference));};

$('zoomIn').onclick=()=>zoomTo(camera.z*1.2);$('zoomOut').onclick=()=>zoomTo(camera.z/1.2);
$('zoom').onclick=()=>zoomTo(1);$('fit').onclick=()=>fit();
$('tidyBoard').onclick=tidyBoard;
document.querySelector('.bottom').addEventListener('click',e=>{
  if(e.detail>0&&e.target.closest('nav button:not(#assetToggle),.zoom-tools button'))viewport.focus({preventScroll:true});
});

// A pinch can land on floating controls or panels above the viewport.
const zoomGestureOptions={capture:true,passive:false};
document.addEventListener('wheel',e=>{
  if(e.ctrlKey||e.metaKey)e.preventDefault();
},zoomGestureOptions);
let trackpadPinch=null;
document.addEventListener('gesturestart',e=>{
  e.preventDefault();
  trackpadPinch=null;
  if(touches.size||!viewport.contains(e.target)||e.target.closest('.popup'))return;
  if(conversationMotion.isOpen)closeCanvasMenus();
  resetCardMagnets();
  const point=Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)?pointerAt(e):canvasPointer;
  trackpadPinch={zoom:camera.z,point};
},zoomGestureOptions);
document.addEventListener('gesturechange',e=>{
  e.preventDefault();
  if(trackpadPinch)zoomTo(trackpadPinch.zoom*e.scale,trackpadPinch.point??undefined,true);
},zoomGestureOptions);
document.addEventListener('gestureend',e=>{
  e.preventDefault();
  trackpadPinch=null;
},zoomGestureOptions);

viewport.addEventListener('wheel',e=>{
  if(e.target.closest('.popup'))return;
  if(conversationMotion.isOpen)closeCanvasMenus();
  resetCardMagnets();
  e.preventDefault();
  // Trackpads can emit large integer deltas too. Only an explicit zoom gesture changes scale.
  const unit=e.deltaMode===1?16:e.deltaMode===2?viewport.clientHeight:1;
  const dx=e.deltaX*unit,dy=e.deltaY*unit;
  if(e.ctrlKey||e.metaKey){
    if(!trackpadPinch)zoomTo(camera.z*Math.exp(-clamp(dy,-140,140)*.006),pointerAt(e),true);
    return;
  }
  camera.x-=e.shiftKey&&!dx?dy:dx;camera.y-=e.shiftKey?0:dy;
  scheduleCameraPaint();settlePan();scheduleCameraSave();
},{passive:false});
function openFromPort(id){
  const p=endpoint(id,'bottom');if(p)openSourceActions(id,{x:p.x+14,y:p.y+32});
}
$('nodes').addEventListener('click',e=>{
  const el=e.target.closest('.card');if(!el)return;
  const control=e.target.closest('[data-turn-control]');
  if(control){void controlTurn(el,control.dataset.turnControl);return;}
  const check=e.target.closest('[data-recompose]');
  if(check){
    const hit=findNode(el.dataset.node);
    const spec=hit?.lane.expansions?.[hit.node.turnId],asset=hit?.node.assets[hit.node.activeAsset||0];
    const key=Object.keys(spec?.results||{}).find(k=>spec.results[k].key===asset?.key)
      ||hit?.node.expansionIssue?.rawKey||(Object.keys(spec?.rejected||{}).length===1?Object.keys(spec.rejected)[0]:null);
    if(!key||check.disabled)return;
    showDialog('重新合成扩图','<form id="joinForm"><p>锁定原图，在本机按侧补画接缝，复用已有生成图。若接缝检查未通过，会保留当前图片。</p>'+
      '<label><input type="checkbox" name="margins"> 重绘浅色边框</label><div class="project-actions">'+
      '<button class="project-primary" type="submit">开始合成</button><button class="dialog-secondary" type="button">取消</button></div>'+
      '<p role="status"></p></form>','canvas-dialog project-dialog');
    const form=$('joinForm'),submit=form.querySelector('[type=submit]'),status=form.querySelector('[role=status]');
    form.margins.checked=Boolean(spec.replaceMargins);
    form.querySelector('[type=button]').onclick=()=>$('modal').close();
    form.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      submit.disabled=true;status.textContent='正在本机按侧补画并检查接缝…';
      try{
        const replaceMargins=form.margins.checked;
        const value=await finishExpansion({...spec,replaceMargins},key);
        spec.replaceMargins=replaceMargins;
        if(value.issue)(spec.rejected||={})[key]={...value,rawKey:key};
        else{
          if(spec.rejected)delete spec.rejected[key];
          spec.results[key]={...value,expansionVersion:3};
        }
        await refreshLane(hit.lane);update(true);
        if(form.isConnected)$('modal').close();
        notice(value.issue?'旧图已保留。'+value.issue:'已按原图重新合成');
      }catch(error){status.textContent=error.message;}
      finally{submit.disabled=false;}
    };return;
  }
  if(e.target.closest('[data-redo]')){
    void openGenerationRedo(el.dataset.node).catch(e=>notice(e.message));
    return;
  }
  const guide=e.target.closest('[data-guide]');
  if(guide){
    if(state.draft){notice('先发送或关闭当前草稿，再补充要求');return;}
    const lane=state.lanes.find(l=>l.id===el.dataset.lane);
    const p=position(el.dataset.node);
    beginDraft({x:p.x+WIDTH+24,y:p.y},[],null,null,{laneId:lane.id,threadId:lane.threadId,turnId:guide.dataset.guide,nextRound:false});
    return;
  }
  if(e.target.closest('.progress-toggle')){
    const lane=state.lanes.find(l=>l.id===el.dataset.lane);
    const turnId=lane&&allBoardNodes(lane).find(n=>n.id===el.dataset.node)?.turnId;
    if(!turnId)return;
    showTurnControls(el);
    const open=expandedProgress.get(lane)!==turnId;
    if(open)expandedProgress.set(lane,turnId);else expandedProgress.delete(lane);
    el.querySelector('.progress-toggle').setAttribute('aria-expanded',String(open));
    el.querySelector('.progress-details').hidden=!open;
    return;
  }
  if(e.target.closest('[data-video-play],.video-stage video:not([controls])')){
    el.querySelector('video').play().catch(()=>notice('视频无法播放，可打开详情下载原文件。'));
    return;
  }
  const id=el.dataset.node;
  if(e.target.closest('[data-detail]'))detail(id);
  if(e.detail===0&&e.target.closest('.port'))openFromPort(id);
});
$('nodes').addEventListener('error',e=>{
  if(e.target.matches('.file-image-preview'))e.target.hidden=true;
},true);
for(const event of ['play','pause','ended']){
  $('nodes').addEventListener(event,e=>{
    if(e.target.matches('.video-stage video')){
      const video=e.target;
      video.controls=!video.ended;
      video.parentElement.querySelector('[data-video-play]').hidden=video.controls;
    }
  },true);
}
const marquee=document.createElement('div');
marquee.className='selection-box';marquee.hidden=true;viewport.append(marquee);
function highlightSelection(refs){
  const ids=new Set(refs.map(r=>r.id));
  for(const [id,el] of elements)el.classList.toggle('selected',ids.has(id)||id===state.parent);
  highlightOutgoingEdges(ids);
}
function boxSelection(g,p){
  const left=Math.min(g.start.x,p.x),top=Math.min(g.start.y,p.y);
  const right=Math.max(g.start.x,p.x),bottom=Math.max(g.start.y,p.y);
  Object.assign(marquee.style,{left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
  marquee.hidden=false;
  const a=worldAt(left,top),b=worldAt(right,bottom);
  const refs=g.multi||state.draft?[...state.selected]:[],seen=new Set(refs.map(r=>r.id));
  g.limited=false;
  for(const [id,el] of elements){
    if(seen.has(id)||el.matches('.pending-card,.delivery-card'))continue;
    const pos=position(id);
    if(!pos||pos.x>b.x||pos.y>b.y||pos.x+WIDTH<a.x||pos.y+cardHeight(id)<a.y)continue;
    const n=findNode(id)?.node;
    if(!n||(state.draft&&!resolveReference({id,index:n.activeAsset||0})))continue;
    if(state.draft&&refs.length>=12){g.limited=true;continue;}
    refs.push({id,index:n.activeAsset||0});
  }
  highlightSelection(refs);
  return refs;
}
function startDragCopy(g){
  const members=[],nodes=[];
  for(const {id,x,y} of g.members){
    const hit=findNode(id);
    if(!hit||!nodeElement(id)?.querySelector('.card-surface'))continue;
    const node=copyAssetNode(hit.lane,hit.node);
    nodes.push(node);members.push({id:node.id,x,y});
    placeNode(node.id,x,y);
    const border=state.nodeBorderColors?.[id];
    if(border)state.nodeBorderColors[node.id]=border;
    if(id===g.id)g.copyId=node.id;
  }
  if(!nodes.length)return false;
  g.copyLane={id:uid(),code:nextCode(),kind:'upload',title:'节点副本',grid:true,origin:{...g.origin},pinned:nodes.map(n=>n.id),nodes};
  g.previousSelection=state.selected;
  state.lanes.push(g.copyLane);
  state.selected=nodes.map(n=>({id:n.id,index:n.activeAsset||0}));
  g.members=members;renderBoard();renderPanel();
  g.el=nodeElement(g.copyId);
  return true;
}
function clearGesture(keepCopy=false){
  imageLens.reset();
  if(gesture?.geometryFrame){
    cancelAnimationFrame(gesture.geometryFrame);
    updateDragGeometry(gesture);
  }
  if(gesture?.copyLane&&!keepCopy){
    state.lanes=state.lanes.filter(l=>l!==gesture.copyLane);
    for(const {id} of gesture.members){
      delete state.positions[id];
      if(state.nodeBorderColors)delete state.nodeBorderColors[id];
    }
    state.selected=gesture.previousSelection;update();
  }
  if(!marquee.hidden){marquee.hidden=true;highlightSelection(state.selected);}
  if(gesture?.el)gesture.el.classList.remove('dragged','wire-source');
  const pan=gesture?.kind==='pan'?gesture:null;
  gesture=null;previewEnd=null;viewport.classList.remove('wiring','grabbing');
  if(pan){
    if(cameraFrame)syncCamera();
    if(pan.moved||cameraSaveTimer)scheduleCameraSave();
    settlePan();
  }else{
    if(readyLanes.size)scheduleHistoryPaint();
    if(draftPlane)drawDraftEdges();
  }
}
const touches=new Map();
let lastTap=null;
function resizeLane(lane,side,box,width){
  const w=clamp(width,laneWidth(3),laneWidth(6));
  lane.frameWidth=w;lane.grid=true;lane.tidied=true;
  lane.origin={x:(side==='left'?box.x+box.w-w:box.x)+groupPad.x,y:box.y+groupPad.top};
  lane.pinned=(lane.pinned||[]).filter(id=>collectionForNode.has(id));
  arrangeGroups();
}
$('groups').addEventListener('keydown',e=>{
  const side=e.target.dataset.resizeLane;
  if(!side||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  const lane=state.lanes.find(l=>l.id===e.target.closest('[data-group]').dataset.group);
  const box=groupBounds(lane);
  const delta=(e.key==='ArrowRight'?1:-1)*(side==='right'?1:-1);
  resizeLane(lane,side,box,laneWidth(e.key==='Home'?3:e.key==='End'?6:laneColumns(lane)+delta));
  if(state.relatedLayout)layoutRelatedGroups(lane);
  save();
});
viewport.addEventListener('pointerdown',e=>{
  if(e.button!==0 && e.button!==1)return;
  if(e.target===cutDraftWire)return;
  const p=pointerAt(e),target=e.target,el=target.closest('.card'),id=el?.dataset.node;
  if(e.button===0&&openTurnControls&&!el?.querySelector('.turn-progress'))showTurnControls(null);
  const side=target.closest('[data-resize-lane]')?.dataset.resizeLane;
  if(side&&!gesture&&e.button===0){
    const lane=state.lanes.find(l=>l.id===target.closest('[data-group]').dataset.group);
    gesture={kind:'resizeLane',lane,side,box:groupBounds(lane),start:p,pointer:e.pointerId};
    viewport.setPointerCapture(e.pointerId);e.preventDefault();return;
  }
  const groupId=target.closest('[data-collection]')?.dataset.collection;
  const collection=!state.draft&&state.collections?.find(g=>g.id===groupId);
  const draftGrip=target.closest('.draft-head')&&!target.closest('button,select');
  if(target.closest('.popup')&&!draftGrip)return;
  if(e.button===0&&!hand&&!space&&!e.altKey&&target.closest(cardCaption)){
    if(!target.closest('[data-detail]'))e.preventDefault();
    lastTap=null;return;
  }
  if(e.button===0&&!hand&&!space)bringLaneForward(el?.dataset.lane||target.closest('[data-group]')?.dataset.group);
  if(target.closest('.file-download,.pin-media :is(a,button),[data-video-play],.audio-controls,.progress-heading,.guide-notes,.doc-next'))return;
  if(!e.altKey&&target.closest('.pin-media video,.video-stage'))return;
  if(target.closest('.turn-controls'))return;
  if(target.closest('.group-actions,[data-remove-group],[data-rename-thread],[data-fold-lane]'))return;
  if(target.closest('[data-detail],[data-redo],[data-recompose],[data-reply-copy],.reply-svg-copy,.clarification-panel :is(button,textarea)') && !hand && !space)return;
  if(!draftGrip&&e.pointerType!=='touch')viewport.focus({preventScroll:true});
  resetCardMagnets();
  if(e.pointerType==='touch'){
    touches.set(e.pointerId,p);
    if(touches.size===2){
      const [a,b]=[...touches.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
      clearGesture();gesture={kind:'pinch',anchor:worldAt(mid.x,mid.y),z:camera.z,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
      viewport.setPointerCapture(e.pointerId);return;
    }
  }
  if(gesture)return;
  if(!target.closest('#actionMenu'))closeMenu();
  const grip=target.closest('[data-grip]');
  const kind=draftGrip?'draft':hand||space||e.button===1?'pan':collection?'collection':grip?'group':target.closest('.port')?'wire':id?'node':textTool&&viewport.classList.contains('text-tool')?'placeText':e.pointerType==='touch'?'pan':'box';
  if(kind==='draft'&&busy)return;
  const origin=kind==='node'?position(id):kind==='draft'?state.draft:camera;
  gesture={kind,id,el,start:p,origin:{x:origin.x,y:origin.y},moved:false,multi:e.shiftKey||e.metaKey||e.ctrlKey,pointer:e.pointerId};
  gesture.copy=kind==='node'&&e.altKey&&!state.draft&&Boolean(el?.querySelector('.card-surface'));
  if(kind==='collection')selectCollection(collection);
  if(kind==='node'||kind==='collection'){
    if(kind==='node'&&e.pointerType==='touch'){
      const press=gesture;
      imageLens.arm(e,()=>{
        if(gesture!==press||press.moved||touches.size!==1)return false;
        press.kind='lens';lastTap=null;
        return true;
      });
    }
    const ids=kind==='collection'?collection.members:!state.draft&&state.selected.some(r=>r.id===id)?state.selected.map(r=>r.id):[id];
    gesture.members=ids.filter(key=>position(key)).map(key=>({id:key,...position(key)}));
  }
  if(kind==='group'){
    const l=state.lanes.find(x=>x.id===grip.closest('[data-group]').dataset.group);
    gesture.lane=l;gesture.anchor={...(l.origin||{x:0,y:0})};
    gesture.members=(state.relatedLayout||inlineRows.has(l)?laneContents(l):allBoardNodes(l)).map(n=>({id:n.id,...position(n.id)}));
  }
  if(kind==='wire'){
    gesture.refs=refsFor(id);
    el.classList.add('wire-source');viewport.classList.add('wiring');previewEnd=worldAt(p.x,p.y);
  }
  viewport.setPointerCapture(e.pointerId);
  e.preventDefault();
});
viewport.addEventListener('pointermove',e=>{
  const g=gesture,p=pointerAt(e);if(touches.has(e.pointerId))touches.set(e.pointerId,p);
  canvasPointer=p;
  if(!g){showDraftWireCut(e,p);aimCardMagnet(e,p);return;}
  if(!cutDraftWire.hidden)cutDraftWire.hidden=true;
  if(g.kind==='pinch'){
    if(touches.size<2)return;const [a,b]=[...touches.values()];
    camera.z=clamp(g.z*Math.hypot(a.x-b.x,a.y-b.y)/g.d,.1,MAX_ZOOM);
    camera.x=(a.x+b.x)/2-g.anchor.x*camera.z;camera.y=(a.y+b.y)/2-g.anchor.y*camera.z;
    prepareOverviewZoom();syncCamera();return;
  }
  if(g.pointer!==e.pointerId)return;
  if(g.kind==='lens'){imageLens.move(e);return;}
  const dx=p.x-g.start.x,dy=p.y-g.start.y;
  if(!g.moved && Math.hypot(dx,dy)<3)return;
  if(!g.moved&&e.pointerType==='touch')imageLens.reset();
  if(!g.moved&&g.copy&&!startDragCopy(g)){clearGesture();return;}
  g.moved=true;
  if(g.kind==='resizeLane'){
    resizeLane(g.lane,g.side,g.box,g.box.w+(g.side==='left'?-dx:dx)/camera.z);return;
  }
  if(g.kind==='box'&&!busy)boxSelection(g,p);
  if(g.kind==='pan'){viewport.classList.add('grabbing');camera.x=g.origin.x+dx;camera.y=g.origin.y+dy;scheduleCameraPaint();}
  if(g.kind==='node'||g.kind==='collection'){
    if(g.copyLane)g.copyLane.origin={x:g.origin.x+dx/camera.z,y:g.origin.y+dy/camera.z};
    for(const m of g.members){
      pinNode(m.id);
      placeNode(m.id,m.x+dx/camera.z,m.y+dy/camera.z);
    }
    g.el?.classList.add('dragged');scheduleDragGeometry(g);
  }
  if(g.kind==='group'){
    const x=dx/camera.z,y=dy/camera.z;
    g.lane.origin={x:g.anchor.x+x,y:g.anchor.y+y};
    for(const m of g.members)placeNode(m.id,m.x+x,m.y+y);
    scheduleDragGeometry(g);
  }
  if(g.kind==='wire'){previewEnd=worldAt(p.x,p.y);drawDraftEdges();}
  if(g.kind==='draft'){state.draft={...state.draft,x:g.origin.x+dx/camera.z,y:g.origin.y+dy/camera.z};positionPopups();drawDraftEdges();}
});
viewport.addEventListener('pointerup',e=>{
  touches.delete(e.pointerId);
  const g=gesture;if(!g)return;
  if(g.kind==='pinch'){clearGesture();save();return;}
  if(g.pointer!==e.pointerId)return;
  if(g.kind==='lens'){clearGesture();return;}
  if(g.kind==='pan'&&g.moved){
    clearGesture(true);lastTap=null;return;
  }
  const p=pointerAt(e),point=worldAt(p.x,p.y),under=document.elementFromPoint(e.clientX,e.clientY);
  if(g.kind==='box'&&g.moved&&!busy){
    state.selected=boxSelection(g,p);
    if(state.draft&&state.selected.some(r=>['upload','real'].includes(findNode(r.id)?.lane.kind)))state.engine='real';
    clearGesture();lastTap=null;update();if(g.limited)notice('一次最多引用 12 个素材');return;
  }
  clearGesture(true);
  if(g.kind==='resizeLane'){
    if(g.moved&&state.relatedLayout)layoutRelatedGroups(g.lane);
    save();return;
  }
  if(g.kind==='placeText'){
    if(!g.moved)placeCanvasText(point);
    return;
  }
  if(g.kind==='wire'){
    if(state.draft&&under?.closest('#composer')){
      selectRef(g.id,findNode(g.id).node.activeAsset||0,true);
    }else if(!g.moved)openFromPort(g.id);
    else if(viewport.contains(under)){
      const target=under?.closest('.card')?.dataset.node;
      if(!target&&!state.draft&&!busy)beginDraft(point,g.refs,null,g.id);
      else openSourceActions(g.id,point,target);
    }
  }
  if(g.kind==='node'&&!g.moved&&g.el.querySelector('.turn-progress'))showTurnControls(g.el);
  if(g.kind==='node'&&!g.moved&&!g.el.matches('.pending-card,.delivery-card')){
    const n=findNode(g.id).node,idx=n.activeAsset||0;
    const now=performance.now();
    // Pointer capture can retarget the native dblclick to the empty viewport.
    // Resolve the same node as the first tap before a blank draft can open.
    if(!g.multi&&lastTap?.id===g.id&&now-lastTap.at<420&&Math.hypot(p.x-lastTap.x,p.y-lastTap.y)<14){
      lastTap=null;
      if(n.kind==='canvasText')editCanvasText(g.id);
      else if(n.assets.length||n.pin?.type==='image')editImage(g.id,idx);
      else detail(g.id);
      return;
    }
    lastTap={id:g.id,at:now,x:p.x,y:p.y};
    if(!state.draft){
      const others=g.multi?state.selected.filter(r=>r.id!==g.id):[];
      state.selected=g.multi&&others.length!==state.selected.length?others:[...others,{id:g.id,index:idx}];
      highlightSelection(state.selected);save();
      // Messages follow image selection. File summaries and retry cards keep direct access.
      if(!g.multi&&!g.copy&&(n.file||n.expansionIssue)&&readMessage(g.id))lastTap=null;
      return;
    }
    if(n.assets.length||(g.multi||state.draft)&&resolveReference({id:g.id,index:idx})){
      if(!state.draft&&!g.multi)state.selected=[];
      selectRef(g.id,idx);
    }else if(e.pointerType==='touch'&&document.activeElement!==g.el){g.el.focus({preventScroll:true});}
    else detail(g.id);
  }else lastTap=null;
  if((g.kind==='box'||g.kind==='pan')&&!g.moved&&!g.multi&&!state.draft&&!hand&&!space){state.selected=[];update();}
  save();
});
viewport.addEventListener('pointerleave',()=>{canvasPointer=null;cutDraftWire.hidden=true;releaseCardMagnet();});
viewport.addEventListener('pointercancel',e=>{touches.delete(e.pointerId);clearGesture();save();});
viewport.addEventListener('dblclick',e=>{
  if(textDraft||document.querySelector('dialog[open]')||e.target.closest('.file-download,.pin-media :is(video,a,button),.video-stage,.audio-controls,.doc-next,[data-reply-copy],.reply-svg-copy,.clarification-panel :is(button,textarea)'))return;
  const card=e.target.closest('.card');
  if(card&&e.target.closest('.pic')){
    const n=findNode(card.dataset.node)?.node;
    if(n?.kind==='canvasText')editCanvasText(n.id);
    else if(n?.assets.length||n?.pin?.type==='image')editImage(n.id,n.activeAsset||0);
    else if(n)detail(n.id);
    return;
  }
  if((e.target.matches('.group-frame')||!e.target.closest('.card,.popup,[data-group],[data-collection]'))&&!state.draft){const p=pointerAt(e);beginDraft(worldAt(p.x,p.y));}
});
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]')||e.isComposing)return;
  if(coachPanel?.key(e))return;
  if(e.key==='Escape'){if(gesture)clearGesture();else if(pendingMenu)closeMenu();else if(textDraft)closeCanvasText();else if(textTool)chooseCanvasTool(false);else if(state.draft)cancelDraft();return;}
  if(e.defaultPrevented||e.target.closest('input,textarea,select,video,[data-video-play],.audio-controls,.doc-next,[contenteditable]'))return;
  if(!e.repeat&&(e.metaKey||e.ctrlKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='z'&&nodeUndo.length&&!state.draft&&!busy&&!gesture){
    e.preventDefault();undoNodeRemoval();return;
  }
  if(!e.repeat&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&(e.key==='Delete'||e.key==='Backspace')&&removeSelectedNodes()){
    e.preventDefault();return;
  }
  if(e.metaKey||e.ctrlKey||e.altKey)return;
  if(e.code==='Space'){
    if(e.target!==document.body&&(!viewport.contains(e.target)||e.target.closest('button,a[href],.popup')))return;
    e.preventDefault();
    const focusId=e.target.closest('.card')?.dataset.node;
    const id=focusId||(!state.draft&&state.selected.length===1?state.selected[0].id:null);
    if(!e.shiftKey&&!gesture&&!pendingMenu&&id&&nodeElement(id)?.querySelector('.pic > :is(.textpic:not(.artifact-card),.file-summary,img:not(.doc-cover),.clarification-panel,.pin-media)')){
      if(!e.repeat){lastTap=null;previewNode(id);}
      return;
    }
    if(!space){viewport.focus({preventScroll:true});space=true;setHand(hand);}
    return;
  }
  if(e.key.toLowerCase()==='v')chooseCanvasTool(false);
  if(e.key.toLowerCase()==='h')chooseCanvasTool(true);
  if(e.key.toLowerCase()==='t'&&!e.repeat)chooseTextTool();
  if(e.key.toLowerCase()==='f'){
    if(conversationMotion.isOpen)closeCanvasMenus();
    fit();
  }
  if(e.key==='Enter'&&e.target.matches('.card')){
    const id=e.target.dataset.node;
    if(findNode(id)?.node.kind==='canvasText')editCanvasText(id);else openFromPort(id);
  }
  if(e.key==='Enter'&&e.target===viewport&&viewport.classList.contains('text-tool'))placeCanvasText(centerPoint());
});
document.addEventListener('keyup',e=>{if(e.code==='Space'&&space){e.preventDefault();space=false;setHand(hand);}},true);
window.addEventListener('blur',()=>{
  if(conversationMotion.isOpen||conversationMenuTimer)closeCanvasMenus();
  resetCardMagnets();space=false;setHand(hand);trackpadPinch=null;touches.clear();clearGesture();
});
window.addEventListener('resize',()=>{
  sizePrompt();syncCamera();drawEdges();
  if(conversationPreview){previewConversation(conversationPreview.laneId,conversationPreview.overview);return;}
  if(state.draft)revealPopup(composer,state.draft);
  if(textDraft)revealPopup(textEditor,textDraft.point);
});
function gptChatLink(lane,menuLink=false){
  if(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(lane.shareId))return '<a class="subtle" target="_blank" rel="noopener noreferrer" href="https://chatgpt.com/share/'+lane.shareId+'">打开分享页 ↗</a>';
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(lane.gptId))return '';
  return '<a class="'+(menuLink?'gpt-menu-link':'subtle')+'" target="_blank" rel="noopener noreferrer" href="https://chatgpt.com/c/'+lane.gptId+'">在 ChatGPT 打开原对话 ↗</a>';
}
async function loadGPTSnapshot(lane){
  const {rounds,images}=await api('gpt-history',{id:lane.gptId});
  const storedAssets={};
  for(const key of images)storedAssets[key]=await uploadFile(await api('gpt-image',{id:lane.gptId,key}));
  showGPTRecord(lane,{rounds,storedAssets});
}
async function saveGPTImages(record){
  const storedAssets={...record.storedAssets};
  for(const [key,blob] of Object.entries(record.files||{})){
    if(!storedAssets[key])storedAssets[key]=await uploadFile(blob);
  }
  return {...record,storedAssets};
}
function showGPTRecord(lane,record){
  const importedAt=Date.now();
  lane.nodes=record.rounds.map(t=>{
    const assets=t.assets.map(key=>record.storedAssets?.[key]).filter(Boolean);
    const label=(t.title||t.prompt||t.reply||'图片').split('\n')[0];
    const turnId=Object.hasOwn(t,'sourceTurn')?t.sourceTurn:t.turnId;
    return {id:lane.id+'_'+t.turnId,turnId,createdAt:t.createdAt||importedAt,kind:t.kind,file:t.file,title:label.slice(0,42),prompt:t.prompt,reply:t.reply,missing:t.missing,assets,status:'completed'};
  });
}
const activeShareImports=new WeakSet();
async function readShareIntoLane(lane){
  if(activeShareImports.has(lane))return;
  activeShareImports.add(lane);
  lane.shareImport={};update();
  try{
    const record=await api('gpt-share',{url:'https://chatgpt.com/share/'+lane.shareId});
    if(!state.lanes.includes(lane))return;
    lane.origin={...(position(lane.id+'~pending~import')||lane.origin)};
    showGPTRecord(lane,record);lane.title=record.title;delete lane.shareImport;
    renderBoard();renderPanel();
    if(!await save())throw Error('画布保存失败，请重试。');
    const files=Object.keys(record.storedAssets).length;
    notice('对话已导入'+(files?' · 已保存 '+files+' 张图片':'')+(record.missingCount?' · '+record.missingCount+' 个附件未能读取':''));
  }catch(error){
    if(state.lanes.includes(lane)){lane.shareImport={error:error.message||'请检查网络并重试。'};update();}
  }finally{activeShareImports.delete(lane);}
}
async function openBoard(){
  const originalSeed={A1:[0,68],A2:[292,10],A3:[583,42],B1:[-8,388],B2:[314,331],C1:[880,224]};
  for(const [id,[x,y]] of Object.entries(originalSeed)){
    const p=position(id);if(p?.x===x&&p.y===y&&findNode(id)?.lane.kind==='demo')state.positions[id]={x:INITIAL[id][0],y:INITIAL[id][1]};
  }
  const migrate=state.lanes.filter((l,li)=>l.threadId&&!l.grid&&!l.startTurn&&l.nodes.length&&
    l.nodes.every((n,i)=>{const p=position(n.id);return !p||p.x===i*(WIDTH+78)&&p.y===li*325+55;}));
  let nextX=state.lanes.filter(l=>!migrate.includes(l)).reduce((x,l)=>{const b=groupBounds(l);return Math.max(x,b.x+b.w+100);},0);
  for(const l of state.lanes){
    if(l.threadId&&l.generation?.status==='interrupted')l.generation.status='confirming';
    expandImages(l);
    if(migrate.includes(l)){
      l.grid=true;l.origin={x:nextX,y:55};nextX+=Math.min(3,l.nodes.length)*(WIDTH+66)+100;
    }
  }

  renderBoard();renderPanel();if(firstVisit)fit(true);else syncCamera();
  scheduleTurnActivity(0);
  if($('boardLoad').dataset.missing)notice('链接中的工程未找到，已打开项目库中最近的画布。');
  for(const lane of state.lanes)if(lane.shareImport&&!lane.shareImport.error)void readShareIntoLane(lane);
  const oldImport=state.lanes.some(l=>l.threadId&&l.nodes.some(n=>n.turnId&&!n.kind&&n.id.startsWith(l.id+'_')));
  if(oldImport||state.lanes.some(l=>l.threadId&&(!l.clarificationsSynced||!l.lastRunAt||l.startTurn||l.sources?.length||l.generation||l.pendingText||l.queued?.length)))void sync();
  if(pageUrl.searchParams.has('source')){
    const id=new URLSearchParams(pageUrl.hash.slice(1)).get('share');
    const url=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)?'https://chatgpt.com/share/'+id:'';
    openAdd(pageUrl.searchParams.get('source'),url);
    if(url)pageUrl.hash='';
    pageUrl.searchParams.delete('source');history.replaceState(null,'',pageUrl);
  }
}
startCoach();
openBoard();
if(managedBoard){
  const {mountUpdates}=await import('./team-updates.js');
  mountUpdates({api,notice,info:managedBoard,project:()=>({project:projectId,revision:projectMeta.revision}),
    save:async()=>{
      flushScheduledSave();
      if(saving)await saving;
      return !saving&&!saveError&&!cameraSaveTimer&&!promptSaveTimer;
    },
    waiting:()=>{
      if(textDraft||!nameEdit.hidden)return '请先完成当前文字编辑';
      for(const [id,draft] of clarificationDrafts){
        if(!draft.submitted&&draft.answers.some(Boolean)&&findNode(id)?.node.clarification?.status==='open')
          return '请先处理尚未提交的回答';
      }
      if($('voiceInput').getAttribute('aria-pressed')==='true')return '请先完成语音输入';
      if(busy||switching||gesture||assetLoads||loadingAttachments.has(state.draft)||sweeping||readyLanes.size||
        state.lanes.some(l=>activeShareImports.has(l)||historyJobs.has(l)||composingTurns.has(l)||
          conversationRunning(l)||l.pendingText||l.queued?.length))return '正在等待画板任务完成';
      return '';
    }
  });
}
