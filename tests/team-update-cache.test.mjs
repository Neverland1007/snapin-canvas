import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {generateKeyPairSync} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {distribution} from '../scripts/team/plugin/scripts/distribution.mjs';
import {signed} from '../scripts/team/package.mjs';

async function fixture(t){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const root=await mkdtemp(join(tmpdir(),'canvas-prefetch-'));
  const channel={hits:0};
  const feed=createServer((req,res)=>{
    if(req.url==='/stable.json')return res.end(JSON.stringify(channel.envelope));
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
  function publish(version){
    const files=['server.mjs','src/frontend/app.js','src/frontend/team-updates.js','src/frontend/index.html','src/frontend/style.css']
      .map(name=>[name,Buffer.from('test').toString('base64')]);
    files.push(['package.json',Buffer.from(JSON.stringify({name:'snapin-canvas',version})).toString('base64')]);
    channel.version=version;
    channel.bytes=gzipSync(JSON.stringify(files));
    channel.envelope=signed(channel.bytes,version,['测试版本'],privateKey);
  }
  publish('0.8.1');
  function launch(){
    const app=distribution(config,root);
    return {query:(action,version=channel.version)=>app.query({action,version,manual:true},'0.8.0'),
      take:()=>app.take(channel.version,'0.8.0')};
  }
  return {channel,root,cache:join(root,'update.gz'),launch,publish};
}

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

test('更新包传输中断时不写入残包，重试后可重新安装',async t=>{
  const {cache,channel,launch}=await fixture(t);
  const app=launch();
  await app.query('check');
  channel.gate=Promise.withResolvers();
  const failed=assert.rejects(app.query('prepare'),/更新包下载中断/);
  const response=await channel.gate.promise;
  response.writeHead(200,{'Content-Length':channel.bytes.length});
  response.write(channel.bytes.subarray(0,Math.floor(channel.bytes.length/2)));
  response.destroy();
  await failed;
  await assert.rejects(readFile(cache),{code:'ENOENT'});
  assert.throws(app.take,/请先下载/);
  channel.gate=null;
  assert.equal((await app.query('prepare')).ready,true);
  assert.deepEqual(await readFile(cache),channel.bytes);
  assert.equal(channel.hits,2);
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
