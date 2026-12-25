import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {manifest,newer,stage,download} from '../scripts/team/plugin/scripts/distribution.mjs';
import {signed} from '../scripts/team/package.mjs';
import {busyWriter,teamUpdates} from '../src/backend/team-updates.mjs';

const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const pub=publicKey.export({format:'pem',type:'spki'});

test('团队版本比较拒绝同版回装、降级、标签和非法版本',()=>{
  assert(newer('0.10.1','0.9.9'));
  assert(!newer('0.9.9','0.10.0'));
  assert(!newer('1.0.0','1.0.0'));
  for(const bad of ['latest','01.1.0','1.0','1.0.0-beta','1.0.0-beta.1','1.0.0-rc.1','1.0.0/../../','1.0.0\n'])
    assert.throws(()=>newer(bad,'0.0.1'));
});
test('清单、日志、安装包和签名公钥必须匹配',async()=>{
  const bytes=Buffer.from('data');
  const doc=signed(bytes,'0.9.0',['更新'],privateKey);
  assert.equal(manifest(doc,pub).version,'0.9.0');
  assert.throws(()=>manifest(signed(bytes,'0.9.0-beta.1',['更新'],privateKey),pub),/清单无效/);
  const other=generateKeyPairSync('ed25519').publicKey.export({format:'pem',type:'spki'});
  assert.throws(()=>manifest(doc,other),/签名/);
  doc.release.notes[0]='changed';
  assert.throws(()=>manifest(doc,pub),/签名/);
  await assert.rejects(stage(null,doc.release,Buffer.from('fail')),/完整性/);
  await assert.rejects(download('http://example.com/manifest',2048),/地址/);
});
test('已签名文件也不可越界、覆盖数据目录或重复写入',async t=>{
  const root=await mkdtemp(join(tmpdir(),'team-stage-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const name of ['../工程/default.json','/tmp/app.js','src/../../foo','src/..\\file','工程/default.json','src/foo']){
    const bytes=gzipSync(JSON.stringify([['src/foo','YQ=='],[name,'Yg==']]));
    const doc=manifest(signed(bytes,'0.9.0',['更新'],privateKey),pub);
    await assert.rejects(stage(root,doc,bytes));
    assert.deepEqual(await readdir(root),[]);
  }
});
test('普通版不启用升级，任一项目有进行中、排队或提交中的任务都不切换',()=>{
  assert.equal(teamUpdates({}),null);
  const writers=new Map([['idle',{queued:new Set()}]]);
  assert.equal(busyWriter(writers),false);
  for(const state of [{active:'turn'},{submitting:true},{stopping:true},{queued:new Set(['later'])}]){
    writers.set('other',{queued:new Set(),...state});
    assert.equal(busyWriter(writers),true);
  }
});
