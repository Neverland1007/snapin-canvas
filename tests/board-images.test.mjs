import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {boardImages} from '../src/backend/board-images.mjs';

test('never substitute still thumbnails for animations, rotated images or incomplete headers',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snapin-headers-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const path=name=>join(root,name);
  const service=boardImages({uploadPath:path});
  async function inspect(name,data){
    await writeFile(path(name),data);
    const url='/uploads/'+name;
    return (await service.sizes([{assets:[{url}]}]))[url];
  }
  const gif=await inspect('a.gif',Buffer.from('47494638396100040002','hex'));
  assert.deepEqual([gif.width,gif.height,gif.preview],[1024,512,undefined]);
  const webp=Buffer.alloc(30);
  webp.write('RIFF');webp.write('WEBPVP8X',8);
  webp[20]=2;webp.writeUIntLE(1023,24,3);webp.writeUIntLE(511,27,3);
  const animated=await inspect('anim.webp',webp);
  assert.deepEqual([animated.width,animated.height,animated.preview],[1024,512,undefined]);
  const head='89504e470d0a1a0a0000000d494844520000040000000200080600000000000000';
  assert.equal(await inspect('anim.png',Buffer.from(head+'000000086163544c','hex')),null);
  const exif='ffd8ffe1002245786966000049492a0008000000010012010300010000000600000000000000';
  const frame='ffc00011080200040003012200021101031101';
  assert.equal(await inspect('rotated.jpg',Buffer.from(exif+frame,'hex')),null);
  assert.equal(await inspect('bad.png',Buffer.from(head,'hex')),null);
  const missing='/uploads/missing';
  assert.deepEqual(await service.sizes([{assets:[{url:missing},{url:'/uploads/old',previewUrl:'/existing'},{url:'https://example.invalid/x'}]}]),{[missing]:null});
});

test('large PNG metadata can precede pixels, animation controls or rotated EXIF',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snapin-png-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const service=boardImages({uploadPath:name=>join(root,name)});
  const head=Buffer.from('89504e470d0a1a0a0000000d494844520000040000000200080600000000000000','hex');
  function chunk(type,body){
    const data=Buffer.alloc(body.length+12);
    data.writeUInt32BE(body.length);data.write(type,4);body.copy(data,8);
    return data;
  }
  const metadata=chunk('iTXt',Buffer.alloc(98_000)),pixels=chunk('IDAT',Buffer.alloc(8));
  const exif=chunk('eXIf',Buffer.from('49492a0008000000010012010300010000000600000000000000','hex'));
  async function read(name,...chunks){
    const url='/uploads/'+name;
    await writeFile(join(root,name),Buffer.concat([head,metadata,...chunks]));
    return (await service.sizes([{assets:[{url}]}]))[url];
  }
  const still=await read('still.png',pixels);
  if(process.platform==='darwin')assert.equal(still.previewZoom,1);
  assert.deepEqual([still.width,still.height,still.preview],[1024,512,process.platform==='darwin'?768:undefined]);
  assert.equal(await read('animated.png',chunk('acTL',Buffer.alloc(8)),pixels),null);
  assert.equal(await read('rotated.png',exif,pixels),null);
  assert.equal(await read('truncated.png',pixels.subarray(0,13)),null);
  assert.equal(await read('limit.png',metadata,metadata,metadata,pixels),null);
});
