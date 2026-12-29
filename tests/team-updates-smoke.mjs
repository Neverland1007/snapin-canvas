// Real loopback downloads, disposable key, launcher, data and Chrome profile.
// Nothing is installed into the user's plugin directory or published.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {copyFile,mkdir,mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {createServer,request} from 'node:http';
import {tmpdir,release as osRelease} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {gunzipSync,gzipSync} from 'node:zlib';
import {chromium} from 'playwright-core';
import {build,signed} from '../scripts/team/package.mjs';

const home=await mkdtemp(join(tmpdir(),'team-update-smoke-'));
const {privateKey:key}=generateKeyPairSync('ed25519');
const data=join(home,'团队测试');
const desktop=join(home,'Desktop');
await mkdir(desktop);
const notes=['缩放大画板时，图片显示更流畅','支持沉浸式图片预览','优化图片编辑器的进入和返回动效'];
let outage=false,checks=0;
let envelope,payload,server,browser,tab,upload,holdDownload,downloads=0;
const feed=createServer((req,res)=>{
  if(req.url==='/stable.json'){
    checks++;
    if(outage)return req.socket.destroy();
    return res.end(JSON.stringify(envelope));
  }
  if(req.url==='/team-v'+envelope.release.version+'/canvas.gz'){
    downloads++;
    if(holdDownload){
      const half=Math.ceil(payload.length/2);
      res.write(payload.subarray(0,half));
      holdDownload.resolve((interrupt=false)=>interrupt?res.destroy():res.end(payload.subarray(half)));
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
  assert.equal(initial.channel,undefined);
  const post=(name,body,token=initial.token,origin=url)=>fetch(url+'/api/'+name,{
    method:'POST',headers:{'x-board-token':token,origin,'content-type':'application/json'},body:JSON.stringify(body)
  });
  assert.equal((await post('update-apply',{},'bad')).status,403);
  assert.equal((await post('update-skip',{version:'0.8.1'},'bad')).status,403);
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
  assert.deepEqual(await tab.locator('link[rel="icon"]').evaluateAll(icons=>Promise.all(icons.map(async link=>{
    const img=new Image();img.src=link.href;await img.decode();
    return [link.type,img.naturalWidth,img.naturalHeight];
  }))),[['image/png',64,64],['image/svg+xml',32,32]]);
  assert.equal((await fetch(url+'/assets/desktop-launcher.icns')).status,404);
  for(const file of ['desktop-open.mjs','desktop-focus.js','dock/SnapinLauncher','dock/Water.metal']){
    assert.equal((await fetch(url+'/src/backend/'+file)).status,404);
  }
  const logoSize=()=>logo.locator('img').evaluate(img=>{
    const {width,height}=img.getBoundingClientRect();
    return [width,height];
  });
  const originalLogoSize=await logoSize();
  assert.equal(await tab.locator('.card').count(),0);
  assert.equal(await tab.evaluate(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/assets/update-orbit.js'))),false);
  await clickLogo();
  await tab.locator('#updateOrbit canvas').waitFor();
  const scene=await tab.locator('#updateOrbit canvas').elementHandle();
  assert.equal(await tab.locator('#updateTitle').innerText(),'已是最新版本');
  assert(await tab.locator('#updateFooter').isHidden());
  assert.equal(await tab.locator('#boardUpdate').getByText(/更新通道|测试版|灰度/).count(),0);
  await tab.keyboard.press('Escape');
  await tab.locator('#updateOrbit canvas').waitFor({state:'detached'});
  assert(await scene.evaluate(canvas=>canvas.getContext('webgl2').isContextLost()));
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
  // Keep the valid package out of the cache until the corrupt-payload
  // scenario. This document-only setting is cleared by the reload below.
  await tab.evaluate(()=>Object.defineProperty(navigator,'connection',{value:{saveData:true},configurable:true}));
  outage=true;
  const startChecks=checks;
  await clickLogo();
  assert.equal(checks-startChecks,3);
  assert.equal(await tab.locator('#updateTitle').innerText(),'网络连接异常，请稍后重试');
  assert.equal(await button.innerText(),'重新检查');
  assert(await tab.locator('#updateFooter').isHidden());
  await pause(850);
  await testShot('network-failure');
  outage=false;
  await tab.evaluate(()=>window.dispatchEvent(new Event('online')));
  await tab.locator('#updateLater').waitFor();
  await tab.locator('#projectLogo.has-update').waitFor();
  await pause(3200);
  assert.equal(downloads,0,'online recovery must respect data saver');
  await tab.locator('#updateClose').click();
  console.log('PASS offline retry budget, network title and online recovery');
  envelope={...valid,signature:'tampered'};
  await clickLogo();
  assert.equal(await tab.locator('#updateTitle').innerText(),'更新信息验证失败');
  assert.equal(await button.innerText(),'重新检查');
  assert.equal(await tab.locator('#updateMessage').textContent(),'');
  assert(await tab.locator('#updateFooter').isHidden());
  assert(await tab.locator('#updateLater').isHidden());
  assert.equal(await logo.evaluate(el=>el.classList.contains('has-update')),false);
  await pause(1400);
  assert(await button.evaluate(el=>{
    const gap=el.closest('dialog').getBoundingClientRect().bottom-el.getBoundingClientRect().bottom;
    return gap>0&&gap<40;
  }),'the check result should end just below the retry button');
  await testShot('check-failed');
  await tab.setViewportSize({width:320,height:400});
  const closeBox=await tab.locator('#updateClose').boundingBox();
  assert((await tab.locator('#updateTitle').boundingBox()).y>=closeBox.y+closeBox.height);
  await tab.setViewportSize({width:1100,height:720});
  envelope=valid;
  await button.click();
  await tab.locator('#updateLater').waitFor();
  assert.equal(await button.innerText(),'立即更新');
  await tab.locator('#updateClose').click();
  await tab.locator('#boardUpdate').waitFor({state:'hidden'});
  const good=payload;
  payload=Buffer.from(payload);payload[100]^=1;
  await tab.reload();
  await tab.locator('#projectLogo.has-update').waitFor();
  assert.deepEqual(await logoSize(),originalLogoSize,'the new badge must not resize the logo');
  const badgeGap=()=>logo.evaluate(el=>{
    const badge=getComputedStyle(el,'::after');
    return document.querySelector('.project-switcher').getBoundingClientRect().left-
      el.getBoundingClientRect().left-parseFloat(badge.left)-parseFloat(badge.width);
  });
  assert(await badgeGap()>0);
  const badge=await logo.evaluate(el=>{
    const style=getComputedStyle(el,'::after');
    return [style.width,style.height,style.backgroundImage.includes('/assets/update-new.svg')];
  });
  assert.deepEqual(badge,['21px','9px',true]);
  await testShot('badge');
  // The outer half lies beyond the original button. It must open the same dialog.
  await tab.emulateMedia({reducedMotion:'no-preference'});
  // Capture at dispatch so a slow first WebGL frame cannot race the assertion.
  await tab.evaluate(()=>document.addEventListener('click',()=>{
    const notes=document.querySelector('#updateNotes');
    window.entryOverflow=notes.scrollHeight-notes.clientHeight;
    window.entryDurations=['#boardUpdate','#updateField','#updateMark','#updateHeading','#updateNotes li','#updateAction']
      .flatMap(selector=>Array.from(document.querySelectorAll(selector),el=>
        el.getAnimations().find(a=>a.constructor.name==='Animation')?.effect.getTiming().duration));
  },{once:true}));
  const box=await logo.boundingBox();
  await tab.mouse.click(box.x+35,box.y+5);
  assert.equal(await tab.evaluate(()=>window.entryOverflow),0,'the entrance must not create a temporary scrollbar');
  assert.deepEqual(await tab.evaluate(()=>window.entryDurations),[770,1465,1010,950,1105,1201,1297,1300]);
  await tab.locator('#updateAction:enabled').waitFor();
  await tab.locator('#updateOrbit canvas').waitFor();
  await tab.locator('#updateMark svg:not([hidden])').waitFor();
  assert.equal(await tab.locator('#updateTitle').innerText(),'Snapin Canvas');
  assert.match(await tab.locator('#updateVersion').innerText(),/0\.8\.0.*0\.8\.1.*MB/);
  assert.deepEqual(await tab.locator('#updateNotes li').allTextContents(),notes);
  await pause(750);
  await testShot('update');
  await tab.setViewportSize({width:355,height:590});
  assert(await badgeGap()>0);
  assert(await tab.locator('#boardUpdate').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await testShot('narrow');
  await tab.keyboard.press('Escape');
  const richNotes=['【新增】沉浸式看图｜双击放大，左右切换同组图片。','【优化】大画板缩放更流畅｜优先加载视野内的图片，减少等待。','【修复】编辑后保留画面位置｜退出编辑器时，回到原来的缩放比例。'];
  envelope=signed(payload,'0.8.1',richNotes,key);
  await tab.setViewportSize({width:1100,height:720});
  await clickLogo();
  await tab.locator('#updateNotes strong').last().waitFor();
  const fits=()=>tab.locator('#updateNotes').evaluate(el=>el.scrollHeight<=el.clientHeight&&
    el.lastElementChild.getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom+1);
  assert(await fits(),'all three title/description pairs fit without scrolling');
  assert(await tab.locator('#updateMore').isHidden());
  await testShot('three-rich');
  await tab.setViewportSize({width:320,height:568});
  assert(await fits(),'small windows should not scroll through blank padding');
  await tab.setViewportSize({width:320,height:400});
  await tab.locator('#updateMore').click();
  assert.equal(await tab.locator('#updateList li').count(),3);
  await tab.locator('#updateBack').click();
  await tab.setViewportSize({width:1100,height:720});
  await tab.locator('#updateMore').waitFor({state:'hidden'});
  assert(await fits());
  await tab.keyboard.press('Escape');
  await tab.setViewportSize({width:355,height:590});
  envelope=signed(payload,'0.8.1',['【新增】看图｜<img onerror="bad">','更新说明'.repeat(100),...notes,...notes,...notes],key);
  await tab.emulateMedia({reducedMotion:'reduce'});
  await clickLogo();
  assert.equal(await tab.locator('#updateOrbit canvas').count(),0);
  assert.equal(await tab.locator('#updateNotes img').count(),0);
  assert.equal(await tab.locator('#updateNotes strong').innerText(),'看图');
  assert.equal(await tab.locator('#updateNotes span').innerText(),'<img onerror="bad">');
  assert.equal(await tab.locator('#updateNotes li').count(),3);
  assert.equal(await tab.locator('#updateMore').innerText(),'查看全部 11 项更新');
  await tab.locator('#updateMore').click();
  assert.equal(await tab.locator('#updateList img').count(),0);
  assert.equal(await tab.locator('#updateList li').count(),11);
  assert.equal(await tab.locator('#updateList li').first().innerText(),'看图，<img onerror="bad">');
  assert(await tab.locator('#updateList').evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth<=el.clientWidth));
  await testShot('notes');
  const list=tab.locator('#updateList');
  const scrollbar=()=>list.evaluate(el=>{
    const color=part=>getComputedStyle(el,'::-webkit-scrollbar-'+part).backgroundColor;
    return {thumb:color('thumb'),track:color('track'),width:el.clientWidth};
  });
  const idle=await scrollbar(),transparent='rgba(0, 0, 0, 0)';
  assert.equal(idle.thumb,transparent);
  assert.equal(idle.track,transparent);
  await list.hover();
  await tab.mouse.wheel(0,100);
  await tab.waitForFunction(()=>document.querySelector('#updateList.is-scrolling')?.scrollTop>0);
  const active=await scrollbar();
  assert.notEqual(active.thumb,transparent);
  assert.equal(active.track,transparent);
  assert.equal(active.width,idle.width);
  await tab.locator('#updateList.is-scrolling').waitFor({state:'detached',timeout:3000});
  assert.deepEqual(await scrollbar(),idle);
  await tab.mouse.wheel(0,100);
  await tab.locator('#updateList.is-scrolling').waitFor({timeout:3000});
  await tab.locator('#updateBack').click();
  await tab.locator('#updateMore').click();
  assert.equal(await list.evaluate(el=>el.scrollTop),0);
  assert.deepEqual(await scrollbar(),idle);
  await tab.mouse.wheel(0,100);
  await tab.waitForFunction(()=>document.getElementById('updateList').scrollTop>0);
  await tab.locator('#updateClose').click();
  await clickLogo();
  await tab.locator('#updateMore').click();
  assert.equal(await list.evaluate(el=>el.scrollTop),0);
  await tab.keyboard.press('Escape');
  assert(await tab.locator('#updateMore').evaluate(el=>el===document.activeElement));
  await tab.keyboard.press('Escape');
  envelope=valid;
  await tab.setViewportSize({width:1100,height:720});
  holdDownload=Promise.withResolvers();
  await clickLogo();
  await button.click();
  await button.filter({hasText:/下载中.*50%/}).waitFor();
  const interrupt=await holdDownload.promise;
  holdDownload=null;
  interrupt(true);
  await button.filter({hasText:'重新下载'}).waitFor();
  assert.equal(await tab.locator('#updateTitle').innerText(),'更新包下载中断');
  assert.equal(await tab.locator('#updateMessage').textContent(),'');
  assert.equal((await current()).version,'0.8.0');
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
  assert.equal(await button.innerText(),'立即更新 · 50%');
  assert(await button.isEnabled());
  assert.equal(await button.evaluate(el=>new DOMMatrix(getComputedStyle(el,'::before').transform).a),.5);
  const progressEdge=()=>button.evaluate(el=>{
    const fill=getComputedStyle(el,'::before');
    return [fill.borderRightWidth,fill.boxShadow!=='none'];
  });
  assert.deepEqual(await progressEdge(),['1px',true]);
  await tab.emulateMedia({reducedMotion:'no-preference'});
  assert.equal(await button.evaluate(el=>getComputedStyle(el,'::after').animationDuration),'1.81s');
  await tab.emulateMedia({reducedMotion:'reduce'});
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
  assert.deepEqual(await progressEdge(),['0px',false],'a full bar must not light up the rounded edge');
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
  await testShot('waiting');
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
  await tab.locator('#boardUpdate[data-complete]').waitFor();
  assert.equal(await tab.locator('#updateTitle').innerText(),'更新完成');
  assert.equal(await tab.locator('#projectLogo.has-update').count(),0);
  await testShot('complete');
  assert.deepEqual(await readdir(desktop),[],'updating must not add an app automatically');
  if(process.platform==='darwin'){
    assert.equal((await post('desktop-install',{},'bad')).status,403);
    assert.equal((await post('desktop-install',{},after.token,'https://example.org')).status,403);
    assert.equal((await post('desktop-install',{path:home},after.token)).status,400);
    const add=tab.locator('#desktopInstall:enabled');
    await add.waitFor();
    await add.click();
    await tab.locator('#desktopAdded').waitFor();
    const bundle=join(desktop,'Snapin Canvas 团队版.app');
    const resources=join(bundle,'Contents','Resources');
    execFileSync('/usr/bin/codesign',['--verify','--strict',bundle]);
    assert.deepEqual(await readFile(join(resources,'applet.icns')),await readFile('assets/desktop-launcher.icns'));
    assert.deepEqual(await readFile(join(resources,'desktop-focus.js')),await readFile('src/backend/desktop-focus.js'));
    assert.match(execFileSync('/usr/bin/plutil',['-extract','NSAppleEventsUsageDescription','raw',join(bundle,'Contents/Info.plist')],{encoding:'utf8'}),/标签页/);
    const openDesktop=()=>execFileSync('/bin/sh',['start.sh'],{env,cwd:resources,encoding:'utf8',timeout:10000}).trim();
    assert.equal(openDesktop(),url+'/');
    // Exercise the installed entry point and argument forwarding without
    // prompting for Automation or changing tabs in the developer's browser.
    const fixture=await mkdtemp(join(home,'tab-focus-'));
    for(const file of ['node-path','board.json','start.sh','desktop-open.mjs']){
      await copyFile(join(resources,file),join(fixture,file));
    }
    const launchDesktop=(...args)=>execFileSync('/bin/sh',['start.sh',...args],{env,cwd:fixture,encoding:'utf8',timeout:10000}).trim();
    for(const [status,expected] of [['focused','focused'],['missing',url+'/#snapin-dock'],
      ['fallback',url+'/'],['https://example.org/',url+'/']]){
      await writeFile(join(fixture,'desktop-focus.js'),'function run(){return '+JSON.stringify(status)+'}');
      assert.equal(launchDesktop('--reuse'),expected);
      if(status==='focused')assert.equal(launchDesktop(),url+'/');
    }
    if(Number.parseInt(osRelease(),10)>=22){
      const launcher=join(bundle,'Contents','MacOS','SnapinLauncher');
      const agent=join(bundle,'Contents','Helpers','SnapinFocus.app');
      const metadata=app=>JSON.parse(execFileSync('/usr/bin/plutil',
        ['-convert','json','-o','-',join(app,'Contents','Info.plist')],{encoding:'utf8'}));
      const mainInfo=metadata(bundle),agentInfo=metadata(agent);
      assert(!mainInfo.LSUIElement&&!mainInfo.LSBackgroundOnly);
      assert.equal(agentInfo.LSUIElement,true);
      assert.equal(agentInfo.CFBundleIdentifier,mainInfo.CFBundleIdentifier+'.focus');
      assert.equal(agentInfo.CFBundleExecutable,'SnapinFocus');
      assert.equal(agentInfo.NSAppleEventsUsageDescription,mainInfo.NSAppleEventsUsageDescription);
      execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle]);
      // An empty input pipe checks resource loading and shutdown without any browser request.
      execFileSync(join(agent,'Contents','MacOS','SnapinFocus'),['--focus-worker'],
        {env,input:'',timeout:15000});
      assert.equal(execFileSync(launcher,['--check'],{env,encoding:'utf8',timeout:10000}).trim(),url+'/');
      const config=JSON.parse(await readFile(join(resources,'board.json')));
      assert.equal(config.codexCLI,env.BOARD_CODEX);
      assert.equal(config.codexHome,env.CODEX_HOME);
      assert.deepEqual(await readFile(join(resources,'Water.metal')),await readFile('src/backend/dock/Water.metal'));
      const original=await readFile('assets/desktop-launcher.icns');
      const png=await readFile(join(resources,'Icon.png'));
      assert(png.length>1000&&original.includes(png));
    }
    assert.equal((await state()).token,after.token);
    await rename(bundle,join(home,'removed.app'));
    await button.click();
    await clickLogo();
    await add.waitFor();
    await writeFile(bundle,'keep');
    await add.click();
    await tab.locator('#desktopError').filter({hasText:'同名'}).waitFor();
    assert.equal(await readFile(bundle,'utf8'),'keep');
    await rm(bundle);
    await add.click();
    await tab.locator('#desktopAdded').waitFor();
    assert.deepEqual(await (await post('desktop-install',{},after.token)).json(),{installed:true});
    assert.deepEqual(await readdir(desktop),['Snapin Canvas 团队版.app']);
    console.log('PASS optional desktop install, reuse, path guard, conflict and re-add via version panel');
    await tab.keyboard.press('Escape');
  }else{
    assert(await tab.locator('#desktopLauncher').isHidden());
    await button.click();
  }
  await tab.locator('#boardUpdate').waitFor({state:'hidden'});
  await tab.locator('#updateAction:enabled').waitFor({state:'attached'});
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
  await tab.close();
  const exited=once(server,'exit');
  process.kill(-server.pid,'SIGTERM');
  await exited;
  const cold=await launch();
  assert.equal(cold.version,'0.8.1');
  assert.equal(cold.storageScope,initial.storageScope);
  assert.deepEqual(await saved(),before);
  console.log('PASS cold launch uses last healthy version, not the failed upgrade or bundled bootstrap');
}finally{
  upload?.destroy();
  await browser?.close();
  if(server?.pid&&server.exitCode===null&&!server.signalCode)process.kill(-server.pid,'SIGTERM');
  if(reserve.listening)reserve.close();
  feed.closeAllConnections();feed.close();
  await rm(home,{recursive:true,force:true});
}
