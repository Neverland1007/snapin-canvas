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
