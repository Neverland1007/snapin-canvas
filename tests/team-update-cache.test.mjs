import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {generateKeyPairSync} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {distribution,rolloutBucket} from '../scripts/team/plugin/scripts/distribution.mjs';
import {adjustRollout,signed} from '../scripts/team/package.mjs';

async function fixture(t){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const root=await mkdtemp(join(tmpdir(),'canvas-prefetch-'));
  const channel={hits:0,checks:[]};
  const feed=createServer((req,res)=>{
    if(['/stable.json','/beta.json'].includes(req.url)){
      channel.checks.push(req.url);
      const body=JSON.stringify(channel.envelope);
      if(channel.checkGate)return channel.checkGate.resolve(()=>res.end(body));
      return res.end(body);
    }
    assert.equal(req.url,'/team-v'+channel.version+'/canvas.gz');
    channel.hits++;
    if(channel.gate){
      channel.gate.resolve(res);
      return;
    }
    res.end(channel.bytes);
  });
  feed.listen(0,'127.0.0.1');
  await once(feed,'listening');
  const base='http://127.0.0.1:'+feed.address().port+'/';
  const config={base,feed:base+'stable.json',key:publicKey.export({format:'pem',type:'spki'})};
  t.after(async()=>{
    feed.closeAllConnections();feed.close();
    await rm(root,{recursive:true,force:true});
  });
  function publish(version,name='stable',rollout=100){
    const files=['server.mjs','src/frontend/app.js','src/frontend/team-updates.js','src/frontend/index.html','src/frontend/style.css']
      .map(name=>[name,Buffer.from('test').toString('base64')]);
    files.push(['package.json',Buffer.from(JSON.stringify({name:'snapin-canvas',version})).toString('base64')]);
    channel.version=version;
    channel.bytes=gzipSync(JSON.stringify(files));
    channel.envelope=signed(channel.bytes,version,['测试版本'],privateKey,name,rollout);
  }
  function adjust(rollout){
    channel.envelope=adjustRollout(channel.envelope,{...channel.envelope.release,key:privateKey,rollout});
  }
  publish('0.8.1');
  function launch(){
    const app=distribution(config,root);
    return {query:(action,version=channel.version)=>app.query({action,version,manual:true},'0.8.0'),
      select:channel=>app.query({action:'channel',channel},'0.8.0'),
      take:()=>app.take(channel.version,'0.8.0')};
  }
  return {channel,root,cache:join(root,'update.gz'),launch,publish,adjust};
}

test('灰度分组在重启和扩量时保持一致，暂停后缓存与待安装版本均失效',async t=>{
  const {channel,root,launch,adjust,cache}=await fixture(t);
  const app=launch();
  adjust(0);
  assert.deepEqual(await app.query('check'),{release:null,channel:'stable'});
  assert.deepEqual(await readdir(root),[]);
  adjust(31);
  const first=await app.query('check');
  const id=await readFile(join(root,'rollout-id'),'utf8');
  const bucket=rolloutBucket(channel.envelope.release,id);
  assert(bucket>=0&&bucket<100);
  assert.equal(!!first.release,bucket<31);
  const cold=launch();
  assert.deepEqual(await cold.query('check'),first);
  adjust(bucket);
  assert.equal((await cold.query('check')).release,null);
  await assert.rejects(cold.query('prefetch'),/版本已变化/);
  await assert.rejects(cold.query('prepare'),/版本已变化/);
  assert.equal(channel.hits,0);
  adjust(bucket+1);
  assert.equal((await cold.query('check')).release.version,channel.version);
  await cold.query('prefetch');
  await cold.query('prepare');
  adjust(100);
  await cold.query('authorize');
  assert.equal(channel.hits,1);
  adjust(0);
  await assert.rejects(cold.query('authorize'),/版本已变化/);
  assert.throws(cold.take,/版本已变化/);
  await assert.rejects(readFile(cache),{code:'ENOENT'});
  assert.deepEqual(await readdir(root),['rollout-id']);
  assert.equal(await readFile(join(root,'rollout-id'),'utf8'),id);
});

test('本机通道持久化，隔离跳过偏好并拒绝跨通道清单和任意地址',async t=>{
  const {channel,launch,publish}=await fixture(t);
  const app=launch();
  await assert.rejects(app.select('https://example.com'),/通道无效/);
  await app.query('check');
  await app.query('skip');
  await app.select('beta');
  await assert.rejects(app.query('check'),/清单无效/);
  publish('0.9.0-beta.1','beta');
  const cold=launch();
  const result=await cold.query('check');
  assert.equal(result.channel,'beta');
  assert.equal(result.skipped,false);
  assert.deepEqual(channel.checks,['/stable.json','/beta.json','/beta.json']);
  await cold.query('skip');
  await cold.select('stable');
  await assert.rejects(cold.query('check'),/清单无效/);
  publish('0.8.1');
  assert.equal((await cold.query('check')).skipped,true);
  await cold.query('restore');
  await cold.select('beta');
  publish('0.9.0-beta.1','beta');
  assert.equal((await cold.query('check')).skipped,true);
});

