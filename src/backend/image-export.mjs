import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {copyFile,lstat,mkdir,mkdtemp,open,readFile,rm,rmdir,unlink} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {basename,extname,join} from 'node:path';
import {promisify} from 'node:util';
import {artifactFilename,filePreviewKind} from '../components/file-types.mjs';

const run=promisify(execFile);
function finder(file,reveal){
  return run('/usr/bin/open',reveal?['-R',file]:[file],{timeout:10000});
}

// Leave room for the sequence, suffix and extension even with multibyte names.
function label(value,fallback){
  const clean=String(value||'').normalize('NFC').replace(/[/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'');
  let result='';
  for(const char of clean){
    if(Buffer.byteLength(result+char)>180)break;
    result+=char;
  }
  return result||fallback;
}
function timestamp(date){
  const two=n=>String(n).padStart(2,'0');
  return date.getFullYear()+two(date.getMonth()+1)+two(date.getDate())+'_'+
    two(date.getHours())+two(date.getMinutes())+two(date.getSeconds());
}
async function unique(dir,stem,extension,create){
  for(let n=1;;n++){
    const file=join(dir,stem+(n===1?'':' ('+n+')')+extension);
    try{await create(file);return file;}
    catch(error){if(error.code!=='EEXIST')throw error;}
  }
}
async function writeOriginal(source,dest){
  if(source.file)return copyFile(source.file,dest,constants.COPYFILE_EXCL);
  const out=await open(dest,'wx',0o600);
  try{await out.writeFile(source.bytes);}
  catch(error){await unlink(dest).catch(()=>{});throw error;}
  finally{await out.close();}
}
function save(dir,image,source,prefix=''){
  const name=String(image.name||'').replace(/\.[a-z0-9]+$/i,ext=>
    filePreviewKind(ext.slice(1).toLowerCase())==='image'?'':ext);
  return unique(dir,prefix+label(name,'图片'),source.ext,dest=>writeOriginal(source,dest));
}
async function attachment(uploads,name){
  const dir=join(uploads,'artifacts'),file=join(dir,name);
  if(!(await lstat(dir)).isDirectory()||!(await lstat(file)).isFile())throw Error();
  return file;
}

// Some macOS image attachments have no native decoder in Chrome. Convert
// only the clipboard representation, at full size, outside the board store.
export async function clipboardAttachment(uploads,url){
  const name=artifactFilename(url);
  if(!name||!/\.(heic|heif|tiff?)$/.test(name))throw Error('图片附件无效');
  const dir=await mkdtemp(join(tmpdir(),'snapin-clipboard-'));
  try{
    const target=join(dir,'image.png');
    await run('/usr/bin/sips',['-s','format','png',await attachment(uploads,name),'--out',target],{timeout:30000});
    return await readFile(target);
  }catch{throw Error('无法读取图片附件');}
  finally{await rm(dir,{force:true,recursive:true});}
}

export function imageExporter({base,uploads,uploadPath,fileFor,pinterestImage,
  downloads=join(homedir(),'Downloads'),show=finder}){
  async function original(url){
    if(typeof url!=='string')throw Error();
    if(url.startsWith('https://')){
      const {bytes,type}=await pinterestImage(url);
      return {bytes,ext:type==='image/jpeg'?'.jpg':'.'+type.slice(6)};
    }
    const jpeg='data:image/jpeg;base64,';
    if(url.startsWith(jpeg)){
      const bytes=Buffer.from(url.slice(jpeg.length),'base64');
      if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)throw Error();
      return {bytes,ext:'.jpg'};
    }
    // Only resolve the same local images that the board can serve. Never
    // interpret a browser-provided filename as a path or a shell command.
    let file;
    const media=url.match(/^\/media\/([\w-]+)\/([^/?#]+)$/);
    const artifact=artifactFilename(url);
    if(url.startsWith('/uploads/'))file=uploadPath(url.slice(9));
    else if(media)file=await fileFor(media[1],decodeURIComponent(media[2]));
    else if(/^assets\/[a-z]+\.jpg$/.test(url))file=join(base,url);
    else if(artifact)file=await attachment(uploads,artifact);
    if(!file||filePreviewKind(extname(file).slice(1).toLowerCase())!=='image')throw Error();
    if(!artifact&&!(await lstat(file)).isFile())throw Error();
    return {file,ext:extname(file)};
  }
  return async function exportImages({action,images,projectName}){
    const reveal=action==='reveal';
    if((!reveal&&action!=='folder')||!Array.isArray(images)||!images.length||
      (reveal&&images.length!==1))throw Error('请选择要导出的图片');
    let target,saved=0,downloaded=false;
    try{
      if(reveal){
        const image=images[0],source=await original(image.url);
        target=source.file;
        if(!target){
          await mkdir(downloads,{recursive:true});
          target=await save(downloads,image,source);
          downloaded=true;
        }
        saved=1;
      }else{
        await mkdir(downloads,{recursive:true});
        target=await unique(downloads,label(projectName,'画布')+'_'+timestamp(new Date()),'',
          dir=>mkdir(dir,{mode:0o700}));
        let next=0,writeError;
        const digits=Math.max(2,String(images.length).length);
        async function worker(){
          while(next<images.length){
            const i=next++;
            try{
              const source=await original(images[i].url);
              await save(target,images[i],source,String(i+1).padStart(digits,'0')+'_');
              saved++;
            }catch(error){if(error.code)writeError=error;}
          }
        }
        await Promise.all(Array.from({length:Math.min(images.length,3)},worker));
        if(!saved){
          await rmdir(target).catch(()=>{});
          throw writeError||Error();
        }
        downloaded=true;
      }
    }catch(error){
      if(error.code==='ENOSPC')throw Error('磁盘空间不足，无法保存图片');
      if(['EPERM','EACCES','EROFS'].includes(error.code))throw Error('无法访问原图或下载文件夹，请检查文件访问权限');
      throw Error(reveal?'无法读取原图':'未能导出图片，请检查原图和下载文件夹');
    }
    let opened=true;
    try{await show(target,reveal);}catch{opened=false;}
    return {saved,opened,downloaded,name:downloaded?basename(target):undefined};
  };
}
