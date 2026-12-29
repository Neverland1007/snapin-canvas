import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import test from 'node:test';

test('the packaged Mac launcher matches its native build inputs',async()=>{
  const binary='src/backend/dock/SnapinLauncher';
  const inputs=(await readdir('native/dock')).filter(f=>/\.(swift|h|sh)$/.test(f)).map(f=>'native/dock/'+f);
  const sums=(await readFile('native/dock/build.sha256','utf8')).trim().split('\n').map(line=>line.split('  '));
  assert.deepEqual(sums.map(([,name])=>name).sort(),[...inputs,binary].sort());
  for(const [hash,path] of sums){
    const data=await readFile(path);
    assert.equal(createHash('sha256').update(data).digest('hex'),hash,'Rebuild via native/dock/build.sh on macOS: '+path);
  }
  const data=await readFile(binary);
  assert.equal(data.readUInt32BE(0),0xcafebabe);
  assert.equal(data.readUInt32BE(4),2);
  assert.deepEqual(new Set([data.readUInt32BE(8),data.readUInt32BE(28)]),new Set([0x1000007,0x100000c]));
  for(const path of ['/Users/','/private/tmp/','/private/var/folders/'])assert(!data.includes(path));
});