test('切通道取消原通道预下载，迟到的旧检查不能重新启用已准备的版本',async t=>{
  const {channel,launch,publish,root}=await fixture(t);
  const app=launch();
  await app.query('check');
  channel.gate=Promise.withResolvers();
  const aborted=assert.rejects(app.query('prefetch'));
  await channel.gate.promise;
  await app.select('beta');
  await aborted;
  channel.gate=null;
  publish('0.9.0-beta.1','beta');
  await app.query('check');
  await app.query('prepare');
  channel.checkGate=Promise.withResolvers();
  const late=assert.rejects(app.query('check'),/通道已切换/);
  const finish=await channel.checkGate.promise;
  channel.checkGate=null;
  await app.select('stable');
  assert.throws(app.take,/版本已变化/);
  assert.deepEqual(await readdir(root),['update-channel']);
  publish('0.9.0');
  await app.query('check');
  finish();
  await late;
  await app.query('prepare');
  assert.equal(app.take().version,'0.9.0');
});

test('跳过中止预下载，重启后不再拉取该版本，下一版恢复提醒',async t=>{
  const {root,channel,launch,publish}=await fixture(t);
  const {query}=launch();
  await query('check');
  channel.gate=Promise.withResolvers();
  const aborted=assert.rejects(query('prefetch'));
  const response=await channel.gate.promise;
  const closed=once(response,'close');
  assert.equal((await query('skip')).skipped,true);
  await Promise.all([aborted,closed]);
  assert.deepEqual(await readdir(root),['skipped-version']);
  const other=launch();
  assert.equal((await other.query('check')).skipped,true);
  await other.query('prefetch');
  assert.equal(channel.hits,1);
  publish('0.8.2');
  assert.equal((await other.query('check')).skipped,false);
  await assert.rejects(other.query('skip','0.8.1'),/版本已变化/);
  channel.gate=null;
  assert.equal((await other.query('prefetch')).ready,true);
  assert.equal(channel.hits,2);
  await other.query('skip');
  assert.deepEqual(await readdir(root),['skipped-version']);
  assert.equal((await other.query('restore')).skipped,false);
  assert.equal((await launch().query('check')).skipped,false);
});

test('手动安装已跳过的版本时，其他窗口的版本检查不会打断下载',async t=>{
  const {channel,launch}=await fixture(t);
  const app=launch();
  await app.query('check');
  await app.query('skip');
  channel.gate=Promise.withResolvers();
  const manual=app.query('prepare');
  const response=await channel.gate.promise;
  assert.equal((await app.query('check')).skipped,true);
  response.end(channel.bytes);
  await manual;
  assert.equal(app.take().version,'0.8.1');
  assert.equal(channel.hits,1);
});

test('多窗口共享一个预下载，重启后复用缓存，仅手动准备后才允许切换',async t=>{
  const {root,cache,channel,launch}=await fixture(t);
  const app=launch();
  await app.query('check');
  const results=await Promise.all([app.query('prefetch'),app.query('prefetch')]);
  assert(results.every(x=>x.ready));
  assert.equal(channel.hits,1);
  assert.deepEqual(await readdir(root),['update.gz']);
  assert.deepEqual(await readFile(cache),channel.bytes);
  assert.throws(app.take,/请先下载/);
  const cold=launch();
  assert.equal((await cold.query('check')).ready,true);
  assert.throws(cold.take,/请先下载/);
  await cold.query('prepare');
  assert.equal(channel.hits,1);
  assert.equal(cold.take().version,channel.version);
});

test('预下载进行中点击安装接续原请求，跳过不抢占已确认的安装',async t=>{
  const {channel,launch}=await fixture(t);
  const app=launch();
  await app.query('check');
  channel.gate=Promise.withResolvers();
  const background=app.query('prefetch');
  const res=await channel.gate.promise;
  const clicked=app.query('prepare');
  await assert.rejects(app.query('skip'),/正在准备/);
  res.end(channel.bytes);
  await Promise.all([background,clicked]);
  assert.equal(channel.hits,1);
  assert.equal(app.take().version,'0.8.1');
});

test('安装前重新验包，损坏缓存不执行且重新下载，已撤换的版本不能切换',async t=>{
  const {cache,channel,launch,publish}=await fixture(t);
  const app=launch();
  await app.query('check');
  await app.query('prefetch');
  await writeFile(cache,Buffer.alloc(channel.bytes.length));
  await app.query('prepare');
  assert.equal(channel.hits,2);
  publish('0.8.2');
  assert.equal((await app.query('check')).ready,false);
  await assert.rejects(readFile(cache),{code:'ENOENT'});
  assert.throws(app.take,/请先下载/);
  channel.bytes[0]^=1;
  await assert.rejects(app.query('prefetch'),/完整性/);
  await assert.rejects(readFile(cache),{code:'ENOENT'});
  channel.bytes[0]^=1;
  await app.query('prepare');
  assert.equal(app.take().version,'0.8.2');
});
