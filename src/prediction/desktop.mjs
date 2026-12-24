// Read already visible suggestions. No model requests or UI actions.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {promises as fs,constants} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const run=promisify(execFile);
const source=fileURLToPath(new URL('Windows.swift',import.meta.url));
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const decision=/^(\S+) info \[cumberbatch\] cumberbatch_safety_decision sourceThreadId=(\S+) sourceTurnId=(\S+) suppressed=(true|false)(.*)$/;
// Index only decision metadata from the selected desktop process. A decision
// indicates provenance, not a TTL. On each read the actual window must still
// contain the suggestion, even if the decision was made on another day.
const decisionCache=new Map();
async function entries(path,pid){
  const handle=await fs.open(path,constants.O_RDONLY|constants.O_NOFOLLOW).catch(()=>null);
  if(!handle)return [];
  try{
    const {dev,ino,size,mtimeMs}=await handle.stat();
    const cached=decisionCache.get(path);
    if(cached?.dev===dev&&cached.ino===ino&&cached.size===size&&cached.mtimeMs===mtimeMs)return cached.events;
    const incremental=cached?.dev===dev&&cached.ino===ino&&size>cached.size;
    const events=incremental?cached.events.slice():[];
    let offset=incremental?cached.next:0, next=offset;
    // Read at most one chunk at a time. Never retain unrelated log lines.
    const buffer=Buffer.alloc(Math.min(256*1024,size));
    let carry='';
    while(offset<size){
      const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,size-offset),offset);
      if(!bytesRead)break;
      offset+=bytesRead;
      const lines=(carry+buffer.toString('latin1',0,bytesRead)).split('\n');
      carry=lines.pop();
      if(carry.length>buffer.length)carry='';
      next=offset-carry.length;
      for(const line of lines){
        if(!line.includes('cumberbatch_safety_decision'))continue;
        const match=decision.exec(line.trimEnd());
        if(!match)continue;
        const [,stamp,id,turn,flag,extra]=match,at=Date.parse(stamp);
        if(Number.isFinite(at))events.push({pid,id,turn,at,allowed:flag==='false'&&!extra});
      }
    }
    if(decisionCache.size>=64)decisionCache.delete(decisionCache.keys().next().value);
    decisionCache.set(path,{dev,ino,size,mtimeMs,next,events});
    return events;
  }finally{await handle.close();}
}

