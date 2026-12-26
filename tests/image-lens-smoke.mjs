// Run with node tests/image-lens-smoke.mjs. Use only disposable local fixtures.
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'image-lens-'));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port;
await new Promise(resolve=>reserve.close(resolve));
const base='http://127.0.0.1:'+port;
const env={...process.env,HOME:root,CODEX_HOME:join(root,'codex'),BOARD_PORT:String(port),BOARD_CODEX:'/usr/bin/false',
  BOARD_PROJECT_DIR:join(root,'projects'),BOARD_UPLOAD_DIR:join(root,'uploads'),BOARD_WORKSPACE:root,
  BOARD_PINTEREST_PROFILE:join(root,'pin'),BOARD_COACH_DIR:join(root,'reports')};
delete env.BOARD_MEMBER_ID;
const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),env,stdio:['ignore','pipe','inherit']});
let browser;
try{
  const ready=await once(child.stdout,'data',{signal:AbortSignal.timeout(6000)});
  assert.ok(ready[0].toString().includes(base));
  const {token}=await (await fetch(base+'/api/session')).json();
  async function api(action,body){
    return fetch(base+'/api/project-'+action,{method:'POST',headers:{'x-board-token':token,'content-type':'application/json'},body:JSON.stringify(body)});
  }

  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true});
  p.setDefaultTimeout(4000);
  const issues=[];
  p.on('pageerror',e=>issues.push(e.message));
  await mkdir(env.BOARD_UPLOAD_DIR,{recursive:true});
  const nodes=[];
  for(const [id,w,h] of [['long',320,3200],['wide',3200,320],['regular',900,1200],['phone',414,896]]){
    const b64=await p.evaluate(([width,height])=>{
      const c=document.createElement('canvas');
      c.width=width;c.height=height;
      const ctx=c.getContext('2d');
      ctx.fillStyle='#3d80af';ctx.fillRect(0,0,width,height);
      ctx.fillStyle='orange';ctx.fillRect(width*.8,height*.8,width*.2,height*.2);
      return c.toDataURL().split(',')[1];
    },[w,h]);
    const bytes=Buffer.from(b64,'base64'),name=createHash('sha256').update(bytes).digest('hex')+'.png';
    await writeFile(join(env.BOARD_UPLOAD_DIR,name),bytes);
    nodes.push({id,turnId:id,kind:'inputImage',status:'completed',title:id,
      assets:[{key:'upload/'+name,url:'/uploads/'+name,width:w,height:h}]});
  }
  nodes.push({id:'text',turnId:'text',kind:'inputText',title:'Text',prompt:'Text',assets:[]});
  const reply='方案如下\n\n1. **日间**\n2. **夜间**\n\n'+('细节\n'.repeat(8))+'最后一行';
  nodes.push({id:'answer',turnId:'answer',kind:'assistantText',title:'ChatGPT · 回复',reply,assets:[]});
  const table='| 方案 | 说明 |\n| --- | --- |\n| 01 | 日间 |\n| 02 | 夜间 |';
  nodes.push({id:'table',turnId:'table',kind:'assistantText',title:'回复',reply:table,assets:[]});
  const markdown=Buffer.from('# 测试文档\n\n'+table);
  const filename=createHash('sha256').update(markdown).digest('hex')+'.md';
  await mkdir(join(env.BOARD_UPLOAD_DIR,'artifacts'),{recursive:true});
  await writeFile(join(env.BOARD_UPLOAD_DIR,'artifacts',filename),markdown);
  nodes.push({id:'md',turnId:'md',kind:'artifact',title:'文件',assets:[],file:{
    name:'方案.md',url:'/artifacts/'+filename,ext:'md',size:markdown.length}});
  const linked=nodes.find(n=>n.id==='table');
  linked.attachments=[{ref:'/day.png',asset:nodes[2].assets[0]},{ref:'/notes.md',asset:nodes.at(-1).file}];
  linked.reply=table.replace('01','[01](/day.png)').replace('02','[02](/notes.md)')+'\n\n[网站](https://example.org/)';
  nodes.push({id:'linked',turnId:'linked',kind:'assistantText',title:'回复',assets:[],
    reply:'[下载原图](</day.png>)\n\n尺寸说明。',attachments:[linked.attachments[0]]});
  nodes.push({id:'context',turnId:'phone',kind:'inputText',title:'问题',assets:[],
    prompt:'# Files mentioned by the user:\n## first.png: /tmp/first.png\nImage attachment: true\n## My request:\n'});
  const lane={id:'one',kind:'chatgpt',title:'Lens',code:'A',nodes,
    turnSources:{linked:['long','regular','wide'].map(id=>({id,index:0}))}};
  const board={lanes:[lane],selected:[],prompt:'',camera:{x:0,y:0,z:1},
    positions:{long:{x:90,y:96},wide:{x:923,y:264},regular:{x:460,y:188},text:{x:750,y:470},answer:{x:160,y:395},
      table:{x:750,y:95},md:{x:750,y:365},linked:{x:460,y:595},phone:{x:1000,y:385},context:{x:80,y:635}}};
  assert.equal((await api('write',{id:'default',name:'Lens',revision:0,board})).status,200);
  await p.route('**/api/coach-check',r=>r.fulfill({json:{enabled:true,empty:true}}));
  await p.goto(base+'/?project=default');
  const card=id=>p.locator('#nodes [data-node="'+id+'"]');
  const photo=id=>card(id).locator('.pic > img');
  const lens=p.locator('.image-lens.visible'),probe=p.locator('.image-lens-probe.visible');
  const pause=ms=>p.waitForTimeout(ms);
  const visible=()=>lens.waitFor({state:'visible'});
  const closed=async()=>{await lens.waitFor({state:'hidden'});assert.equal(await probe.count(),0)};
  const go=(id,x=.5,y=.5)=>photo(id).boundingBox().then(b=>p.mouse.move(b.x+x*b.width,b.y+y*b.height));
  await photo('long').waitFor();
  for(const id of ['long','wide','regular','text','answer']){
    const header=card(id).locator('.cap');
    assert.equal(await header.textContent(),'···');
    assert.equal(await header.locator('svg.author-icon').getAttribute('aria-label'),id==='answer'?'ChatGPT':'User');
    assert.equal(await header.locator('[data-detail]').count(),1);
  }
  await p.waitForFunction(()=>[...document.querySelectorAll('.card .pic > img')].every(el=>el.naturalWidth>0));
  assert.equal(await card('phone').locator('.author-icon[data-author=User] circle').count(),2);
  const phone=await photo('phone').boundingBox();
  assert(Math.abs(phone.width-144)<1&&Math.abs(phone.height-144*896/414)<1);
  assert(Math.abs((await photo('regular').boundingBox()).width-180)<1);
  await p.emulateMedia({reducedMotion:'reduce'});
  await card('text').hover();await pause(230);await closed();
  const message=card('text').locator('.message-card');
  assert((await message.boundingBox()).height<55);
  await p.mouse.move(80,650);await pause(180);
  const userPaint=()=>message.evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).boxShadow]);
  assert.deepEqual(await userPaint(),['rgb(25, 31, 42)','rgb(33, 39, 50) 0px 0px 0px 1px']);
  await message.hover();await pause(180);
  const hoverStroke=await p.evaluate(()=>matchMedia('(hover:hover)').matches)?'rgb(54, 66, 83)':'rgb(33, 39, 50)';
  assert.deepEqual(await userPaint(),['rgb(25, 31, 42)',hoverStroke+' 0px 0px 0px 1px']);
  const answer=card('answer').locator('.message-card');
  assert.equal(await answer.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(34, 34, 34)');
  assert.equal(await answer.evaluate(el=>el.offsetHeight),226);
  async function selectAndPreview(id,body){
    await body.click();
    assert.equal(await p.locator('#nodes .card.selected').getAttribute('data-node'),id);
    assert.equal(await p.locator('dialog[open]').count(),0);
    await p.keyboard.press('Space');
  }
  await selectAndPreview('answer',answer);
  await p.locator('#modal.message-reader[open]').waitFor();
  assert.equal((await p.locator('#modal').boundingBox()).width,430);
  assert.equal(await p.locator('#dialogBody p').first().innerText(),'方案如下');
  assert.deepEqual(await p.locator('#dialogBody ol li strong').allTextContents(),['日间','夜间']);
  assert.equal(await p.locator('#dialogBody p').last().innerText(),('细节\n'.repeat(8))+'最后一行');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'dialogBody');
  for(const pseudo of ['::before','::after']){
    const offsets=await p.locator('#close').evaluate((el,pseudo)=>{
      const s=getComputedStyle(el,pseudo);
      return [Math.abs(el.clientWidth-2*parseFloat(s.marginLeft)-parseFloat(s.width)),
        Math.abs(el.clientHeight-2*parseFloat(s.marginTop)-parseFloat(s.height))];
    },pseudo);
    assert.ok(offsets.every(delta=>delta<1),'Close icon must be centered');
  }
  await p.keyboard.press('Shift+Tab');
  assert.equal(await p.evaluate(()=>document.activeElement.id),'close');
  assert.equal(await p.locator('#close').evaluate(el=>el.matches(':focus-visible')),true);
  await p.keyboard.press('Escape');
  const modal=p.locator('#modal[open]');
  async function roundDownload(link){
    const style=await link.evaluate(el=>{
      const css=getComputedStyle(el);
      return [css.borderRadius,css.width===css.height,css.backgroundImage.includes('svg')];
    });
    assert.deepEqual(style,['50%',true,true]);
  }
  await selectAndPreview('context',card('context').locator('.message-card'));
  assert.doesNotMatch(await modal.innerText(),/Files mentioned|My request|first\.png/);
  const thumb=modal.locator('.context-thumb');
  await thumb.locator('img').evaluate(img=>img.decode());
  const bounds=await thumb.boundingBox();
  async function checkRing(){
    assert.deepEqual(await thumb.boundingBox(),bounds);
    const edges=await thumb.evaluate(el=>{
      const ring=getComputedStyle(el,'::after');
      const rect=el.getBoundingClientRect(),scroll=el.closest('.detail-scroll').getBoundingClientRect();
      return [Math.round(rect.left-scroll.left),Math.round(rect.top-scroll.top),
        ring.inset,ring.borderStyle,ring.borderRadius===getComputedStyle(el).borderRadius,ring.pointerEvents];
    });
    assert.deepEqual(edges,[0,0,'0px','solid',true,'none']);
  }
  await thumb.hover();await checkRing();
  await modal.locator('.quote-preview').waitFor();
  await p.mouse.move(5,5);await p.keyboard.press('Tab');await thumb.focus();
  assert.ok(await thumb.evaluate(el=>el.matches(':focus-visible')));
  await checkRing();
  await p.keyboard.press('Escape');
  const unexpectedDownloads=[];
  const trackDownload=d=>unexpectedDownloads.push(d.suggestedFilename());
  p.on('download',trackDownload);
  for(const [id,trigger] of [['table','.rich-message'],['table','[data-detail]'],['md','.file-summary']]){
    const source=card(id).locator(trigger);
    if(trigger==='.rich-message')await selectAndPreview(id,source);
    else await source.click();
    await modal.locator('tbody tr').first().waitFor();
    assert.equal(await p.evaluate(()=>document.activeElement.id),'dialogBody');
    assert.equal(await modal.locator('tbody tr').count(),2);
    assert.equal(await modal.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(28, 28, 28)');
    if(await modal.locator('.artifact-preview').count())assert.equal(await modal.locator('h1').innerText(),'测试文档');
    else{
      const links=modal.locator('tbody a.detail-file');
      assert.equal(await modal.locator('.reply-link').getAttribute('target'),'_blank');
      await links.first().click();
      const viewer=p.locator('.image-viewer[open]');
      await viewer.locator('img').evaluate(img=>img.decode());
      assert.equal(await viewer.locator('img').getAttribute('src'),linked.attachments[0].asset.url);
      await roundDownload(viewer.locator('a'));
      assert.equal(await viewer.locator('a').getAttribute('download'),'day.png');
      await viewer.locator('.preview-close').click();
      await viewer.waitFor({state:'detached'});
      await links.last().click();
      const file=p.locator('.linked-file[open]');
      assert.equal(await file.locator('h1').innerText(),'测试文档');
      assert.equal(await file.locator('a.detail-primary').getAttribute('download'),'notes.md');
      await p.keyboard.press('Escape');
      await file.waitFor({state:'detached'});
      assert.equal(await links.count(),2);
    }
    await p.keyboard.press('Escape');
  }
  p.off('download',trackDownload);
  assert.deepEqual(unexpectedDownloads,[]);
  const dark=async()=>assert.equal(await modal.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(28, 28, 28)');
  for(const trigger of ['.message-card','[data-detail]']){
    const source=card('linked').locator(trigger);
    if(trigger==='.message-card')await selectAndPreview('linked',source);
    else await source.click();
    await dark();
    const refs=modal.locator('.quote-thumbnail');
    assert.deepEqual(await refs.evaluateAll(bs=>bs.map(b=>b.dataset.source)),['long','regular','wide']);
    assert.equal(await modal.locator('.detail-file').innerText(),'下载原图');
    await roundDownload(modal.locator('.reply-download'));
    const [saved]=await Promise.all([p.waitForEvent('download'),modal.locator('.reply-download').click()]);
    assert.equal(saved.suggestedFilename(),'day.png');
    assert.deepEqual(await readFile(await saved.path()),await readFile(join(env.BOARD_UPLOAD_DIR,nodes[2].assets[0].url.split('/').pop())));
    await refs.nth(1).click();
    await dark();
    assert.equal(await modal.locator('[data-detail-node]').getAttribute('data-detail-node'),'regular');
    assert.equal(await modal.locator('#modalReference').count(),1);
    await p.keyboard.press('Escape');
  }
  await roundDownload(card('md').locator('.file-download'));
  const [download]=await Promise.all([p.waitForEvent('download'),card('md').locator('.file-download').click()]);
  assert.equal(download.suggestedFilename(),'方案.md');
  assert.deepEqual(await readFile(await download.path()),markdown);
  assert.equal(await modal.count(),0);
  await selectAndPreview('text',message);
  await p.locator('#modal.message-reader[open]').waitFor();
  assert.equal(await p.locator('#dialogBody').textContent(),'Text');
  assert.equal(await p.locator('#dialogBody .detail-copy').evaluate(el=>getComputedStyle(el).fontSize),'15px');
  await p.keyboard.press('Escape');
  await message.click({modifiers:['Shift']});
  assert.equal(await p.locator('dialog[open]').count(),0);
  await p.mouse.click(80,650);
  assert(Math.abs((await photo('long').boundingBox()).width-31.2)<1);
  assert(Math.abs((await photo('long').boundingBox()).height-312)<1);
  await go('wide');await visible();await p.mouse.move(80,650);await closed();
  await go('long');await p.mouse.move(80,650);await pause(230);await closed();
  for(const id of ['long','wide','regular']){
    const horizontal=id==='wide',target=photo(id),src=await target.getAttribute('src');
    const rect=await target.boundingBox();
    await go(id,horizontal ? .02:.5,horizontal ? .5:.02);await visible();
    const b=await lens.boundingBox();
    assert(b.x>=0&&b.y>=0&&b.x+b.width<=1280&&b.y+b.height<=800);
    assert(b.x>=rect.x+rect.width||b.y>=rect.y+rect.height||b.x+b.width<=rect.x||b.y+b.height<=rect.y);
    const before=await probe.boundingBox();
    assert(Math.abs(horizontal?before.x-rect.x:before.y-rect.y)<1);
    await go(id,horizontal ? .98:.5,horizontal ? .5:.98);await pause(85);
    const after=await probe.boundingBox();
    assert(Math.abs(horizontal?after.x+after.width-rect.x-rect.width:after.y+after.height-rect.y-rect.height)<1);
    if(id==='long')assert(Math.abs(after.width-rect.width)<1);
    assert.equal(await target.getAttribute('src'),src);
    assert.equal(await p.locator('.card.selected').count(),0);
    await p.mouse.move(25,160);await closed();
  }
  await p.emulateMedia({reducedMotion:'no-preference'});
  await go('regular');await visible();await p.keyboard.press('Escape');await closed();
  await go('regular',.4);await visible();await p.mouse.wheel(0,30);await closed();await pause(400);
  const session=await p.context().newCDPSession(p);
  const touch=(type,...touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
  const start=await photo('regular').boundingBox(),x=start.x+75,y=start.y+80;
  await touch('touchStart',{x,y});await visible();
  await touch('touchMove',{x:x+40,y:y+65});await pause(90);await visible();
  await touch('touchEnd');await closed();
  assert.equal(await p.locator('.card.selected').count(),0);
  const unchanged=await photo('regular').boundingBox();
  assert(Math.abs(unchanged.x-start.x)<2&&Math.abs(unchanged.y-start.y)<2);
  await touch('touchStart',{x,y});await touch('touchMove',{x:x+46,y:y+32});await pause(410);await closed();
  await touch('touchEnd');
  assert((await photo('regular').boundingBox()).x>start.x+35);
  await touch('touchStart',{x,y});await visible();
  await touch('touchStart',{x,y},{x:x+60,y});await closed();
  await touch('touchMove',{x,y},{x:x+80,y});await touch('touchEnd');await pause(250);
  assert((await photo('regular').boundingBox()).width>start.width*1.1);
  await photo('regular').click();await closed();assert.equal(await p.locator('.card.selected').count(),1);
  await p.keyboard.press('Space');await p.locator('.image-viewer').waitFor();await closed();
  await p.keyboard.press('Escape');await pause(500);
  await photo('regular').dblclick();await p.locator('.image-editor[open]').waitFor();await closed();
  // Saved single-image uploads have less space between rows than new portraits need.
  const stacked={selected:[],prompt:'',camera:{x:0,y:0,z:1},positions:{},lanes:[]};
  for(const [id,code,y] of [['phone','A',130],['regular','B',537]]){
    const origin={x:320,y};
    stacked.positions[id]=origin;
    stacked.lanes.push({id:'upload-'+id,kind:'upload',code,title:'上传图片',origin,grid:true,pinned:[id],
      nodes:[nodes.find(n=>n.id===id)]});
  }
  const example='2fada067-03a1-49fc-97fe-0cbbd122f631';
  assert.equal((await api('write',{id:example,name:'紧邻的竖图',revision:0,board:stacked})).status,200);
  await p.goto(base+'/?project='+example);
  await photo('phone').waitFor();
  const frame=id=>p.locator('#groups [data-group="upload-'+id+'"]').boundingBox();
  const first=await frame('phone'),second=await frame('regular');
  assert(first.y+first.height<second.y);
  assert.equal((await card('phone').boundingBox()).y,130);
  assert.equal((await card('regular').boundingBox()).y,537);
  assert.deepEqual(issues,[]);
  console.log('Whole-image lens passed: full extent, hover, dismissal, touch, drag, pinch, selection, viewer and editor.');
}finally{
  await browser?.close();
  child.kill();
  if(child.exitCode===null&&child.signalCode===null)await once(child,'exit');
  await rm(root,{force:true,recursive:true});
}
