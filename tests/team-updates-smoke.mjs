// Real loopback downloads, disposable key, launcher, data and Chrome profile.
// Nothing is installed into the user's plugin directory or published.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer,request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {gunzipSync,gzipSync} from 'node:zlib';
import {chromium} from 'playwright-core';
import {adjustRollout,build,signed} from '../scripts/team/package.mjs';

const home=await mkdtemp(join(tmpdir(),'team-update-smoke-'));
const {privateKey:key}=generateKeyPairSync('ed25519');
const data=join(home,'团队测试');
const notes=['缩放大画板时，图片显示更流畅','支持沉浸式图片预览','优化图片编辑器的进入和返回动效'];
let envelope,payload,server,browser,tab,upload,holdDownload,downloads=0;
let betaFeed,betaBytes,betaChecks=0;
const feed=createServer((req,res)=>{
  if(req.url==='/beta.json'){
    betaChecks++;
    if(betaFeed)return res.end(JSON.stringify(betaFeed));
    res.writeHead(404);return res.end();
  }
  if(betaFeed&&req.url==='/team-v'+betaFeed.release.version+'/canvas.gz')return res.end(betaBytes);
  if(req.url==='/stable.json')return res.end(JSON.stringify(envelope));
  if(req.url==='/team-v'+envelope.release.version+'/canvas.gz'){
    downloads++;
    if(holdDownload){
      const half=Math.ceil(payload.length/2);
      res.write(payload.subarray(0,half));
      holdDownload.resolve(()=>res.end(payload.subarray(half)));
      return;
    }
    return res.end(payload);
  }
  res.writeHead(404);res.end();
});
async function listen(s){
  s.listen(0,'127.0.0.1');await once(s,'listening');
  return s.address().port;
}
const address='http://127.0.0.1:'+await listen(feed)+'/';
const reserve=createServer();
const port=await listen(reserve),url='http://127.0.0.1:'+port;
const env={...process.env,HOME:home,CODEX_HOME:join(home,'codex'),BOARD_CODEX:'/usr/bin/false',
  CANVAS_TEAM_PORT:String(port),CANVAS_TEAM_DATA_DIR:data};