export async function approved(threadId,turnId,now,root=join(homedir(),'Library/Logs/com.openai.codex'),scope){
  const files=await fs.readdir(root,{recursive:true,withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  let latest;
  for(const file of files){
    if(!file.isFile())continue;
    const pid=Number(/^codex-desktop-[a-f0-9-]+?-(\d+)-t\d+-.*\.log$/.exec(file.name)?.[1]);
    if(!Number.isSafeInteger(pid)||pid<2||(scope&&pid!==scope.pid))continue;
    for(const event of await entries(join(file.parentPath,file.name),pid)){
      if(event.id!==threadId||(scope&&event.at<scope.start*1000))continue;
      if(event.at>now)return null;
      if(!latest||latest.at<event.at)latest=event;
      else if(latest.at===event.at&&(event.turn!==latest.turn||event.pid!==latest.pid||event.allowed!==latest.allowed))return null;
    }
  }
  // If the log was rotated out, require a unique live Codex window and
  // independently matching visible history. Never override a newer decision.
  if(!latest)return scope?{pid:scope.pid,stamp:scope.start}:null;
  if(latest.turn!==turnId||!latest.allowed)return null;
  return {pid:latest.pid,stamp:latest.at/1000};
}

let tool;
export async function buildReader(){
  const hash=createHash('sha256').update(await fs.readFile(source)).update(process.arch).digest('hex').slice(0,24);
  const dir=join(tmpdir(),'project-canvas-predictions-'+process.getuid()+'-'+hash);
  await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const stat=await fs.lstat(dir);
  if(!stat.isDirectory()||stat.uid!==process.getuid()||(stat.mode&0o077))throw Error('Invalid helper directory');
  const binary=join(dir,'WindowReader');
  const file=await fs.lstat(binary).catch(()=>null);
  if(file?.isFile()&&file.uid===stat.uid&&(file.mode&0o111))return binary;
  const temp=join(dir,randomUUID());
  try{
    await run('/usr/bin/swiftc',['-parse-as-library',source,'-o',temp],{timeout:90_000});
    await fs.rename(temp,binary);
  }finally{await fs.rm(temp,{force:true}).catch(()=>{});}
  return binary;
}
async function scan(input,signal,args=[]){
  tool??=buildReader().catch(error=>{tool=null;throw error;});
  const binary=await tool;
  signal.throwIfAborted();
  const task=run(binary,args,{timeout:120_000,maxBuffer:32*1024,signal});
  task.child.stdin.on('error',()=>{});
  task.child.stdin.end(JSON.stringify(input));
  const {stdout}=await task;
  return stdout?JSON.parse(stdout):null;
}

async function windowDecision(id,turnId,now,title,signal){
  const scope=await scan(title,signal,['--identify']);
  if(!scope?.pid||!scope.start)return null;
  return approved(id,turnId,now,undefined,scope);
}

export function desktopPredictions({enabled,lookup=windowDecision,read=scan,resolveTitle,now=Date.now,
  warm=()=>scan(null,new AbortController().signal,['--warmup']),busy=()=>false,
  schedule=(fn,ms)=>setTimeout(fn,ms).unref()}){
  let warming;
  function warmup(){
    if(!enabled)return;
    return warming??=Promise.resolve().then(warm).catch(()=>false);
  }
  const latest=new Map(),running=new Map();
  function invalidate(id){
    const entry=latest.get(id);
    clearTimeout(entry?.timer);
    clearTimeout(entry?.expiry);
    latest.delete(id);
    running.get(id)?.controller.abort();
    running.delete(id);
  }
  // Remember only live turns. Opening old boards must not start window scans.
  function started(id,turnId,observedAt=now()){
    if(!enabled||!uuid.test(id)||!uuid.test(turnId))return;
    const prev=latest.get(id);
    if(prev?.observedAt>observedAt)return;
    invalidate(id);
    if(latest.size>=256)invalidate(latest.keys().next().value);
    latest.set(id,{turnId,active:true,observedAt});
  }
  function prefetch(id,entry,attempt=0){
    // Codex may display the hint a few seconds after the final answer.
    const delay=[900,3000,6500][attempt];
    if(!delay)return;
    entry.timer=schedule(async()=>{
      if(latest.get(id)!==entry||entry.cache||running.has(id))return;
      // Reserve a slot for foreground reads. Never start a turn to get a hint.
      if(running.size===0)await get(id,entry.turnId);
      if(latest.get(id)===entry&&!entry.cache)prefetch(id,entry,attempt+1);
    },delay);
  }
  function observe(id,turn,items,title,observedAt){
    if(!enabled||!uuid.test(id))return;
    const prev=latest.get(id);
    if(prev?.observedAt>observedAt)return;
    if(turn?.status==='inProgress'||turn?.status==='confirming')return started(id,turn.id,observedAt);
    if(turn?.status!=='completed'||!uuid.test(turn.id)||!Array.isArray(items)){invalidate(id);return;}
    const input=items.findLast(i=>i.type==='userMessage');
    const output=items.findLast(i=>i.type==='agentMessage'&&i.phase!=='commentary');
    const question=input?.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n').trim().slice(-8192);
    const answer=output?.text?.trim().slice(-24_576);
    const name=title??prev?.title;
    if(!answer){
      if(!prev?.active||prev.turnId!==turn.id)invalidate(id);
      return;
    }
    if(prev?.turnId===turn.id&&(!prev.title||prev.title===name)&&prev.question===question&&prev.answer===answer){
      prev.title=name;
      prev.observedAt=observedAt;return;
    }
    invalidate(id);
    if(latest.size>=256)invalidate(latest.keys().next().value);
    const entry={turnId:turn.id,title:name,question,answer,observedAt};
    latest.set(id,entry);
    if(prev?.active&&prev.turnId===turn.id)prefetch(id,entry);
  }
  function unambiguous(id,entry){
    const at=now();
    return entry===latest.get(id)&&entry.title&&at-entry.observedAt<=75_000&&
      ![...latest.values()].some(x=>x!==entry&&x.title===entry.title&&at-x.observedAt<=75_000);
  }
  async function get(id,turnId,signal){
    const entry=latest.get(id);
    if(signal?.aborted||busy(id)||!entry||entry.active||entry.turnId!==turnId||now()-entry.observedAt>75_000)return null;
    if(running.has(id))return subscribe(id,running.get(id),signal);
    if(running.size>=2)return null;
    const controller=new AbortController();
    const task=(async()=>{
      // Reading the local title does not submit a turn or start a model.
      if(!entry.title){
        const resolved=await resolveTitle?.(id);
        if(entry.title&&entry.title!==resolved)return null;
        entry.title=resolved;
      }
      const {title,question,answer}=entry;
      if(controller.signal.aborted||!unambiguous(id,entry))return null;
      const approval=await lookup(id,turnId,now(),title,controller.signal);
      if(!approval||controller.signal.aborted||!unambiguous(id,entry))return null;
      // The helper checks the live input and transcript before reusing any OCR.
      const cached=entry.cache;
      const known=cached?.pid===approval.pid&&cached.stamp===approval.stamp?cached.signature:undefined;
      const result=await read({...approval,title,question:question||'',answer,known},controller.signal);
      const reuse=known&&result?.unchanged===true;
      const text=reuse?cached.text:typeof result==='string'?result:result?.text;
      if(!reuse){
        clearTimeout(entry.expiry);
        delete entry.cache;
      }
      if(typeof text!=='string'||!text.trim()||text.length>2048||/[\x00-\x1f\x7f]/.test(text))return null;
      const current=await lookup(id,turnId,now(),title,controller.signal);
      if(controller.signal.aborted||busy(id)||!unambiguous(id,entry)||current?.pid!==approval.pid||current?.stamp!==approval.stamp)return null;
      if(!reuse&&typeof result?.signature==='string'&&result.signature){
        entry.cache={...approval,signature:result.signature,text};
        entry.expiry=setTimeout(()=>{delete entry.cache;},60_000).unref();
      }
      return text;
    })().catch(()=>null).finally(()=>{if(running.get(id)?.controller===controller)running.delete(id);});
    const work={controller,task,waiters:0};
    running.set(id,work);
    return subscribe(id,work,signal);
  }
  // One tab typing should cancel a private scan, but not another tab's read.
  async function subscribe(id,work,signal){
    work.waiters++;
    function stop(){
      if(--work.waiters===0&&running.get(id)===work){
        running.delete(id);
        work.controller.abort();
      }
    }
    signal?.addEventListener('abort',stop,{once:true});
    try{
      const result=await work.task;
      return signal?.aborted?null:result;
    }finally{signal?.removeEventListener('abort',stop);}
  }
  return {warmup,started,observe,get,invalidate};
}
