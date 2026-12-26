import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {EventEmitter,once} from 'node:events';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {alternateFeed,macProxy,download} from '../scripts/team/plugin/scripts/update-network.mjs';
import {distribution} from '../scripts/team/plugin/scripts/distribution.mjs';
import {repair} from '../scripts/team/repair/repair.mjs';
import {signed} from '../scripts/team/package.mjs';

const feed='https://raw.githubusercontent.com/example/board/team-updates/stable.json';
const backup='https://api.github.com/repos/example/board/contents/stable.json?ref=team-updates';
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const key=publicKey.export({format:'pem',type:'spki'});
const envelope=signed(Buffer.from('sample'),'0.8.1',['测试'],privateKey);

async function fixture(t,responses){
  const dir=await mkdtemp(join(tmpdir(),'update-network-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const calls=[];
  t.mock.method(https,'get',(url,options,callback)=>{
    const req=new EventEmitter();
    calls.push([url.href,options.headers]);
    const [status,body,location]=responses.shift();
    queueMicrotask(()=>{
      const res=Readable.from([Buffer.from(body||'')]);
      res.statusCode=status;
      res.headers={location};
      callback(res);
      req.emit('close');
    });
    return req;
  });
  const app=distribution({key,feed},dir);
  return {calls,check:()=>app.query({action:'check',manual:true},'0.8.0')};
}

test('读取有效的 macOS HTTPS 代理与例外，忽略关闭状态和非法值',()=>{
  const sample='  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 7897\n  ExceptionsList : <array> {\n    0 : *.local\n    1 : localhost\n  }';
  assert.deepEqual(macProxy(sample),{HTTPS_PROXY:'http://127.0.0.1:7897',NO_PROXY:'*.local,localhost'});
  assert.equal(macProxy(sample.replace('Enable : 1','Enable : 0')),undefined);
  assert.equal(macProxy(sample.replace('7897','90000')),undefined);
  assert.equal(macProxy(sample.replace('127.0.0.1','x@y')),undefined);
  for(const other of [feed+'?secret=1',feed.replace('githubusercontent.com','example.org'),feed.replace('team-updates','dev')])
    assert.equal(alternateFeed(new URL(other)),undefined);
});

test('主站故障时读同分支 API，验证签名并共享进行中的请求',async t=>{
  const {calls,check}=await fixture(t,[[503],[200,JSON.stringify(envelope)]]);
  for(const result of await Promise.all([check(),check()]))assert.equal(result.release.version,'0.8.1');
  assert.deepEqual(calls.map(x=>x[0]),[feed,backup]);
  assert.equal(calls[1][1].accept,'application/vnd.github.raw+json');
});

test('主备暂时不可用时最后重试一次主站',async t=>{
  const {calls,check}=await fixture(t,[[502],[429],[200,JSON.stringify(envelope)]]);
  assert.equal((await check()).release.version,'0.8.1');
  assert.deepEqual(calls.map(x=>x[0]),[feed,backup,feed]);
});

test('签名、清单、大小和跳转异常立即停止，不降级到未验证来源',async t=>{
  const bad=JSON.stringify({...envelope,signature:'bad'});
  const {calls,check}=await fixture(t,[[200,bad],[500],[200,bad],[200,'{'],[200,'x'.repeat(131073)],[302,'','https://example.org']]);
  await assert.rejects(check(),/签名/);
  assert.equal(calls.length,1);
  await assert.rejects(check(),/签名/);
  assert.equal(calls.length,3);
  await assert.rejects(check(),/清单/);
  await assert.rejects(check(),/过大/);
  await assert.rejects(download('https://github.com/example/board/releases/download/team-v0.8.1/canvas.gz',80,()=>{}),/来源/);
  assert.equal(calls.length,6);
});

test('修复包拒绝错误签名和已有本地改动',async t=>{
  const root=await mkdtemp(join(tmpdir(),'fix-legacy-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const scripts=join(root,'scripts');
  await mkdir(scripts);
  await writeFile(join(scripts,'launch-board.mjs'),'test');
  await writeFile(join(scripts,'distribution.mjs'),'user changes');
  await writeFile(join(root,'config.json'),JSON.stringify({key,bootstrap:{release:{version:'0.8.0'}}}));
  const patch={payload:{type:'snapin-update-network-v1',distribution:'module',network:'module'},signature:'invalid'};
  await assert.rejects(repair('--team',root,patch),/签名/);
  patch.signature=sign(null,Buffer.from(JSON.stringify(patch.payload)),privateKey).toString('base64');
  await assert.rejects(repair('--team',root,patch),/已修改/);
  assert.equal(await readFile(join(scripts,'distribution.mjs'),'utf8'),'user changes');
  await assert.rejects(readFile(join(scripts,'update-network.mjs')),{code:'ENOENT'});
});

test('代理握手卡住时在旧启动器的 15 秒期限内退出，按主备顺序重试',{timeout:14900},async t=>{
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(major<24||major===24&&minor<5)return t.skip('需要支持 proxyEnv 的 Node.js 24.5+');
  const proxy=createServer(),targets=[],connections=[];
  proxy.on('connect',(req,socket)=>{
    targets.push(req.url);
    connections.push(socket);
    socket.on('end',()=>socket.end());
    if(targets.length>1)socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  const saved={https_proxy:process.env.https_proxy,no_proxy:process.env.no_proxy};
  t.after(()=>{
    for(const [name,value] of Object.entries(saved)){
      if(value===undefined)delete process.env[name];
      else process.env[name]=value;
    }
    for(const socket of connections)socket.destroy();
    proxy.close();
  });
  process.env.https_proxy='http://127.0.0.1:'+proxy.address().port;
  process.env.no_proxy='localhost';
  await assert.rejects(download(feed,4096),/网络连接异常|更新服务暂时不可用/);
  assert.deepEqual(targets,['raw.githubusercontent.com:443','api.github.com:443','raw.githubusercontent.com:443']);
});
