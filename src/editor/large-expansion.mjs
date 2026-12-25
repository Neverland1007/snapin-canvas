import fs from 'node:fs/promises';
import path from 'node:path';
import {createReadStream,createWriteStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run=promisify(execFile);
export function largeExpansionService({base,uploads,referenceFiles}){
  const pending=new Map();
  let queue=Promise.resolve();
  function job(key,work){
    if(!pending.has(key)){
      const result=queue.then(work);
      queue=result.catch(()=>{});
      pending.set(key,result.finally(()=>pending.delete(key)));
    }
    return pending.get(key);
  }
  const temp=()=>path.join(uploads,randomUUID()+'.png');
  async function digest(file){
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(file))hash.update(chunk);
    return hash.digest('hex');
  }
  async function store(file,ext='png'){
    const name=await digest(file)+'.'+ext;
    await fs.rename(file,path.join(uploads,name));
    return {url:'/uploads/'+name,key:'upload/'+name};
  }
  // A tab can disappear after the worker finishes but before the project saves.
  // Reuse only verified outputs. Bump finish-v1 when alignment changes.
  const cacheDir=path.join(uploads,'.expansion-cache');
  async function compositeIndex(files,geometry){
    const hashes=await Promise.all(files.map(digest));
    const key=createHash('sha256').update(JSON.stringify(['finish-v1',geometry,hashes])).digest('hex');
    return path.join(cacheDir,key+'.json');
  }
  async function readComposite(index,width,height){
    try{
      const {image,preview}=JSON.parse(await fs.readFile(index,'utf8'));
      for(const name of new Set([image,preview])){
        if(typeof name!=='string'||!/^[a-f0-9]{64}\.png$/.test(name)||
            await digest(path.join(uploads,name))!==name.slice(0,64))return null;
      }
      return {key:'upload/'+image,url:'/uploads/'+image,width,height,previewUrl:'/uploads/'+preview};
    }catch{return null;}
  }
  async function rememberComposite(index,asset,preview){
    const tmp=index+'.'+randomUUID();
    await fs.mkdir(cacheDir,{recursive:true});
    try{
      await fs.writeFile(tmp,JSON.stringify({image:path.basename(asset.url),preview:path.basename(preview.url)}));
      await fs.rename(tmp,index);
    }finally{await fs.rm(tmp,{force:true});}
  }
  async function worker(...args){
    try{return (await run('python3',['-B',path.join(base,'scripts','large-expansion.py'),...args],{timeout:args[0]==='finish'?900000:240000})).stdout;}
    catch(e){throw Error('本机图片处理失败：'+(e.stderr?.trim()||e.message));}
  }
  async function preview(key){
    return job('preview:'+key,async()=>{
      const [source]=await referenceFiles([key]),file=temp();
      await fs.mkdir(uploads,{recursive:true});
      try{
        const info=JSON.parse(await worker('preview',source,file));
        return {...info,preview:info.preview?await store(file):null};
      }finally{await fs.rm(file,{force:true});}
    });
  }
  return {
    busy:()=>pending.size>0,
    preview,
    upscale({key,scale},signal){
      if(typeof key!=='string'||!key||![2,4].includes(scale))throw Error('请选择图片和放大倍率。');
      // Cancellation belongs to one editor. Reuse the large-image queue but
      // never share a running process between two independent requests.
      return job(Symbol('upscale'),async()=>{
        signal.throwIfAborted();
        const [source]=await referenceFiles([key]),file=temp(),thumb=temp();
        await fs.mkdir(uploads,{recursive:true});
        signal.throwIfAborted();
        const task=run('python3',['-B',path.join(base,'scripts','large-expansion.py'),'upscale',source,file,String(scale),thumb],{timeout:1800000});
        const stop=()=>task.child.kill();
        signal.addEventListener('abort',stop,{once:true});
        try{
          const {stdout}=await task.catch(e=>{throw Error(e.stderr?.trim()||'本机放大失败，请检查 Upscayl 或重试。');});
          signal.throwIfAborted();
          const {preview,width,height}=JSON.parse(stdout);
          const asset=await store(file);
          return {...asset,width,height,previewUrl:preview?(await store(thumb)).url:asset.url};
        }finally{
          signal.removeEventListener('abort',stop);
          await Promise.all([file,thumb].map(f=>fs.rm(f,{force:true})));
        }
      });
    },
    finish({sourceKey,generatedKey,width,height,x,y,sourceWidth,sourceHeight,originalWidth,originalHeight,replaceMargins,repair,mode,aspectWidth,aspectHeight}){
      if(mode==='whole'){
        const frame=JSON.stringify({width,height,x,y,sourceWidth,sourceHeight,aspectWidth,aspectHeight});
        return job(JSON.stringify(['whole',generatedKey,frame]),async()=>{
          const [raw]=await referenceFiles([generatedKey]);
          const file=temp(),thumb=temp();
          await fs.mkdir(uploads,{recursive:true});
          try{
            const {preview,...info}=JSON.parse(await worker('whole',raw,file,thumb,frame));
            const asset=info.cropped?await store(file):{};
            const thumbnail=preview?await store(thumb):null;
            return {...asset,...info,...(thumbnail?{previewUrl:thumbnail.url}:{})};
          }finally{await Promise.all([file,thumb].map(f=>fs.rm(f,{force:true})));}
        });
      }
      const geometry=JSON.stringify({width,height,x,y,sourceWidth,sourceHeight,originalWidth,originalHeight,replaceMargins,repairSides:repair?.sides});
      return job(JSON.stringify([sourceKey,generatedKey,repair?.guideKey,geometry]),async()=>{
        const [source,raw,...prior]=await referenceFiles([sourceKey,generatedKey,...(repair?.guideKey?[repair.guideKey]:[])]);
        const index=await compositeIndex([source,raw,...prior],geometry);
        const cached=await readComposite(index,width,height);
        if(cached)return cached;
        const file=temp(),thumb=temp();
        await fs.mkdir(uploads,{recursive:true});
        try{
          const info=JSON.parse(await worker('finish',source,file,raw,geometry,thumb,...prior));
          if(info.issue)return {issue:info.issue,...(info.repairGuide?{guide:await store(thumb),sides:info.sides}:{})};
          const asset=await store(file),preview=info.preview?await store(thumb):asset;
          await rememberComposite(index,asset,preview).catch(error=>console.warn('扩图缓存写入失败',error.message));
          return {...asset,width,height,previewUrl:preview.url};
        }finally{await Promise.all([file,thumb].map(f=>fs.rm(f,{force:true})));}
      });
    },
    compose({sourceKey,previewKey,width,height,x,y,sourceWidth,sourceHeight,originalWidth,originalHeight}){
      const geometry=JSON.stringify({width,height,x,y,sourceWidth,sourceHeight,originalWidth,originalHeight});
      return job(JSON.stringify([sourceKey,previewKey,geometry]),async()=>{
        const [source,background]=await referenceFiles([sourceKey,previewKey]);
        const file=temp();
        try{
          await worker('compose',source,file,background,geometry);
          const asset=await store(file);
          return {...asset,width,height,previewUrl:'/uploads/'+path.basename(background)};
        }finally{await fs.rm(file,{force:true});}
      });
    },
    async upload(req){
      await fs.mkdir(uploads,{recursive:true});
      const file=temp();let bytes=0;
      try{
        await pipeline(req,new Transform({transform(chunk,enc,next){
          bytes+=chunk.length;next(bytes>512*1024*1024?Error('原图超过 512 MB'):null,chunk);
        }}),createWriteStream(file,{flags:'wx',mode:0o600}));
        const fd=await fs.open(file,'r'),header=Buffer.alloc(12);
        try{await fd.read(header);}finally{await fd.close();}
        const ext=header.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'png':
          header[0]===255&&header[1]===216?'jpg':header.toString('ascii',0,3)==='GIF'?'gif':
          header.toString('ascii',0,4)==='RIFF'&&header.toString('ascii',8)==='WEBP'?'webp':null;
        if(!ext)throw Error('不支持的原图格式');
        const asset=await store(file,ext);
        const info=await preview(asset.key);
        return {...asset,width:info.width,height:info.height,previewUrl:info.preview?.url};
      }finally{await fs.rm(file,{force:true});}
    }
  };
}
