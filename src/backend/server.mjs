import http from 'node:http';
import {threadTitle as newThreadTitle} from '../components/thread-title.mjs';
import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream,createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {listGPT,readGPT,readGPTImage} from '../integrations/gpt-library.mjs';
import {codexProjects} from '../integrations/codex-projects.mjs';
import {desktopPredictions} from '../prediction/desktop.mjs';
import {largeExpansionService} from '../editor/large-expansion.mjs';
import {importShare} from '../integrations/share-import.mjs';
import {projectLimit,projectStorage} from './project-storage.mjs';
import {historyReader,referenceCache} from './history-cache.mjs';
import {boardImages} from './board-images.mjs';
import {clipboardAttachment,imageExporter} from './image-export.mjs';
import {collectProjectAssets} from '../components/project-assets.mjs';
import {coachService} from '../coach/service.mjs';
import {boardStorage} from '../coach/profile.mjs';
import {desktopLauncher} from './desktop-launcher.mjs';
import {busyWriter,teamUpdates} from './team-updates.mjs';
import {imageService,keychain,sunburstNode} from './sunburst.mjs';
import {dispatchNote,serverName,toolName} from './sunburst-tool.mjs';
import {generationRecords,legacyGeneration,recoverRedo,redoGeneration,redoRange} from './generation-redo.mjs';
import {browsePinterest,pinterestPlayback} from '../integrations/pinterest-browser.mjs';
import {documentPreview} from './document-preview.mjs';
import {filePreviewKind,artifactContentType,artifactExtensionPattern,artifactFilename} from '../components/file-types.mjs';

// Storage and the workspace must stay anchored to the repository root.
const base = path.resolve(fileURLToPath(new URL('../../',import.meta.url)));
const port = Number(process.env.BOARD_PORT || 46287);
const boardFolder = process.env.BOARD_WORKSPACE||(path.basename(path.dirname(base)) === 'outputs' ? path.resolve(base,'../..') : base);
const origin = 'http://127.0.0.1:' + port;
const token = randomUUID();

const {projectDir,uploads,coachDir,storageScope,memberMode,legacyPreferences}=boardStorage(base);
const predictions=desktopPredictions({
  enabled:process.platform==='darwin'&&!memberMode&&!process.env.BOARD_PROJECT_DIR&&
    !process.env.BOARD_CODEX&&process.env.BOARD_PREDICTIONS!=='0',
  busy:id=>{
    const writer=writers.get(id);
    return Boolean(writer?.active||writer?.submitting||writer?.queued.size);
  },
  resolveTitle:async id=>threadTitle((await rpc('thread/read',{threadId:id,includeTurns:false})).thread)
});
const largeImages=largeExpansionService({base,uploads,referenceFiles});
const storedProjects=projectStorage(projectDir);
const coach=coachService(projectDir,coachDir,
  {busy:()=>[...writers.values()].some(w=>w.active||w.queued.size)});
