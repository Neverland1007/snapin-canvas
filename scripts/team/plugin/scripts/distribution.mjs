// Shared by the offline installer and the long-lived team launcher.
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const unpack=promisify(gunzip);
export const maxBytes=64*1024*1024;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const validVersion=v=>typeof v==='string'&&/^(0|[1-9]\d{0,7})(\.(0|[1-9]\d{0,7})){2}$/.test(v);
export function newer(a,b){
  if(!validVersion(a)||!validVersion(b))throw Error('版本号无效');
  const right=b.split('.');
  for(const [i,part] of a.split('.').entries()){
    const diff=Number(part)-Number(right[i]);
    if(diff)return diff>0;
  }
  return false;
}
export function manifest(envelope,key){
  const {release,signature}=envelope;
  const pub=createPublicKey(key);
  if(pub.asymmetricKeyType!=='ed25519'||typeof signature!=='string'||
      !verify(null,Buffer.from(JSON.stringify(release)),pub,Buffer.from(signature,'base64')))
    throw Error('更新签名校验失败');
  if(release?.channel!=='team'||release.schema!==1||!validVersion(release.version)||
    !Number.isSafeInteger(release.size)||release.size<1||release.size>maxBytes||
    !/^[a-f0-9]{64}$/.test(release.sha256)||!Array.isArray(release.notes)||release.notes.length>40||
    !release.notes.every(s=>typeof s==='string'&&s.length<=500))throw Error('团队更新清单无效，请检查启动器版本');
  return release;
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

export async function setCurrent(root,entry){
  const tmp=join(root,'.current-'+randomUUID());
  try{
    await writeFile(tmp,JSON.stringify(entry),{flag:'wx',mode:0o600,flush:true});
    await rename(tmp,join(root,'current.json'));
  }finally{await rm(tmp,{force:true}).catch(()=>{});}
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

export async function download(location,limit,progress){
  const url=new URL(location);
  // HTTP is only for an isolated local feed, never a remote mirror.
  if(url.username||url.password||!(url.protocol==='https:'||
    (url.hostname==='127.0.0.1'&&url.protocol==='http:')))throw Error('更新地址无效');
  const signal=AbortSignal.timeout(progress?120000:10000);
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
  let checking,preparing,latest,staged,lastCheck=0,progress=null;
  async function check(manual){
    // Cache only near-simultaneous tab opens. Each four-hour tick must
    // actually reach the feed, even if the prior download was slow.
    if(!manual&&Date.now()-lastCheck<60000&&latest)return latest;
    checking??=download(config.feed,128*1024).then(bytes=>{
      latest=manifest(JSON.parse(bytes),config.key);
      lastCheck=Date.now();
      return latest;
    }).catch(error=>{
      latest=null;
      throw error;
    }).finally(()=>{checking=null});
    return checking;
  }
  async function prepare(release){
    if(staged?.sha256===release.sha256)return staged;
    progress=0;
    try{
      const name='team-v'+release.version+'/canvas.gz';
      const data=await download(config.base+name,release.size,p=>{progress=p});
      const next=await stage(root,release,data);
      if(staged)await rm(join(root,staged.id),{recursive:true,force:true});
      staged=next;
      return next;
    }finally{progress=null;}
  }
  function target(version,installed){
    if(!latest||latest.version!==version||!newer(version,installed))throw Error('版本已变化，请重新检查');
    return latest;
  }
  return {
    async query({action,manual,version},installed){
      if(action==='check'){
        const release=await check(manual);
        return {release:newer(release.version,installed)?release:null};
      }
      if(action==='progress')return {progress};
      if(action!=='prepare')throw Error('未知更新操作');
      const release=target(version,installed);
      preparing??=prepare(release).finally(()=>{preparing=null});
      const result=await preparing;
      if(result.sha256!==release.sha256)throw Error('版本已变化，请重新检查');
      return {version};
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
