import fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {fileVersion} from './history-cache.mjs';

const run=promisify(execFile);
const edge=768;
const png=Buffer.from('89504e470d0a1a0a','hex');

// Only trust the encoded dimensions when EXIF has no rotation or reflection.
function upright(tiff){
  if(tiff.length<8)return false;
  const order=tiff.toString('ascii',0,2);
  if(order!=='II'&&order!=='MM')return false;
  const little=order==='II';
  const u16=i=>little?tiff.readUInt16LE(i):tiff.readUInt16BE(i);
  const u32=i=>little?tiff.readUInt32LE(i):tiff.readUInt32BE(i);
  const start=u32(4);
  if(u16(2)!==42||start<8||start+2>tiff.length)return false;
  const end=start+2+12*u16(start);
  if(end>tiff.length)return false;
  for(let i=start+2;i<end;i+=12){
    if(u16(i)===0x112)return u16(i+2)===3&&u32(i+4)===1&&u16(i+8)===1;
  }
  return true;
}

// Read only a bounded header. Unknown formats and incomplete headers keep the
// original browser path. Never flatten an animated image into a static poster.
async function dimensions(b,handle,fileSize){
  if(b.length>=33&&b.subarray(0,8).equals(png)){
    if(b.readUInt32BE(8)!==13||b.toString('ascii',12,16)!=='IHDR')return null;
    const width=b.readUInt32BE(16),height=b.readUInt32BE(20);
    // Metadata can exceed the first 16 KiB. Skip chunk bodies by length,
    // checking for animation and orientation before trusting the first IDAT.
    let start=0,reads=1;
    for(let offset=33;offset+12<=fileSize;){
      if(offset+8>start+b.length){
        if(++reads>4)return null;
        start=offset;
        const {bytesRead}=await handle.read(b,0,b.length,start);
        if(bytesRead<8)return null;
        b=b.subarray(0,bytesRead);
      }
      const i=offset-start,length=b.readUInt32BE(i),tag=b.toString('ascii',i+4,i+8);
      offset+=12+length;
      if(offset>fileSize||tag==='acTL'||tag==='IEND')return null;
      if(tag==='eXIf'&&(i+8+length>b.length||!upright(b.subarray(i+8,i+8+length))))return null;
      if(tag==='IDAT')return {width,height,still:true,extendedHeader:reads>1};
    }
    return null;
  }
  if(b.length>=10&&['GIF87a','GIF89a'].includes(b.toString('ascii',0,6)))
    return {width:b.readUInt16LE(6),height:b.readUInt16LE(8)};
  if(b.length>=30&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){
    const codec=b.toString('ascii',12,16);
    if(codec==='VP8X'&&!(b[20]&8))return {width:1+b.readUIntLE(24,3),height:1+b.readUIntLE(27,3),still:!(b[20]&2)};
    if(codec==='VP8 ')return {width:b.readUInt16LE(26)&16383,height:b.readUInt16LE(28)&16383,still:true};
    if(codec==='VP8L')return {width:1+(b.readUInt32LE(21)&16383),height:1+((b.readUInt32LE(21)>>>14)&16383),still:true};
  }
  if(b[0]===255&&b[1]===216){
    for(let i=2;i+9<=b.length&&b[i]===255;){
      const tag=b[i+1],length=b.readUInt16BE(i+2);
      if(length<2||tag===0xda||tag===0xd9)break;
      // Camera EXIF can rotate the decoded image. Keep the original in this
      // case unless the uploader already supplied its browser dimensions.
      if(tag===0xe1&&b.toString('ascii',i+4,i+8)==='Exif'&&!upright(b.subarray(i+10,i+length+2)))return null;
      if([0xc0,0xc1,0xc2].includes(tag))return {width:b.readUInt16BE(i+7),height:b.readUInt16BE(i+5),still:true};
      i+=length+2;
    }
  }
}
export function boardImages({uploadPath,fileFor}){
  const headers=new Map(),previews=new Map(),jobs=new Map();
  const workers=[Promise.resolve(),Promise.resolve()];
  let worker=0,total=0;
  async function inspect(file){
    const stat=await fs.stat(file,{bigint:true});
    if(!stat.isFile())return;
    const version=fileVersion(stat);
    const cached=headers.get(file);
    if(cached?.version===version)return cached;
    const handle=await fs.open(file,'r');
    let info;
    try{
      const buf=Buffer.allocUnsafe(16384);
      const {bytesRead}=await handle.read(buf,0,buf.length,0);
      info=await dimensions(buf.subarray(0,bytesRead),handle,Number(stat.size));
    }finally{await handle.close();}
    const key=createHash('sha256').update(file+'\0'+version).digest('hex').slice(0,24);
    const entry={version,key};
    if(info?.width&&info.height){
      const {width,height,still}=info;
      entry.size={width,height,version:key};
      if(still&&process.platform==='darwin'&&Math.max(width,height)>edge&&width*height<=64000000){
        entry.size.preview=edge;
        // Previously unrecognized PNGs displayed their original at 100%.
        if(info.extendedHeader)entry.size.previewZoom=1;
      }
    }
    headers.delete(file);headers.set(file,entry);
    if(headers.size>4096)headers.delete(headers.keys().next().value);
    return entry;
  }
  async function sizes(nodes){
    const urls=new Set();
    for(const node of nodes)for(const a of node.assets||[]){
      if(a&&!a.previewUrl&&/^\/(uploads|media)\//.test(a.url))urls.add(a.url);
    }
    const result={},pending=[...urls];
    async function read(){
      while(pending.length){
        const url=pending.pop(),parts=url.split('/');
        result[url]=null;
        try{
          const file=parts[1]==='uploads'?uploadPath(parts[2]):await fileFor(parts[2],decodeURIComponent(parts[3]));
          const info=await inspect(file);
          if(info?.size)result[url]=info.size;
        }catch{/* Old or missing references must not prevent opening a board. */}
      }
    }
    await Promise.all(Array.from({length:Math.min(12,pending.length)},read));
    return result;
  }
  async function render(file,info){
    const folder=await fs.mkdtemp(join(tmpdir(),'snapin-preview-'));
    try{
      const target=join(folder,'preview.png');
      await run('/usr/bin/sips',['-s','format','png','-Z',String(edge),file,'--out',target],{timeout:15000});
      const bytes=await fs.readFile(target);
      if(!bytes.subarray(0,8).equals(png)||fileVersion(await fs.stat(file,{bigint:true}))!==info.version)return;
      previews.set(info.key,bytes);total+=bytes.length;
      while(total>48*1024*1024){
        const oldest=previews.keys().next().value;
        total-=previews.get(oldest).length;previews.delete(oldest);
      }
      return bytes;
    }finally{await fs.rm(folder,{recursive:true,force:true});}
  }
  async function preview(file,key){
    const info=await inspect(file);
    if(!info?.size?.preview||info.key!==key)return;
    if(previews.has(key)){
      const hit=previews.get(key);
      previews.delete(key);previews.set(key,hit);
      return hit;
    }
    if(!jobs.has(key)){
      const index=worker++%workers.length;
      const job=workers[index].then(()=>render(file,info)).catch(()=>undefined).finally(()=>jobs.delete(key));
      workers[index]=job;jobs.set(key,job);
    }
    return jobs.get(key);
  }
  return {sizes,preview};
}
