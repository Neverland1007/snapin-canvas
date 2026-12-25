// Shared by the offline installer and the long-lived team launcher.
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {lstat,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const unpack=promisify(gunzip);
export const maxBytes=64*1024*1024;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const validVersion=v=>typeof v==='string'&&/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}(-beta\.[1-9]\d{0,7})?$/.test(v);
export const channelOf=version=>version.includes('-beta.')?'beta':'stable';
export const validRollout=value=>Number.isInteger(value)&&value>=0&&value<=100;
export function newer(a,b){
  if(!validVersion(a)||!validVersion(b))throw Error('版本号无效');
  const parts=v=>{
    const [core,beta]=v.split('-beta.');
    return [...core.split('.').map(Number),beta?Number(beta):Number.MAX_SAFE_INTEGER];
  };
  const right=parts(b);
  for(const [i,part] of parts(a).entries()){
    const diff=part-right[i];
    if(diff)return diff>0;
  }
  return false;
}
export function manifest(envelope,key,expected){
  const {release,signature}=envelope;
  const pub=createPublicKey(key);
  if(pub.asymmetricKeyType!=='ed25519'||typeof signature!=='string'||
      !verify(null,Buffer.from(JSON.stringify(release)),pub,Buffer.from(signature,'base64')))
    throw Error('更新签名校验失败');
  // Only the original, stable-only format predates signed rollout controls.
  const legacy=release?.schema===1&&release.channel==='team'&&!('rollout' in release);
  if(!validVersion(release?.version)||
    (legacy?channelOf(release.version)!=='stable':
      release.schema!==2||release.channel!==channelOf(release.version)||!validRollout(release.rollout))||
    (expected&&expected!==channelOf(release.version))||
    !Number.isSafeInteger(release.size)||release.size<1||release.size>maxBytes||
    !/^[a-f0-9]{64}$/.test(release.sha256)||!Array.isArray(release.notes)||release.notes.length>40||
    !release.notes.every(s=>typeof s==='string'&&s.length<=500))throw Error('团队更新清单无效，请检查启动器版本');
  return legacy?{...release,channel:'stable',rollout:100}:release;
}

// The ID never leaves the installation. A release keeps its original cohort
// as the percentage changes, while a new version gets a fresh sample.
export function rolloutBucket(release,id){
  return Math.floor(parseInt(digest([release.channel,release.version,id].join('\n')).slice(0,8),16)*100/2**32);
}
async function eligible(root,release){
  if(release.rollout===100)return true;
  if(release.rollout===0)return false;
  const id=await readFile(join(root,'rollout-id'),'utf8').catch(async error=>{
    if(error.code!=='ENOENT')throw error;
    const value=randomUUID();
    await atomicWrite(root,'rollout-id',value);
    return value;
  });
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('无法确认本机更新分组');
  return rolloutBucket(release,id)<release.rollout;
}

// No shell, symlinks, executable hooks or archive-provided permissions.
export async function stage(root,release,bytes){
  if(bytes.length!==release.size||digest(bytes)!==release.sha256)throw Error('更新包完整性校验失败');
  const files=JSON.parse(await unpack(bytes,{maxOutputLength:128*1024*1024}));
  if(!Array.isArray(files)||files.length>5000)throw Error('更新包格式无效');
  const dir=await mkdtemp(join(root,'.install-'));
  try{
    for(const [name,base64] of files){
      if(typeof name!=='string'||name.length>512||/[\\:\0]/.test(name)||
        name.split('/').some(p=>!p||p==='.'||p==='..')||
        !/^(?:(?:src|assets|scripts|node_modules\/playwright-core)\/|(?:server\.mjs|package(?:-lock)?\.json|LICENSE|THIRD_PARTY_NOTICES\.md|SECURITY\.md)$)/.test(name)||
        typeof base64!=='string')throw Error('更新包路径无效');
      const path=join(dir,name);
      await mkdir(dirname(path),{recursive:true,mode:0o700});
      await writeFile(path,Buffer.from(base64,'base64'),{mode:0o600,flag:'wx'});
    }
    const info=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
    if(info.name!=='snapin-canvas'||info.version!==release.version)throw Error('更新包版本不匹配');
    for(const file of ['server.mjs','src/frontend/app.js','src/frontend/team-updates.js','src/frontend/index.html','src/frontend/style.css'])
      if(!(await readFile(join(dir,file))).length)throw Error('更新包不完整');
    const id=release.version+'-'+randomUUID();
    await rename(dir,join(root,id));
    return {version:release.version,id,sha256:release.sha256};
  }finally{await rm(dir,{force:true,recursive:true});}
}

