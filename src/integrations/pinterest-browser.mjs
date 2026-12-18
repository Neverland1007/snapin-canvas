import {sidebarContext,releaseContext,startLogin,finishLogin,loginOpen,profileChange,surfaceScale} from './pinterest-session.mjs';
import {randomUUID} from 'node:crypto';
import {once,EventEmitter} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const home='https://www.pinterest.com/';
const sessions=new Map();
let preparedContextTimer;
const pageZoom=.90;
const runFile=promisify(execFile);
const within=(host,domain)=>host===domain||host.endsWith('.'+domain);
function pinterestURL(value){
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&within(url.hostname,'pinterest.com')?url:null;
  }catch{return null;}
}
const playbackCache=new Map();
function directVideoURL(value){
  if(typeof value!=='string'||!/^https:\/\//i.test(value))return '';
  try{
    const url=new URL(value);
    if(url.hostname.endsWith('.pinimg.com')&&!url.port&&!url.username&&!url.password&&/\.(mp4|webm)$/i.test(url.pathname))return url.href;
  }catch{}
  return '';
}
function pinterestVideoSources(html,id){
  const candidates=[];
  const raw=html.match(/<script\b[^>]*\bid=["']__PWS_INITIAL_PROPS__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if(raw){
    try{
      const state=JSON.parse(raw).initialReduxState;
      const entries=Object.values(state?.resources?.PinResource||{}).map(entry=>entry?.data);
      for(const record of [state?.pins?.[id],...entries]){
        if(String(record?.id)!==id)continue;
        candidates.push(...Object.values(record.videos?.video_list||{}).map(video=>video?.url));
      }
    }catch{/* Some pages only include the newer Relay data below. */}
  }
  // Story Pins often publish MP4 only in the completed Relay query. Parse its
  // literal JSON arguments and only trust the record for this exact Pin.
  for(const [,script] of html.matchAll(/<script\b[^>]*\bdata-relay-completed-request=["']true["'][^>]*>([\s\S]*?)<\/script>/gi)){
    const args=script.match(/^\s*window\.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__\(([\s\S]*)\);\s*$/)?.[1];
    if(!args)continue;
    try{
      const [,payload]=JSON.parse('['+args+']');
      const record=payload?.data?.v3GetPinQueryv2?.data;
      if(String(record?.entityId)!==id)continue;
      candidates.push(...Object.values(record.videos?.videoList||{}).map(video=>video?.url));
      for(const page of record.storyPinData?.pages||[]){
        for(const block of page?.blocks||[]){
          const video=block?.videoDataV2;
          candidates.push(video?.videoList720P?.v720P?.url,...Object.values(video?.videoList||{}).map(entry=>entry?.url));
        }
      }
    }catch{/* Other Relay calls can contain unrelated data. */}
  }
  const direct=candidates.map(directVideoURL).find(Boolean)||'';
  const master=candidates.find(url=>typeof url==='string'&&/^https:\/\/v\d+\.pinimg\.com\/videos\/iht\/hls\/(?:[a-f0-9]{2}\/){3}[a-f0-9]{32}\.m3u8$/.test(url));
  return {direct,master};
}
export function directPinterestVideo(html,id){
  return pinterestVideoSources(html,id).direct;
}
async function resolvePinterestVideo(html,id){
  const {direct,master}=pinterestVideoSources(html,id);
  if(direct||!master)return direct;
  // Some variants of the same Pin page only advertise HLS. Check that the
  // matching progressive rendition exists before giving it to the player.
  const rendition=master.replace('/iht/hls/','/iht/expMp4/').replace(/\.m3u8$/,'_720w.mp4');
  const probe=await fetch(rendition,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(8000)});
  return probe.ok&&probe.headers.get('content-type')?.split(';')[0]==='video/mp4'?rendition:'';
}
export async function pinterestPlayback(source){
  const id=typeof source==='string'&&source.match(/^https:\/\/www\.pinterest\.com\/pin\/(\d+|e1_[A-Za-z0-9_-]{8,160})\/$/)?.[1];
  if(!id)return {url:''};
  const cached=playbackCache.get(id);
  if(cached&&cached.until>Date.now())return {url:await cached.promise};
  async function findDirectVideo(){
    try{
      // Resolve the file Pinterest publishes for this exact public Pin. The
      // canvas loads that CDN link directly, without relaying the video.
      const reply=await fetch(source,{headers:{accept:'text/html','user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'},
        redirect:'error',signal:AbortSignal.timeout(7500)});
      if(!reply.ok||!reply.body)return '';
      const decoder=new TextDecoder();
      let html='',bytes=0;
      for await(const chunk of reply.body){
        bytes+=chunk.length;
        if(bytes>8*1024*1024)return '';
        html+=decoder.decode(chunk,{stream:true});
      }
      return await resolvePinterestVideo(html+decoder.decode(),id);
    }catch{/* A private Pin or a throttled request can leave only the original link. */}
    return '';
  }
  const entry={until:Date.now()+30000,promise:findDirectVideo()};
  if(playbackCache.size>=128)playbackCache.delete(playbackCache.keys().next().value);
  playbackCache.set(id,entry);
  const url=await entry.promise;
  if(url)entry.until=Date.now()+600000;
  return {url};
}
function size({width,height}){
  const bounded=(n,max)=>Math.max(128,Math.min(max,Math.round(Number(n)||400)));
  return {width:bounded(width,1600),height:bounded(height,2000)};
}
async function startCast(s){
  const density=Math.min(s.dpr,surfaceScale);
  await s.cdp.send('Page.startScreencast',{format:'jpeg',quality:92,maxFramesInFlight:1,sendLastFrame:true,
    maxWidth:Math.round(s.viewport.width*density),maxHeight:Math.round(s.viewport.height*density)});
}
// Keep each frame and its display density together across viewport changes.
function paintOperation(s,work){
  const result=s.paint.then(work);
  s.paint=result.catch(()=>{});
  return result;
}
async function setViewport(s,body){
  const viewport=size(body);
  const dpr=Math.min(3,Math.max(1,Number(body.dpr)||1));
  if(s.viewport?.width===viewport.width&&s.viewport.height===viewport.height&&s.dpr===dpr)return;
  const layout={width:Math.round(viewport.width/pageZoom),height:Math.round(viewport.height/pageZoom)};
  const scale=viewport.width/layout.width;
  if(s.viewport&&!s.paused)await s.cdp.send('Page.stopScreencast');
  s.viewport=null;s.frame=null;
  await s.cdp.send('Emulation.setDeviceMetricsOverride',{...layout,deviceScaleFactor:dpr*scale,mobile:false});
  s.viewport=viewport;s.layout=layout;s.scale=scale;s.dpr=dpr;
  // Size the actual Chrome compositor at Retina density. The emulation
  // override alone only changes the page layout and image selection.
  if(!s.paused)await startCast(s);
  changed(s);
}
function changed(s){
  s.revision++;s.changes.emit('frame');
}
async function close(s){
  if(!sessions.delete(s.id))return;
  clearTimeout(s.idle);
  clearTimeout(s.profileTimer);
  s.changes.emit('frame');
  await profileChange(async()=>{
    if(s.page)await s.page.close().catch(()=>{});
    if(!sessions.size)await releaseContext();
  });
}
function touch(s){
  clearTimeout(s.idle);s.idle=setTimeout(()=>void close(s),90000);
}
async function attach(s){
  const ctx=await sidebarContext();
  const page=ctx.pages().find(p=>p.url()==='about:blank'&&![...sessions.values()].some(other=>other.page===p))||await ctx.newPage();
  s.page=page;
  page.on('framenavigated',frame=>{
    if(frame!==page.mainFrame())return;
    clearTimeout(s.profileTimer);s.profileIssue=false;changed(s);
    const url=pinterestURL(frame.url());
    if(url&&!/^\/(login|signup)(\/|$)/.test(url.pathname))s.url=url.href;
  });
  page.on('response',response=>{
    const path=pinterestURL(page.url())?.pathname;
    if(response.status()!==429||!path||!/^\/[\w.-]+\/(?:_saved\/|_created\/)?$/.test(path)||
       /^\/(?:ideas|search|login|signup|settings)\//.test(path))return;
    const resource=pinterestURL(response.url())?.pathname;
    if(!resource?.includes('/resource/')||!/(?:User|Boards|UserProfile|ProfilePins)Resource\//.test(resource))return;
    clearTimeout(s.profileTimer);
    s.profileTimer=setTimeout(async()=>{
      if(s.page!==page||pinterestURL(page.url())?.pathname!==path)return;
      // Profile endpoints can be throttled while the shell still succeeds.
      // Keep the rendered page and offer a retry without firing more requests.
      s.profileIssue=await page.evaluate(()=>!document.querySelector(
        '[data-test-id*="board-card" i],[data-test-id="board"],a[href*="/pin/"] img'
      )).catch(()=>false);
      changed(s);
    },1500);
  });
  page.on('popup',async popup=>{
    const url=pinterestURL(popup.url());
    await popup.close().catch(()=>{});
    if(url)await page.goto(url.href,{waitUntil:'commit'}).catch(()=>{});
  });
  const cdp=await ctx.newCDPSession(page);
  s.cdp=cdp;
  s.viewport=null;
  s.frame=null;
  s.paused=true;
  cdp.on('Page.screencastFrame',({sessionId,data,metadata})=>{
    void cdp.send('Page.screencastFrameAck',{sessionId}).catch(()=>{});
    if(s.cdp!==cdp||!s.viewport||Math.abs(metadata.deviceWidth-s.layout.width)>2||
      Math.abs(metadata.deviceHeight-s.layout.height)>2||data===s.frame?.image)return;
    s.frame={image:data,width:s.viewport.width,type:'image/jpeg'};
    changed(s);
  });
  await setViewport(s,s.dimensions);
  await page.goto(s.url,{waitUntil:'commit',timeout:24000});
  await startCast(s);
  s.paused=false;
}
async function prepare(){
  await profileChange(async()=>{
    if(loginOpen()||sessions.size)return;
    await sidebarContext();
    clearTimeout(preparedContextTimer);
    preparedContextTimer=setTimeout(()=>void profileChange(async()=>{
      if(!sessions.size)await releaseContext();
    }).catch(()=>{}),20000);
    preparedContextTimer.unref();
  });
  return {};
}
async function open(body){
  clearTimeout(preparedContextTimer);
  const previous=pinterestURL(body.url);
  const url=previous&&previous.pathname!=='/ideas/'?previous.href:home;
  const s={id:randomUUID(),url,dimensions:body,changes:new EventEmitter(),revision:0,paint:Promise.resolve()};
  sessions.set(s.id,s);touch(s);
  try{
    await profileChange(async()=>{if(!loginOpen())await attach(s);});
    return {id:s.id};
  }catch(error){await close(s);throw error;}
}
async function login(){
  await profileChange(async()=>{
    if(loginOpen())return;
    for(const s of sessions.values()){
      const url=pinterestURL(s.page?.url());
      if(url&&!/^\/(login|signup)(\/|$)/.test(url.pathname))s.url=url.href;
      else if(/^\/(login|signup)(\/|$)/.test(new URL(s.url).pathname))s.url=home;
      s.page=s.cdp=null;changed(s);
    }
    await startLogin();
  });
  return {login:true};
}
async function capture(s){
  const revision=s.revision;
  const {data}=await s.cdp.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  return {revision,image:data,width:s.viewport.width,type:'image/png'};
}
function queueWheel(s,x,y,deltaX,deltaY){
  const pending=s.pendingWheel;
  s.pendingWheel={type:'mouseWheel',x,y,deltaX:deltaX+(pending?.deltaX||0),deltaY:deltaY+(pending?.deltaY||0)};
  if(s.wheelWork)return;
  // Keep one Chrome input in flight. Consume any accumulated delta as soon
  // as Chrome accepts it, without adding a round trip through the canvas.
  const {page,cdp}=s;
  s.wheelWork=(async()=>{
    while(s.pendingWheel&&s.cdp===cdp&&!page.isClosed()){
      const event=s.pendingWheel;s.pendingWheel=null;
      await cdp.send('Input.dispatchMouseEvent',event);
    }
  })().catch(()=>{}).finally(()=>{s.wheelWork=null;s.pendingWheel=null;});
}
export async function browsePinterest(body){
  const {action}=body;
  if(action==='prepare')return prepare();
  if(action==='open')return open(body);
  const s=sessions.get(body.id);
  if(!s){if(action==='close')return {};throw Error('Pinterest 浏览已结束，请重新打开侧栏。');}
  touch(s);
  if(action==='close'){await close(s);return {};}
  if(action==='open-profile-in-chrome'){
    const url=pinterestURL(s.page?.url());
    if(!s.profileIssue||!url)throw Error('请先打开 Pinterest 个人页');
    await runFile('/usr/bin/open',['-a','Google Chrome',url.href],{timeout:5000});
    return {};
  }
  if(action==='login')return login();
  if(action==='finish-login'){await profileChange(finishLogin);return {};}
  if(action==='resize')s.dimensions=body;
  if(loginOpen())return {login:true};
  if(!s.page||s.page.isClosed()){
    await profileChange(async()=>{if(sessions.has(s.id)&&!loginOpen()&&(!s.page||s.page.isClosed()))await attach(s);});
  }
  const {page}=s;
  if(!page)return {login:loginOpen()};
  if(!['frame','wheel','move'].includes(action)&&s.wheelWork)await s.wheelWork;
  if(action==='pause'||action==='resume'){
    await paintOperation(s,async()=>{
      const pause=action==='pause';
      if(s.paused===pause)return;
      if(pause)await s.cdp.send('Page.stopScreencast');
      else await startCast(s);
      s.paused=pause;changed(s);
    });
    return {};
  }
  if(action==='frame'){
    if(s.revision===body.revision){
      await once(s.changes,'frame',{signal:AbortSignal.timeout(8000)}).catch(()=>{});
    }
    if(!sessions.has(s.id))return {};
    if(!s.cdp||loginOpen())return {login:true};
    let frame={image:'',revision:s.revision};
    if(s.revision!==body.revision){
      if(body.stream)Object.assign(frame,s.frame);
      else frame=await paintOperation(s,()=>capture(s));
    }
    return {...frame,url:pinterestURL(page.url())?.href,profileIssue:s.profileIssue,
      pin:Boolean(pinterestURL(page.url())?.pathname.match(/^\/pin\/[^/]+\/?$/))};
  }
  if(action==='resize'){await paintOperation(s,()=>setViewport(s,body));return {};}
  if(action==='navigate'){
    const q=String(body.query||'').trim().slice(0,2000);
    await page.goto(pinterestURL(q)?.href||(q?'https://www.pinterest.com/search/pins/?q='+encodeURIComponent(q):home),
      {waitUntil:'commit',timeout:20000});return {};
  }
  if(action==='back'){await page.goBack({waitUntil:'commit',timeout:15000});return {};}
  if(action==='reload'){await page.reload({waitUntil:'commit',timeout:24000});return {};}
  if(!pinterestURL(page.url()))throw Error('请先打开 Pinterest 页面。');
  if(action==='collect')return {pin:await page.evaluate(()=>window.snapinResolvePin(window.snapinReadPin()))};
  if(action==='move'||action==='click'||action==='wheel'){
    const {width,height}=s.layout;
    const x=Math.max(0,Math.min(width-1,body.x/s.scale)),y=Math.max(0,Math.min(height-1,body.y*height/s.viewport.height));
    if(!Number.isFinite(x+y))throw Error('位置无效');
    if(action==='wheel'){
      const delta=n=>Math.max(-2000,Math.min(2000,Number(n)||0))/s.scale;
      queueWheel(s,x,y,delta(body.dx),delta(body.dy));
      return {};
    }
    if(action==='move')await page.mouse.move(x,y);
    if(action==='click'){
      if(await page.evaluate(({x,y})=>document.elementsFromPoint(x,y).some(el=>window.snapinGoogleLogin?.(el)),{x,y}))return login();
      await page.mouse.click(x,y);
      return {pin:await page.evaluate(()=>{
        const pin=window.snapinTakePin?.();
        return pin?window.snapinResolvePin(pin):null;
      }).catch(()=>null)};
    }
    return {};
  }
  if(action==='text'){await page.keyboard.insertText(String(body.text||'').slice(0,4096));return {};}
  if(action==='key'&&/^(?:Shift\+)?(?:Tab|Enter|Escape|Arrow(?:Up|Down|Left|Right)|Backspace|Delete|Home|End|Page(?:Up|Down)|Control\+a|Meta\+a)$/.test(body.key)){
    if(body.key==='Enter'&&await page.evaluate(()=>window.snapinGoogleLogin?.(document.activeElement)))return login();
    await page.keyboard.press(body.key);
    return {pin:await page.evaluate(()=>{
      const pin=window.snapinTakePin?.();
      return pin?window.snapinResolvePin(pin):null;
    }).catch(()=>null)};
  }
  throw Error('未知的 Pinterest 操作');
}
