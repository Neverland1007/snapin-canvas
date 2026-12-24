import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import {largeExpansionService} from '../src/editor/large-expansion.mjs';

test('reuse completed expansion after restart and reject stale or missing outputs',async t=>{
  const base=await mkdtemp(join(tmpdir(),'expansion-cache-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const uploads=join(base,'uploads');
  await mkdir(join(base,'scripts'));
  await writeFile(join(base,'scripts','large-expansion.py'),`
from pathlib import Path
import sys
_,action,source,output,raw,geometry,preview,*prior=sys.argv
with Path(source).with_name("calls").open("a") as calls:
    calls.write("x")
if Path(raw).read_text()=="reject":
    print('{"issue":"bad seam"}')
else:
    Path(output).write_text(geometry+Path(raw).read_text())
    Path(preview).write_text("preview")
    print('{"preview":true}')
`);
  const calls=async()=> (await readFile(join(base,'calls'),'utf8')).length;
  const file=key=>join(base,key);
  const service=()=>largeExpansionService({base,uploads,referenceFiles:async keys=>keys.map(file)});
  const spec={sourceKey:'original',generatedKey:'raw',width:120,height:150,x:10,y:20,sourceWidth:80,sourceHeight:90};
  for(const key of ['original','raw','guide'])await writeFile(file(key),key);
  const first=service();
  const [a,b]=await Promise.all([first.finish(spec),first.finish(spec)]);
  assert.deepEqual(a,b);
  assert.deepEqual(await service().finish(spec),a);
  assert.equal(await calls(),1);
  await rm(join(uploads,basename(a.previewUrl)));
  assert.deepEqual(await service().finish(spec),a);
  await writeFile(join(uploads,basename(a.url)),'broken');
  assert.deepEqual(await service().finish(spec),a);
  assert.equal(await calls(),3);
  await first.finish({...spec,x:12});
  await first.finish({...spec,repair:{guideKey:'guide',sides:['left']}});
  await writeFile(file('original'),'changed');
  await first.finish(spec);
  assert.equal(await calls(),6);
  await writeFile(file('raw'),'reject');
  for(let i=0;i<2;i++)assert.equal((await first.finish(spec)).issue,'bad seam');
  assert.equal(await calls(),8);
});