delete env.BOARD_MEMBER_ID;
delete env.BOARD_COACH_DIR;
const state=async()=>fetch(url+'/api/session').then(r=>r.ok?r.json():null).catch(()=>null);
const saved=()=>readFile(join(data,'工程','default.json'),'utf8').then(JSON.parse);
const current=()=>readFile(join(data,'程序','current.json'),'utf8').then(JSON.parse);
const testShot=async name=>{
  if(process.env.BOARD_TEST_SHOTS)await tab.screenshot({path:join(process.env.BOARD_TEST_SHOTS,name+'.png'),animations:'disabled'});
};
try{
  const {plugin,bytes,bootstrap}=await build({key,out:home,version:'0.8.0',notes,feed:address+'stable.json',base:address});
  execFileSync('unzip',['-tq',join(home,'Snapin-Canvas-Team-0.8.0.zip')]);
  function release(version,broken=false,changes=notes){
    const files=JSON.parse(gunzipSync(bytes));
    for(const item of files){
      if(item[0]==='package.json'){
        const pkg=JSON.parse(Buffer.from(item[1],'base64'));
        item[1]=Buffer.from(JSON.stringify({...pkg,version})).toString('base64');
      }
      if(broken&&item[0]==='server.mjs')item[1]=Buffer.from('process.exit(17);').toString('base64');
    }
    if(version.includes('-beta.')){
      betaBytes=gzipSync(JSON.stringify(files));
      betaFeed=signed(betaBytes,version,changes,key,'beta');
      return;
    }
    payload=gzipSync(JSON.stringify(files));
    envelope=signed(payload,version,changes,key);
  }
  envelope=bootstrap;
  await new Promise(resolve=>reserve.close(resolve));
  const launch=async()=>{
    server=spawn(process.execPath,['scripts/launch-board.mjs','--serve'],{cwd:plugin,env,detached:true,stdio:['ignore','ignore','inherit']});
    for(let i=0;i<120;i++){
      const initial=await state();
      if(initial)return initial;
      await pause(100);
    }
    throw Error('启动超时');
  };
  const initial=await launch();
  assert.equal(initial.version,'0.8.0');
  assert(initial.teamUpdates);
  const post=(name,body,token=initial.token,origin=url)=>fetch(url+'/api/'+name,{
    method:'POST',headers:{'x-board-token':token,origin,'content-type':'application/json'},body:JSON.stringify(body)
  });
  assert.equal((await post('update-apply',{},'bad')).status,403);
  assert.equal((await post('update-skip',{version:'0.8.1'},'bad')).status,403);
  assert.equal((await post('update-channel',{channel:'beta'},'bad')).status,403);
  assert.equal((await post('update-channel',{channel:'https://example.com'})).status,400);
  assert.equal(initial.channel,'stable');
  assert.equal((await post('update-prefetch',{version:'0.8.1'},initial.token,'https://example.com')).status,403);
  assert.equal((await post('update-prepare',{},initial.token,'https://example.com')).status,403);
  assert.equal((await post('update-apply',{version:'0.8.1'})).status,400);
  assert.throws(()=>execFileSync(process.execPath,['scripts/launch-board.mjs','--check-install'],{env,cwd:plugin,stdio:'ignore'}));
  assert.equal((await state()).token,initial.token);
  const protocol=execFileSync('/bin/bash',['scripts/run-node.sh','./scripts/mcp.mjs'],{cwd:plugin,env,encoding:'utf8',
    input:JSON.stringify({id:1,method:'tools/call',params:{name:'open_board'}})+'\n'});
  assert(JSON.parse(protocol).result.content[0].text.includes(url+'/'));
  browser=await chromium.launch({channel:process.env.CI?undefined:'chrome'});
  tab=await browser.newPage({viewport:{width:1100,height:720}});
  tab.setDefaultTimeout(12000);
  const errors=[];
  tab.on('pageerror',e=>{console.error(e);errors.push(e.message)});
  const open=async p=>{
    await p.goto(url);
    await p.locator('#projectLogo[aria-haspopup=dialog]').waitFor();
  };
  const logo=tab.locator('#projectLogo'),button=tab.locator('#updateAction');
  const clickLogo=async()=>{
    await logo.click();
    await tab.locator('#updateAction:enabled').waitFor();
  };
  const msg=pattern=>tab.locator('#updateMessage').filter({hasText:pattern}).waitFor();
  await open(tab);
  assert.equal(await tab.locator('.card').count(),0);
  await clickLogo();
  assert.equal(await tab.locator('#updateTitle').innerText(),'已是最新版本');
  await tab.keyboard.press('Escape');
  assert(await logo.evaluate(el=>document.activeElement===el));
  await tab.locator('#projectTitle').click();
  await tab.locator('#projectNameEdit').fill('团队测试项目');
  await tab.locator('#projectNameEdit').press('Enter');
  await tab.getByText('团队测试项目',{exact:true}).waitFor();
  const prompts=await (await post('prompt-library-read',{projectId:'default'})).json();
  prompts.entries.push({id:'test',title:'测试提示词',text:'保留内容',category:prompts.categories[0]});
  assert.equal((await post('prompt-library-write',prompts)).status,200);
  const promptFile=join(data,'工程','prompt-library.json'),beforePrompt=await readFile(promptFile);
  console.log('PASS fresh install, MCP reuse, legacy guard, origin/token checks, blank project and current version');
  release('0.8.1');
  const valid=envelope;
  envelope={...valid,signature:'tampered'};
  await clickLogo();await msg(/未能获取已验证/);
  assert.equal(await logo.evaluate(el=>el.classList.contains('has-update')),false);
  await tab.keyboard.press('Escape');
  envelope=valid;
  const good=payload;
  payload=Buffer.from(payload);payload[100]^=1;
  await tab.reload();
  await tab.locator('#projectLogo.has-update').waitFor();
  await clickLogo();
  await testShot('update');
  await tab.setViewportSize({width:355,height:590});
  assert(await tab.locator('#boardUpdate').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await testShot('narrow');
  assert.equal(betaChecks,0);
  release('0.9.0-beta.1',false,['体验测试版通道','随时切回稳定版接收通知']);
  await switchTo('Beta');
  assert(await tab.locator('#boardUpdate').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await testShot('beta-narrow');
  await switchTo('Stable');
  betaFeed=undefined;
  await tab.keyboard.press('Escape');
  envelope=signed(payload,'0.8.1',['<img onerror="bad">','更新说明'.repeat(100),...notes,...notes,...notes],key);
  await tab.emulateMedia({reducedMotion:'reduce'});
  await clickLogo();
  assert.equal(await tab.locator('#updateNotes img').count(),0);
  assert(await tab.locator('#updateNotes').evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth<=el.clientWidth));
  await tab.keyboard.press('Escape');
  envelope=valid;
  await tab.setViewportSize({width:1100,height:720});
  await clickLogo();
  await button.click();await msg(/校验失败/);
  assert.equal((await current()).version,'0.8.0');
  payload=good;
  await tab.keyboard.press('Escape');
  console.log('PASS tampered signature and payload rejected; desktop and narrow layouts');
  const other=await browser.newPage();
  await open(other);
  await clickLogo();
  const skip=tab.locator('#updateSkip');
  await other.locator('#projectLogo.has-update').waitFor();
  await skip.click();
  await other.locator('#projectLogo.has-update').waitFor({state:'detached'});
  await tab.locator('#boardUpdate').waitFor({state:'hidden'});
  const baseline=downloads;
  await tab.reload();
  await tab.locator('#projectLogo[aria-haspopup=dialog]').waitFor();
  await clickLogo();
  assert.equal(await skip.innerText(),'恢复提醒');
  assert.equal(await button.innerText(),'仍然更新');
  assert.equal(await tab.locator('#projectLogo.has-update').count(),0);
  await testShot('skipped');
  await pause(3200);
  assert.equal(downloads,baseline);
  holdDownload=Promise.withResolvers();
  await skip.click();
  await other.locator('#projectLogo.has-update').waitFor();
  await msg(/正在后台下载.*50%/);
  await testShot('prefetch');
  await tab.locator('#updateLater').click();
  const finish=await holdDownload.promise;
  holdDownload=null;
  finish();
  await tab.waitForFunction(()=>document.querySelector('#updateAction').textContent==='立即安装');
  assert.equal(downloads,baseline+1);
  assert.equal((await current()).version,'0.8.0');
  assert.equal((await post('update-apply',{version:'0.8.1'})).status,400);
  await clickLogo();
  assert.equal(await button.innerText(),'立即安装');
  await testShot('ready');
  console.log('PASS skip and restore across tabs and reload, background progress and verified cache, no automatic install');
  await button.click();
  await msg(/标签页/);
  assert.equal((await state()).token,initial.token);
  await tab.locator('#updateLater').click();
  await other.close();
  await pause(1600);

  await tab.route('**/api/project-write',route=>route.fulfill({status:409,json:{error:'模拟保存冲突'}}));
  await tab.locator('#blank').click();
  await tab.locator('#newNode').click();
  await tab.locator('#prompt').fill('还没有保存的创作草稿');
  await tab.locator('#storage.save-error').waitFor();
  await clickLogo();await button.click();
  await msg(/未保存/);
  assert.equal((await state()).token,initial.token);
  await tab.keyboard.press('Escape');
  await tab.unroute('**/api/project-write');
  await tab.locator('#prompt').fill('需要保留的创作草稿');
  await tab.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  assert.equal((await saved()).board.prompt,'需要保留的创作草稿');
  console.log('PASS failed save blocks update and draft can be saved after retry');

  const image=await readFile(new URL('../assets/bot-ghost.png',import.meta.url));
  upload=request(url+'/api/upload',{method:'POST',headers:{origin:url,'x-board-token':initial.token,'content-length':image.length}});
  upload.write(image.subarray(0,70));
  await clickLogo();await button.click();
  await msg(/等待画板任务/);
  assert.deepEqual(await (await post('update-prefetch',{version:'0.8.1'})).json(),{deferred:true});
  assert.equal((await state()).token,initial.token);
  const uploaded=new Promise((resolve,reject)=>{
    upload.on('error',reject);
    upload.on('response',async response=>{
      let value='';for await(const chunk of response)value+=chunk;
      resolve(JSON.parse(value));
    });
  });
  const before=await saved();
  const reloaded=tab.waitForEvent('load',{timeout:30000});
  upload.end(image.subarray(70));
  const asset=await uploaded;
  assert(asset.url);
  await reloaded;
  await tab.locator('#projectLogo[aria-haspopup=dialog]').waitFor();
  const after=await state();
  assert.equal(after.version,'0.8.1');
  assert.equal(downloads,baseline+1,'manual install must reuse the verified package');
  assert.notEqual(after.token,initial.token);
  assert.equal(after.storageScope,initial.storageScope);
  assert.equal((await current()).version,'0.8.1');
  assert.equal(new URL(tab.url()).searchParams.get('project'),'default');
  assert.equal(await tab.locator('#prompt').inputValue(),'需要保留的创作草稿');
  assert.deepEqual((await saved()).board,before.board);
  assert.equal((await saved()).meta.name,'团队测试项目');
  assert.deepEqual(await readFile(promptFile),beforePrompt);
  assert.deepEqual(Buffer.from(await (await fetch(url+asset.url)).arrayBuffer()),image);
  console.log('PASS second tab blocked, wait cancelled, active upload finished, automatic reload, project, media, prompt library and scope preserved');

  // Keep the viewport fixed with a visible draft. Resizing it intentionally
  // pans the camera to keep the editor in view and saves the new position.
  release('0.8.2',true);
  await clickLogo();
  await button.click();
  await msg(/已恢复到/);
  assert.equal((await state()).token,after.token);
  assert.equal((await current()).version,'0.8.1');
  await testShot('rollback');
  await tab.keyboard.press('Escape');
  assert.deepEqual(await readFile(promptFile),beforePrompt);
  assert.deepEqual(await saved(),before);
  assert.deepEqual(errors,[]);
  console.log('PASS broken release rolls back to the same worker, unchanged project and prompts');
  release('0.8.2');
  await clickLogo();
  const pauseStable=()=>{envelope=adjustRollout(envelope,{version:'0.8.2',channel:'stable',key,rollout:0})};
  pauseStable();
  await button.click();
  await msg(/此次更新已暂停/);
  assert.equal((await state()).token,after.token);
  assert.equal(await tab.locator('#projectLogo.has-update').count(),0);
  assert.deepEqual(await saved(),before);
  await testShot('paused');
  async function switchTo(id){
    await tab.locator('#update'+id).click();
    await tab.locator('#update'+id+'[aria-pressed=true]:enabled').waitFor();
    await tab.locator('#updateAction:enabled').waitFor();
  }
  await switchTo('Beta');
  await msg(/暂时无法获取已验证的测试版/);
  assert.equal((await state()).version,'0.8.1');
  await switchTo('Stable');
  release('0.9.0-beta.1',false,['体验测试版通道','随时切回稳定版接收通知']);
  const observer=await browser.newPage({viewport:{width:1100,height:720}});
  await open(observer);
  await switchTo('Beta');
  await observer.locator('#projectLogo.has-update').waitFor();
  assert.equal(await tab.locator('#updateTitle').innerText(),'发现新测试版');
  await testShot('beta');
  await observer.locator('#projectLogo').click();
  await observer.locator('#updateBeta[aria-pressed=true]:enabled').waitFor();
  assert(await observer.locator('#boardUpdate').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await observer.close();
  assert.equal((await state()).version,'0.8.1');
  await tab.keyboard.press('Escape');
  console.log('PASS signed pause vetoed installation before drain, offline beta recovery, explicit opt-in and cross-tab channel sync');
  await tab.close();
  const exited=once(server,'exit');
  process.kill(-server.pid,'SIGTERM');
  await exited;
  const cold=await launch();
  assert.equal(cold.version,'0.8.1');
  assert.equal(cold.channel,'beta');
  assert.equal(cold.storageScope,initial.storageScope);
  assert.deepEqual(await saved(),before);
  console.log('PASS cold launch uses last healthy version, not the failed upgrade or bundled bootstrap');
  tab=await browser.newPage({viewport:{width:1100,height:720}});
  tab.on('pageerror',e=>errors.push(e.message));
  tab.setDefaultTimeout(12000);
  await open(tab);
  async function installVersion(version){
    await tab.locator('#projectLogo.has-update').click();
    await tab.locator('#updateVersion').filter({hasText:'→ v'+version}).waitFor();
    const loaded=tab.waitForEvent('load',{timeout:30000});
    await tab.locator('#updateAction:enabled').click();
    await loaded;
    await tab.locator('#projectLogo[aria-haspopup=dialog]').waitFor();
    assert.equal((await state()).version,version);
    assert.equal((await current()).version,version);
    assert.equal((await state()).storageScope,initial.storageScope);
    assert.deepEqual((await saved()).board,before.board);
    assert.deepEqual(await readFile(promptFile),beforePrompt);
    assert.deepEqual(Buffer.from(await (await fetch(url+asset.url)).arrayBuffer()),image);
  }
  await installVersion('0.9.0-beta.1');
  release('0.8.2');
  await tab.locator('#projectLogo').click();
  await switchTo('Stable');
  await tab.locator('#updateChannelHint').filter({hasText:'不会降级'}).waitFor();
  assert.equal(await tab.locator('#updateTitle').innerText(),'暂无可用的稳定版');
  assert.equal((await state()).version,'0.9.0-beta.1');
  await testShot('back-to-stable');
  await tab.keyboard.press('Escape');
  release('0.9.0');
  await tab.reload();
  await installVersion('0.9.0');
  assert.equal((await state()).channel,'stable');
  assert.deepEqual(errors,[]);
  console.log('PASS beta preference persisted, beta installed, no downgrade on exit, same-core stable installed, board, asset and prompts preserved');
}finally{
  upload?.destroy();
  await browser?.close();
  if(server?.pid&&server.exitCode===null&&!server.signalCode)process.kill(-server.pid,'SIGTERM');
  if(reserve.listening)reserve.close();
  feed.closeAllConnections();feed.close();
  await rm(home,{recursive:true,force:true});
}
