// Optional macOS integration check. Fresh browser profile, local server and synthetic board only.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {sample} from '../../src/coach/fixtures.mjs';
import {demo} from '../../src/coach/demo.mjs';
import {reviewScope} from '../../src/coach/preview.mjs';
import {coachService} from '../../src/coach/service.mjs';
import {compileReview} from '../../src/coach/review.mjs';

const root=await mkdtemp(join(tmpdir(),'coach-smoke-'));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port;
await new Promise(resolve=>reserve.close(resolve));
const base='http://127.0.0.1:'+port;
const env={...process.env,HOME:root,CODEX_HOME:join(root,'codex'),BOARD_PORT:String(port),BOARD_CODEX:'/usr/bin/false',
  BOARD_PROJECT_DIR:join(root,'projects'),BOARD_UPLOAD_DIR:join(root,'uploads'),BOARD_WORKSPACE:root,
  BOARD_PINTEREST_PROFILE:join(root,'pin'),BOARD_COACH_DIR:join(root,'reports')};
delete env.BOARD_MEMBER_ID;
const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../../',import.meta.url),env,stdio:['ignore','pipe','inherit']});
let browser;
try{
  const ready=await once(child.stdout,'data',{signal:AbortSignal.timeout(6000)});
  assert.ok(ready[0].toString().includes(base));
  const {token,storageScope}=await (await fetch(base+'/api/session')).json();
  async function api(action,body){
    return fetch(base+'/api/project-'+action,{method:'POST',headers:{'x-board-token':token,'content-type':'application/json'},body:JSON.stringify(body)});
  }
  const lane=sample().board.lanes[0];
  delete lane.threadId;
  Object.assign(lane,{code:'A',kind:'chatgpt'});
  // A single lane has layer 0, which masks a highlight pinned to a low z-index.
  const baseLane={id:'base-lane',code:'Z',kind:'upload',title:'底层',nodes:[],origin:{x:-1200,y:100}};
  const board={lanes:[lane,baseLane],laneStack:[baseLane.id,lane.id],selected:[],prompt:'',positions:{},camera:{x:80,y:120,z:1}};
  const start={id:'default',name:'隔离工程',revision:0,board};
  assert.equal((await api('write',start)).status,200);
  assert.equal((await api('write',start)).status,409);
  for(const file of ['coach/analyzer.mjs','src/coach/analyzer.mjs','src/backend/server.mjs',
    'src/coach/profile.mjs','scripts/large-expansion.py','tests/coach/smoke.mjs','画布资料/工程/default.json']){
    assert.equal((await fetch(base+'/'+file)).status,404,file);
  }
  for(const file of ['app.js','angle-editor.js','coach-panel.js','file-types.mjs']){
    const response=await fetch(base+'/'+file);
    assert.equal(response.status,200,file);
    assert.ok(response.url.startsWith(base+'/src/'),file);
  }
  browser=await chromium.launch({channel:'chrome',headless:true,ignoreDefaultArgs:['--hide-scrollbars']});
  const page=await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors=[],calls=[];
  let notebookReads=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base)return route.abort();
    if(url.pathname==='/api/coach-list'&&route.request().postDataJSON().includeNotebook)notebookReads++;
    calls.push(url.pathname);
    return route.continue();
  });
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{
    async writeText(text){this.text=text;},async readText(){return this.text;}
  }}));
  // Keep the manual report checks independent of the live analysis scenario below.
  const emptyCheck=route=>route.fulfill({json:{enabled:false}});
  await page.route('**/api/coach-check',emptyCheck);
  await page.goto(base+'/?project=default',{waitUntil:'domcontentloaded'});
  await page.locator('#projectTitle').filter({hasText:'隔离工程'}).waitFor();
  const read=async()=>(await (await api('read',{id:'default'})).json()).project;
  const before=await read();
  await demo(env.BOARD_COACH_DIR);
  assert.deepEqual((await read()).board.lanes,before.board.lanes);
  const panel=page.locator('#coachPanel'),pop=page.locator('#coachEvidence');
  const currentPane=panel.locator('.co-scroll:not([inert])');
  const tap=async(action,scope=panel)=>scope.locator('[data-do="'+action+'"]:not([inert] *)').first().click();
  const expand=async(index=0)=>{
    const card=currentPane.locator('.co-card').nth(index);
    const btn=card.locator('.co-summary');
    await btn.waitFor();
    assert.equal(await btn.getAttribute('aria-expanded'),'false');
    assert.ok(await card.locator('.co-say').isHidden());
    await btn.evaluate(async el=>{
      await document.fonts.ready;
      await Promise.all([...el.closest('.co-summary-row').querySelectorAll('img')].map(i=>i.decode()));
    });
    const heading=()=>card.evaluate(el=>{
      const cardBox=el.getBoundingClientRect();
      return [...el.querySelectorAll('.co-type,.co-origin,.co-summary strong,.co-chevron')].map(part=>{
        const {x,y,width,height}=part.getBoundingClientRect();
        const style=getComputedStyle(part);
        // Compare layout units, excluding floating-point noise during the panel slide.
        const box=[x-cardBox.x,y-cardBox.y,width,height].map(n=>Math.round(n*64));
        if(part.matches('strong')){
          const range=document.createRange();
          range.selectNodeContents(part);
          return [...box.slice(0,2),style.fontWeight,range.getClientRects().length];
        }
        return box;
      });
    });
    const folded=await heading();
    const titleSize=()=>btn.locator('strong').evaluate(el=>getComputedStyle(el).fontSize);
    assert.equal(await titleSize(),'18px');
    assert.ok(await btn.locator('.co-chevron img[src$="/down.svg"]').isVisible());
    await btn.click();
    await card.locator('.co-reveal:not([inert]) .co-say').waitFor();
    await card.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)));
    assert.equal(await btn.getAttribute('aria-expanded'),'true');
    assert.equal(await titleSize(),'21px');
    assert.ok(await btn.locator('.co-chevron img[src$="/up.svg"]').isVisible());
    assert.deepEqual(await heading(),folded,'Card title, label, source and arrow should stay in place');
  };
  const open=()=>page.locator('#coachToggle').click();
  const shot=async name=>{
    if(process.env.COACH_SHOTS)await page.screenshot({path:join(process.env.COACH_SHOTS,name+'.png')});
  };
  await page.setViewportSize({width:1125,height:934});
  await page.emulateMedia({reducedMotion:'no-preference'});
  const toggle=page.locator('#coachToggle');
  const glass=el=>{
    const css=getComputedStyle(el);
    return [css.backgroundColor,css.backdropFilter,css.boxShadow];
  };
  assert.deepEqual(await toggle.evaluate(glass),await page.locator('.project-switcher').evaluate(glass));
  const projects=page.locator('#projects'),menu=page.locator('#projectMenu');
  await projects.click();
  await menu.locator('.project-entry-row').first().waitFor();
  assert.deepEqual(await menu.locator('.menu-footer').evaluateAll(rows=>rows.map(row=>row.id)),['createProject']);
  assert.ok(await menu.locator('#createProject').isVisible());
  await projects.click();
  await menu.waitFor({state:'hidden'});
  await shot('coach-glass');
  await open();
  const frames=await page.evaluate(async()=>{
    const board=document.querySelector('#viewport'),panel=document.querySelector('#coachPanel');
    const samples=[];
    while(document.body.classList.contains('coach-sliding')){
      samples.push({right:board.getBoundingClientRect().right,left:panel.getBoundingClientRect().left});
      await new Promise(requestAnimationFrame);
    }
    return samples;
  });
  assert.ok(frames.some(f=>f.left>1125-408 && f.left<1125));
  assert.ok(frames.every(f=>f.right>=f.left),'Canvas should extend to the moving edge');
  assert.equal((await page.locator('#viewport').boundingBox()).width,1125-408);
  assert.equal((await panel.boundingBox()).width,408);
  assert.ok(await toggle.isHidden());
  const portrait=panel.locator('.co-head .co-portrait[data-type=banana] canvas');
  const wordmark=panel.getByRole('heading',{name:'蕉你做事',exact:true}).locator('img.co-wordmark');
  await wordmark.waitFor();
  assert.deepEqual(await wordmark.evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight];}),[68,16]);
  const avatarSize=canvas=>[canvas.width,canvas.height,canvas.offsetWidth,canvas.offsetHeight];
  assert.deepEqual(await portrait.evaluate(avatarSize),await toggle.locator('canvas').evaluate(avatarSize));
  const pose=await portrait.evaluate(el=>el.style.transform);
  await page.waitForFunction(previous=>{
    const canvas=document.querySelector('.co-portrait canvas');
    return canvas?.style.transform&&canvas.style.transform!==previous;
  },pose);
  assert.equal(await toggle.locator('canvas').evaluate(el=>el.style.transform),'');
  await tap('manage');
  await tap('settings');
  assert.equal(await portrait.count(),0);
  await panel.getByRole('combobox').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await panel.locator('#coachDays').inputValue(),'7');
  await panel.getByRole('combobox').press('ArrowUp');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await tap('preview');
  await panel.getByText(/2 轮可用对话/).waitFor();
  await tap('start');
  await currentPane.getByText(/本地筛选 ·/).waitFor();
  assert.equal(await panel.getByRole('tab').count(),2);
  assert.equal(await panel.locator('[aria-selected=true]').textContent(),'改进 Agent');
  await panel.getByRole('tab',{name:'改进 Agent'}).press('ArrowRight');
  await panel.getByText('没找到相关线索。').waitFor();
  await page.keyboard.press('ArrowLeft');
  await expand();
  await tap('close');
  const d=reviewScope(before,[lane.id]);
  const report=compileReview(d,{fingerprint:d.fingerprint,tasks:[['K01','测试','S01',[[1,2]]]],
    issues:[{code:'scope',title:'只要求分析，回复称已改动代码',attribution:'agent',category:'workflow',confidence:'medium',
      observation:'需求仅为分析。',uncertainty:'没有独立核对。',action:'先确认本次修改范围。',check:'检查改动是否符合要求。',
      events:[['K01','拖拽卡顿 · 仅分析原因',[
        ['request','S01-1-1','先别动代码'],['reply','S01-1-2','已经修改'],['feedback','S01-2-1','请恢复']
      ]]]}],bestPractices:[],unresolved:[]});
  await coachService(env.BOARD_PROJECT_DIR,env.BOARD_COACH_DIR).install(report);
  await page.reload({waitUntil:'domcontentloaded'});
  for(const [width,height] of [[1440,900],[790,841],[390,780],[320,568]]){
    await page.setViewportSize({width,height});
    await page.emulateMedia({reducedMotion:width<=790?'reduce':'no-preference'});
    await open();
    const titleButton=currentPane.locator('.co-summary').first();
    await titleButton.hover();
    assert.equal(await portrait.count(),1);
    assert.equal(await portrait.evaluate(el=>!!el.style.transform),width>790);
    assert.equal(await titleButton.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    const unread=titleButton.locator('.co-unread');
    assert.equal(await unread.count(),width===1440?1:0,'Reopening the panel keeps previously expanded cards read');
    if(width===1440){
      assert.equal(await unread.textContent(),'未读');
      assert.deepEqual(await unread.evaluate(el=>{
        const r=el.getBoundingClientRect(),card=el.closest('article').getBoundingClientRect();
        const pane=el.closest('.co-scroll').getBoundingClientRect();
        return [r.width,r.height,Math.round(card.right-r.right),Math.round(card.top-r.top),r.top>=pane.top];
      }),[33,20,10,3,true]);
    }
    const blocks=currentPane.locator('.co-card').first().locator('.co-detail > *');
    const start=await blocks.first().evaluate(el=>getComputedStyle(el).transform);
    assert.equal(start,width<=790?'none':'matrix(1, 0, 0, 1, 0, 18)');
    await expand();
    assert.equal(await unread.count(),0);
    const parts=await blocks.evaluateAll(els=>
      els.map(el=>{
        const s=getComputedStyle(el);
        return {delay:parseFloat(s.transitionDelay)*1000,spring:s.transitionTimingFunction.startsWith('linear('),
          visible:s.opacity==='1'&&s.transform==='none'};
      }));
    assert.ok(parts.length>=3&&parts.every(p=>p.visible));
    assert.ok(parts.every((p,i)=>width<=790?p.delay===0:p.spring&&p.delay===80+50*i));
    assert.ok(await toggle.isHidden());
    await page.waitForTimeout(350);
    assert.equal(await panel.locator('.co-lead,[role=switch]').count(),0);
    assert.equal(await panel.locator('.co-footer button').count(),2);
    const suggestion=currentPane.locator('article.co-card.asset-card').first();
    assert.ok(await suggestion.locator('.co-origin').isVisible());
    assert.equal(await suggestion.locator('.co-speech').count(),3);
    assert.ok(await suggestion.locator('.co-say-head .cn-label img').first().isVisible());
    const typeSizes=await suggestion.evaluate(el=>['.co-summary','.co-why','blockquote'].map(
      selector=>parseFloat(getComputedStyle(el.querySelector(selector)).fontSize)));
    assert.deepEqual(typeSizes,[21,12.499,13.392]);
    assert.equal(await suggestion.locator('.co-why').evaluate(el=>getComputedStyle(el).color),'rgb(190, 198, 207)');
    assert.equal(await suggestion.locator('.co-speech').first().evaluate(el=>getComputedStyle(el).color),'rgb(167, 177, 188)');
    assert.ok(await suggestion.locator('.co-summary, .co-say blockquote').evaluateAll(els=>
      els.every(el=>el.scrollWidth<=el.clientWidth)));
    assert.equal(await suggestion.locator('.co-say blockquote').evaluate(el=>getComputedStyle(el).color),'rgb(187, 218, 255)');
    assert.ok(await currentPane.evaluate(el=>el.scrollWidth<=el.clientWidth));
    const transform=()=>page.locator('#world').evaluate(el=>el.style.transform);
    const original=await transform();
    await shot('panel-'+width);
    assert.equal(await currentPane.locator('.co-case').isVisible(),false);
    assert.ok(await currentPane.locator('.co-say [data-do=prompt]').isVisible());
    // Cross the overflow threshold when the related conversations are opened.
    const scroller=currentPane;
    if(width===1440){
      await scroller.evaluate(el=>el.style.maxHeight=(el.querySelector('.co-list').offsetHeight+48)+'px');
      assert.ok(await scroller.evaluate(el=>el.scrollHeight===el.clientHeight));
    }
    const rowGeometry=()=>suggestion.evaluate(card=>{
      const title=card.querySelector('.co-summary');
      return [card.offsetWidth,title.offsetWidth,title.offsetHeight];
    });
    const folded=await rowGeometry();
    await currentPane.locator('.co-detail summary').click();
    assert.ok(await currentPane.locator('.co-case').isVisible());
    assert.deepEqual(await rowGeometry(),folded);
    if(width===1440){
      assert.ok(await scroller.evaluate(el=>el.scrollHeight>el.clientHeight));
      await scroller.evaluate(el=>el.style.removeProperty('max-height'));
    }
    assert.ok(await currentPane.locator('.co-reason').isHidden());
    const choices=await currentPane.locator('.co-verdict button').evaluateAll(buttons=>buttons.map(b=>{
      const {y,width}=b.getBoundingClientRect();
      return {y,width,clipped:b.scrollWidth>b.clientWidth};
    }));
    assert.equal(choices.length,4);
    assert.ok(choices.every(c=>c.y===choices[0].y&&Math.abs(c.width-choices[0].width)<1&&!c.clipped));
    await tap('visit');
    await pop.waitFor();
    await page.waitForTimeout(300);
    await shot('evidence-'+width);
    const say=pop.locator('.co-say');
    assert.equal(await say.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(21, 21, 21)');
    assert.equal(await say.locator('p').evaluate(el=>getComputedStyle(el).color),'rgb(161, 199, 255)');
    assert.equal(await say.locator('.co-check').evaluate(el=>getComputedStyle(el).borderTopWidth),'0px');
    const goBack=pop.locator('.co-head').getByRole('button',{name:'返回 蕉你做事'});
    assert.ok(await goBack.isVisible());
    assert.equal(await pop.locator('.co-actions button').count(),3);
    const up=pop.getByRole('button',{name:'判断准确'}),down=pop.getByRole('button',{name:'判断有误'});
    assert.equal(await up.innerText(),'👍');
    assert.equal(await down.innerText(),'👎');
    if(width===1440){
      await up.click();
      await pop.locator('[data-key=accurate][aria-pressed=true]').waitFor();
      assert.ok(await up.evaluate(el=>el===document.activeElement));
      await down.click();
      await pop.locator('[data-key=wrong][aria-pressed=true]').waitFor();
      assert.equal(await up.getAttribute('aria-pressed'),'false');
      await down.click();
      await pop.locator('[data-key=wrong][aria-pressed=false]').waitFor();
    }
    const target=page.locator('.coach-highlight');
    assert.equal(await target.getAttribute('data-node'),lane.nodes[3].id);
    assert.ok(await target.evaluate(el=>{
      const r=el.querySelector('.pic').getBoundingClientRect();
      const top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return Number(getComputedStyle(el).getPropertyValue('--group-layer'))>3 && el.contains(top);
    }),'The highlighted text must be visible over its group background');
    const a=await target.boundingBox(),b=await pop.boundingBox();
    assert.ok(a.y>=0&&a.y+a.height<=b.y&&b.y+b.height<=height&&b.x>=0&&b.x+b.width<=width,JSON.stringify({width,a,b}));
    await tap('prev',pop);
    await pop.getByText('已经修改').waitFor();
    assert.equal(await target.getAttribute('data-node'),lane.nodes[2].id);
    if(width===1440)await goBack.click();
    else await page.keyboard.press('Escape');
    assert.equal(await transform(),original);
    await tap('close');
    const returnSizes=await page.evaluate(async()=>{
      const el=document.getElementById('coachToggle');
      const panel=document.getElementById('coachPanel');
      const slide=panel.getAnimations().find(a=>a.effect.getKeyframes()[0].transform);
      if(slide){
        const frames=slide.effect.getKeyframes();
        const end=frames.at(-1).transform;
        if(frames.slice(1,-1).some(f=>f.transform===end))throw new Error('Invisible frames delay coach return');
      }
      while(document.body.classList.contains('coach-sliding')){
        await new Promise(requestAnimationFrame);
      }
      const widths=[el.getBoundingClientRect().width];
      while(el.parentElement.getAnimations().some(a=>a.transitionProperty==='scale')){
        await new Promise(requestAnimationFrame);
        widths.push(el.getBoundingClientRect().width);
      }
      return widths;
    });
    assert.ok(await toggle.isVisible());
    assert.equal(returnSizes.at(-1),40);
    if(width===1440)assert.ok(Math.max(...returnSizes)>42,'The coach springs past its resting size');
    else assert.deepEqual(returnSizes,[40],'Reduced motion restores the coach immediately');
  }
  await page.setViewportSize({width:1440,height:900});
  // Exercise a list beyond the old three-item cutoff without changing the saved report.
  const longList=async route=>{
    const response=await route.fetch(),data=await response.json();
    const first=data.report.issues[0];
    for(let n=2;n<=5;n++)data.report.issues.push({...first,code:'extra'+n,title:'示例建议 '+n});
    await route.fulfill({response,json:data});
  };
  await page.route('**/api/coach-read',longList);
  await open();
  await currentPane.locator('article.co-card').nth(4).waitFor();
  assert.equal(await currentPane.locator('.co-summary[aria-expanded=false]').count(),5);
  assert.equal(await currentPane.locator('.co-card .co-say:visible').count(),0);
  assert.equal(await panel.locator('[data-do=more]').count(),0);
  assert.equal(await currentPane.locator('.co-origin:visible').count(),5);
  assert.equal(await currentPane.locator('.co-speech:visible').count(),0);
  assert.equal(await currentPane.locator('.co-unread').count(),4);
  await expand();
  await currentPane.locator('.co-summary').first().press('Enter');
  await currentPane.locator('.co-card').first().locator('.co-say').waitFor({state:'hidden'});
  await expand();
  await expand(4);
  const openCards=()=>currentPane.locator('.co-card').evaluateAll(cards=>cards.flatMap((card,i)=>{
    const open=card.querySelector('.co-summary').getAttribute('aria-expanded')==='true';
    if(open===card.querySelector('.co-reveal').inert)throw new Error('Card disclosure state mismatch');
    return open?[i]:[];
  }));
  assert.deepEqual(await openCards(),[4]);
  assert.equal(await currentPane.locator('.co-unread').count(),3);
  await currentPane.locator('.co-detail summary').last().click();
  await expand();
  assert.deepEqual(await openCards(),[0]);
  await currentPane.locator('.co-detail summary').first().click();
  await currentPane.locator('.co-card').first().locator('[data-do=save]').click();
  await currentPane.locator('.co-card').first().locator('[data-do=save][aria-pressed=true]').waitFor();
  assert.equal(await currentPane.locator('.co-detail details[open]').count(),2);
  assert.deepEqual(await openCards(),[0]);
  await currentPane.locator('.co-card').first().locator('[data-do=save]').click();
  await currentPane.locator('.co-card').first().locator('[data-do=save][aria-pressed=false]').waitFor();
  const toggleMiddle=()=>currentPane.evaluate(pane=>{
    const cards=[...pane.querySelectorAll('.co-card')];
    cards[2].querySelector('.co-summary').click();
    return cards.flatMap((card,i)=>card.getAnimations().some(a=>a.effect.getKeyframes().some(f=>f.translate))?[i]:[]);
  });
  assert.deepEqual(await toggleMiddle(),[],'Reduced motion skips rebounds');
  assert.deepEqual(await openCards(),[2]);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await panel.locator('#coachTab0').click();
  await panel.locator('.co-swipe:not([data-sliding])').waitFor();
  const delays=await panel.locator('#coachTab1').evaluate(btn=>{
    btn.click();
    return [...document.querySelectorAll('#coachPane1 .co-card')].flatMap(card=>
      card.getAnimations().filter(a=>a.effect.getKeyframes().some(f=>f.transform)).map(a=>a.effect.getTiming().delay));
  });
  assert.ok(delays.length>=2&&delays.every((d,i)=>!i||d>delays[i-1]),'Visible cards enter in order '+JSON.stringify(delays));
  await panel.locator('.co-swipe:not([data-sliding])').waitFor();
  assert.deepEqual(await openCards(),[2]);
  assert.deepEqual(await toggleMiddle(),[]);
  assert.deepEqual(await openCards(),[]);
  assert.deepEqual(await toggleMiddle(),[1,3],'Only immediate neighbours rebound');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.deepEqual(await openCards(),[2]);
  await tap('close');
  await page.locator('body:not(.coach-open,.coach-sliding)').waitFor();
  await page.unroute('**/api/coach-read',longList);
  await open();
  await panel.getByRole('tab',{name:'改进 Agent'}).click();
  await expand();
  await tap('copy');
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'先确认本次修改范围。');
  await tap('save');
  await panel.locator('[data-do=save][aria-pressed=true]').waitFor();
  await panel.locator('.co-private').waitFor();
  await currentPane.locator('.co-detail summary').click();
  await tap('prompt');
  await page.locator('#promptLibraryDialog[open]').waitFor();
  assert.match(await page.locator('#promptContent').inputValue(),/先确认/);
  assert.match(await page.locator('#promptManagerMessage').innerText(),/本机所有项目/);
  page.once('dialog',d=>d.accept());
  await page.locator('#promptManagerClose').click();
  assert.equal(calls.includes('/api/prompt-library-write'),false);
  await tap('prompt');
  await page.locator('#promptContent').fill('这条提示词仅保存到隔离工程。');
  await page.locator('#promptSave').click();
  await page.locator('#promptManagerMessage').filter({hasText:'已保存'}).waitFor();
  assert.equal(calls.filter(p=>p==='/api/prompt-library-write').length,1);
  await page.locator('#promptManagerClose').click();
  await tap('history');
  await panel.locator('.co-history').first().waitFor();
  assert.equal(await panel.locator('.co-history').count(),2);
  await tap('home');
  await tap('close');
  await page.reload({waitUntil:'domcontentloaded'});
  await open();
  await expand();
  await panel.locator('[data-do=save][aria-pressed=true]').waitFor();
  await currentPane.locator('.co-detail summary').click();
  const wrong=panel.locator('[data-key=wrong]');
  await tap('reason');
  await currentPane.locator('.co-reason').filter({hasText:'没有独立核对'}).waitFor();
  await wrong.click();
  await panel.locator('[data-key=wrong][aria-pressed=true]').waitFor();
  assert.ok(await currentPane.locator('.co-reason').isVisible());
  await tap('reason');
  assert.ok(await currentPane.locator('.co-reason').isHidden());
  await wrong.click();
  await panel.locator('[data-key=wrong][aria-pressed=false]').waitFor();
  await tap('history');
  page.once('dialog',d=>d.dismiss());
  await tap('clear');
  assert.equal(await panel.locator('.co-history').count(),2);
  page.once('dialog',d=>d.accept());
  await tap('clear');
  await panel.getByText('主动分析未开启').waitFor();
  await tap('close');
  await page.locator('#projectTitle').click();
  await page.locator('#projectNameEdit').fill('隔离工程已编辑');
  await page.locator('#projectNameEdit').press('Enter');
  await page.locator('#projectTitle').filter({hasText:'隔离工程已编辑'}).waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#projectTitle').filter({hasText:'隔离工程已编辑'}).waitFor();
  const saved=await read();
  assert.equal(saved.meta.name,'隔离工程已编辑');
  assert.deepEqual(saved.board.lanes[0].nodes,lane.nodes);
  assert.deepEqual(errors,[]);
  assert.ok(!calls.some(p=>/^\/api\/(generate|text|steer|history|guide-draft)$/.test(p)));
  console.log('Chrome OK',port,'4 widths, evidence and camera, feedback, draft discard/save, history clear, rename, reload, original nodes, conflict 409, static 404');
  // Stream a finished Codex turn through the real renderer and project write path.
  // All history and activity calls for this lane are intercepted inside this test.
  await open();
  await tap('manage');
  await panel.getByText('同意并开启',{exact:true}).waitFor();
  assert.match(await panel.innerText(),/消耗现有额度/);
  await tap('home');
  assert.ok(!calls.includes('/api/coach-enable'));
  await tap('manage');
  await tap('enable');
  await panel.locator('[data-do=manage]').waitFor();
  await tap('close');
  const now=Date.now(),turnId='new-turn',threadId='00000000-0000-4000-8000-000000000001';
  const prompt='配乐的重拍落在镜头切换前半秒。以后每次都要按这个流程检查。';
  const title='想让画面跟着音乐节奏切换，告诉 Agent 要把切镜的那一帧对准鼓点';
  let analyzed=0;
  const isolated=coachService(env.BOARD_PROJECT_DIR,env.BOARD_COACH_DIR,{infer:async({text})=>{
    if(!text.includes(prompt))return {answer:{findings:[]}};
    analyzed++;
    return {answer:{findings:[{audience:'me',title,takeaway:'告诉剪辑师要在哪一帧切换镜头。',why:'你提到切镜和重拍差了半秒。',prompt:'请在重拍帧切换镜头。',previous:'',
      kind:'opportunity',newStep:'请在重拍帧切换镜头',diagnosis:{basis:'method',original:prompt,outcome:'',impact:'用具体帧来定位置，方便逐帧核对偏差。'},
      cases:[{summary:'音画同步',ids:['S1-1-1','S1-1-2']}]},
      {audience:'agent',action:'skill',dimension:'capability',kind:'opportunity',title:'批量核对切镜点',why:'多个镜头可以一起检查。',
        when:'需要批量核对音画同步时',verify:'逐个对比切换帧与重拍时间。',prompt:'提取重拍时间，列出偏离重拍的切镜点。',previous:'',
        newStep:'列出偏离重拍的切镜点',diagnosis:{basis:'agentMethod',original:'以后每次都要按这个流程检查',outcome:'',impact:'每个切镜点都能对照同一条时间线。',reason:'每次剪片都要重复同一组步骤。'},
        cases:[{summary:'音画同步',ids:['S1-1-1','S1-1-2'],proof:{user:'配乐的重拍',reply:'已处理',result:''}}]}]}};
  }});
  await page.unroute('**/api/coach-check',emptyCheck);
  await page.route('**/api/coach-check',async route=>{
    const result=await isolated.handle('check',route.request().postDataJSON());
    await route.fulfill({json:result});
  });
  const active={id:'test',kind:'real',title:'角色改图',code:'B',threadId,nodes:[],grid:true,origin:{x:80,y:120},
    generation:{turnId,status:'inProgress'},latestTurnStatus:'inProgress'};
  await page.route('**/api/turn-activity',r=>r.fulfill({json:{turns:{}}}));
  await page.route('**/api/image-events',r=>r.abort());
  await page.route('**/api/history',r=>r.fulfill({json:{
    title:active.title,turnStates:[{id:turnId,status:'completed',startedAt:now/1000,completedAt:Date.now()/1000+1}],
    nodes:[
      {turnId,status:'completed',eventId:'request',kind:'inputText',prompt,assets:[],createdAt:now},
      {turnId,status:'completed',eventId:'reply',kind:'assistantText',reply:'已处理。',assets:[],createdAt:now+1}
    ]}}));
  assert.equal(calls.filter(p=>p==='/api/coach-enable').length,1);
  const revision=saved.meta.revision;
  assert.equal((await api('write',{id:'default',revision,board:{...board,lanes:[active]}})).status,200);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.reload({waitUntil:'domcontentloaded'});
  const banana=page.locator('#coachToggle [data-type=banana] canvas');
  await banana.waitFor();
  assert.match(await page.locator('#coachToggle').getAttribute('aria-label'),/^蕉你做事/);
  await page.locator('#coachDock.unread').waitFor();
  assert.equal(calls.filter(p=>p==='/api/coach-enable').length,1);
  await shot('banana-wait');
  await page.locator('#coachDock.announcing [data-state=working]').waitFor({timeout:8000});
  const bulb=page.locator('#coachToggle .co-bulb');
  assert.ok(await bulb.isHidden());
  await page.waitForTimeout(400);
  const checkHeader=async()=>{
    const rect=selector=>page.locator(selector).boundingBox();
    const [button,add,project,hint]=await Promise.all(['#coachToggle','#add','.project','.co-headline'].map(rect));
    assert.ok(button.x>=project.x+project.width && button.x+button.width<add.x);
    assert.ok(add.x+add.width<=page.viewportSize().width);
    assert.ok(Math.abs(button.y+button.height/2-add.y-add.height/2)<1);
    if(hint){
      assert.ok(hint.x>=0 && hint.x+hint.width<=page.viewportSize().width);
      assert.ok(hint.y>=add.y+add.height || hint.x>=project.x+project.width);
      const message=page.locator('.co-headline strong');
      assert.equal(await message.innerText(),title);
      assert.ok(await message.evaluate(e=>e.scrollWidth<=e.clientWidth&&e.scrollHeight<=e.clientHeight+1&&
        e.clientHeight<=3*parseFloat(getComputedStyle(e).lineHeight)));
    }
  };
  await checkHeader();
  const hintRect=await page.locator('#coachDock').boundingBox();
  const later=page.getByRole('button',{name:'稍后再看',exact:true});
  await later.hover();
  await later.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)));
  assert.deepEqual(await later.evaluate(el=>{
    const disc=getComputedStyle(el,'::before'),icon=getComputedStyle(el,'::after');
    return [el.offsetWidth,el.offsetHeight,getComputedStyle(el).backgroundColor,
      disc.width,disc.height,disc.borderRadius,disc.backgroundColor,icon.maskImage.includes('composer-close.svg')];
  }),[32,36,'rgba(0, 0, 0, 0)','26px','26px','50%','rgb(56, 56, 56)',true]);
  assert.deepEqual(await page.locator('#coachDock').boundingBox(),hintRect);
  await page.locator('#botStatus .bot-pill').first().hover();
  await page.locator('#botStatus.is-expanded').waitFor();
  assert.deepEqual(await page.locator('#coachDock').boundingBox(),hintRect);
  await shot('banana-hint');
  const dockShot=async name=>{
    if(process.env.COACH_SHOTS)await page.screenshot({path:join(process.env.COACH_SHOTS,name+'.png'),clip:{x:920,y:0,width:520,height:370}});
  };
  await dockShot('hint-clip');
  if(process.env.COACH_SHOTS)await page.screenshot({path:join(process.env.COACH_SHOTS,'banana.png'),clip:{x:966,y:0,width:474,height:110}});
  await page.setViewportSize({width:320,height:568});
  await checkHeader();
  await page.waitForTimeout(320);
  await shot('banana-narrow');
  await page.setViewportSize({width:1440,height:900});
  const key='codex-canvas.coach.push.'+storageScope+'.default';
  const prefs=async()=>JSON.parse(await page.evaluate(k=>localStorage.getItem(k),key));
  assert.ok(!JSON.stringify(await prefs()).includes(prompt));
  await page.mouse.move(600,300);
  await page.waitForFunction(()=>document.querySelector('#coachDock.unread:not(.announcing)'),null,{timeout:10000});
  assert.ok(await bulb.isVisible());
  const lights=await bulb.evaluate(async el=>{
    const anims=el.getAnimations({subtree:true});
    await Promise.all(anims.map(a=>a.finished));
    return anims.map(a=>a.animationName);
  });
  assert.ok(lights.includes('coach-light-on')&&lights.includes('coach-rays'));
  assert.match(await bulb.evaluate(el=>getComputedStyle(el).filter),/drop-shadow/);
  assert.equal(await bulb.locator('radialGradient stop').nth(2).getAttribute('stop-color'),'#ffda25');
  await checkHeader();
  await dockShot('unread-bulb');
  const resting=await page.locator('#coachToggle').boundingBox();
  await page.locator('#assetToggle').click();
  await page.locator('body.assets-open:not(.asset-sliding)').waitFor();
  assert.deepEqual(await page.locator('#coachToggle').boundingBox(),resting);
  await page.locator('#assetBack').click();
  await page.locator('body:not(.assets-open,.asset-sliding)').waitFor();
  // Evidence disappears between the notification and opening the panel.
  const invalidate=async route=>{
    const response=await route.fetch(),data=await response.json();
    data.status={stale:true,invalid:Object.keys(data.report.citations)};
    await route.fulfill({response,json:data});
  };
  await page.route('**/api/coach-read',invalidate);
  await open();
  await panel.getByText('暂时没有新建议').waitFor();
  await tap('close');
  await page.locator('body:not(.coach-open,.coach-sliding)').waitFor();
  assert.equal(await page.locator('#coachDock.unread').count(),0);
  assert.ok(await bulb.isHidden());
  await page.unroute('**/api/coach-read',invalidate);
  await page.locator('#coachToggle').click();
  const allHeading=panel.getByRole('heading',{name:'蕉你做事',exact:true});
  await allHeading.waitFor();
  assert.equal(await panel.locator('.cn-home').count(),0);
  const typeLabel=currentPane.locator('.co-context .co-type');
  await typeLabel.filter({hasText:'可以试试'}).waitFor();
  assert.equal(await currentPane.locator('.co-detail .co-type').count(),0);
  const heading=currentPane.locator('.co-card').first().getByText(title,{exact:true});
  await heading.waitFor();
  assert.equal(await currentPane.locator('.co-unread').count(),1);
  assert.ok(await heading.evaluate(el=>el.clientHeight>parseFloat(getComputedStyle(el).lineHeight)&&
    el.scrollHeight<=el.clientHeight+1&&el.scrollWidth<=el.clientWidth+1));
  assert.ok(await bulb.isHidden());
  assert.equal(await panel.getByRole('button',{name:'教练笔记',exact:true}).count(),1);
  await tap('close');
  await bulb.waitFor();
  await page.locator('#coachToggle').click();
  await heading.waitFor();
  await expand();
  assert.equal(await page.locator('#coachDock.unread').count(),1,'The other tab still has an unread suggestion');
  // The indicator, both panes and the pointer must travel together.
  const swipeArea=panel.locator('.co-swipe');
  const waitForTab=async index=>{
    await panel.locator('.co-swipe:not([data-sliding])').waitFor();
    assert.equal(await panel.getByRole('tabpanel').count(),1);
    const selectedTab=panel.getByRole('tab',{selected:true});
    assert.equal(await selectedTab.getAttribute('data-index'),String(index));
    assert.equal(await selectedTab.getAttribute('aria-controls'),await currentPane.getAttribute('id'));
  };
  const rect=await swipeArea.boundingBox();
  const tabClip=()=>panel.locator('.co-tab-fill').evaluate(el=>getComputedStyle(el).clipPath);
  const initialClip=await tabClip();
  const dragY=rect.y+72;
  await page.mouse.move(rect.x+.8*rect.width,dragY);
  await page.mouse.down();
  await page.mouse.move(rect.x+.3*rect.width,dragY,{steps:8});
  const progress=await swipeArea.evaluate(el=>[...el.children].map(p=>Number(getComputedStyle(p).opacity)));
  assert.ok(progress.every(v=>Math.abs(v-.675)<.01));
  assert.notEqual(await tabClip(),initialClip);
  await page.mouse.move(rect.x+.12*rect.width,dragY);
  await page.mouse.up();
  await waitForTab(1);
  assert.equal(await currentPane.locator('.co-unread').count(),1);
  assert.equal(await typeLabel.innerText(),'自查方法');
  await panel.getByRole('tab',{selected:true}).press('Home');
  await waitForTab(0);
  assert.equal(await tabClip(),initialClip);
  assert.equal(await currentPane.locator('.co-summary').getAttribute('aria-expanded'),'true');
  assert.equal(await currentPane.locator('.co-unread').count(),0);
  assert.equal(await panel.locator('.co-takeaway').count(),0);
  assert.equal(await currentPane.locator('.co-speech:visible').count(),2);
  await currentPane.locator('.co-speech').last().click();
  await pop.waitFor();
  assert.ok(await pop.locator('.co-pop-body small').innerText().then(t=>t.includes('Agent 回复')));
  await page.keyboard.press('Escape');
  await currentPane.locator('.co-origin').click();
  await pop.waitFor();
  assert.equal(await page.locator('.coach-highlight').getAttribute('data-node'),'test_new-turn#request');
  await page.keyboard.press('Escape');
  const tipCard=currentPane.locator('.co-say');
  assert.equal(await currentPane.locator('.co-why .cn-impact').innerText(),'用具体帧来定位置，方便逐帧核对偏差。');
  await panel.getByText('可以试试',{exact:true}).waitFor();
  assert.equal(await tipCard.locator('blockquote').textContent(),'请在重拍帧切换镜头。');
  assert.equal(await tipCard.evaluate(el=>getComputedStyle(el).borderRadius),'14.284px');
  await page.locator('body.coach-open:not(.coach-sliding)').waitFor();
  await shot('banana-detail');
  for(const width of [320,650,1000,1440]){
    await page.setViewportSize({width,height:width===320?568:900});
    await page.waitForTimeout(300);
    assert.ok(await panel.locator('.co-head').evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
      el.getBoundingClientRect().right<=innerWidth+1 && el.getBoundingClientRect().left>=-1));
    assert.ok(await tipCard.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.ok(await currentPane.locator('.co-context').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
      el.clientHeight<=21 && el.querySelector('.co-origin span').clientWidth>0));
  }
  await tap('copy');
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'请在重拍帧切换镜头。');
  await currentPane.locator('.co-detail summary').click();
  await tap('visit');
  await pop.getByText(prompt).waitFor();
  assert.equal(await page.locator('.coach-highlight').getAttribute('data-node'),'test_new-turn#request');
  const voteDown=pop.getByRole('button',{name:'没帮助',exact:true});
  await voteDown.click();
  await pop.locator('[data-key=unhelpful][aria-pressed=true]').waitFor();
  await page.waitForTimeout(400);
  if(process.env.COACH_SHOTS)await pop.screenshot({path:join(process.env.COACH_SHOTS,'新版反馈.png')});
  await pop.getByText('判断错了').click();
  await pop.locator('[data-key=misread][aria-pressed=true]').waitFor();
  await pop.getByText('太笼统').click();
  await pop.locator('[data-key=vague][aria-pressed=true]').waitFor();
  await page.setViewportSize({width:320,height:568});
  await page.waitForTimeout(300);
  assert.ok(await pop.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight+1));
  await page.setViewportSize({width:1440,height:900});
  await page.waitForTimeout(300);
  await voteDown.click();
  await pop.locator('.co-reasons').waitFor({state:'detached'});
  await pop.getByRole('button',{name:'有帮助',exact:true}).click();
  await pop.locator('[data-key=helpful][aria-pressed=true]').waitFor();
  await tap('copy',pop);
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await pop.locator('.co-say p').textContent());
  await page.keyboard.press('Escape');
  await panel.getByText(title).waitFor();
  assert.equal(await currentPane.locator('.co-say [data-do=save]').count(),0);
  assert.equal(await currentPane.locator('.co-say [data-do=copy]').innerText(),'复制提示词');
  assert.equal(await currentPane.locator('.co-say [data-do=prompt]').count(),1);
  await currentPane.locator('.co-verdict [data-key=helpful][aria-pressed=true]').waitFor();
  await tap('manage');
  await panel.locator('[data-do=pause]').waitFor();
  await page.waitForTimeout(500);
  if(process.env.COACH_SHOTS)await panel.screenshot({path:join(process.env.COACH_SHOTS,'新版设置.png')});
  assert.doesNotMatch(await panel.innerText(),/左下角|本次范围最多|匿名编号/);
  assert.match(await panel.innerText(),/右上角/);
  await panel.getByText('查看分析详情').click();
  assert.match(await panel.innerText(),/32 轮/);
  await tap('run');
  await panel.locator('[role=status]').filter({hasText:'等待新对话'}).waitFor();
  assert.equal(analyzed,1);
  await page.setViewportSize({width:320,height:568});
  assert.ok(await currentPane.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.setViewportSize({width:1440,height:900});
  await tap('home');
  await currentPane.locator('.co-detail summary').click();
  await tap('progress');
  await panel.getByText('你标记了「试过有效」').waitFor();
  await shot('growth');
  await panel.getByRole('tab',{name:'改进 Agent'}).click();
  await expand();
  assert.equal(await page.locator('#coachDock.unread').count(),0,'Last unread alert was opened');
  assert.equal(await typeLabel.innerText(),'自查方法');
  assert.ok(await currentPane.locator('.cn-pass').isHidden());
  await panel.getByRole('button',{name:'复制规则',exact:true}).click();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await currentPane.locator('.co-say blockquote').textContent());
  await currentPane.locator('.co-detail summary').click();
  await panel.getByText('每次剪片都要重复同一组步骤。').waitFor();
  await currentPane.locator('.cn-pass').filter({hasText:'逐个对比切换帧与重拍时间'}).waitFor();
  await tap('editDraft');
  const editor=panel.locator('.co-editor');
  assert.match(await editor.inputValue(),/^---\nname: canvas-/);
  await editor.fill((await editor.inputValue())+'\n在时间线上标出差异。');
  await tap('saveDraft');
  await panel.getByText('查看草稿').waitFor();
  await tap('editDraft');
  assert.match(await editor.inputValue(),/在时间线上标出差异/);
  await shot('skill');
  const download=page.waitForEvent('download');
  await tap('download');
  assert.equal((await download).suggestedFilename(),'SKILL.md');
  await page.setViewportSize({width:320,height:568});
  assert.ok(await editor.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  await page.setViewportSize({width:1440,height:900});
  await tap('home');
  assert.equal(await panel.locator('[role=switch]').count(),0);
  await tap('close');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#coachToggle [data-type=banana]').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#coachDock.unread').count(),0);
  await open();
  assert.equal(await panel.locator('[role=switch]').count(),0);
  await panel.getByText(title).waitFor();
  assert.equal(analyzed,1);
  assert.equal(await panel.locator('.co-unread').count(),0,'Both tabs retain read state after reload');
  const notebook=page.locator('#coachNotes');
  await allHeading.waitFor();
  assert.equal(notebookReads,0);
  await tap('openBook');
  const bookTap=action=>notebook.locator('[data-act="'+action+'"]').first().click();
  await notebook.getByRole('heading',{name:'教练笔记',exact:true}).waitFor();
  assert.equal(notebookReads,1);
  assert.ok(await notebook.getByAltText('蕉你做事').evaluate(async img=>{await img.decode();return img.naturalWidth>0;}));
  await bookTap('close');
  await tap('close');
  await page.locator('body:not(.coach-open,.coach-sliding)').waitFor();
  await open();
  await allHeading.waitFor();
  assert.equal(notebookReads,1);
  await tap('openBook');
  await notebook.locator('.hero').waitFor();
  const rule='提取重拍时间，列出偏离重拍的切镜点。\n验收标准　逐个对比切换帧与重拍时间。';
  assert.equal(await notebook.locator('.hero .hint').textContent(),rule);
  await bookTap('copy');
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),rule);
  await bookTap('library');
  const verified=notebook.locator('.smallcard').filter({hasText:'已确认有效'}).first();
  await verified.click();
  await notebook.locator('.proof').filter({hasText:'已确认有效'}).waitFor();
  assert.equal(await notebook.locator('.snippet[open]').count(),0);
  await notebook.locator('.snippet summary').first().click();
  await notebook.locator('.chats').waitFor();
  assert.equal(await notebook.locator('[data-act=confirm]').count(),0);
  await bookTap('source');
  await pop.getByText(prompt).waitFor();
  await page.keyboard.press('Escape');
  await notebook.locator('.snippet[open] .chats').waitFor();
  assert.equal(await notebook.locator('[data-act=confirm]').count(),0);
  await bookTap('back');
  await bookTap('close');
  await expand();
  await currentPane.locator('.co-detail summary').click();
  await currentPane.locator('.co-verdict [data-key=helpful][aria-pressed=true]').waitFor();
  await panel.getByText('你标记了「试过有效」').waitFor();
  await tap('history');
  await panel.getByText('已存草稿').waitFor();
  await panel.getByText('试过有效').waitFor();
  await page.waitForTimeout(450);
  await shot('records');
  await panel.getByText('已存草稿').click();
  assert.match(await editor.inputValue(),/在时间线上标出差异/);
  await tap('home');
  await tap('manage');
  await tap('pause');
  await panel.locator('[data-do=manage]').waitFor();
  assert.equal((await isolated.handle('check',{id:'default'})).enabled,false);
  await page.reload({waitUntil:'domcontentloaded'});
  await open();
  await tap('manage');
  await panel.getByText('已暂停',{exact:true}).waitFor();
  await tap('enable');
  await panel.locator('[data-do=manage]').waitFor();
  assert.equal((await isolated.handle('list',{id:'default'})).enabled,true);
  assert.deepEqual(errors,[]);
  console.log('Banana OK: automatic reminder, later, original text, return and reload');
  // A second board with no analysis of its own can still access the personal archive.
  await page.route('**/api/coach-check',emptyCheck);
  const otherBoard=(await (await api('copy',{id:'default'})).json()).meta;
  await page.goto(base+'/?project='+otherBoard.id,{waitUntil:'domcontentloaded'});
  await page.locator('#projectTitle').filter({hasText:'副本'}).waitFor();
  await open();
  await allHeading.waitFor();
  assert.equal(await currentPane.locator('.co-card').count(),0);
  await tap('openBook');
  await notebook.locator('.hero').waitFor();
  const chooseProject=async id=>{
    await notebook.locator('.choice-trigger').click();
    await page.locator('#composerChoices [role=option][data-value="'+id+'"]').click();
  };
  await chooseProject(otherBoard.id);
  await notebook.getByText('还没有可回顾的笔记。').waitFor();
  await chooseProject('');
  await notebook.locator('.hero').waitFor();
  for(const tab of ['home','library']){
    await bookTap(tab);
    await chooseProject('default');
    await notebook.locator('.choice-trigger').filter({hasText:'隔离工程'}).waitFor();
    if(tab==='library')await verified.click();
    else await bookTap('open');
    await notebook.locator('.snippet summary').first().click();
    await bookTap('source');
    await pop.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('project'),'default');
    await page.locator('#coachReturn').filter({hasText:'返回教练笔记'}).click();
    await notebook.locator('.snippet[open] .chats').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('project'),otherBoard.id);
    await bookTap('back');
    assert.equal(await notebook.locator('select').inputValue(),'default');
    assert.equal(await notebook.locator('[data-act="'+tab+'"]').getAttribute('aria-pressed'),'true');
    await chooseProject('');
    await notebook.locator('.choice-trigger').filter({hasText:'全部项目'}).waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log('Personal notebook OK: empty project, filtering, cross-project evidence and return');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  await rm(root,{recursive:true,force:true});
}