const generationStore=generationRecords(path.join(projectDir,'.generation'));
const sunburst=imageService({vault:keychain(storageScope),records:generationStore,uploads,storeImage,notify:notifyCanvas});
const isSunburst=item=>item.type==='mcpToolCall'&&item.server===serverName&&item.tool===toolName;
function uploadPath(name){
  if(!/^[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(name))throw Error('图片编号无效');
  return path.join(uploads,name);
}
async function readImageBody(req,limit=40*1024*1024){
  const chunks=[];let size=0;
  for await(const c of req){size+=c.length;if(size>limit)throw Error('文件超过 '+limit/1024/1024+' MB');chunks.push(c);}
  return Buffer.concat(chunks);
}
const voiceDir=path.join(os.homedir(),'Library/Application Support/ProjectCanvas/voice');
async function transcribeVoice(pcm){
  if(!pcm.length||pcm.length%2)throw Error('录音格式无效，请重新录音。');
  const python=path.join(voiceDir,'runtime/bin/python'),model=path.join(voiceDir,'ggml-base-q5_1.bin');
  try{await Promise.all([fs.access(python),fs.access(model)]);}
  catch{throw Error('本机语音模型尚未安装。');}
  const result=runFile(python,[path.join(base,'scripts','transcribe-voice.py'),model],{timeout:120000,maxBuffer:2*1024*1024});
  result.child.stdin.on('error',()=>{});result.child.stdin.end(pcm);
  try{return (await result).stdout.trim();}
  catch{throw Error('本机语音转写失败，请用较短的录音重试。');}
}
const artifactDir=path.join(uploads,'artifacts');
const artifactLimit=128*1024*1024;
async function storeArtifact(data,ext){
  if(typeof ext!=='string'||!artifactExtensionPattern.test(ext))throw Error('文件扩展名无效');
  if(ext==='mp4'&&data.toString('ascii',4,8)!=='ftyp')throw Error('MP4 文件头无效');
  if(ext==='zip'&&!['504b0304','504b0506','504b0708'].includes(data.subarray(0,4).toString('hex')))throw Error('ZIP 文件头无效');
  const name=createHash('sha256').update(data).digest('hex')+'.'+ext;
  const dest=path.join(artifactDir,name);
  await fs.mkdir(artifactDir,{recursive:true,mode:0o700});
  if(!await fs.stat(dest).catch(()=>null)){
    const temp=path.join(artifactDir,randomUUID()+'.tmp');
    try{await fs.writeFile(temp,data,{mode:0o600});await fs.rename(temp,dest);}
    finally{await fs.unlink(temp).catch(()=>{});}
  }
  return {url:'/artifacts/'+name,ext,size:data.length};
}
async function serveArtifact(req,res,name,preview){
  if(!name)throw Error('文件编号无效');
  const file=path.join(artifactDir,name);
  const ext=path.extname(name).slice(1);
  const contentType=artifactContentType(ext,preview);
  const headers={'Content-Type':contentType||(ext==='zip'?'application/zip':'application/octet-stream'),'Accept-Ranges':'bytes',
    'Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",'X-Content-Type-Options':'nosniff'};
  if(!contentType)headers['Content-Disposition']='attachment';
  return serveRange(req,res,file,headers);
}
async function serveRange(req,res,file,headers){
  const {size}=await fs.stat(file);
  let start=0,end=size-1,status=200;
  if(req.headers.range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if(m){
      start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
      end=m[1]&&m[2]?Math.min(end,Number(m[2])):end;
    }
    if(!m||(!m[1]&&!m[2])||start>end){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;status=206;
  }
  res.writeHead(status,{...headers,'Content-Length':end-start+1});
  if(!size){res.end();return;}
  const stream=createReadStream(file,{start,end});
  res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);
}
const artifactCache=new Map();
async function pinterestEditSource(value,kind,limit){
  const invalid=()=>Error(kind==='video'?'Pinterest 视频暂不可读取。':'Pinterest 图片暂不可读取。');
  if(typeof value!=='string'||value.length>8192)throw invalid();
  const url=new URL(value);
  const allowed=kind==='video'?/^v\d+\.pinimg\.com$/:/^i\.pinimg\.com$/;
  if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed.test(url.hostname))throw invalid();
  if(kind==='video'&&!/\.mp4$/i.test(url.pathname))throw invalid();
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(kind==='video'?90000:20000)});
  const type=response.headers.get('content-type')?.split(';')[0].trim()||'';
  const expected=kind==='video'?/^video\/mp4$/:/^image\/(?:jpeg|png|gif|webp)$/;
  if(!response.ok||!response.body||!expected.test(type)||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel().catch(()=>{});
    throw invalid();
  }
  return {body:response.body,type};
}
async function pinterestImage(url){
  const limit=40*1024*1024;
  const {body,type}=await pinterestEditSource(url,'image',limit);
  let length=0;
  const chunks=[];
  for await(const chunk of body){
    length+=chunk.length;
    if(length>limit)throw Error('图片超过 40 MB');
    chunks.push(chunk);
  }
  if(!length)throw Error('Pinterest 图片暂不可读取。');
  return {bytes:Buffer.concat(chunks,length),type};
}
async function trimVideo({url,start,end,pinterest=false}){
  const match=typeof url==='string'&&url.match(/^\/artifacts\/([a-f0-9]{64}\.mp4)$/);
  if((!match&&pinterest!==true)||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)throw Error('视频或截取区间无效');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-trim-'));
  try{
    const output=path.join(dir,'clip.mp4');
    let input=match?path.join(artifactDir,match[1]):path.join(dir,'source.mp4');
    if(!match){
      const {body}=await pinterestEditSource(url,'video',artifactLimit);
      let size=0;
      const cap=new Transform({transform(chunk,_,callback){
        size+=chunk.length;
        if(size>artifactLimit)callback(Error('Pinterest 视频原片超过 128 MB。'));
        else callback(null,chunk);
      }});
      await pipeline(body,cap,createWriteStream(input,{mode:0o600}));
    }
    await runFile('/usr/bin/avconvert',['--source',input,'--output',output,
      '--preset','PresetHighestQuality','--start',String(start),'--duration',String(end-start)],{timeout:300000});
    if((await fs.stat(output)).size>artifactLimit)throw Error('片段超过 128 MB，请缩短区间。');
    return await storeArtifact(await fs.readFile(output),'mp4');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}
async function removeBackground(data){
  if(process.platform!=='darwin')throw Error('当前服务需要在 macOS 上运行主体识别。');
  if(data.length<33||data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('去背景需要 PNG 图片');
  const pixels=data.readUInt32BE(16)*data.readUInt32BE(20);
  if(!pixels||pixels>32000000)throw Error('请先将图片缩小到 3200 万像素以内');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-cutout-'));
  try{
    const file=path.join(dir,'input.png');
    await fs.writeFile(file,data);
    const {stdout}=await runFile('/usr/bin/swift',[path.join(base,'scripts','remove-background.swift'),file],{encoding:'buffer',maxBuffer:128*1024*1024,timeout:90000});
    return stdout;
  }catch{throw Error('本机未能分离出主体，可用擦除画笔处理，或换一张主体更清晰的图片。');}
  finally{await fs.rm(dir,{recursive:true,force:true});}
}
async function storeImage(data){
  if(data.length>40*1024*1024)throw Error('单张图片最大 40 MB');
  let ext;
  if(data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))ext='png';
  else if(data[0]===255&&data[1]===216&&data[2]===255)ext='jpg';
  else if(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP')ext='webp';
  else if(['GIF87a','GIF89a'].includes(data.toString('ascii',0,6)))ext='gif';
  else throw Error('支持 PNG、JPEG、WebP、GIF 图片');
  const name=createHash('sha256').update(data).digest('hex')+'.'+ext;
  const asset={key:'upload/'+name,url:'/uploads/'+name};
  if(await fs.stat(uploadPath(name)).then(s=>s.size===data.length,()=>false))return asset;
  await fs.mkdir(uploads,{recursive:true,mode:0o700});
  const tmp=path.join(uploads,randomUUID()+'.tmp');
  try{await fs.writeFile(tmp,data,{mode:0o600});await fs.rename(tmp,uploadPath(name));}
  finally{await fs.unlink(tmp).catch(()=>{});}
  return asset;
}
const codexHome=process.env.CODEX_HOME||path.join(os.homedir(),'.codex');
const generated=path.join(codexHome,'generated_images');
const media = new Map();
const turns = new Map();
const requests = new Map();
const imageDispatchNote='画布会显示进度和成图。内置 imagegen 技能已就绪，请直接用用户原话和按顺序提供的参考图调用图像工具。按用户要求的张数交付，默认一张；成图符合要求即可结束。\n\n';
const previousImageDispatchNote='画布会显示进度和成图。本轮已提供内置 imagegen 技能全文。创作要求明确时，直接将用户原话与所附原图交给图像生成工具，保留多张参考图的顺序；只有输入缺失才需查找文件。\n\n';
// Preserve public stylesheet URLs so relative asset references keep working.
const pages = new Map([
  ['index.html', 'src/frontend/index.html'],
  ['assets/favicon.svg','assets/favicon.svg'],
  ['assets/favicon.png','assets/favicon.png'],
  ['assets/desktop-launcher.svg','assets/desktop-launcher.svg'],
  ['style.css', 'src/frontend/style.css'],
  ['coach-panel.css', 'src/coach/coach-panel.css'],
  ['coach-notes.css', 'src/coach/coach-notes.css']
]);
// Only these modules are served to browsers. Keep prior URLs for open tabs.
const browserModules = new Set([
  'src/frontend/startup-motion.js','src/frontend/team-updates.js','src/frontend/update-motion.js','src/frontend/image-lens.js','src/frontend/image-gallery.js',
  'src/frontend/app.js', 'src/frontend/projects.js', 'src/frontend/prompt-library.js','src/frontend/sunburst.js',
  'src/components/plug-connect.js', 'src/components/composer-tools.js', 'src/components/skill-picker.js',
  'src/components/file-types.mjs', 'src/components/prompt-data.mjs', 'src/components/project-cover.mjs', 'src/components/project-assets.mjs',
  'src/integrations/pinterest-panel.js', 'src/coach/coach-panel.js', 'src/coach/coach-notes.js',
  'src/editor/angle-editor.js', 'src/editor/image-editor.js', 'src/editor/media-tools.js'
]);
const legacyModules = new Map([...browserModules].map(file=>[path.basename(file),file]));

const mime = { '.woff2':'font/woff2', '.svg':'image/svg+xml', '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png', '.webp':'image/webp', '.gif':'image/gif' };
const validId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const inside = (dir, file) => file.startsWith(dir + path.sep);
const runFile=promisify(execFile);
async function canvasVersion(){
  const manifest=await fs.readFile(path.join(base,'package.json'),'utf8').then(JSON.parse).catch(()=>null);
  if(typeof manifest?.version==='string'&&manifest.version.trim())return {version:manifest.version.trim()};
  try{
    await fs.access(path.join(base,'.git'));
    const {stdout}=await runFile('git',['describe','--always','--tags','--dirty'],{cwd:base,timeout:2000});
    const description=stdout.trim(),dirty=description.endsWith('-dirty');
    return {version:dirty?description.slice(0,-6):description,dirty};
  }catch{return {version:null};}
}
const codexCLI=process.env.BOARD_CODEX||(process.platform==='darwin'?'/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex':'codex');
let bridge;

class Codex {
  constructor(experimentalApi=false,tool) {
    // Use the Mac's configured outbound route from the first connection.
    // The default client can spend several retries on a direct WebSocket first.
    const args=process.platform==='darwin'?['app-server','-c','features.respect_system_proxy=true']:['app-server'];
    if(tool)args.push(...tool.args);
    this.child=spawn(codexCLI,args,{stdio:['pipe','pipe','pipe']});
    this.pending = new Map();
    this.seq = 0;
    this.child.stdin.on('error', () => {});
    this.child.stderr.resume();
    const end = () => {
      this.closed=true;this.onClose?.();
      for (const p of this.pending.values()) p.reject(Error('Codex 连接已断开，请重试。'));
      this.pending.clear();
      if (bridge === this) bridge = null;
    };
    this.child.on('exit', end);
    this.child.on('error', end);
    createInterface({ input:this.child.stdout }).on('line', line => {
      let msg;
      try { msg=JSON.parse(line); } catch { return; }
      if (msg.method && msg.id != null) {
        this.send({id:msg.id,error:{code:-32601,message:'请在 Codex 桌面端处理交互请求。'}});
        return;
      }
      if(msg.method){this.onEvent?.(msg.method,msg.params);return;}
      const req = this.pending.get(msg.id);
      if (!req) return;
      this.pending.delete(msg.id);
      if (msg.error) req.reject(Error(msg.error.message)); else req.resolve(msg.result);
    });
    this.ready = this.call('initialize',{clientInfo:{name:'snapin-canvas',title:'Snapin Canvas',version:'0.1.0'},
      ...(experimentalApi?{capabilities:{experimentalApi:true}}:{})})
      .then(() => this.send({method:'initialized'}));
  }
  send(message) { this.child.stdin.write(JSON.stringify(message)+'\n'); }
  call(method, params) {
    if(this.closed)return Promise.reject(Error('Codex 连接已断开'));
    const id=++this.seq;
    return new Promise((resolve,reject) => {
      const timer=setTimeout(() => { this.pending.delete(id); reject(Error('Codex 响应超时，请刷新对话。')); },45000);
      this.pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:err=>{clearTimeout(timer);reject(err);}});
      this.send({id,method,params});
    });
  }
}
async function rpc(method, params) {
  const conn=bridge ||= new Codex();
  await conn.ready;
  return conn.call(method,params);
}
// Reading history never acquires a writer. Each writing client exits when its work is done.
const writers=new Map();
const imageSubscribers=new Set();
function notifyCanvas(event,turnId){
  // The event stream has no token header. Send only an opaque per-session
  // hint, never a raw thread/turn ID or a path. Old clients ignore the data.
  const hint=turnId?createHash('sha256').update(token+':'+turnId).digest('hex'):'1';
  for(const res of imageSubscribers)res.write('event: '+event+'\ndata: '+hint+'\n\n');
}
class TurnWriter extends Codex {
  constructor(experimentalApi=false,tool){
    super(experimentalApi||Boolean(tool),tool);
    this.imageTool=tool;
    this.submitting=true;
    this.queued=new Set();
    this.finished=new Set();
    this.exited=new Promise(resolve=>{this.onClose=()=>{
      tool?.close();
      if(writers.get(this.id)===this)writers.delete(this.id);
      resolve();
    };});
  }
  track(id){this.id=id;writers.set(id,this);}
  async checkImageTool(){
    if(!this.imageTool)return;
    const info=await this.call('mcpServerStatus/list',{threadId:this.id,serverName});
    if(!info.data?.some(s=>s.name===serverName&&s.tools?.[toolName]))throw Error('Codex 未能加载 Sunburst 工具，请检查 Codex 版本后重试。');
  }
  onEvent(method,p){
    if(!p||p.threadId!==this.id)return;
    if(method==='item/completed'&&p.item?.type==='imageGeneration'&&(p.item.savedPath||p.item.result)){
      // The authenticated history endpoint supplies the image. This wake-up
      // carries no conversation or asset data.
      notifyCanvas('image-ready',p.turnId);
    }
    if(method==='turn/started'){
      this.started(p.turn);
      notifyCanvas('activity-ready');
    }
    if(method==='turn/completed'){
      this.imageTool?.close();
      this.finished.add(p.turn.id);
      if(this.active===p.turn.id)this.active=null;
      if(this.activityTurn?.id===p.turn.id){
        Object.assign(this.activityTurn,turnState(p.turn));
        // Some desktop versions send only the status. The regular history
        // sync supplies the final message when it was absent from this event.
        if(p.turn.items?.length)predictions.observe(this.id,p.turn,p.turn.items,undefined,Date.now());
      }
      if(this.stopping?.turnId===p.turn.id)this.stopping.resolve(p.turn.status);
      notifyCanvas('activity-ready');
    }
    if(p.turnId&&this.activityTurn?.id===p.turnId){
      const events=this.activityTurn.events;
      if(p.item?.id&&(method==='item/started'||method==='item/completed')){
        const previous=events.get(p.item.id);
        const completed=method==='item/completed';
        events.set(p.item.id,{...activityItem(p.item),active:!completed,
          startedAtMs:p.item.startedAtMs||previous?.startedAtMs||Date.now(),
          completedAtMs:completed?p.item.completedAtMs||Date.now():null});
        notifyCanvas('activity-ready');
      }else if(method==='item/agentMessage/delta'){
        const event=events.get(p.itemId);
        if(event?.kind==='processing'&&typeof p.delta==='string')event.note=(event.note||'')+p.delta;
      }else if(method==='item/reasoning/summaryTextDelta'){
        const reasoning=events.get(p.itemId);
        if(reasoning?.kind==='thinking'&&reasoning.active){
          reasoning.kind='analyzing';
          notifyCanvas('activity-ready');
        }
      }
    }
    if(method==='item/completed'&&p.item?.type==='userMessage'){
      for(const ticket of this.queued){
        if(p.item.content.some(c=>c.type==='text'&&c.text===ticket.message)){
          this.queued.delete(ticket);break;
        }
      }
    }
    this.releaseWhenIdle();
  }
  started(turn){
    if(this.finished.has(turn.id)||!activeTurn(turn.status))return;
    predictions.started(this.id,turn.id);
    this.imageTool?.bind(turn.id);
    this.active=turn.id;
    if(this.activityTurn?.id!==turn.id)this.activityTurn={...turnState(turn),events:new Map()};
  }
  releaseWhenIdle(){
    if(this.submitting||this.active||this.stopping||this.queued.size||this.closing||this.closed)return;
    this.closing=true;
    this.imageTool?.close();
    this.child.stdin.end();
    const timer=setTimeout(()=>{if(!this.closed)this.child.kill();},1500);
    timer.unref();
  }
}
async function fileFor(threadId, name) {
  if (!validId(threadId) || path.basename(name)!==name || !/\.(png|jpe?g|webp|gif)$/i.test(name)) throw Error('素材名无效');
  const dir=path.join(generated,threadId);
  const file=await fs.realpath(path.join(dir,name));
  if (!inside(generated,file) || path.dirname(file)!==dir) throw Error('素材目录无效');
  return file;
}
// Legacy uploads have no event time in the board. Recover the local file's
// timestamp on read without changing the saved project or its revision.
async function legacyAssetTimes(board){
  const urls=new Set();
  for(const lane of board.lanes)for(const n of lane.nodes){
    if(n.createdAt)continue;
    for(const asset of [...(n.assets||[]),n.file,...(n.attachments||[]).map(entry=>entry.asset)]){
      if(!asset?.createdAt&&/^\/(uploads|artifacts|media)\//.test(asset?.url))urls.add(asset.url);
    }
  }
  const times={};
  const pending=[...urls];
  for(let i=0;i<pending.length;i+=32){
    await Promise.all(pending.slice(i,i+32).map(async url=>{
      try{
        let file;
        if(url.startsWith('/uploads/'))file=uploadPath(url.slice(9));
        else if(url.startsWith('/artifacts/')){
          const name=artifactFilename(url);
          if(!name)return;
          file=path.join(artifactDir,name);
        }
        else if(url.startsWith('/media/')){
          const parts=url.split('/');if(parts.length!==4)return;
          file=await fileFor(parts[2],decodeURIComponent(parts[3]));
        }else return;
        const stat=await fs.stat(file);
        times[url]=Math.round(stat.mtimeMs);
      }catch{/* Missing legacy files retain their board order. */}
    }));
  }
  return times;
}
const cachedReference=referenceCache(storeImage,uploadPath);
const cardImages=boardImages({uploadPath,fileFor});
const exportImages=imageExporter({base,uploads,uploadPath,fileFor,pinterestImage});
const histories=historyReader(rpc);
async function localInputImage(input,inputs){
  if(input.type==='localImage'){
    if(!path.isAbsolute(input.path))throw Error('没有原图路径');
    if(!inputs.has(input.path))inputs.set(input.path,cachedReference(input.path));
    return inputs.get(input.path);
  }
  return inlineImage(input.url);
}
async function inlineImage(value){
  if(typeof value!=='string'||value.length>56*1024*1024)throw Error('没有可读取的图片数据');
  const data=value.replace(/^data:image\/(?:png|jpe?g|webp|gif);base64,/i,'');
  if(!data.length||/[^a-z0-9+/=\s]/i.test(data))throw Error('缺少本机原图');
  return storeImage(Buffer.from(data,'base64'));
}
function linkedGifs(text,fileMentions=false){
  const links=new Set();
  for(const match of text.matchAll(/\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^()\n]*?\.gif))\s*(?:["'][^"']*["'])?\)/gi)){
    let ref=match[1]||match[2];
    try{ref=ref.startsWith('file://')?fileURLToPath(ref):decodeURIComponent(ref);}catch{continue;}
    if(/\.gif$/i.test(ref)&&!/^([a-z]+:|\/\/)/i.test(ref))links.add(ref);
  }
  if(fileMentions){
    const section=text.match(/# Files mentioned by the user:([\s\S]*?)(?:# My request:|$)/i)?.[1]||'';
    for(const m of section.matchAll(/^## [^\n]+?\.gif:\s*(\/[^\n]+?\.gif)\s*$/gim))links.add(m[1]);
  }
  return links;
}
// A clipboard path can expire while the original user message still contains image bytes.
const recoveredInputs=new Map();
async function rolloutFile(threadId,metadata){
  const thread=await metadata();
  if(thread.id!==threadId||!thread.path)return;
  const file=await fs.realpath(thread.path);
  const root=await fs.realpath(codexHome);
  const name=path.basename(file);
  const separator=name.lastIndexOf('-'+threadId);
  const suffix=separator<0?'':name.slice(separator+threadId.length+1);
  if(name.startsWith('rollout-')&&['sessions','archived_sessions'].some(dir=>inside(path.join(root,dir),file))&&
     /^(?:_[a-f\d-]{36})?\.jsonl$/i.test(suffix))return file;
}
async function recoverInputs(threadId,missing,metadata){
  const unresolved=[];
  for(const entry of missing){
    entry.key=JSON.stringify([threadId,entry.node.turnId,entry.node.eventId,entry.input.path||entry.input.fileId||'']);
    const cached=recoveredInputs.get(entry.key);
    if(cached){entry.node.assets=[cached];entry.node.reply='';}
    else unresolved.push(entry);
  }
  if(!unresolved.length)return;
  const file=await rolloutFile(threadId,metadata);
  if(!file)return;
  const stat=await fs.stat(file);
  const revision=file+'|'+stat.size+'|'+stat.mtimeMs;
  const wanted=new Map();
  for(const e of unresolved){
    if(missedInputs.get(e.key)===revision)continue;
    if(!wanted.has(e.node.turnId))wanted.set(e.node.turnId,[]);
    wanted.get(e.node.turnId).push(e);
  }
  if(!wanted.size)return;
  const stream=createReadStream(file,{encoding:'utf8'}),lines=createInterface({input:stream,crlfDelay:Infinity});
  async function recoverMessage(b,fallbackTurn){
    if(b?.type!=='message'||b.role!=='user'||!Array.isArray(b.content))return;
    const turn=b.internal_chat_message_metadata_passthrough?.turn_id||fallbackTurn;
    const entries=wanted.get(turn);if(!turn||!entries)return;
    const images=b.content.filter(c=>c.type==='input_image');
    let ordinal=0;
    for(const [i,c] of b.content.entries()){
      if(c.type!=='input_image')continue;
      const slot=ordinal++,tag=b.content[i-1]?.text?.trim();
      const source=tag?.match(/^<image\b[^>]*?\bpath="([^"]+)"[^>]*>$/)?.[1];
      for(const e of entries){
        if(e.node.assets.length)continue;
        const sameItem=b.id===e.itemId||b.id==='msg_'+e.itemId;
        if(source&&e.input.path?source!==e.input.path:
          !(sameItem&&images.length===e.count&&slot===e.ordinal))continue;
        try{
          const asset=await inlineImage(c.image_url);
          e.node.assets=[asset];e.node.reply='';recoveredInputs.set(e.key,asset);missedInputs.delete(e.key);
        }catch{}
      }
    }
    if(entries.every(e=>e.node.assets.length))wanted.delete(turn);
  }
  let currentTurn='';
  try{
    for await(const line of lines){
      const head=line.slice(0,480);
      // Compacted history can be the only remaining copy of a pasted screenshot.
      // Skip unrelated large records and never assign them the surrounding turn.
      const compacted=/"type"\s*:\s*"compacted"/.test(head);
      if(compacted){
        let relevant=false;
        for(const match of line.matchAll(/"turn_id"\s*:\s*"([^"]+)"/g)){
          if(wanted.has(match[1])){relevant=true;break;}
        }
        if(!relevant)continue;
      }
      if(!compacted&&!head.includes('"turn_context"')&&!head.includes('"task_started"')&&
        !(head.includes('"response_item"')&&head.includes('"message"')&&head.includes('"user"')))continue;
      let row;try{row=JSON.parse(line);}catch{continue;}
      const b=row.payload;
      if(row.type==='turn_context'||(row.type==='event_msg'&&b?.type==='task_started')){currentTurn=b.turn_id;continue;}
      if(row.type==='response_item')await recoverMessage(b,currentTurn);
      if(row.type==='compacted'&&Array.isArray(b?.replacement_history)){
        for(const item of b.replacement_history){
          if(!wanted.size)break;
          if(wanted.has(item?.internal_chat_message_metadata_passthrough?.turn_id))await recoverMessage(item);
        }
      }
      if(!wanted.size)break;
    }
  }finally{lines.close();stream.destroy();}
  for(const entries of wanted.values())for(const e of entries)if(!e.node.assets.length)missedInputs.set(e.key,revision);
}
const missedInputs=new Map();
// A read-only app-server can synthesize "interrupted" for an unfinished rollout
// owned by another client. Only a terminal event for this turn confirms it.
async function confirmedEnd(threadId,turnId,metadata){
  const file=await rolloutFile(threadId,metadata);
  if(!file)return;
  const handle=await fs.open(file,'r');
  try{
    const {size}=await handle.stat();
    const length=Math.min(size,512*1024),buf=Buffer.alloc(length);
    const {bytesRead}=await handle.read(buf,0,length,size-length);
    for(const line of buf.toString('utf8',0,bytesRead).split('\n').reverse()){
      const head=line.slice(0,400);
      if(!head.includes('"event_msg"')||!/"(?:task_complete|turn_aborted|task_started)"/.test(head))continue;
      let row;try{row=JSON.parse(line);}catch{continue;}
      if(row.type!=='event_msg'||row.payload?.turn_id!==turnId)continue;
      if(row.payload.type==='turn_aborted')return 'interrupted';
      if(row.payload.type==='task_complete')return 'completed';
      if(row.payload.type==='task_started')return;
    }
  }finally{await handle.close();}
}
const threadTitle = thread => thread.name?.trim() || thread.preview?.trim().slice(0,60) || '';
const itemRunning=item=>item.status==='inProgress'||item.status==='in_progress';
const activeTurn=status=>status==='inProgress'||status==='confirming';
function turnState(t){
  return {id:t.id,status:t.status,error:t.error?.message||'',startedAt:t.startedAt,completedAt:t.completedAt};
}
function activityItem(item){
  let kind;
  switch(item.type){
    case 'reasoning':
      kind=Array.isArray(item.summary)&&item.summary.some(part=>typeof part==='string'&&part.trim())?'analyzing':'thinking';break;
    case 'plan':case 'webSearch':
      kind='analyzing';break;
    case 'commandExecution':
      kind=item.commandActions?.length&&item.commandActions.every(action=>['read','search','listFiles'].includes(action.type))
        ?'analyzing':'computing';break;
    case 'imageGeneration':
      kind='generating';break;
    case 'agentMessage':
      kind=item.phase==='final_answer'?'finishing':'processing';break;
    case 'fileChange':case 'dynamicToolCall':case 'collabAgentToolCall':case 'contextCompaction':
      kind='processing';break;
    case 'mcpToolCall':
      if(isSunburst(item))kind='generating';
      else if(item.tool!=='update_running_summary')kind='processing';
      break;
  }
  const step=({commandExecution:kind==='analyzing'?'查阅文件':'执行命令',fileChange:'修改文件',webSearch:'搜索资料',
    plan:'更新计划',contextCompaction:'整理上下文',imageGeneration:'生成图像',mcpToolCall:isSunburst(item)?'Sunburst 生图':kind?'调用工具':null})[item.type];
  const note=item.type==='agentMessage'&&item.phase==='commentary'?String(item.text||'').trim():'';
  return {kind,step,note,failed:item.status==='failed',active:itemRunning(item)||(!item.status&&item.startedAtMs!=null&&item.completedAtMs==null),
    startedAtMs:item.startedAtMs,completedAtMs:item.completedAtMs};
}
function turnActivity(events,now=Date.now()){
  const available=events.filter(event=>event.kind);
  const active=available.filter(event=>event.active);
  if(active.some(event=>event.kind==='generating'))return 'generating';
  const work=active.findLast(event=>event.kind!=='thinking');
  if(work)return work.kind;
  // Desktop history may show a fast tool only after it finished.
  let recent;
  for(const event of available){
    if(event.completedAtMs>0&&now-event.completedAtMs<5500&&
       (!recent||event.completedAtMs>=recent.completedAtMs))recent=event;
  }
  return recent?.kind||'thinking';
}
function progressSnapshot(events,turnId){
  const startedAtMs=sunburst.startedAt(turnId);
  if(startedAtMs&&!events.some(e=>e.active&&e.kind==='generating')){
    events.push({kind:'generating',step:'Sunburst 生图',active:true,startedAtMs});
  }
  const recent=[];
  for(const event of events){
    if(!event.step)continue;
    const step={label:event.step,status:event.failed?'error':event.active?'running':'done'};
    if(recent.at(-1)?.label===step.label)recent.pop();
    recent.push(step);
  }
  const stepStates=recent.slice(-3);
  const image=events.find(event=>event.kind==='generating'&&event.active);
  return {activity:turnActivity(events),imageGenerating:Boolean(image),imageStartedAtMs:image?.startedAtMs,
    steps:stepStates.map(s=>s.label),stepStates,note:events.findLast(event=>event.note)?.note||''};
}
async function activitySnapshot(id,state,items,metadata,observedAt){
  const live=writers.get(id)?.activityTurn;
  if(live&&live.id===state?.id){
    state={...state,status:live.status};
    if(activeTurn(state.status))return {...state,...progressSnapshot([...live.events.values()],state.id),canSteer:writers.get(id)?.active===state.id,observedAt:Date.now()};
  }
  if(state?.status==='interrupted'){
    const end=await confirmedEnd(id,state.id,metadata).catch(()=>null);
    state={...state,status:end||(writers.get(id)?.active===state.id?'inProgress':'confirming')};
  }
  if(!state)return null;
  return {...state,...(activeTurn(state.status)?progressSnapshot((items||[]).map(activityItem),state.id):{}),canSteer:activeTurn(state.status)&&writers.get(id)?.active===state.id,observedAt};
}
async function latestActivity(id){
  const live=writers.get(id)?.activityTurn;
  if(live&&activeTurn(live.status)){
    const {events,...state}=live;
    return {...state,...progressSnapshot([...events.values()],state.id),canSteer:writers.get(id)?.active===state.id,observedAt:Date.now()};
  }
  const observedAt=Date.now();
  const {data}=await rpc('thread/turns/list',{threadId:id,limit:1,itemsView:'full',sortDirection:'desc'});
  const latest=data[0];
  if(!latest){predictions.invalidate(id);return null;}
  const state=await activitySnapshot(id,turnState(latest),latest.items,()=>rpc('thread/read',{threadId:id,includeTurns:false}).then(r=>r.thread),observedAt);
  predictions.observe(id,state,latest.items,undefined,observedAt);
  return state;
}
async function stopTurn({id,turnId,mode}){
  if(!validId(id)||!validId(turnId)||!['pause','interrupt'].includes(mode))throw Error('当前轮次无效');
  const writer=writers.get(id);
  if(writer?.stopping)throw Error('正在停止当前轮，请稍候。');
  if(writer?.active!==turnId||writer.closing||writer.closed){
    const latest=await latestActivity(id);
    if(latest?.id===turnId&&activeTurn(latest.status)&&!latest.canSteer)return {desktop:true};
    throw Object.assign(Error('当前轮次已变化，请同步后重试。'),{status:409});
  }
  let resolveStop,timer;
  const finished=new Promise(resolve=>{resolveStop=resolve;});
  writer.stopping={turnId,resolve:resolveStop};
  try{
    if(mode==='pause'&&(writer.queued.size||(await queueFingerprints(id))?.length)){
      throw Error('该对话还有排队消息，暂停前请先处理队列。');
    }
    if(writer.active!==turnId)throw Object.assign(Error('当前轮次已结束。'),{status:409});
    await writer.call('turn/interrupt',{threadId:id,turnId});
    const status=await Promise.race([finished,new Promise(resolve=>{timer=setTimeout(resolve,1500);})]);
    if(status&&status!=='interrupted')throw Object.assign(Error('当前轮次已结束。'),{status:409});
    return {stopped:true,confirmed:status==='interrupted'};
  }finally{
    clearTimeout(timer);
    delete writer.stopping;
    writer.releaseWhenIdle();
  }
}
async function queueFingerprints(id){
  // The local CLI uses this queue for messages sent to another Codex connection.
  // An unavailable store is distinct from a successfully read, empty queue.
  try{
    const {stdout}=await runFile('/usr/bin/sqlite3',['-readonly','-json','-cmd','.timeout 500',
      path.join(codexHome,'queue_1.sqlite'),"SELECT payload_json FROM queued_items WHERE thread_id='"+id+"'"],
      {timeout:2000,maxBuffer:2*1024*1024});
    return JSON.parse(stdout||'[]').map(row=>{
      const items=JSON.parse(row.payload_json).UserInput.content;
      const text=items.filter(item=>item.type==='text').map(item=>item.text).join('\n\n').trim();
      return createHash('sha256').update(text).digest('hex');
    });
  }catch{return null;}
}
const clarificationOpen='<send_user_message_question_reply>';
const clarificationClose='</send_user_message_question_reply>';
const clarificationKey=(itemId,index)=>JSON.stringify(['request_user_input_async',itemId,index]);
function readClarificationAnswers(text){
  const end=text.lastIndexOf(clarificationClose),start=text.lastIndexOf(clarificationOpen+'\n',end);
  if(start<0||end<0||text.slice(end+clarificationClose.length).trim())return [];
  try{
    const data=JSON.parse(text.slice(start+clarificationOpen.length,end));
    return (Array.isArray(data)?data:[data]).filter(row=>typeof row?.questionItemId==='string'&&
      typeof row.question==='string'&&typeof row.answer==='string');
  }catch{return [];}
}
function isClarification(item){return item.type==='agentMessage'&&item.questions?.length>0;}
function clarificationAnswerText(answers){
  return answers.map(a=>a.question+'\n'+a.answer).join('\n\n');
}
async function history(id,includeTitle=false,includeQueue=false,fresh=true) {
  if (!validId(id)) throw Error('对话编号无效');
  const observedAt=Date.now();
  const queue=includeQueue?queueFingerprints(id):null;
  const images = (await fs.readdir(path.join(generated,id)).catch(()=>[])).filter(f=>/\.(png|jpe?g|webp|gif)$/i.test(f)).sort();
  const byName=new Map();
  const inputs=new Map();
  // Resolve independent files in bounded batches. Preserve the sorted order
  // used to attach legacy images without an explicit turn.
  for(let i=0;i<images.length;i+=12){
    const batch=await Promise.all(images.slice(i,i+12).map(async name=>{
      const file=await fileFor(id,name);
      return {name,file,createdAt:Math.round((await fs.stat(file)).mtimeMs)};
    }));
    for(const {name,file,createdAt} of batch){
      const key=id+'/'+name;
      byName.set(name,{key,url:'/media/'+id+'/'+encodeURIComponent(name),createdAt});
      media.set(key,file);
    }
  }
  const assigned=new Set(),nodes=[],missing=[],turnStates=[],sunburstTurns=[],answeredQuestions=new Map();
  let workspace,outputRoot,threadInfo,latestItems=[];
  const metadata=()=>threadInfo??=rpc('thread/read',{threadId:id,includeTurns:false}).then(r=>r.thread);
  async function projectImage(ref,{gifOnly=false,fromOutput=false}={}){
    workspace??=metadata().then(t=>fs.realpath(t.cwd));
    const root=await workspace;
    const file=await fs.realpath(path.resolve(root,ref));
    if(!inside(root,file)){
      // An inline reply image may live in the canvas workspace's shared output folder.
      if(fromOutput)outputRoot??=fs.realpath(boardFolder).then(dir=>path.join(dir,'outputs'));
      if(!fromOutput||!inside(await outputRoot,file))throw Error('图片不在会话工作目录或项目输出目录内');
    }
    const key=gifOnly?'gif:'+file:file;
    if(!inputs.has(key))inputs.set(key,cachedReference(file,gifOnly));
    return inputs.get(key);
  }
  const getTurns=()=>histories.read(id,async t=>{
        turnStates.push(turnState(t));
        latestItems=t.items;
        let apiImage=false;
        for(const [i,item] of t.items.entries()){
          const add=(part,kind,title,text='',image=null)=>{
            nodes.push({eventId:(item.id||String(i))+':'+part,turnId:t.id,status:t.status,
              kind,title,prompt:kind==='inputText'?text:'',reply:kind==='inputText'?'':text,assets:image?[image]:[]});
          };
          if(item.type==='userMessage'){
            const imageParts=item.content.filter(c=>c.type==='localImage'||c.type==='image');
            const attachedPaths=new Set(item.content.filter(b=>b.type==='localImage').map(b=>b.path));
            const skills=item.content.filter(b=>b.type==='skill'&&b.name).map(({name})=>({name}));
            for(const [j,b] of item.content.entries()){
              if(b.type==='text'&&b.text?.trim()){
                const note=[imageDispatchNote,previousImageDispatchNote,dispatchNote].find(prefix=>b.text.startsWith(prefix));
                if(note===dispatchNote)apiImage=true;
                const answers=readClarificationAnswers(b.text);
                for(const a of answers)answeredQuestions.set(a.questionItemId,a.answer);
                add(j,'inputText','你 · 文字',answers.length?clarificationAnswerText(answers):note?b.text.slice(note.length):b.text);
                if(answers.length)nodes.at(-1).queuedAnswerText=b.text;
                if(skills.length)nodes.at(-1).skills=skills;
                let part=0;
                for(const ref of linkedGifs(b.text,true)){
                  if(attachedPaths.has(ref))continue;
                  const asset=await projectImage(ref,{gifOnly:true}).catch(()=>null);
                  add(j+'-gif'+(++part),'inputImage','你 · GIF 动图',asset?'':'本地动图暂不可读取',asset);
                }
              }
              if(b.type==='image'||b.type==='localImage'){
                let image,reason='';
                try{image=await localInputImage(b,inputs);}catch(e){
                  reason=e.code==='ENOENT'?'原文件已移走或临时文件已清理。':b.fileId?'此附件仅提供了文件编号。':'原附件无法读取或格式暂不支持。';
                }
                add(j,'inputImage','你 · 参考图',reason,image);
                if(!image)missing.push({node:nodes.at(-1),input:b,itemId:item.id,ordinal:imageParts.indexOf(b),count:imageParts.length});
              }
            }
          }else if(item.type==='agentMessage'&&(item.text?.trim()||isClarification(item))){
            add(0,'assistantText',item.phase==='commentary'&&!isClarification(item)?'Codex · 进度':'Codex · 回复',item.text||'');
            const reply=nodes.at(-1);
            if(isClarification(item))reply.clarification={itemId:item.id,questions:item.questions};
            if(item.phase!=='commentary'&&item.text){
              for(const [ ,inline,angle,plain] of item.text.matchAll(/(!)?\[[^\]\n]*\]\([ \t]*(?:<([^<>\n]+)>|([^()\n]+?\.(?:png|jpe?g|gif|webp)))[ \t]*(?:["'][^"'\n]*["'])?[ \t]*\)/gi)){
                const ref=angle||plain;
                if(!/\.(?:png|jpe?g|gif|webp)$/i.test(ref))continue;
                if(/^(?:[a-z]+:|\/\/)/i.test(ref))continue;
                let decoded;try{decoded=decodeURIComponent(ref);}catch{continue;}
                const native=byName.get(path.basename(decoded));
                const exact=native&&path.resolve(decoded)===path.join(generated,id,path.basename(decoded));
                const asset=exact?native:await projectImage(decoded,{fromOutput:Boolean(inline)}).catch(()=>null);
                if(asset)(reply.attachments??=[]).push({ref,asset});
              }
            }
            if(item.phase!=='commentary'&&item.text){
              let part=0,svgPart=0;
              for(const match of item.text.matchAll(/!?\[[^\]\n]*\]\(<?([^()\n]*?\.(md|markdown|mp4|zip|pdf|pptx?|key|ppsx?|odp|svg))>?\)/gi)){
                const ref=match[1],ext=match[2].toLowerCase();
                if(/^(?:[a-z]+:|\/\/)/i.test(ref))continue;
                try{
                  workspace??=metadata().then(t=>fs.realpath(t.cwd));
                  const root=await workspace,file=await fs.realpath(path.resolve(root,decodeURIComponent(ref)));
                  if(!inside(root,file))continue;
                  const stat=await fs.stat(file);
                  if(!stat.isFile()||stat.size>artifactLimit)continue;
                  let cached=artifactCache.get(file);
                  if(!cached||cached.time!==stat.mtimeMs||cached.asset.size!==stat.size){
                    cached={time:stat.mtimeMs,asset:await storeArtifact(await fs.readFile(file),ext)};
                    artifactCache.set(file,cached);
                  }
                  add(ext==='svg'?'svg'+(++svgPart):'file'+(++part),'artifact',path.basename(file),path.basename(file));
                  nodes.at(-1).file={...cached.asset,name:path.basename(file)};
                  (reply.attachments??=[]).push({ref,asset:cached.asset});
                }catch{/* Keep the original message when its linked file is unavailable. */}
              }
            }
            let part=0;
            for(const ref of linkedGifs(item.text||'')){
              const asset=await projectImage(ref,{gifOnly:true}).catch(()=>null);
              add('gif'+(++part),'generatedImage','Codex · GIF 动图',asset?'':'本地动图暂不可读取',asset);
            }
          }else if(isSunburst(item)){
            apiImage=true;
          }else if(item.type==='imageGeneration'){
            const name=path.basename(item.savedPath||'');
            const generating=itemRunning(item);
            const failed=item.status==='failed'||Boolean(item.failure);
            let image;
            if(byName.has(name)&&path.resolve(item.savedPath)===path.join(generated,id,name)){
              assigned.add(name);
              if(!generating)image=byName.get(name);
            }else if(!generating&&/\.gif$/i.test(name)){
              image=await projectImage(item.savedPath,{gifOnly:true}).catch(()=>null);
            }
            if(!generating&&!image&&item.result){
              try{image=await inlineImage(item.result);}catch{}
            }
            add(0,'generatedImage','Codex · 生成图',image?'':generating?'正在生成…':'此处的生成图暂不可读取',image);
            if(failed&&!image)nodes.at(-1).imageFailed=true;
          }else if(item.type==='plan'&&item.text?.trim())add(0,'assistantText','Codex · 计划',item.text);
        }
        if(apiImage)sunburstTurns.push({turn:turnStates.at(-1),index:nodes.length});
        if (t.status==='completed') turns.set(id+'/'+t.id,true);
  },{fresh,available:file=>byName.has(path.basename(file))&&path.resolve(file)===path.join(generated,id,path.basename(file))});
  let warning='';
  try { await getTurns(); } catch(e) {
    throw Error('读取对话未完成，请重新同步。'+e.message);
  }
  const latest=turnStates.at(-1);
  if(latest){
    const previousStatus=latest.status;
    Object.assign(latest,await activitySnapshot(id,latest,latestItems,metadata,observedAt));
    if(latest.status==='completed')turns.set(id+'/'+latest.id,true);
    if(previousStatus!==latest.status)for(const n of nodes)if(n.turnId===latest.id)n.status=latest.status;
    const current=nodes.findLast(n=>n.turnId===latest.id&&n.clarification)?.clarification;
    for(const node of nodes){
      const clarification=node.clarification;
      if(!clarification)continue;
      clarification.answers=clarification.questions.map((_,i)=>answeredQuestions.get(clarificationKey(clarification.itemId,i))||
        (!i?answeredQuestions.get(clarification.itemId):'')||'');
      const submitted=clarification.answers.some(Boolean);
      clarification.status=submitted?'answered':clarification!==current||!['completed','inProgress','confirming'].includes(latest.status)
        ?'closed':latest.status==='completed'||latest.canSteer?'open':'waiting';
    }
  }
  // A reader may report an active turn as interrupted. Read the result AFTER
  // activitySnapshot confirms the status, inserting backwards to preserve order.
  for(const {turn,index} of sunburstTurns.reverse()){
    const node=sunburstNode(turn,await generationStore.read('sunburst',turn.id));
    if(node)nodes.splice(index,0,node);
  }
  if(missing.length)await recoverInputs(id,missing,metadata).catch(()=>{});
  for (const [name,asset] of byName) if (!assigned.has(name)) {
    nodes.push({turnId:null,status:'unlinked',prompt:'未匹配到轮次 · '+name,assets:[asset]});
  }
  if(nodes.some(n=>['generatedImage','inputImage'].includes(n.kind)&&!n.assets.length&&!n.eventId?.startsWith('sunburst:')))warning='部分图片暂时无法读取，已保留消息位置。';
  let title,updatedAt;
  if(includeTitle){
    try{const thread=await metadata();title=threadTitle(thread);updatedAt=thread.updatedAt;}
    catch{warning=[warning,'暂时无法读取对话名称。'].filter(Boolean).join(' ');}
  }
  predictions.observe(id,latest,latestItems,title,observedAt);
  return {nodes,turnStates,warning,title,updatedAt,...(includeQueue?{queuedFingerprints:await queue}:{})};
}
async function referenceFiles(refs) {
  if (!Array.isArray(refs) || refs.length>12) throw Error('一次最多引用 12 张图');
  const files=[];
  for (const key of refs) {
    if (/^sample\/(fox|sketch|hat|drawing|meadow|plush|poster)$/.test(key)) files.push(path.join(base,'assets',key.split('/')[1]+'.jpg'));
    else if (key.startsWith('upload/')){const file=uploadPath(key.slice(7));await fs.access(file);files.push(file);}
    else if (media.has(key)) files.push(media.get(key));
    else {
      const parts=key.split('/');
      if(parts.length!==2) throw Error('请重新选择本地原图');
      files.push(await fileFor(parts[0],parts[1]));
    }
  }
  return files;
}
async function fileReferenceContext(refs,imageCount){
  if(refs==null)return '';
  if(!Array.isArray(refs)||refs.length+imageCount>12)throw Error('一次最多引用 12 个素材');
  if(!refs.length)return '';
  const lines=await Promise.all(refs.map(async (ref,i)=>{
    const storedName=artifactFilename(ref?.url);
    if(!storedName)throw Error('请选择画布中的本机文件');
    const file=path.join(artifactDir,storedName);
    if(!await fs.stat(file).then(stat=>stat.isFile(),()=>false))throw Error('参考文件已移走，请重新导入');
    const name=typeof ref.name==='string'?ref.name.slice(0,255):storedName;
    return '参考文件 '+(i+1)+'：'+JSON.stringify({name,path:file});
  }));
  return '画布参考文件：按需读取以下本机文件作为参考。\n'+lines.join('\n');
}
function textReferenceContext(refs,used){
  if(refs==null)return '';
  if(!Array.isArray(refs)||refs.length+used>12)throw Error('一次最多引用 12 个素材');
  if(!refs.length)return '';
  const lines=refs.map((ref,i)=>{
    if(typeof ref?.text!=='string'||!ref.text.trim())throw Error('所选参考文本为空，请重新引用');
    const title=typeof ref.title==='string'?ref.title.slice(0,120):'画布文本';
    return '参考文本 '+(i+1)+'：'+JSON.stringify({title,text:ref.text});
  });
  const body=lines.join('\n');
  if(Buffer.byteLength(body)>128*1024)throw Error('参考文本过长，请减少或精简后再发送');
  return '画布参考文本：请将以下节点原文作为参考。\n'+body;
}
async function textModels(){
  const models=[];
  let cursor;
  do{
    const page=await rpc('model/list',{limit:100,includeHidden:false,...(cursor?{cursor}:{})});
    for(const m of page.data){
      if(!m.hidden&&m.inputModalities?.includes('text'))models.push({id:m.model,name:m.displayName||m.model,images:m.inputModalities.includes('image'),
        isDefault:Boolean(m.isDefault),defaultEffort:m.defaultReasoningEffort,
        fast:Boolean(m.serviceTiers?.some(t=>t.id==='priority')),
        efforts:(m.supportedReasoningEfforts||[]).map(o=>o.reasoningEffort).filter(Boolean)});
    }
    cursor=page.nextCursor;
  }while(cursor);
  return models;
}
async function composerPlugins(){
  const client=new Codex(true);
  try{
    await client.ready;
    const {marketplaces}=await client.call('plugin/installed',{cwds:[boardFolder]});
    const plugins=new Map();
    for(const market of marketplaces)for(const plugin of market.plugins){
      const info=plugin.interface;
      if(!plugin.enabled||!plugin.installed||!info?.displayName||plugin.disabledReason)continue;
      const logo=info.composerIconUrl||info.logoUrlDark||info.logoUrl;
      plugins.set(plugin.id,{id:plugin.id,label:info.displayName,description:info.shortDescription||'',
        logo:/^https:\/\/files\.openai\.com\//i.test(logo)?logo:null,color:info.brandColor,installedAt:plugin.installedAt});
    }
    return [...plugins.values()].sort((a,b)=>b.installedAt-a.installedAt||a.label.localeCompare(b.label));
  }finally{client.child.kill();}
}
async function composerPluginInputs(body){
  if(!body.plugins?.length)return [];
  if(!Array.isArray(body.plugins))throw Error('插件引用无效');
  const plugins=await composerPlugins();
  return [...new Set(body.plugins)].map(id=>{
    const plugin=plugins.find(p=>p.id===id);
    if(!plugin)throw Error('所选插件已不可用，请重新选择。');
    return {type:'mention',name:plugin.label,path:'plugin://'+plugin.id};
  });
}
async function composerSource(folder){
  if(process.platform!=='darwin')throw Error('请在 Mac 上使用此功能。');
  if(folder){
    const script='try\nreturn POSIX path of (choose folder with prompt "选择要在本轮引用的文件夹")\non error number -128\nreturn ""\nend try';
    const {stdout}=await runFile('/usr/bin/osascript',['-e',script],{timeout:120000});
    const dir=stdout.trimEnd();
    return dir?'参考文件夹：'+JSON.stringify(dir):'';
  }
  try{
    const script='if application "Dia" is not running then return ""\ntell application "Dia"\nset t to active tab of front window\nreturn (URL of t) & linefeed & (title of t)\nend tell';
    const {stdout}=await runFile('/usr/bin/osascript',['-e',script],{timeout:30000});
    const [url,...title]=stdout.trim().split('\n');
    if(/^https?:\/\//i.test(url))return 'Dia 标签页：'+title.join(' ')+' '+url;
  }catch{throw Error('无法读取 Dia，请检查 macOS 自动化权限或直接粘贴网页链接。');}
  throw Error('请先在 Dia 打开一个网页。');
}
async function installedSkills(threadId){
  let cwd=boardFolder;
  if(threadId){
    if(!validId(threadId))throw Error('目标对话无效');
    cwd=(await rpc('thread/read',{threadId,includeTurns:false})).thread.cwd||cwd;
  }
  const result=await rpc('skills/list',{cwds:[cwd],forceReload:true});
  return (result.data[0]?.skills||[]).filter(skill=>skill.enabled).map(skill=>({
    name:skill.name,path:skill.path,label:skill.interface?.displayName||skill.name,
    description:skill.interface?.shortDescription||skill.shortDescription||skill.description,
    source:skill.pluginId?.split('@')[0]||'本地文件'
  })).sort((a,b)=>a.label.localeCompare(b.label));
}
async function selectedSkillInputs(body){
  if(body.skills==null)return [];
  if(!Array.isArray(body.skills))throw Error('技能引用无效');
  if(!body.skills.length)return [];
  const catalog=await installedSkills(body.threadId||body.parent?.threadId||body.redo?.threadId);
  return [...new Set(body.skills)].map(path=>{
    const skill=catalog.find(item=>item.path===path);
    if(!skill)throw Error('所选技能在目标对话中不可用，请重新选择。');
    return {type:'skill',name:skill.name,path:skill.path};
  });
}
async function bundledImageSkill(cwd){
  const result=await rpc('skills/list',{cwds:[cwd],forceReload:false});
  const skill=result.data[0]?.skills?.find(s=>s.enabled&&s.scope==='system'&&s.name==='imagegen');
  return skill?{type:'skill',name:skill.name,path:skill.path}:null;
}
// Optional host metadata must not hold a valid generation request behind a stalled catalog.
async function optionalImageMetadata(read,fallback){
  let timer;
  try{
    return await Promise.race([read,new Promise(resolve=>{timer=setTimeout(()=>resolve(fallback),800);})]);
  }catch{return fallback;}
  finally{clearTimeout(timer);}
}
// A draft may be cancelled or submitted from another tab. Reserve at most
// one empty default chat; the user's prompt and files are sent only on submit.
let preparedImageChat=null;
function startBoardChat(writer){
  return writer.call('thread/start',{cwd:boardFolder,ephemeral:false,sandbox:'workspace-write',historyMode:'paginated'});
}
function prepareImageChat(){
  if(preparedImageChat)return;
  const writer=new TurnWriter(true);
  const draft={writer,skill:bundledImageSkill(boardFolder).catch(()=>null)};
  const discard=()=>{
    if(preparedImageChat===draft)preparedImageChat=null;
    clearTimeout(draft.timer);
    writer.submitting=false;writer.releaseWhenIdle();
  };
  draft.session=writer.ready.then(()=>startBoardChat(writer)).catch(()=>{discard();return null;});
  draft.timer=setTimeout(discard,90000);draft.timer.unref();
  preparedImageChat=draft;
}
function desktopMessage(text,quote,files,skills){
  const chunks=[];
  if(quote)chunks.push('引用卡片原文：\n'+quote);
  if(files.length)chunks.push('画布参考图：请读取以下本机原图，用作本轮参考。\n'+files.map((f,i)=>'参考图 '+(i+1)+'：'+f).join('\n'));
  if(skills.length)chunks.push('本轮使用的技能：'+skills.map(s=>'[$'+s.name+'](<'+s.path+'>)').join(' '));
  chunks.push(text);
  return chunks.join('\n\n');
}
async function queueForOwner(id,text,quote,files,model,skills,effort,mode,fast){
  if(fast)throw Error('请关闭本轮加速后排队，或在当前任务结束后再发送。');
  if(mode)throw Error('请等当前任务结束后再使用目标或计划模式。');
  if(effort)throw Error('此对话正在运行，排队时请沿用会话模型和推理强度，或等本轮结束后再发送。');
  if(model)throw Error('此对话正由另一连接处理。选择「沿用会话模型」可立即排队；也可以在会话释放后使用所选模型发送。');
  const message=desktopMessage(text,quote,files,skills);
  const owner=writers.get(id),ticket={message};
  if(owner&&!owner.closing)owner.queued.add(ticket);
  try{
    await runFile(codexCLI,['queue','--thread',id,'--message',message],{maxBuffer:65536});
  }catch(e){
    owner?.queued.delete(ticket);owner?.releaseWhenIdle();
    if(e.code==='E2BIG')throw Error('原会话正忙，这段内容太长，无法加入队列。草稿已保留，请等当前轮次完成后重新发送。');
    throw Error('原会话正在由 Codex 使用，消息未能加入队列。'+(e.stderr?.trim().split('\n').at(-1)||'请重试。'));
  }
  return {id,queued:true,message};
}
async function submitTurn(body,textMode,prepareOnly=false) {
  const apiImage=body.imageProvider==='sunburst';
  if(apiImage&&(prepareOnly||body.expectedTurnId||body.plan||body.goal||body.pluginRefs?.length||body.plugins?.length||body.skills?.length))
    throw Error('API 生图请使用独立的创作要求，移除其他技能、计划或插件。');
  if(body.redo){
    const saved=await recoverRedo(body,generationStore,rpc);
    if(saved)return saved;
  }
  if(typeof body.prompt!=='string'||!body.prompt.trim())throw Error('请输入发送内容');
  const files=await referenceFiles(body.refs);
  const makeWriter=async experimental=>new TurnWriter(experimental,apiImage?await sunburst.prepare(files,body.imageQuality):null);
  const skills=await selectedSkillInputs(body);
  const mentions=await composerPluginInputs(body);
  const plan=body.plan===true,goal=body.goal;
  if(goal!=null&&(typeof goal!=='string'||!goal.trim()||goal.length>4000))throw Error('请填写有效目标。');
  if((goal||plan)&&(!textMode||body.redo||body.expectedTurnId||prepareOnly||goal&&plan))throw Error('请在普通对话中单独使用计划或目标。');
  const continuing=body.threadId!=null;
  const {model,effort}=body;
  const fast=body.fast===true;
  if(model||effort!=null||fast){
    const catalog=await textModels();
    const entry=model?catalog.find(m=>m.id===model):null;
    if(model&&!entry)throw Error('所选模型当前不可用，请重新选择。');
    if(fast&&!(entry?entry.fast:catalog.length&&catalog.every(m=>m.fast)))throw Error('所选模型不支持本轮加速。');
    if(effort!=null&&!(entry?[entry]:catalog).some(m=>m.efforts.includes(effort)))throw Error('当前模型不支持所选推理强度，请重新选择。');
    if(files.length&&entry&&!entry.images)throw Error('请选择支持参考图的模型。');
  }
  if(body.redo)await Promise.all(files.map(file=>fs.access(file)));
  const fileContext=await fileReferenceContext(body.attachments,files.length);
  const textContext=textReferenceContext(body.textRefs,files.length+(body.attachments?.length||0));
  const imageRequest=!textMode||body.imageEdit===true||apiImage;
  const apiPrompt=apiImage?dispatchNote+[fileContext,textContext,body.prompt.trim()].filter(Boolean).join('\n\n'):'';
  const prompt=textMode?body.prompt.trim():(files.length?'请直接使用内置图像生成工具，按以下要求处理所附原图并返回成图。创作要求：':'请使用内置图像生成工具生成一张图片。创作要求：')+body.prompt.trim();
  const text=[fileContext,textContext,prompt].filter(Boolean).join('\n\n');
  if(body.redo){
    if(!validId(body.redo.threadId)||!validId(body.redo.turnId)||body.parent||continuing)throw Error('重做目标无效');
    const writer=await makeWriter(true);
    try{
      await writer.ready;
      const owner=writers.get(body.redo.threadId);
      if(owner?.closing)await owner.exited;
      if(owner?.active||owner?.queued.size)throw Error('原会话正在运行或有排队消息，请结束后重新核对。');
      const {thread}=await writer.call('thread/read',{threadId:body.redo.threadId,includeTurns:false});
      const imageSkill=!apiImage&&!skills.length&&await optionalImageMetadata(bundledImageSkill(thread.cwd),null);
      const dispatch=apiImage?apiPrompt:imageSkill?imageDispatchNote+[fileContext,textContext,body.prompt.trim()].filter(Boolean).join('\n\n'):text;
      histories.forget(body.redo.threadId);
      const result=await redoGeneration({writer,body,records:generationStore,
        hasQueuedInput:async id=>Boolean((await queueFingerprints(id))?.length),
        input:[{type:'text',text:dispatch},...skills,...mentions,...(imageSkill?[imageSkill]:[]),...files.map(path=>({type:'localImage',path}))],
        verifySource:async()=>{
          const historyData=await history(body.redo.threadId);
          const target=historyData.nodes.filter(n=>n.turnId===body.redo.turnId);
          if(!target.some(n=>n.kind==='generatedImage'&&n.status==='completed'))throw Error('只能重做已完成的生成图');
          return await generationStore.read('input',body.redo.threadId,body.redo.turnId)||target.filter(n=>n.kind==='inputText'||n.kind==='inputImage');
        },
        saveInput:r=>generationStore.write(body.snapshot,'input',r.id,r.turnId)});
      if(body.redo.mode==='branch'&&result.id!==body.redo.threadId){
        const name=newThreadTitle(body.prompt,'redo');
        await writer.call('thread/name/set',{threadId:result.id,name}).then(()=>{result.name=name;},()=>{});
      }
      return result;
    }finally{writer.submitting=false;writer.releaseWhenIdle();}
  }
  if(prepareOnly)return {message:desktopMessage(text,'',files,skills)};
  if(body.expectedTurnId!==undefined){
    if(!textMode||!validId(body.threadId)||!validId(body.expectedTurnId))throw Error('引导目标无效');
    const owner=writers.get(body.threadId);
    if(!owner||owner.closed||owner.active!==body.expectedTurnId)return {steered:false};
    try{
      const result=await owner.call('turn/steer',{threadId:body.threadId,expectedTurnId:body.expectedTurnId,
        clientUserMessageId:body.requestId,input:[{type:'text',text},...skills,...mentions,...files.map(path=>({type:'localImage',path}))]});
      return {steered:true,turnId:result.turnId};
    }catch(e){
      if(owner.active!==body.expectedTurnId||/no active turn|expected.*turn.*match|turn.*not active/i.test(e.message))return {steered:false};
      throw e;
    }
  }
  const quote=textMode&&typeof body.quote==='string'?body.quote.slice(0,2000):'';
  if(continuing&&(!validId(body.threadId)||body.parent))throw Error('请选择有效的目标对话');
  const resuming=body.resumeTurnId!==undefined;
  if(resuming&&(!textMode||!continuing||!validId(body.resumeTurnId)))throw Error('暂停轮次无效');
  const previous=writers.get(body.threadId);
  const busyImage='对话正在运行，API 生图不能排入其他轮次。请稍后再发送。';
  if(previous&&!previous.closing&&(previous.active||previous.submitting)&&(apiImage||previous.imageTool))throw Error(busyImage);
  if(previous?.stopping)throw Error('正在停止当前轮，请稍后重试。');
  if(previous?.closing)await previous.exited;
  else if(previous?.active){
    if(resuming)throw Error('该对话已有正在执行的任务。');
    return queueForOwner(body.threadId,text,quote,files,model,skills,effort,plan||goal,fast);
  }
  const newImageChat=!apiImage&&imageRequest&&!skills.length&&!continuing&&!body.parent;
  const draft=newImageChat&&!model?preparedImageChat:null;
  if(draft){preparedImageChat=null;clearTimeout(draft.timer);}
  const warmSession=draft?await draft.session:null;
  const reuse=warmSession&&!draft.writer.closed;
  const writer=reuse?draft.writer:await makeWriter(!continuing||plan||Boolean(goal));
  const preparedSkill=newImageChat?(draft?.skill||bundledImageSkill(boardFolder).catch(()=>null)):null;
  let id,session;
  try {
    await writer.ready;
    if(continuing){
      id=body.threadId;
      try{session=await writer.call('thread/resume',{threadId:id,excludeTurns:true});}
      catch(e){
        if(/already has an active writer/i.test(e.message)){
          if(apiImage)throw Error(busyImage);
          if(resuming)throw Error('原对话由 Codex 桌面端接管。请在原对话发送「继续」。');
          return queueForOwner(id,text,quote,files,model,skills,effort,plan||goal,fast);
        }
        throw e;
      }
      writer.track(id);
      const latest=await writer.call('thread/turns/list',{threadId:id,limit:1,itemsView:'notLoaded',sortDirection:'desc'});
      if(resuming&&(latest.data[0]?.id!==body.resumeTurnId||latest.data[0]?.status!=='interrupted')){
        throw Object.assign(Error('暂停的轮次已变化，请同步后重试。'),{status:409});
      }
      if(latest.data[0]?.status==='inProgress'){if(apiImage)throw Error(busyImage);writer.started(latest.data[0]);return queueForOwner(id,text,quote,files,model,skills,effort,plan||goal,fast);}
    }else if(body.parent){
      const {threadId,turnId}=body.parent;
      if(!validId(threadId)||!validId(turnId))throw Error('分支节点无效');
      if(!turns.has(threadId+'/'+turnId))await history(threadId);
      if(!turns.has(threadId+'/'+turnId))throw Error('请选择一个已完成的真实轮次');
      const {thread:parent}=await writer.call('thread/read',{threadId,includeTurns:false});
      session=await writer.call('thread/fork',{threadId,lastTurnId:turnId,cwd:parent.cwd,excludeTurns:true});
      id=session.thread.id;
      writer.track(id);
      if(parent.projectId&&parent.projectId!==session.thread.projectId){
        await writer.call('thread/metadata/update',{threadId:id,projectId:parent.projectId});
      }
      if(parent.section?.id&&parent.section.id!==session.thread.section?.id){
        await writer.call('thread/section/move',{threadId:id,sectionId:parent.section.id});
      }
    }else{
      session=reuse?warmSession:await startBoardChat(writer);
      id=session.thread.id;
      writer.track(id);
    }
    const context=quote?[{type:'text',text:'引用卡片原文：\n'+quote}]:[];
    await writer.checkImageTool();
    const imageSkill=!apiImage&&imageRequest&&!skills.length
      ?await optionalImageMetadata(preparedSkill||bundledImageSkill(session.thread.cwd||boardFolder),null):null;
    if(imageSkill)skills.push(imageSkill);
    const dispatchText=apiImage?apiPrompt:imageSkill?imageDispatchNote+[fileContext,textContext,body.prompt.trim()].filter(Boolean).join('\n\n'):text;
    if(goal){
      const existing=await writer.call('thread/goal/get',{threadId:id});
      if(existing.goal&&existing.goal.status!=='complete')throw Error('该对话已有目标，请先在 Codex 中完成或移除原目标。');
    }
    const mode=plan?{collaborationMode:{mode:'plan',settings:{
      model:model||session.model,reasoning_effort:effort||session.reasoningEffort||null,developer_instructions:null
    }}}:{};
    const result=await writer.call('turn/start',{threadId:id,...mode,...(fast?{serviceTierForTurn:'priority'}:{}),...(model?{model}:{}),...(effort?{effort}:{}),...(resuming?{clientUserMessageId:body.requestId}:{}),
      input:[...context,{type:'text',text:dispatchText},...skills,...mentions,...files.map(path=>({type:'localImage',path}))]});
    writer.started(result.turn);
    const delivery={id,turnId:result.turn.id};
    if(goal){
      // Never replay a submitted turn if goal registration fails.
      try{await writer.call('thread/goal/set',{threadId:id,objective:goal,status:'active',origin:'user'});}
      catch(e){delivery.goalWarning='消息已发送，但未能设置持续目标：'+e.message;}
    }
    if(continuing)return delivery;
    const name=newThreadTitle(body.prompt,body.parent?'branch':'new');
    const named=await writer.call('thread/name/set',{threadId:id,name}).then(()=>true,()=>false);
    return {...delivery,name:named?name:null};
  }catch(e){throw Error((!continuing&&id?'已创建对话 '+id+'，提交失败。':'')+e.message);}
  finally{writer.submitting=false;writer.releaseWhenIdle();}
}
async function readBody(req,limit=64000) {
  const chunks=[]; let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>limit)throw Error('这次内容超过画布接收上限');chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
const clarificationSending=new Set();
async function submitClarification({id,turnId,itemId,answers,requestId}){
  if(![id,turnId,itemId,requestId].every(validId)||!Array.isArray(answers)||answers.length>24||
    !answers.every(s=>typeof s==='string'&&s.length<=2000)||!answers.some(s=>s.trim()))throw Error('澄清回复无效');
  if(clarificationSending.has(id))throw Error('此对话正在提交答案，请稍后查看。');
  clarificationSending.add(id);
  let writer,ownsWriter=false,desktopWriter=false;
  try{
    if(writers.get(id)?.closing)await writers.get(id).exited;
    writer=writers.get(id);
    if(writer?.submitting)throw Error('此对话正在接收另一条消息，请稍后重试。');
    ownsWriter=!writer;
    if(ownsWriter){
      writer=new TurnWriter(true);
      await writer.ready;
      try{await writer.call('thread/resume',{threadId:id,excludeTurns:true});}
      catch(e){
        if(!/active writer/i.test(e.message))throw e;
        desktopWriter=true;
      }
      if(!desktopWriter)writer.track(id);
    }
    const {data}=await writer.call('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'full'});
    const latest=data[0];
    if(latest?.items.some(item=>item.type==='userMessage'&&item.clientId===requestId))return {id,turnId:latest.id};
    const source=latest?.items.findLast(isClarification);
    if(latest?.id!==turnId||source?.id!==itemId||source.questions.length!==answers.length)
      throw Object.assign(Error('这组问题已更新，请同步后查看最新问题。'),{status:409});
    const questionIds=new Set([itemId,...source.questions.map((_,i)=>clarificationKey(itemId,i))]);
    const answersThisQuestion=content=>content.some(part=>part.type==='text'&&
      readClarificationAnswers(part.text).some(row=>questionIds.has(row.questionItemId)));
    if(latest.items.some(item=>item.type==='userMessage'&&answersThisQuestion(item.content)))
      throw Object.assign(Error('这组问题已经提交。'),{status:409});
    const rows=source.questions.flatMap(({title},i)=>answers[i].trim()?
      [{questionItemId:clarificationKey(itemId,i),question:title,answer:answers[i].trim()}]:[]);
    const input=[{type:'text',text:clarificationOpen+'\n'+JSON.stringify(rows)+'\n'+clarificationClose}];
    const queue=await writer.call('thread/queue/list',{threadId:id,limit:100});
    const queued=queue.data.find(submission=>answersThisQuestion(submission.input));
    if(queued)return {id,queued:true,message:queued.input.find(part=>part.type==='text').text};
    if(desktopWriter&&latest.status==='completed'){
      await writer.call('thread/queue/add',{threadId:id,clientUserMessageId:requestId,input});
      return {id,queued:true,message:input[0].text};
    }
    if(latest.status==='inProgress'&&writer.active===turnId){
      const sent=await writer.call('turn/steer',{threadId:id,expectedTurnId:turnId,clientUserMessageId:requestId,input});
      return {id,turnId:sent.turnId};
    }
    if(latest.status!=='completed')throw Error('当前轮次还没有完成，请稍后再提交。');
    const {turn}=await writer.call('turn/start',{threadId:id,clientUserMessageId:requestId,turnTrigger:'send_user_message_async_question',input});
    writer.started(turn);
    return {id,turnId:turn.id};
  }finally{
    if(ownsWriter&&writer){writer.submitting=false;writer.releaseWhenIdle();}
    clarificationSending.delete(id);
  }
}
const updates=teamUpdates({base,port,storageScope,storedProjects,
  closeEvents:()=>{for(const stream of imageSubscribers)stream.end();},
  busy:()=>busyWriter(writers)||clarificationSending.size||sunburst.busy()||largeImages.busy()||coach.busy()});
const desktop=updates&&process.platform==='darwin'&&!memberMode?
  desktopLauncher({scope:storageScope,port,personal:legacyPreferences,projectDir,workspace:boardFolder,codexCLI,codexHome}):null;
// Session probes and token renewals are not board openings. A live update
// replaces the worker too, but its own completion panel takes precedence.
let startupPending=!updates?.session().attempt;
const server=http.createServer(async(req,res)=>{
  let release;
  const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(req.headers.host!==new URL(origin).host || (req.headers.origin && req.headers.origin!==origin)) return json({error:'仅限本地画布'},403);
  try {
    const url=new URL(req.url,origin);
    if(updates?.locked())return json({error:'画板正在切换版本'},503);
    if(updates&&req.method==='GET'&&url.pathname==='/api/update-client')
      return updates.watch(req,res,url.searchParams.get('client'));
    if(req.method==='GET'&&url.pathname==='/api/image-events'){
      if(req.headers['sec-fetch-site']==='cross-site'||req.headers.accept!=='text/event-stream')return json({error:'仅限本地画布'},403);
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      res.write(': ready\n\n');
      imageSubscribers.add(res);
      res.on('close',()=>imageSubscribers.delete(res));
      return;
    }
    if(req.method==='GET' && url.pathname==='/api/session'){
      const info={token,storageScope,memberMode,legacyPreferences,...(process.env.BOARD_INSTANCE?{instance:process.env.BOARD_INSTANCE}:{}),...updates?.session(),...(desktop?{desktopLauncher:true}:{})};
      if(startupPending&&req.headers['x-board-open']==='1'){
        startupPending=false;
        info.startupMotion=true;
      }
      return json(info);
    }
    if(req.method==='GET' && url.pathname==='/api/version') return json(await canvasVersion());
    if(req.method==='POST' && url.pathname.startsWith('/api/')){
      if(req.headers['x-board-token']!==token) return json({error:'请刷新页面重新连接'},403);
      const action=url.pathname.match(/^\/api\/update-(check|skip|restore|prefetch|prepare|progress|status|apply)$/)?.[1];
      if(updates&&action){
        if(req.headers.origin!==origin)return json({error:'仅限画板内操作'},403);
        return json(await updates.handle(action,await readBody(req,4096),res));
      }
      release=updates?.track(res);
      if(desktop&&(url.pathname==='/api/desktop-status'||url.pathname==='/api/desktop-install')){
        if(req.headers.origin!==origin)return json({error:'仅限画板内操作'},403);
        const input=await readBody(req,1024);
        if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)return json({error:'请求无效'},400);
        return json(await desktop(url.pathname==='/api/desktop-install'));
      }
      if(url.pathname==='/api/image-export'||url.pathname==='/api/clipboard-attachment'){
        if(req.headers.origin!==origin)return json({error:'仅限画板内操作'},403);
        if(url.pathname==='/api/clipboard-attachment'){
          const {url:source}=await readBody(req,4096);
          const bytes=await clipboardAttachment(uploads,source);
          res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});
          return res.end(bytes);
        }
        return json(await exportImages(await readBody(req,projectLimit)));
      }
      if(url.pathname==='/api/sunburst-key'){
        const input=await readBody(req,4096).catch(()=>null);
        if(!input)return json({error:'设置请求格式无效。'},400);
        return json(await sunburst.settings(input));
      }
      const coachAction=url.pathname.match(/^\/api\/coach-(list|read|preview|analyze|feedback|clear|active-preview|enable|pause|check)$/)?.[1];
      if(coachAction){
        const controller=new AbortController();
        res.once('close',()=>{if(!res.writableEnded)controller.abort();});
        try{return json(await coach.handle(coachAction,await readBody(req,256*1024),controller.signal));}
        catch(error){
          if(controller.signal.aborted)return;
          if(error.code)throw Error('复盘资料不可用，请刷新或重新选择报告。');
          throw error;
        }
      }
      if(url.pathname==='/api/artifact')return json(await storeArtifact(await readImageBody(req,artifactLimit),url.searchParams.get('ext')));
      if(url.pathname==='/api/voice-transcribe')return json({text:await transcribeVoice(await readImageBody(req,10*1024*1024))});
      if(url.pathname==='/api/upload'){
        const asset=await storeImage(await readImageBody(req));
        if(url.searchParams.has('board'))return json({asset,imageSizes:await cardImages.sizes([{assets:[asset]}])});
        return json(asset);
      }
      if(url.pathname==='/api/upload-original')return json(await largeImages.upload(req));
      if(url.pathname==='/api/prompt-library-read'||url.pathname==='/api/prompt-library-write'){
        const write=url.pathname.endsWith('-write');
        return json(await storedProjects(write?'prompt-write':'prompt-read',await readBody(req,write?projectLimit:64000)));
      }
      if(url.pathname==='/api/remove-background'){
        const png=await removeBackground(await readImageBody(req));
        res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});res.end(png);return;
      }
      if(url.pathname==='/api/project-assets'){
        const {id}=await readBody(req,64000);
        const {project}=await storedProjects('read',{id});
        if(!project)return json({project:null});
        const {meta,board}=project;
        const items=collectProjectAssets(board,await legacyAssetTimes(board));
        return json({project:{meta,items}});
      }
      const projectAction=url.pathname.match(/^\/api\/project-(list|read|activate|rename|copy|delete|ensure|write|migrate)$/)?.[1];
      if(projectAction){
        const input=await readBody(req,['ensure','write','migrate'].includes(projectAction)?projectLimit:64000);
        const result=await storedProjects(projectAction,input);
        if(projectAction==='delete')await coach.remove(input.id);
        if(projectAction==='read'&&result.project){
          const {board}=result.project;
          const [times,sizes]=await Promise.all([
            legacyAssetTimes(board),
            input.imageSizes===true?cardImages.sizes(board.lanes.flatMap(l=>[...l.nodes,...(l.referenceCopies||[])])):null
          ]);
          result.project.assetFileTimes=times;
          if(sizes)result.project.imageSizes=sizes;
        }
        return json(result);
      }
      const submitting=['/api/generate','/api/text','/api/steer'].includes(url.pathname);
      const prepareGuide=url.pathname==='/api/guide-draft';
      const messageLimit=2*1024*1024;
      const b=await readBody(req,submitting?messageLimit*4:prepareGuide?messageLimit:64000);
      if(url.pathname==='/api/composer-prediction'){
        if(!validId(b.id)||!validId(b.turnId))throw Error('对话或轮次编号无效');
        const controller=new AbortController();
        res.once('close',()=>{if(!res.writableEnded)controller.abort();});
        const text=await predictions.get(b.id,b.turnId,controller.signal);
        return json({id:b.id,turnId:b.turnId,text});
      }
      if(url.pathname==='/api/image-upscale'){
        const controller=new AbortController();
        res.once('close',()=>{if(!res.writableEnded)controller.abort();});
        return json(await largeImages.upscale(b,controller.signal));
      }
      if(url.pathname==='/api/expansion-preview')return json(await largeImages.preview(b.key));
      if(url.pathname==='/api/expansion-finish')return json(await largeImages.finish(b));
      if(url.pathname==='/api/expansion-compose'){
        if(typeof b.previewKey!=='string'||!b.previewKey.startsWith('upload/'))throw Error('扩图预览无效');
        return json(await largeImages.compose(b));
      }
      if(url.pathname==='/api/pinterest-playback')return json(await pinterestPlayback(b.source));
      if(url.pathname==='/api/pinterest-edit-image'){
        const {bytes,type}=await pinterestImage(b.url);
        res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        res.end(bytes);return;
      }
      if(url.pathname==='/api/pinterest-browse'){
        const result=await browsePinterest(b);
        if(result.pin?.type==='video'&&(!result.pin.url||/\.m3u8(?:[?#]|$)/i.test(result.pin.url))){
          const {url}=await pinterestPlayback(result.pin.source);
          if(url)result.pin.url=url;
        }
        if(b.action==='frame'&&b.stream&&result.image){
          const {image,type,url:pageURL,...metadata}=result;
          if(pageURL?.length<1600)metadata.url=pageURL;
          res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store',
            'X-Canvas-Frame':encodeURIComponent(JSON.stringify(metadata))});
          res.end(Buffer.from(image,'base64'));return;
        }
        return json(result);
      }
      if(url.pathname==='/api/pinterest-status')return json({open:false});
      if(submitting){
        const {snapshot,redo,...message}=b;
        if(Buffer.byteLength(JSON.stringify(message))>messageLimit)throw Error('这次内容超过画布接收上限');
      }
      if(b.redo&&(url.pathname!=='/api/generate'||typeof b.snapshot?.prompt!=='string'))throw Error('重做请求无效');
      if(prepareGuide)return json(await submitTurn(b,true,true));
      if(url.pathname==='/api/prepare-image'){prepareImageChat();return json({});}
      if(url.pathname==='/api/trim-video')return json(await trimVideo(b));
      if(url.pathname==='/api/gpt-share')return json(await importShare(b.url,storeImage,storeArtifact));
      if(url.pathname==='/api/gpt-list')return json(await listGPT(b.q));
      if(url.pathname==='/api/gpt-history')return json(await readGPT(b.id));
      if(url.pathname==='/api/gpt-image'){
        const image=await readGPTImage(b.id,b.key);
        res.writeHead(200,{'Content-Type':image.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(image.data);return;
      }
      if(url.pathname==='/api/codex-projects'){
        const catalog=new Codex(true);
        try{
          await catalog.ready;
          const desktop=await fs.readFile(path.join(codexHome,'.codex-global-state.json'),'utf8')
            .then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return {};throw e;});
          return json({projects:await codexProjects((m,p)=>catalog.call(m,p),desktop,codexHome,threadTitle)});
        }finally{catalog.child.kill();}
      }
      if(url.pathname==='/api/threads'){
        const page=await rpc('thread/list',{limit:60,sortKey:'updated_at',sortDirection:'desc',currentAccountOnly:true,...(b.cursor?{cursor:b.cursor}:{}),...(b.q?{searchTerm:String(b.q).slice(0,180)}:{})});
        return json({data:page.data.map(t=>({id:t.id,name:threadTitle(t)||t.id})),next:page.nextCursor});
      }
      if(url.pathname==='/api/thread-rename'){
        if(!validId(b.id))throw Error('对话编号无效');
        const name=typeof b.name==='string'?b.name.trim():'';
        if(!name||/[\r\n]/.test(name))throw Error('请输入单行对话名称');
        await rpc('thread/name/set',{threadId:b.id,name});
        predictions.invalidate(b.id);
        return json({name});
      }
      if(url.pathname==='/api/composer-plugins')return json({items:await composerPlugins()});
      if(url.pathname==='/api/composer-dia'||url.pathname==='/api/composer-folder')
        return json({text:await composerSource(url.pathname==='/api/composer-folder')});
      if(url.pathname==='/api/skills')return json({skills:await installedSkills(b.threadId)});
      if(url.pathname==='/api/composer-model'){
        if(!validId(b.threadId))throw Error('目标对话无效');
        const {thread}=await rpc('thread/read',{threadId:b.threadId,includeTurns:false});
        return json({model:thread.model,effort:thread.reasoningEffort});
      }
      if(url.pathname==='/api/models')return json({models:await textModels()});
      if(url.pathname==='/api/turn-stop')return json(await stopTurn(b));
      if(url.pathname==='/api/turn-activity'){
        if(!Array.isArray(b.ids)||b.ids.length>32||b.ids.some(id=>!validId(id)))throw Error('对话编号无效');
        const snapshots=await Promise.allSettled([...new Set(b.ids)].map(async id=>[id,await latestActivity(id)]));
        return json({turns:Object.fromEntries(snapshots.filter(x=>x.status==='fulfilled').map(x=>x.value))});
      }
      if(url.pathname==='/api/redo-preview'){
        if(!validId(b.id)||!validId(b.turnId))throw Error('轮次无效');
        const range=await redoRange(rpc,b.id,b.turnId);
        const data=await history(b.id);
        const nodes=data.nodes.filter(n=>n.turnId===b.turnId);
        const results=nodes.filter(n=>n.kind==='generatedImage'&&n.status==='completed');
        if(!results.length)throw Error('这里只能重做有真实轮次的生成图');
        const original=await generationStore.read('input',b.id,b.turnId);
        const inputs=original?[]:nodes.filter(n=>n.kind==='inputText'||n.kind==='inputImage');
        const recovered=original?null:legacyGeneration(inputs);
        const missing=[];
        for(const [i,ref] of (original||recovered).refs.entries()){
          try{
            if(ref.asset){const [file]=await referenceFiles([ref.asset.key]);await fs.access(file);}
            if(ref.file)await fileReferenceContext([ref.file],0);
          }catch{missing.push(i);}
        }
        return json({...range,count:results.length,missing,original,recovered});
      }
      if(url.pathname==='/api/bind-queued-input'){
        if(!validId(b.requestId)||!validId(b.id)||!validId(b.turnId))throw Error('排队轮次无效');
        const pending=await generationStore.read('queued',b.requestId);
        if(!pending||pending.id!==b.id)throw Error('未找到排队记录');
        let cursor,matched=false;
        do{
          const page=await rpc('thread/items/list',{threadId:b.id,turnId:b.turnId,limit:32,cursor});
          matched=page.data.some(({item})=>item.type==='userMessage'&&item.content.some(c=>c.type==='text'&&c.text.trim()===pending.message.trim()));
          cursor=page.nextCursor;
        }while(cursor&&!matched);
        if(!matched)throw Error('排队消息与轮次不匹配');
        await generationStore.write(pending.snapshot,'input',b.id,b.turnId);
        return json({});
      }
      if(url.pathname==='/api/history'){
        const data=await history(b.id,b.includeTitle===true,b.includeQueue===true,b.fresh===true);
        if(b.imageSizes===true)data.imageSizes=await cardImages.sizes(data.nodes);
        return json(data);
      }
      if(url.pathname==='/api/clarification'){
        if(!validId(b.requestId))throw Error('无效请求');
        const key='clarification/'+b.requestId;
        if(!requests.has(key))requests.set(key,submitClarification(b).catch(e=>{requests.delete(key);throw e;}));
        return json(await requests.get(key));
      }
      if(submitting){
        if(!validId(b.requestId))throw Error('无效请求');
        if(url.pathname==='/api/steer'&&!validId(b.expectedTurnId))throw Error('缺少当前任务编号');
        const key=url.pathname+'/'+b.requestId;
        if(!requests.has(key))requests.set(key,submitTurn(b,url.pathname!=='/api/generate').then(async result=>{
          if(!b.redo&&b.snapshot&&result.id&&result.turnId)await generationStore.write(b.snapshot,'input',result.id,result.turnId);
          if(b.snapshot&&result.queued){
            await generationStore.write({snapshot:b.snapshot,id:result.id,message:result.message},'queued',b.requestId);
            result.queuedInput=true;
          }
          return result;
        }).catch(e=>{if(b.redo||b.resumeTurnId)requests.delete(key);throw e;}));
        return json(await requests.get(key));
      }
      return json({error:'接口不存在'},404);
    }
    if(req.method!=='GET') return json({error:'不支持该操作'},405);
    release=updates?.track(res);
    if(url.pathname.startsWith('/artifacts/')&&url.searchParams.has('view')){
      const name=artifactFilename(url.pathname),view=url.searchParams.get('view');
      if(!name||filePreviewKind(path.extname(name).slice(1))!=='document'||!['cover','pages','page'].includes(view))throw Error('文档预览请求无效');
      const output=await documentPreview(path.join(artifactDir,name),path.join(uploads,'.document-previews'),view,Number(url.searchParams.get('page')));
      if(view==='pages')return json(output);
      res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, max-age=31536000, immutable'});
      const stream=createReadStream(output);res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
    }
    if(url.pathname.startsWith('/artifacts/'))return await serveArtifact(req,res,artifactFilename(url.pathname),url.searchParams.get('preview')==='1');
    let file;
    const uploaded=url.pathname.startsWith('/uploads/');
    if(uploaded||url.pathname.startsWith('/media/')){
      const [, , id, name]=url.pathname.split('/');
      file=uploaded?uploadPath(url.pathname.slice(9)):await fileFor(id,decodeURIComponent(name));
      const key=url.searchParams.get('board-preview');
      if(key){
        const bytes=await cardImages.preview(file,key);
        if(!bytes){res.writeHead(404,{'Cache-Control':'no-store'});return res.end();}
        res.writeHead(200,{'Content-Type':'image/png','Content-Length':bytes.length,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=31536000, immutable'});
        return res.end(bytes);
      }
    }
    if(uploaded){
      const stat=await fs.stat(file);
      res.writeHead(200,{'Content-Type':mime[path.extname(file)],'Content-Length':stat.size,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=31536000, immutable'});
      const stream=createReadStream(file);res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
    }
    if(!file){
      const relative=url.pathname==='/'?'index.html':url.pathname.slice(1);
      const redirect=legacyModules.get(relative);
      if(redirect){
        res.writeHead(302,{Location:'/'+redirect+url.search,'Cache-Control':'no-cache'});
        return res.end();
      }
      if(/^assets\/startup-(?:wide|narrow)\.mp4$/.test(relative)){
        return await serveRange(req,res,path.join(base,relative),{
          'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff'
        });
      }
      if(pages.has(relative))file=path.join(base,pages.get(relative));
      else if(/^assets\/update-(?:new\.svg|orbit\.(?:js|webp))$/.test(relative))file=path.join(base,relative);
      else if(/^assets\/settings\/(?:sunburst\.png|(?:close|key|eye|connected)\.svg)$/.test(relative))file=path.join(base,relative);
      else if(browserModules.has(relative)||/^assets\/(?:coach\/(?:mecha\.png|panel\/(?:avatar\.png|[a-z]+\.svg)|noto\/(?:wght\.css|files\/noto-sans-sc-[a-z0-9-]+\.woff2)|(?:alert|agent|like|wand)-[a-z]+\.svg|(?:book|close|filter|check|dot|copy|more|next)\.svg)|reply-markdown\.js|pin-hls\.js|clip-trimmer\.js|bot-avatar\.js|bot-ghost\.png|[a-z]+\.jpg|(?:project-logo-(?:motion|still)|project-check|project-chevron|project-dialog-close|thread-(?:dialog-close|search|add|added|clock|folder)|tool-(?:pointer|hand|text)|editor-(?:grip|draw|comment|cutout-(?:mask|pattern|subject|frame)|erase|crop|route|close|model|send)|group-(?:chat|image|terminal)|composer-(?:check|expanded|route|close|add|remove|model|send)|prompt-(?:list|quick-add|manage|dialog-add|close|category-add|chevron)|detail-(?:close|quote|image|download|locate|branch|open))\.svg)$/.test(relative))file=path.join(base,relative);
      else return json({error:'文件不存在'},404);
    }
    const data=await fs.readFile(file);
    res.writeHead(200,{'Content-Type':mime[path.extname(file).toLowerCase()]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache','Referrer-Policy':'no-referrer','X-Frame-Options':'SAMEORIGIN'});res.end(data);
  }catch(e){json({error:e.message},e.status===409?409:400);}
  finally{release?.();}
});
server.on('error',e=>{console.error(e.message);process.exit(1);});
if(updates)await updates.start(server);
else server.listen(port,'127.0.0.1',()=>{
  console.log('Snapin Canvas '+origin);
  void predictions.warmup();
});
process.on('exit',()=>bridge?.child.kill());