async function atomicWrite(root,name,bytes){
  const tmp=join(root,'.'+name+'-'+randomUUID());
  try{
    await writeFile(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
    await rename(tmp,join(root,name));
  }finally{await rm(tmp,{force:true}).catch(()=>{});}
}
export function setCurrent(root,entry){
  return atomicWrite(root,'current.json',JSON.stringify(entry));
}
export async function current(root){
  const entry=await readFile(join(root,'current.json'),'utf8').catch(e=>{
    if(e.code!=='ENOENT')throw e;
  });
  if(!entry)return null;
  const {version,id,sha256}=JSON.parse(entry);
  if(!validVersion(version)||typeof id!=='string'||!id.startsWith(version+'-')||
    !/^[a-f0-9-]{36}$/.test(id.slice(version.length+1))||!/^[a-f0-9]{64}$/.test(sha256))
    throw Error('无法确认已安装的版本，请检查团队版程序目录');
  return {version,id,sha256};
}

export async function download(location,limit,progress,cancel){
  const url=new URL(location);
  // HTTP is only for an isolated local feed, never a remote mirror.
  if(url.username||url.password||!(url.protocol==='https:'||
    (url.hostname==='127.0.0.1'&&url.protocol==='http:')))throw Error('更新地址无效');
  const timeout=AbortSignal.timeout(progress?120000:10000);
  const signal=cancel?AbortSignal.any([timeout,cancel]):timeout;
  let response=await fetch(url,{signal,redirect:'manual',cache:'no-store'});
  if(response.status===302&&url.hostname==='github.com'){
    const next=new URL(response.headers.get('location'));
    if(next.protocol!=='https:'||next.hostname!=='release-assets.githubusercontent.com')throw Error('下载来源无效');
    response=await fetch(next,{signal,redirect:'error'});
  }
  if(response.status!==200||Number(response.headers.get('content-length'))>limit)
    throw Error('无法下载团队更新，请稍后再试');
  let count=0;
  const buffers=[];
  for await(const bytes of response.body){
    count+=bytes.length;
    if(count>limit)throw Error('更新文件过大');
    buffers.push(bytes);
    progress?.(Math.floor(100*count/limit));
  }
  return Buffer.concat(buffers);
}

export function distribution(config,root){
  const cache=join(root,'update.gz');
  let selected;
  const preference=()=>selected==='beta'?'skipped-version-beta':'skipped-version';
  async function channel(){
    if(!selected){
      // A damaged preference must never keep an existing board from opening.
      const value=await readFile(join(root,'update-channel'),'utf8').catch(error=>
        error.code==='ENOENT'?config.bootstrap?.release.channel:'stable');
      selected??=value==='beta'?'beta':'stable';
    }
    return selected;
  }
  let checking,preparing,latest,staged,transfer,lastCheck=0,skipped,ready=false;
  // Serialize changes to the single cache slot, never the network transfer.
  // A skip or superseding release can therefore cancel a slow download.
  let changes=Promise.resolve();
  function change(work){
    const result=changes.then(work);
    changes=result.catch(()=>{});
    return result;
  }
  async function cached(release){
    try{
      const stat=await lstat(cache);
      if(stat.isFile()&&stat.size===release.size){
        const bytes=await readFile(cache);
        if(digest(bytes)===release.sha256)return bytes;
      }
    }catch{}
    ready=false;
    await rm(cache,{force:true}).catch(()=>{});
  }
  async function discard(){
    if(transfer){
      transfer.controller.abort();
      await transfer.promise.catch(()=>{});
    }
    ready=false;
    await rm(cache,{force:true}).catch(()=>{});
  }
  async function clearStage(){
    if(preparing)await preparing.catch(()=>{});
    if(!staged)return;
    const old=staged;
    staged=null;
    await rm(join(root,old.id),{recursive:true,force:true}).catch(()=>{});
  }
  async function select(value){
    if(!['stable','beta'].includes(value))throw Error('更新通道无效');
    if(await channel()===value)return {channel:selected};
    if(preparing)throw Error('正在准备更新，请稍后重试');
    await atomicWrite(root,'update-channel',value);
    selected=value;
    checking=latest=skipped=undefined;
    lastCheck=0;
    await discard();
    await clearStage();
    return {channel:selected};
  }
  async function accept(release,installed){
    if(skipped===undefined){
      skipped=await readFile(join(root,preference()),'utf8').catch(error=>{
        if(error.code!=='ENOENT')throw error;
        return '';
      });
    }
    if(!newer(release.version,installed)||!await eligible(root,release)){
      latest=null;
      await discard();
      await clearStage();
    }else{
      if(latest?.sha256!==release.sha256||latest.version!==release.version){
        if(transfer)await discard();
        await clearStage();
        ready=Boolean(await cached(release));
      }
      if(skipped===release.version&&!preparing)await discard();
      latest=release;
    }
    lastCheck=Date.now();
  }
  async function check(manual,installed){
    const name=await channel();
    if(!manual&&Date.now()-lastCheck<60000&&latest&&newer(latest.version,installed))return;
    if(checking)return checking;
    const url=name==='stable'?config.feed:new URL('beta.json',config.feed);
    const job=download(url,128*1024).then(bytes=>{
      const release=manifest(JSON.parse(bytes),config.key,name);
      return change(()=>{
        if(checking!==job)throw Error('更新通道已切换');
        return accept(release,installed);
      });
    }).catch(error=>{
      if(checking===job)lastCheck=0;
      throw error;
    }).finally(()=>{if(checking===job)checking=null});
    checking=job;
    return job;
  }
  function target(version,installed){
    if(!lastCheck||!latest||latest.version!==version||!newer(version,installed))throw Error('版本已变化，请重新检查');
    return latest;
  }
  function status(release){
    return {skipped:skipped===release.version,ready:ready||staged?.sha256===release.sha256,
      progress:transfer?.progress??null};
  }
  // Prefetch stores only a verified compressed file. Extracting runnable
  // code and issuing a prepare acknowledgement require an explicit click.
  function fetchPackage(release){
    if(transfer)return transfer.promise;
    const job=transfer={progress:0,controller:new AbortController()};
    const signal=job.controller.signal;
    job.promise=(async()=>{
      if(ready){
        const bytes=await cached(release);
        if(bytes)return bytes;
      }
      signal.throwIfAborted();
      const name='team-v'+release.version+'/canvas.gz';
      const data=await download(config.base+name,release.size,p=>{job.progress=p},signal);
      signal.throwIfAborted();
      if(data.length!==release.size||digest(data)!==release.sha256)throw Error('更新包完整性校验失败');
      await atomicWrite(root,'update.gz',data);
      ready=true;
      return data;
    })().finally(()=>{transfer=null});
    return job.promise;
  }
  async function prepare(release){
    if(staged?.sha256===release.sha256)return staged;
    const data=await fetchPackage(release);
    const next=await stage(root,release,data);
    if(staged)await rm(join(root,staged.id),{recursive:true,force:true});
    staged=next;
    return next;
  }
  return {
    channel,
    async query({action,manual,version,channel:value},installed){
      if(action==='channel')return change(()=>select(value));
      if(action==='check'){
        await check(manual,installed);
        await changes;
        return latest?{channel:selected,release:latest,...status(latest)}:{channel:selected,release:null};
      }
      if(action==='authorize'){
        if(checking)await checking;
        await check(true,installed);
        await changes;
        const release=target(version,installed);
        if(preparing||!staged||staged.sha256!==release.sha256)throw Error('请先下载并验证更新');
        return {version};
      }
      if(action==='progress')return latest?status(latest):{progress:null};
      if(action==='skip'||action==='restore'){
        return change(async()=>{
          const release=target(version,installed);
          if(preparing)throw Error('正在准备更新，请稍后重试');
          const value=action==='skip'?version:'';
          await atomicWrite(root,preference(),value);
          skipped=value;
          if(skipped){
            await discard();
            await clearStage();
          }
          return status(release);
        });
      }
      if(action!=='prefetch'&&action!=='prepare')throw Error('未知更新操作');
      if(lastCheck&&Date.now()-lastCheck>=60000)await check(true,installed);
      const {job,release}=await change(()=>{
        const release=target(version,installed);
        if(action==='prefetch'){
          if(skipped===version||status(release).ready)return {release};
          return {release,job:fetchPackage(release)};
        }
        preparing??=prepare(release).finally(()=>{preparing=null});
        return {release,job:preparing};
      });
      const result=await job;
      if(target(version,installed).sha256!==release.sha256||
        (action==='prepare'&&result.sha256!==release.sha256))throw Error('版本已变化，请重新检查');
      return {version,...status(release)};
    },
    take(version,installed){
      const release=target(version,installed);
      if(preparing||!staged||staged.sha256!==release.sha256)throw Error('请先下载并验证更新');
      const entry=staged;
      staged=null;
      return entry;
    }
  };
}
