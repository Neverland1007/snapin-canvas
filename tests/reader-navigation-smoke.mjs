// Run with node tests/reader-navigation-smoke.mjs. Only uses a disposable local project.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const {port}=reserve.address();
await new Promise(resolve=>reserve.close(resolve));
const root=await mkdtemp(join(tmpdir(),'reader-navigation-'));
const base='http://127.0.0.1:'+port;
const env={...process.env,HOME:root,CODEX_HOME:join(root,'codex'),BOARD_WORKSPACE:root,
  BOARD_PROJECT_DIR:join(root,'projects'),BOARD_UPLOAD_DIR:join(root,'uploads'),
  BOARD_PINTEREST_PROFILE:join(root,'pin'),BOARD_COACH_DIR:join(root,'reports'),
  BOARD_PORT:String(port),BOARD_CODEX:'/usr/bin/false'};
delete env.BOARD_MEMBER_ID;
const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),env,stdio:['ignore','pipe','inherit']});
let browser;
try{
  const [ready]=await once(child.stdout,'data',{signal:AbortSignal.timeout(6000)});
  assert.ok(ready.toString().includes(base));
  const {token}=await (await fetch(base+'/api/session')).json();
  const answer=(id,reply)=>({id,turnId:id,kind:'assistantText',title:'Codex · 回复',status:'completed',reply,assets:[]});
  const topics=['主题与目标','阅读顺序','版式与留白','字号与字重','画面层次','可读性复核'];
  const paragraph='缩小到实际展示尺寸后，检查标题与图像的距离。优先保留正文的可读性，再调整辅助图形的明暗和间距。';
  const report=topics.map((title,i)=>[
    '## '+title,
    '**检查重点**　先读主要结论，再对照画面复核。',
    '### 第 '+(i+1)+' 节示例',
    ...Array.from({length:8},(_,j)=>'场景 '+(j+1)+'。'+paragraph.repeat(3)),
    ...(i===1?['| 位置 | 要求 |\n| --- | --- |\n| 标题 | 清晰 |\n| 正文 | 易读 |']:[])
  ].join('\n\n')).join('\n\n');
  // A reply without links, tables or code must retain its formatting in the reader.
  const source=answer('source','## 配色方向\n\n1. **晴日** 以浅蓝为主。\n2. **暮色** 使用暖紫。');
  const nodes=[source,
    {id:'photo',turnId:'photo',kind:'inputImage',title:'参考图',status:'completed',assets:[{key:'assets/bot-ghost.png',url:'assets/bot-ghost.png'}]},
    {id:'user',turnId:'user',kind:'inputText',title:'你 · 文字',status:'completed',prompt:'保留原构图。\n调整色彩。',assets:[]},
    answer('code','[查看说明](https://example.org/)\n\n~~~text\n保持原构图\n~~~'),
    answer('short','保留原构图。'),answer('report',report),answer('quoted','**建议** 结合前一版配色和参考图。')];
  const lane={id:'reader',kind:'real',code:'A',title:'阅读测试',nodes,
    turnSources:{quoted:[{id:'photo',index:0},{id:'source',index:0}]}};
  const board={lanes:[lane],selected:[],prompt:'',camera:{x:0,y:0,z:1},
    positions:{source:{x:120,y:135},photo:{x:405,y:135},short:{x:690,y:135},
      report:{x:975,y:135},quoted:{x:690,y:430},user:{x:120,y:460},code:{x:975,y:480}}};
  const write=await fetch(base+'/api/project-write',{method:'POST',headers:{'x-board-token':token,'content-type':'application/json'},
    body:JSON.stringify({id:'default',name:'阅读测试',revision:0,board})});
  assert.equal(write.status,200);

  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:1320,height:840},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/coach-check',route=>route.fulfill({json:{enabled:true,empty:true}}));
  await page.goto(base+'/?project=default',{waitUntil:'domcontentloaded'});
  const modal=page.locator('#modal[open]');
  const scroll=modal.locator('.detail-scroll');
  const prose=scroll.locator('.detail-copy.reply-prose');
  const toggle=modal.locator('.reader-toc-toggle');
  const toc=modal.locator('.reader-toc');
  const mark=page.locator('#nodes [data-node="source"] .author-icon[data-author="Codex"]');
  assert.equal(await mark.getAttribute('viewBox'),'0 0 20 20');
  assert.equal(await mark.locator('path[fill="currentColor"]').count(),3);
  assert.equal(await mark.locator('path[fill-rule="evenodd"]').count(),1);
  async function open(id,more=false){
    const card=page.locator('#nodes .card[data-node="'+id+'"]');
    await card.locator(more?'[data-detail]':'.textpic').click();
    if(!more){
      assert.equal(await modal.count(),0);
      assert.equal(await page.locator('#nodes .card.selected').getAttribute('data-node'),id);
      await page.keyboard.press('Space');
    }
    await modal.locator('[data-detail-node="'+id+'"]').waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.id==='close'),false);
  }
  async function close(){
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
  }
  const hierarchy=()=>prose.locator('h2,h3,strong,li,table').evaluateAll(els=>els.map(el=>[el.tagName,el.textContent.trim()]));
  const bodyType=()=>scroll.locator(':scope > .detail-copy').evaluate(el=>{
    const {fontSize,lineHeight,color}=getComputedStyle(el);
    return [fontSize,lineHeight,color];
  });
  await open('short');
  const typography=await bodyType();
  assert.equal(typography[0],'15px');
  await close();
  for(const more of [false,true]){
    await open('user',more);
    assert.deepEqual(await bodyType(),typography);
    assert.equal(await scroll.locator('.detail-copy').innerText(),'保留原构图。\n调整色彩。');
    await close();
  }
  await open('code');
  const web=prose.locator('.reply-link');
  const linkStyle=()=>web.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor]);
  const normal=await linkStyle();
  await web.hover();
  const hover=await linkStyle();
  assert.notEqual(hover[0],normal[0]);
  assert.notEqual(hover[1],normal[1]);
  assert.equal(await prose.locator('.reply-code pre').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(20, 20, 20)');
  await close();
  const user=page.locator('#nodes .card[data-node="user"] .textpic');
  await user.click();
  await page.locator('#nodes .card[data-node="source"] .textpic').click({modifiers:['Shift']});
  assert.equal(await page.locator('#nodes .card.selected').count(),2);
  await page.keyboard.press('Space');
  assert.equal(await modal.count(),0);
  await page.mouse.click(86,705);
  for(const id of ['source','report']){
    await open(id);
    const outline=await hierarchy();
    if(id==='source'){
      assert.deepEqual(outline.filter(([tag])=>tag==='STRONG'),[['STRONG','晴日'],['STRONG','暮色']]);
      assert.equal(await prose.locator('ol > li').count(),2);
      assert.equal(await prose.locator('h2').innerText(),'配色方向');
    }else{
      assert.deepEqual(await prose.locator('h2').allTextContents(),topics);
      assert.equal(await prose.locator('h3').count(),6);
      assert.equal(await prose.locator('table tbody tr').count(),2);
    }
    await close();
    await open(id,true);
    assert.deepEqual(await hierarchy(),outline);
    await close();
    await page.locator('#nodes .card[data-node="'+id+'"]').focus();
    await page.keyboard.press('Space');
    await modal.locator('[data-detail-node="'+id+'"]').waitFor();
    assert.deepEqual(await hierarchy(),outline);
    await close();
  }

  await open('report');
  await toggle.click();
  await toc.waitFor();
  await page.keyboard.press('Escape');
  await toc.waitFor({state:'hidden'});
  assert.equal(await modal.isVisible(),true);
  await toggle.click();
  const destination=topics[4];
  await toc.locator('button').filter({hasText:destination}).click();
  await page.waitForFunction(title=>{
    const view=document.querySelector('#modal .detail-scroll');
    const heading=[...view.querySelectorAll('.reply-prose h2')].find(el=>el.textContent.trim()===title);
    const dy=heading.getBoundingClientRect().top-view.getBoundingClientRect().top;
    return view.scrollTop>view.clientHeight && dy>=-2 && dy<view.clientHeight/2;
  },destination);
  if(await toc.isVisible())await toggle.click();
  await toc.waitFor({state:'hidden'});
  // Also cover normal scrolling, independently of the last selected heading.
  const saved=await scroll.evaluate(el=>{
    el.scrollTop=Math.round((el.scrollHeight-el.clientHeight)*.38);
    return el.scrollTop;
  });
  assert.ok(saved>0);
  await page.waitForFunction(()=>{
    const progress=document.querySelector('#modal .reader-progress');
    if(!progress)return false;
    const value=progress.value??Number(progress.getAttribute('aria-valuenow'));
    const max=progress.max??Number(progress.getAttribute('aria-valuemax')||100);
    return Math.abs(value/max-.38)<.02;
  });
  await close();
  await open('short');
  assert.equal(await toggle.isVisible(),false);
  assert.equal(await modal.locator('.reader-progress').isVisible(),false);
  assert.equal(await toc.isVisible(),false);
  assert.equal(await scroll.evaluate(el=>el.scrollTop),0);
  await close();
  await open('report');
  await page.waitForFunction(y=>Math.abs(document.querySelector('#modal .detail-scroll').scrollTop-y)<3,saved);
  await page.setViewportSize({width:390,height:720});
  await toggle.click();
  await toc.waitFor();
  assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.offsetWidth<window.innerWidth));
  assert.ok(await scroll.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await toc.getByRole('button',{name:'回到开头'}).click();
  assert.equal(await scroll.evaluate(el=>el.scrollTop),0);
  await close();
  await page.setViewportSize({width:1320,height:840});

  for(const [selector,target] of [['.quote-text','source'],['.quote-thumbnail','photo']]){
    await open('quoted');
    assert.match(await modal.locator('.quote-text').innerText(),/配色方向|浅蓝/);
    assert.equal(await modal.locator('.quote-thumbnail img').count(),1);
    if(target==='photo'){
      const thumb=modal.locator('.quote-thumbnail img');
      await thumb.evaluate(img=>img.decode());
      await thumb.hover();
      await modal.locator('.quote-preview').waitFor();
    }
    await modal.locator(selector).click();
    assert.equal(await modal.locator('.quote-preview').count(),0);
    await modal.locator('[data-detail-node="'+target+'"]').waitFor();
    if(target==='source')assert.equal(await prose.locator('h2').innerText(),'配色方向');
    else await modal.locator('.detail-image-view img').first().evaluate(img=>img.decode());
    await close();
  }
  assert.deepEqual(errors,[]);
  console.log('PASS Markdown parity, long-form navigation, reading progress, scroll restoration and reference links');
}finally{
  await browser?.close();
  if(child.exitCode===null&&child.signalCode===null){
    const done=once(child,'exit');
    child.kill();
    await done;
  }
  await rm(root,{recursive:true,force:true});
}
