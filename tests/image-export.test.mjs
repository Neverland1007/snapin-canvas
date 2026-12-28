import test from 'node:test';
import assert from 'node:assert/strict';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,mkdir,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {clipboardAttachment,imageExporter} from '../src/backend/image-export.mjs';

async function fixture(t){
  const base=await mkdtemp(join(tmpdir(),'image-export-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const downloads=join(base,'Downloads'),uploads=join(base,'uploads'),calls=[];
  const files=['uploads/original.png','generated/生成图.jpg','uploads/artifacts/'+'a'.repeat(64)+'.svg','assets/fox.jpg'];
  for(const file of files){
    await mkdir(dirname(join(base,file)),{recursive:true});
    await writeFile(join(base,file),file);
  }
  const urls=['/uploads/original.png','/media/turn/'+encodeURIComponent('生成图.jpg'),files[2].slice('uploads'.length),files[3]];
  const options={base,uploads,downloads,show:(...args)=>calls.push(args),
    uploadPath:name=>{
      if(!/^\w+\.png$/.test(name))throw Error();
      return join(uploads,name);
    },
    fileFor:async(id,name)=>{
      assert.equal(id,'turn');assert.equal(name,'生成图.jpg');return join(base,files[1]);
    },
    pinterestImage:async url=>{
      assert.equal(url,'https://i.pinimg.com/1');
      return {bytes:Buffer.from('remote'),type:'image/jpeg'};
    }};
  return {base,downloads,uploads,calls,urls,files,options,run:imageExporter(options)};
}

test('Finder highlights the actual local image without a second copy',async t=>{
  const {base,urls,files,downloads,calls,run}=await fixture(t);
  for(const [i,url] of urls.entries()){
    const result=await run({action:'reveal',images:[{url}]});
    assert.equal(result.opened,true);
    assert.equal(result.downloaded,false);
    assert.deepEqual(calls[i],[join(base,files[i]),true]);
  }
  await assert.rejects(readdir(downloads),{code:'ENOENT'});
});
test('mixed originals preserve bytes, duplicates and sequence beyond 12, even across concurrent exports',async t=>{
  const {urls,files,downloads,calls,run}=await fixture(t);
  const images=Array.from({length:16},(_,i)=>({url:urls[i%4],name:'../同名:图片.png'}));
  images.push({url:'/uploads/missing.png'},{url:'https://i.pinimg.com/1',name:'远程.jpeg'});
  const request={action:'folder',projectName:'../春游/计划',images};
  const results=await Promise.all([run(request),run(request)]);
  assert.equal(new Set(results.map(r=>r.name)).size,2);
  for(const {name,saved,opened} of results){
    assert.match(name,/^春游 计划_\d{8}_\d{6}(?: \(2\))?$/);
    const dir=join(downloads,name);
    assert.equal(saved,17);assert(opened);
    assert(calls.some(([path,reveal])=>path===dir&&!reveal));
    const list=(await readdir(dir)).sort();
    assert.equal(list.length,17);
    for(let i=0;i<16;i++){
      assert.equal(list[i],String(i+1).padStart(2,'0')+'_同名 图片.'+files[i%4].split('.').pop());
      assert.equal(await readFile(join(dir,list[i]),'utf8'),files[i%4]);
    }
    assert.equal(await readFile(join(dir,'18_远程.jpg'),'utf8'),'remote');
  }
});
test('remote and embedded files are created exclusively and a Finder error keeps the download',async t=>{
  const {options,downloads,calls,run}=await fixture(t);
  await mkdir(downloads);
  await writeFile(join(downloads,'图.jpg'),'existing');
  const result=await run({action:'reveal',images:[{url:'https://i.pinimg.com/1',name:'图.jpg'}]});
  assert.equal(result.name,'图 (2).jpg');
  assert.equal(await readFile(join(downloads,'图.jpg'),'utf8'),'existing');
  assert.deepEqual(calls,[[join(downloads,result.name),true]]);
  const offline=imageExporter({...options,show:async()=>{throw Error();}});
  const url='data:image/jpeg;base64,/9j/AA==';
  const embedded=await offline({action:'reveal',images:[{url,name:'布局'}]});
  assert.equal(embedded.opened,false);
  assert.deepEqual(await readFile(join(downloads,'布局.jpg')),Buffer.from([255,216,255,0]));
});
test('invalid sources, aliases, non-images and empty exports leave no folder and never open Finder',async t=>{
  const {base,uploads,downloads,calls,run}=await fixture(t);
  await symlink(join(base,'assets/fox.jpg'),join(uploads,'alias.png'));
  await writeFile(join(uploads,'artifacts','b'.repeat(64)+'.pdf'),'pdf');
  const images=['/uploads/missing.png','/uploads/alias.png','/artifacts/'+'b'.repeat(64)+'.pdf',
    'file:///tmp/test.png','assets/../uploads/original.png','/uploads/original.png?board-preview=1'].map(url=>({url}));
  await assert.rejects(run({action:'reveal',images}));
  await assert.rejects(run({action:'folder',images:[]}));
  await assert.rejects(run({action:'folder',images}),/未能导出/);
  assert.deepEqual(await readdir(downloads),[]);
  assert.deepEqual(calls,[]);
});
test('macOS clipboard conversion preserves TIFF dimensions and leaves the attachment intact',
  {skip:process.platform!=='darwin'},async t=>{
    const {uploads}=await fixture(t);
    const name='a'.repeat(64)+'.tiff',file=join(uploads,'artifacts',name);
    const source=fileURLToPath(new URL('../assets/fox.jpg',import.meta.url));
    execFileSync('/usr/bin/sips',['-s','format','tiff',source,'--out',file]);
    const before=await readFile(file);
    const png=await clipboardAttachment(uploads,'/artifacts/'+name);
    assert.equal(png.toString('hex',0,8),'89504e470d0a1a0a');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[255,203]);
    assert.deepEqual(await readFile(file),before);
    await assert.rejects(clipboardAttachment(uploads,'/artifacts/../'+name));
  });
