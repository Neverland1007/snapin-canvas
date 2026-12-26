// node tests/project-assets-smoke.mjs — headless Chrome, isolated projects, no model calls.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const root=await mkdtemp(join(tmpdir(),'board-performance-'));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port,base='http://127.0.0.1:'+port;
await new Promise(resolve=>reserve.close(resolve));
const env={...process.env,HOME:root,CODEX_HOME:join(root,'codex'),BOARD_PORT:String(port),
  BOARD_WORKSPACE:root,BOARD_PROJECT_DIR:join(root,'projects'),BOARD_COACH_DIR:join(root,'reports'),
  BOARD_MEMBER_ID:'smoke',BOARD_UPLOAD_DIR:join(root,'uploads'),BOARD_CODEX:'/usr/bin/false'};
const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),env,stdio:['ignore','pipe','inherit']});
const release=Promise.withResolvers();
let browser;
try{
  await once(child.stdout,'data',{signal:AbortSignal.timeout(6000)});
  const {token}=await (await fetch(base+'/api/session')).json();
  const post=async (action,body)=>{
    const response=await fetch(base+'/api/project-'+action,{method:'POST',headers:{
      'x-board-token':token,'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(response.status,200);
    return response.json();
  };
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.setDefaultTimeout(8000);
  const errors=[],reads=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(['/api/project-read','/api/project-assets'].includes(path))reads.push(path);
  });
  await page.route('**/api/coach-check',r=>r.fulfill({json:{enabled:false}}));
  const hash=data=>createHash('sha256').update(data).digest('hex');
  const bytes=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=4096;c.height=2304;
    c.getContext('2d').fillRect(50,30,320,210);
    return c.toDataURL().split(',')[1];
  }),'base64');
  const asset=await (await fetch(base+'/api/upload',{method:'POST',headers:{'x-board-token':token},body:bytes})).json();
  assert.equal(asset.key,'upload/'+hash(bytes)+'.png');
  const raw={...asset,width:4096,height:2304,previewUrl:'/assets/fox.jpg',name:'星空原图'};
  function picture(id,title,resource,time){
    return {id,title,kind:'generatedImage',status:'completed',createdAt:time,assets:[resource],prompt:'private prompt',reply:'private reply'};
  }
  const board={lanes:[{id:'local',kind:'upload',title:'当前素材',code:'A',origin:{x:470,y:180},grid:true,
    nodes:[picture('local1','本地图片',{key:'sample/hat',url:'/assets/hat.jpg'},10)]}],
    selected:[],positions:{},camera:{x:0,y:0,z:1},engine:'real',prompt:''};
  const other=crypto.randomUUID();
  const foreign={...board,lanes:[{id:'foreign',kind:'chatgpt',title:'旧对话',code:'B',nodes:[
    picture('original','旧照片',raw,20),picture('poster','设计演示',{key:'sample/poster',url:'/assets/poster.jpg'},30)
  ]}]};
  await post('write',{id:'default',name:'本机画布',board,revision:0});
  await post('write',{id:other,name:'旧工程',board:foreign,revision:0});
  const read=async id=>(await post('read',{id})).project;
  const before=await read(other);
  const start=async id=>{
    await page.goto(base+'/?project='+id);
    await page.waitForSelector('#nodes .card');
    await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  };
  await start('default');
  const open=async count=>{
    reads.length=0;
    await page.locator('#assetToggle').click();
    await page.waitForFunction(n=>!document.querySelector('#assetStatus').textContent&&
      document.querySelector('#assetResults').children.length===n,count);
    await page.waitForFunction(()=>!document.body.classList.contains('asset-sliding'));
  };
  const close=async()=>{
    await page.locator('#assetBack').click();
    await page.waitForFunction(()=>!document.body.classList.contains('asset-sliding'));
  };
  await open(3);
  const cards=page.locator('#assetResults .asset-card');
  assert.deepEqual(reads,['/api/project-assets']);
  const compact=await post('assets',{id:other});
  assert.ok(!('board' in compact.project));
  assert.ok(!JSON.stringify(compact).includes('private prompt'));
  assert.deepEqual(compact.project.items[1].resource,raw);
  assert.deepEqual(await read(other),before);
  assert.deepEqual(await cards.evaluateAll(els=>els.map(e=>e.title)),['旧工程 · 设计演示','旧工程 · 星空原图','本机画布 · 本地图片']);
  const viewer=page.locator('dialog.image-viewer'),photo=viewer.locator('img');
  const view=()=>page.locator('#world').evaluate(el=>getComputedStyle(el).transform);
  const settlePreview=()=>photo.evaluate(async img=>{
    await img.decode();
    await Promise.all(img.getAnimations().map(a=>a.finished));
  });
  // Grid and list assets should open from the cropped thumbnail into the same
  // original-image viewer as Space, without changing the results behind it.
  async function checkAssetViewer(card,url){
    const thumb=card.locator(':scope > img');
    await thumb.evaluate(img=>img.decode());
    const scroll=()=>page.locator('#assetResults').evaluate(el=>el.scrollTop);
    const top=await scroll();
    await card.click();
    await viewer.waitFor();
    await settlePreview();
    assert.equal(await photo.getAttribute('src'),url);
    assert.equal(await photo.evaluate(el=>getComputedStyle(el).clipPath),'none');
    assert.equal(await viewer.innerText(),'');
    assert.equal(await thumb.evaluate(el=>el.style.visibility),'hidden');
    assert.equal(await page.locator('#modal').isVisible(),false);
    const width=(await photo.boundingBox()).width;
    await page.mouse.wheel(0,-100);
    await page.waitForFunction(w=>document.querySelector('.image-viewer img').getBoundingClientRect().width>w,width);
    await page.keyboard.press('Escape');
    await viewer.waitFor({state:'detached'});
    assert.equal(await scroll(),top);
    assert.ok(await thumb.isVisible());
    assert.ok(await card.evaluate(el=>document.activeElement===el));
  }
  await checkAssetViewer(cards.first(),'/assets/poster.jpg');
  await page.locator('#assetLayoutButton').click();
  await page.locator('#assetLayoutMenu [data-layout=list]').click();
  await page.locator('#assetCategoryButton').click();
  await page.locator('#assetCategoryMenu [data-category=output]').click();
  assert.equal(await cards.count(),2);
  await page.locator('#assetSearch').fill('旧照片');
  assert.equal(await cards.count(),1);
  await checkAssetViewer(cards.first(),raw.url);
  assert.equal(await page.locator('#assetSearch').inputValue(),'旧照片');
  await cards.first().click({button:'right'});
  assert.equal(await page.locator('.details-img').getAttribute('src'),raw.previewUrl);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#dialogBody [download]').click()]);
  assert.equal(hash(await readFile(await download.path())),hash(bytes));
  await page.keyboard.press('Escape');
  await page.locator('#assetSearch').fill('');
  await page.locator('#assetCategoryButton').click();
  await page.locator('#assetCategoryMenu [data-category=all]').click();
  await close();
  await open(3);
  assert.deepEqual(reads,[]);
  await close();
  await post('rename',{id:other,name:'重命名工程'});
  await open(3);
  assert.equal(await cards.nth(1).getAttribute('title'),'重命名工程 · 星空原图');
  await cards.nth(1).dragTo(page.locator('#viewport'),{targetPosition:{x:820,y:300}});
  await page.waitForFunction(()=>document.querySelectorAll('#nodes .card').length===2&&
    document.querySelector('#assetResults').children.length===4&&document.querySelector('#storage').textContent==='本机保存');
  const saved=await read('default');
  assert.deepEqual(saved.board.lanes.at(-1).nodes[0].assets,[raw]);
  assert.deepEqual((await read(other)).board,foreign);
  await close();
  const dropped=page.locator('#nodes .card').last();
  await dropped.click();
  const originalView=await view();
  await page.keyboard.press('Space');
  await viewer.waitFor();
  await settlePreview();
  assert.equal(await viewer.innerText(),'');
  assert.equal(await viewer.locator('button,header,footer').count(),0);
  const backdrop=(el,pseudo)=>{
    const style=getComputedStyle(el,pseudo);
    return [style.backgroundColor,style.backdropFilter];
  };
  const previewBackdrop=await viewer.locator('.viewer-depth').evaluate(backdrop);
  assert.deepEqual(previewBackdrop,['rgba(0, 0, 0, 0.75)','blur(22px)']);
  assert.equal(await photo.evaluate(el=>getComputedStyle(el).filter),'none');
  const thumb=dropped.locator('.pic > img');
  assert.equal(await thumb.evaluate(el=>el.style.visibility),'hidden');
  assert.equal(await photo.getAttribute('src'),raw.url);
  assert.deepEqual(await photo.evaluate(img=>[img.naturalWidth,img.naturalHeight]),[4096,2304]);
  const cornerRadius=()=>photo.evaluate(img=>{
    const style=getComputedStyle(img);
    return parseFloat(style.borderRadius)*new DOMMatrixReadOnly(style.transform).a;
  });
  assert.equal(await cornerRadius(),20);
  const fit=await photo.boundingBox();
  assert.deepEqual(fit,{x:0,y:45,width:1440,height:810});
  await page.mouse.move(1000,400);
  // A notch should cross intermediate scales without overshooting the original zoom target.
  const widths=await photo.evaluate(async img=>{
    const samples=[],target=img.clientWidth*Math.exp(.28);
    img.dispatchEvent(new WheelEvent('wheel',{deltaY:-140,clientX:1000,clientY:400,bubbles:true,cancelable:true}));
    for(let i=0;i<120;i++){
      const width=img.getBoundingClientRect().width;
      samples.push(width);
      if(width>=target-.01)break;
      await new Promise(requestAnimationFrame);
    }
    return samples;
  });
  assert.equal(widths[0],fit.width);
  assert.ok(new Set(widths).size>4);
  assert.ok(widths.every((width,i)=>!i||width>=widths[i-1]));
  assert.ok(Math.abs(widths.at(-1)-fit.width*Math.exp(.28))<.01);
  const enlarged=await photo.boundingBox();
  assert.ok(Math.abs(await cornerRadius()-20)<.01);
  assert.ok(Math.abs((1000-enlarged.x)/enlarged.width-1000/fit.width)<.001);
  await page.mouse.down();
  await page.mouse.move(950,400,{steps:4});
  await page.mouse.up();
  assert.ok(Math.abs((await photo.boundingBox()).x-enlarged.x+50)<1);
  await page.mouse.wheel(0,140);
  await page.waitForFunction(()=>document.querySelector('.image-viewer img').getBoundingClientRect().width<=1440);
  assert.deepEqual(await photo.boundingBox(),fit);
  // Below the fitted size the corner-to-image ratio stays constant.
  await page.mouse.wheel(0,140);
  await page.waitForFunction(w=>document.querySelector('.image-viewer img').getBoundingClientRect().width<=w+.01,fit.width*Math.exp(-.28));
  assert.ok(Math.abs(await cornerRadius()-20*Math.exp(-.28))<.01);
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'detached'});
  assert.equal(await thumb.evaluate(el=>el.style.visibility),'');
  assert.equal(await view(),originalView);
  assert.ok(await dropped.evaluate(el=>el.classList.contains('selected')));
  await dropped.press('Space');
  await viewer.waitFor();
  await settlePreview();
  assert.deepEqual(await photo.boundingBox(),fit);
  // Reverse a burst without waiting for it to settle, then close in motion.
  const reversed=await photo.evaluate(async img=>{
    const wheel=deltaY=>img.dispatchEvent(new WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true}));
    const frame=()=>new Promise(requestAnimationFrame);
    const width=()=>img.getBoundingClientRect().width;
    wheel(-120);wheel(-120);
    await frame();await frame();
    const before=width();
    wheel(120);
    await frame();await frame();
    return width()<before;
  });
  assert.ok(reversed);
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'detached'});
  // Escape during entry reverses the current animation and restores the thumbnail.
  await dropped.press('Space');
  await photo.evaluate(async img=>{
    await img.decode();
    for(const a of img.parentElement.getAnimations({subtree:true})){
      a.pause();
      a.currentTime=100;
    }
  });
  const partial=await photo.boundingBox();
  assert.ok(partial.width>200&&partial.width<fit.width);
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'detached'});
  assert.ok(await thumb.isVisible());
  await page.emulateMedia({reducedMotion:'reduce'});
  await dropped.press('Space');
  await photo.evaluate(img=>img.decode());
  assert.equal(await viewer.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await viewer.dispatchEvent('wheel',{deltaY:-140});
  assert.ok(Math.abs((await photo.boundingBox()).width-enlarged.width)<.01);
  await page.keyboard.press('Escape');
  await viewer.waitFor({state:'detached'});
  await page.emulateMedia({reducedMotion:'no-preference'});
  await dropped.locator('[data-detail]').click();
  const detail=page.locator('#modal.image-preview-detail');
  await detail.waitFor();
  assert.equal((await detail.evaluate(backdrop,'::backdrop'))[1],'blur(12px)');
  assert.deepEqual(await detail.evaluate(el=>[getComputedStyle(el).backgroundColor,
    getComputedStyle(el).borderRadius,document.activeElement.id]),['rgb(28, 28, 28)','21px','dialogBody']);
  await detail.locator('[data-edit-image]').first().click();
  const editor=page.locator('dialog.image-editor');
  await editor.waitFor();
  assert.deepEqual(await editor.evaluate(backdrop,'::backdrop'),previewBackdrop);
  assert.equal(await detail.evaluate(el=>getComputedStyle(el,'::backdrop').display),'none');
  await page.keyboard.press('Escape');
  await editor.waitFor({state:'detached'});
  await page.keyboard.press('Escape');
  await page.locator('#viewport').focus();
  console.log('PASS Space original image, wheel zoom, drag, Escape, reset and separate details');
  await page.keyboard.press('Backspace');
  await page.waitForFunction(()=>document.querySelectorAll('#nodes .card').length===1);
  await page.keyboard.press('Meta+z');
  await page.waitForFunction(()=>document.querySelectorAll('#nodes .card').length===2&&
    document.querySelector('#storage').textContent==='本机保存');
  assert.deepEqual((await read('default')).board.lanes.at(-1).nodes[0].assets,[raw]);
  await post('delete',{id:other});
  await open(2);
  assert.equal(await page.locator('#assetResults [title^="重命名工程"]').count(),0);
  await close();
  console.log('PASS selective reads, filters, layout, rename, 4K download, drag, delete, history integrity');

  const id=crypto.randomUUID();
  const draft={...board,draft:{draftId:'draft',localOnly:true,x:600,y:400}};
  await post('write',{id,name:'自动保存',revision:0,board:draft});
  await start(id);
  const input=page.locator('#prompt'),status=page.locator('#storage');
  await input.focus();
  const requests=[],first=Promise.withResolvers();
  await page.route('**/api/project-write',async route=>{
    requests.push(route.request().postDataJSON());
    if(requests.length===1){first.resolve();await release.promise;}
    await route.continue();
  });
  await input.fill('开始');
  await first.promise;
  for(let i=0;i<10;i++)await input.fill('最新草稿 '+i);
  await page.waitForTimeout(250);
  assert.equal(requests.length,1);
  release.resolve();
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  assert.equal((await read(id)).board.prompt,'最新草稿 9');
  assert.equal(requests.length,2);
  assert.equal(requests[1].revision,requests[0].revision+1);
  const value='关闭前保留 "星空" 💫\n换行';
  await input.fill(value);
  const blocked=await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  assert.equal(blocked,true);
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  assert.equal((await read(id)).board.prompt,value);
  await page.reload();
  await input.waitFor({state:'visible'});
  assert.equal(await input.inputValue(),value);
  await page.mouse.move(1040,320);
  await page.mouse.wheel(0,85);
  await page.waitForFunction(()=>document.querySelector('#world').style.transform.includes('-85px'));
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  assert.equal((await read(id)).board.camera.y,-85);
  // Keep a write in flight past the camera debounce, then reverse at 12.5%.
  // Only the settled view should need a second request.
  const held=Promise.withResolvers(),cameraWrites=[];
  await page.route('**/api/project-write',async route=>{
    cameraWrites.push(route.request().postDataJSON().board.camera.z);
    if(cameraWrites.length===1)await held.promise;
    await route.continue();
  });
  const zoom=direction=>page.evaluate(direction=>{
    document.querySelector('#viewport').dispatchEvent(new WheelEvent('wheel',{
      bubbles:true,cancelable:true,ctrlKey:true,clientX:310,clientY:220,deltaY:direction*Math.log(2)/.006}));
  },direction);
  try{
    await Promise.all([page.waitForRequest('**/api/project-write'),zoom(1)]);
    await zoom(1);
    await page.waitForTimeout(250);
    await zoom(1);
  }finally{held.resolve();}
  await zoom(-1);
  await page.waitForFunction(()=>document.querySelector('#zoom').textContent==='25%');
  await page.waitForTimeout(280);
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  assert.deepEqual(cameraWrites.map(z=>Math.round(z*100)),[50,25]);
  const transform=await page.locator('#world').evaluate(el=>el.style.transform);
  await page.reload();
  await page.waitForFunction(value=>document.querySelector('#world').style.transform===value,transform);
  const latest=await read(id);
  assert.equal(Math.round(latest.board.camera.z*100),25);
  await post('write',{id,revision:latest.meta.revision,board:{...latest.board,prompt:'另一个窗口'}});
  await input.fill('保留未保存的本地草稿');
  await page.waitForFunction(()=>document.querySelector('#storage').classList.contains('save-error'));
  assert.match(await status.getAttribute('title'),/另一窗口/);
  assert.equal(await input.inputValue(),'保留未保存的本地草稿');
  assert.equal((await read(id)).board.prompt,'另一个窗口');
  assert.equal(await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),true);
  // Keep the browser context alive so Chrome runs a real tab close instead
  // of Playwright destroying the entire isolated context.
  const context=await browser.newContext();
  const tab=await context.newPage(),exitId=crypto.randomUUID();
  await post('write',{id:exitId,name:'关闭前保存',revision:0,board:{...draft,historyMarker:'x'.repeat(1000000)}});
  await tab.goto(base+'/?project='+exitId);
  const prompt=tab.locator('#prompt');
  await prompt.click();
  await tab.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  tab.on('dialog',async dialog=>{await dialog.accept();});
  await prompt.fill('关闭前最后输入');
  await Promise.all([tab.waitForEvent('close',{timeout:6000}),tab.close({runBeforeUnload:true})]);
  const end=Date.now()+3000;
  let record;
  do{
    record=await read(exitId);
    if(record.board.prompt==='关闭前最后输入')break;
    await new Promise(resolve=>setTimeout(resolve,40));
  }while(Date.now()<end);
  assert.equal(record.board.prompt,'关闭前最后输入');
  assert.equal(record.board.historyMarker.length,1000000);
  await context.close();

  // A new drag may still be in progress when the preceding camera save is due.
  const panId=crypto.randomUUID(),pan=await browser.newPage({viewport:{width:1440,height:900}});
  pan.on('pageerror',e=>errors.push(e.message));
  pan.setDefaultTimeout(6000);
  await post('write',{id:panId,name:'连续平移',revision:0,board});
  const now=Date.now();
  await pan.clock.install({time:now});
  await pan.goto(base+'/?project='+panId);
  await pan.locator('#nodes .card').waitFor();
  await pan.clock.pauseAt(now+60000);
  const viewport=pan.locator('#viewport'),world=pan.locator('#world'),writes=[];
  const cameraWrite='**/api/project-write';
  pan.on('request',r=>{
    if(r.url()===base+'/api/project-write')writes.push(r.postDataJSON().board.camera);
  });
  const startDrag=async()=>{
    await pan.mouse.move(1120,620);await pan.mouse.down();await pan.mouse.move(1150,640);
  };
  await viewport.focus();await pan.keyboard.down('Space');
  assert.equal(await viewport.evaluate(el=>getComputedStyle(el).cursor),'grab');
  assert.equal(await world.evaluate(el=>getComputedStyle(el).cursor),'auto');
  const frame=pan.locator('.group-frame').first(),box=await frame.boundingBox();
  await pan.mouse.move(box.x+12,box.y+60);
  assert.equal(await frame.evaluate(el=>el.matches(':hover')&&getComputedStyle(el).cursor),'grab');
  assert.equal(await pan.locator('#hand').getAttribute('aria-pressed'),'true');
  for(let i=0;i<4;i++){
    await startDrag();
    assert.equal(await viewport.evaluate(el=>getComputedStyle(el,'::after').cursor),'grabbing');
    await pan.clock.runFor(250);
    await pan.mouse.up();await pan.clock.runFor(60);
  }
  await pan.keyboard.up('Space');
  assert.equal(await pan.locator('#pointer').getAttribute('aria-pressed'),'true');
  assert.equal(writes.length,0);
  await Promise.all([pan.waitForResponse(cameraWrite),pan.clock.runFor(200)]);
  assert.deepEqual(writes,[{x:120,y:80,z:1}]);
  await pan.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  const settled=await world.evaluate(el=>el.style.transform);
  await pan.reload();
  await pan.waitForFunction(value=>document.querySelector('#world').style.transform===value,settled);

  // A page exit must flush a pending drag even with the debounce clock stopped.
  await viewport.focus();await pan.keyboard.press('h');
  await startDrag();await pan.mouse.up();
  await Promise.all([pan.waitForResponse(cameraWrite),pan.evaluate(()=>window.dispatchEvent(new Event('pagehide')))]);
  assert.deepEqual((await read(panId)).board.camera,{x:150,y:100,z:1});
  await pan.close();
  console.log('PASS Space and hand panning, coalesced writes, reload and pagehide');
  assert.deepEqual(errors,[]);
  console.log('PASS in-flight edits, scheduled input and camera flush, reload and conflict guard');
}finally{
  release.resolve();
  await browser?.close();
  if(child.exitCode===null){const done=once(child,'exit');child.kill();await done;}
  await rm(root,{recursive:true,force:true});
}
