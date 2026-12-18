import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const bundled=path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/override');
const pending=new Map();
async function command(name,args){
  const options={timeout:90000,maxBuffer:2*1024*1024,env:{...process.env,LC_ALL:'C'}};
  try{return await exec(name,args,options);}
  catch(error){if(error.code!=='ENOENT')throw error;return exec(path.join(bundled,name),args,options);}
}
// Opening a board can request many covers in the same frame.
const slots=[Promise.resolve(),Promise.resolve()];
function shared(key,work){
  if(!pending.has(key)){
    const task=slots.shift().then(work).finally(()=>pending.delete(key));
    slots.push(task.catch(()=>{}));
    pending.set(key,task);
  }
  return pending.get(key);
}

// Cache by the original file's content hash. Publish complete files atomically.
async function prepare(source,cache){
  const index=path.join(cache,'pages.json');
  try{return JSON.parse(await fs.readFile(index,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  return shared(index,async()=>{
    await fs.mkdir(path.dirname(cache),{recursive:true});
    const temp=await fs.mkdtemp(cache+'-');
    try{
      const ext=path.extname(source);
      let pdf=source,slides;
      if(ext==='.key'&&process.platform==='darwin'){
        await command('/usr/bin/qlmanage',['-p','-o',temp,source]);
        const folder=path.basename(source)+'.qlpreview';
        const html=await fs.readFile(path.join(temp,folder,'Preview.html'),'utf8');
        slides=Array.from(html.matchAll(/<img\b[^>]*\bsrc="(Attachment\d+\.pdf)"/gi),m=>path.join(folder,m[1]));
        if(!slides.length)throw Error('Keynote 预览中没有幻灯片');
      }else if(ext!=='.pdf'){
        await command('soffice',['--headless','--convert-to','pdf','--outdir',temp,source]);
        pdf=path.join(temp,path.basename(source,ext)+'.pdf');
      }
      const count=slides?.length||Number((await command('pdfinfo',[pdf])).stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
      if(!count)throw Error('无法读取文档页数');
      const meta={count,slides,pdf:pdf===source?null:path.basename(pdf)};
      await fs.writeFile(path.join(temp,'pages.json'),JSON.stringify(meta));
      await fs.rename(temp,cache);
      return meta;
    }finally{await fs.rm(temp,{recursive:true,force:true});}
  });
}
export async function documentPreview(source,cacheRoot,view,page){
  const cache=path.join(cacheRoot,path.basename(source));
  const meta=await prepare(source,cache);
  if(view==='pages')return {count:meta.count};
  if(view==='cover')page=1;
  if(!Number.isInteger(page)||page<1||page>meta.count)throw Error('页码无效');
  const size=view==='cover'?480:1600;
  const dest=path.join(cache,size+'-'+page+'.png');
  try{await fs.access(dest);return dest;}catch(error){if(error.code!=='ENOENT')throw error;}
  return shared(dest,async()=>{
    const temp=await fs.mkdtemp(path.join(cache,'render-'));
    const input=meta.slides?path.join(cache,meta.slides[page-1]):meta.pdf?path.join(cache,meta.pdf):source;
    const n=String(meta.slides?1:page);
    try{
      await command('pdftoppm',['-f',n,'-l',n,'-singlefile','-scale-to',String(size),'-png',input,path.join(temp,'page')]);
      await fs.rename(path.join(temp,'page.png'),dest);
      return dest;
    }finally{await fs.rm(temp,{recursive:true,force:true});}
  });
}
