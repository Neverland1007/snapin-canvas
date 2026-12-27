// Run with node tests/conversation-hover-smoke.mjs. Only synthetic, offline conversations.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';

const root=await mkdtemp(join(tmpdir(),'conversation-hover-'));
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
  await once(child.stdout,'data',{signal:AbortSignal.timeout(6000)});
  const {token}=await (await fetch(base+'/api/session')).json();
  async function api(action,body={}){
    const response=await fetch(base+'/api/project-'+action,{method:'POST',headers:{'x-board-token':token,'content-type':'application/json'},
      body:JSON.stringify({id:'default',...body})});
    assert(response.ok);return response.json();
  }
  const lanes=['fox','meadow','hat'].map((id,i)=>({
    id,code:String.fromCharCode(65+i),kind:'chatgpt',title:id,lastRunAt:300-i,grid:true,imagesOnly:i===2,
    origin:{x:[-1300,2100,180][i],y:180+i*60},nodes:[
      {id:id+'Pic',kind:'generatedImage',title:'生成图',turnId:'one',status:'completed',assets:[{key:'sample/'+id,url:'assets/'+id+'.jpg'}]},
      {id:id+'Text',kind:'assistantText',title:'回复',turnId:'two',status:'completed',reply:'最新消息',assets:[]}
    ]
  }));
  // The cover is an old generated image. The final question and answer span
  // two rows and are followed by an input that should receive click focus.
  for(let i=0;i<180;i++)lanes[0].nodes.push({
    id:'reply'+i,kind:'assistantText',title:'回复',turnId:'turn'+i,status:'completed',
    reply:Array.from({length:9},(_,line)=>'第 '+i+' 段，草图说明 '+line).join('\n'),assets:[]
  });
  lanes[0].nodes.push({id:'foxLast',kind:'inputText',title:'你 · 文字',turnId:'last',status:'completed',prompt:'最后一条输入',assets:[]});
  const image=(id,key,kind)=>({id,kind,title:kind==='generatedImage'?'生成图':'参考图',turnId:id,status:'completed',
    assets:[{key:'sample/'+key,url:'assets/'+key+'.jpg'}]});
  lanes[0].nodes.splice(93,0,image('latestImage','poster','generatedImage'));
  lanes[0].nodes.splice(148,0,image('laterReference','plush','inputImage'));
  const question=(id,turnId)=>({...lanes[0].nodes.at(-1),id,turnId,prompt:'最后一个问题'});
  lanes[0].nodes.splice(-3,1,question('foxQuestion','turn179'));
  for(let i=0;i<11;i++){
    const id='sample'+i;
    lanes.push({id,code:String.fromCharCode(68+i),kind:'chatgpt',title:'草图 '+(i+1),lastRunAt:200-i,grid:true,
      origin:{x:3200+i*1800,y:100},nodes:[{id:id+'Text',kind:'assistantText',title:'回复',reply:'草图分组',assets:[]}]});
  }
  for(const lane of lanes.slice(3,5)){
    lane.nodes=Array.from({length:126},(_,i)=>({...lanes[0].nodes[3],id:lane.id+'Msg'+i,turnId:'message'+i}));
  }
  lanes[3].frameWidth=1698; // Six columns and a single card on the last row.
  lanes[3].nodes.splice(40,1,image('olderReference','drawing','inputImage'));
  lanes[3].nodes.splice(60,0,image('latestReference','sketch','inputImage'));
  lanes[3].nodes.splice(-2,1,question('refQuestion','message125'));
  lanes[4].nodes.splice(-1,0,question('question','message125'));
  lanes[5].pinned=['detached'];
  lanes[5].nodes.push({...lanes[5].nodes[0],id:'detached',reply:'移到远处的卡片'});
  const endings={fox:['foxQuestion','reply179','foxLast'],sample0:['refQuestion','sample0Msg125'],sample1:['question','sample1Msg125']};
  const board={lanes,positions:{detached:{x:45000,y:24000}},selected:[{id:'hatPic',index:0}],prompt:'',camera:{x:42,y:95,z:1.25}};
  const smallId=randomUUID(),small={x:-97,y:21,z:.1};
  await api('write',{name:'快速定位',revision:0,board});
  await api('write',{id:smallId,name:'远景',revision:0,board:{...board,camera:small}});
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1014,height:934},reducedMotion:'no-preference'});
  p.setDefaultTimeout(5000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/coach-check',r=>r.fulfill({json:{enabled:true,empty:true}}));
  const start=Date.now();
  await p.clock.install({time:start});
  await p.goto(base+'/?project=default');
  await p.locator('[data-node=hatPic].selected').waitFor();
  await p.clock.pauseAt(start+15000);
  const tick=ms=>p.clock.runFor(ms);
  const toggle=p.locator('#conversationToggle'),menu=p.locator('#conversationList');
  const row=id=>p.locator('[data-conversation='+id+']');
  const overview=id=>row(id).locator('[data-conversation-overview]');
  const camera=(page=p)=>page.locator('#world').evaluate(el=>{
    const {a,e,f}=new DOMMatrix(getComputedStyle(el).transform);return {x:e,y:f,z:a};
  });
  const open=async()=>{await toggle.click();await tick(900);};
  const expanded=async expected=>assert.equal(await toggle.getAttribute('aria-expanded'),String(expected));
  async function checkMenuAnchor(){
    const button=await toggle.boundingBox(),list=await menu.boundingBox();
    const rightLimit=p.viewportSize().width-list.width-10;
    assert(Math.abs(list.x-Math.min(button.x,rightLimit))<1,'align the menu with the button unless it would overflow');
    assert(Math.abs(list.y-button.y-button.height-8)<1,'keep the original gap below the button');
  }
  async function checkOutline(frame,page=p){
    const outline=page.locator('.conversation-outline>div');
    const showing=await outline.evaluateAll(els=>els.some(el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true})));
    assert.equal(showing,Boolean(frame),'an outline should only appear during preview');
    if(!frame)return;
    const blue=await outline.evaluate(el=>{
      const s=getComputedStyle(el);
      return [s.border,s.outline,s.boxShadow].some(line=>line.includes('px')&&!line.includes('0px none')&&
        [...line.matchAll(/rgba?\((\d+), (\d+), (\d+)/g)].some(([,r,g,b])=>+b>+g&&+b>+r));
    });
    assert(blue,'a blue stroke should outline the target group');
    const box=await outline.boundingBox();
    for(const [axis,size] of [['x','width'],['y','height']]){
      assert(Math.abs(box[axis]-frame[axis])<=2&&Math.abs(box[axis]+box[size]-frame[axis]-frame[size])<=2,
        'outline should match both group edges on '+axis);
    }
  }
  async function checkPreview(lane,full=false){
    assert.deepEqual(await p.locator('.group-frame.conversation-preview').evaluateAll(els=>els.map(e=>e.dataset.group)),lane?[lane]:[]);
    assert.equal(await p.locator('.card.conversation-preview').count(),0);
    assert.equal(await p.locator('.card.selected').getAttribute('data-node'),'hatPic');
    if(!lane)return checkOutline(null);
    await expanded(true);
    const frame=await p.locator('[data-group='+lane+']').boundingBox();
    await checkOutline(frame);
    const {width,height}=p.viewportSize(),list=await menu.boundingBox(),bottom=list.y+list.height;
    if(endings[lane]&&!full){
      assert(frame.height>height&&frame.x>=-1&&frame.x+frame.width<=width+1,'long preview should fit the entire group width');
      const lastRows=await p.locator('#nodes .card[data-lane='+lane+']').evaluateAll(cards=>{
        const rows=new Map();
        for(const el of cards){
          const {left,right,top,bottom}=el.getBoundingClientRect(),y=Math.round(top);
          if(!rows.has(y))rows.set(y,[]);
          rows.get(y).push({id:el.dataset.node,left,right,top,bottom});
        }
        return [...rows.keys()].sort((a,b)=>a-b).slice(-3).map(y=>rows.get(y));
      });
      assert.equal(lastRows.length,3);
      assert.equal(lastRows[0].length,lane==='sample0'?6:3);
      const recent=lastRows.flat();
      assert.deepEqual(recent.slice(-endings[lane].length).map(c=>c.id),endings[lane]);
      for(const c of recent){
        assert(c.left>=-1&&c.right<=width+1&&c.top>=-1&&c.bottom<=height+1,'recent card clipped: '+c.id);
        assert(c.top>=bottom-1||c.left>=list.x+list.width-1||c.right<=list.x+1,'recent card behind menu: '+c.id);
      }
      return;
    }
    assert(frame.x>=0&&frame.y>=0&&frame.x+frame.width<=width+1&&frame.y+frame.height<=height+1,'group clipped');
    const below=frame.y>=bottom-1;
    assert(below||frame.x>=list.x+list.width-1,'preview behind the list');
    if(full)assert((await camera()).z<.1,'overview should fit even below 10%');
    else {
      const right=list.x+list.width;
      const roomWidth=below?width:width-2*right,roomHeight=below?height-bottom:height;
      assert(Math.max(frame.width/roomWidth,frame.height/roomHeight)>.5,'ordinary conversation should use available space');
      const drift=Math.abs(frame.x+frame.width/2-width/2),overlap=Math.max(0,right+frame.width/2-width/2);
      assert(drift<=(below?3:overlap+20),'only move off center to clear the list');
    }
  }
  async function checkFocus(node,scale,page=p){
    const card=await page.locator('[data-node='+node+']').boundingBox(),view=await page.locator('#viewport').boundingBox();
    assert.equal((await camera(page)).z,scale);
    assert(Math.abs(card.x+card.width/2-view.x-view.width/2)<2&&Math.abs(card.y+card.height/2-view.y-view.height/2)<2,
      'confirmation should center the last visible card');
    assert.equal(await page.locator('#conversationToggle').getAttribute('aria-expanded'),'false');
    assert.equal(await page.locator('.conversation-preview').count(),0);
    await checkOutline(null,page);
  }
  async function confirm(action,node,scale){
    const write=p.waitForResponse(r=>r.url()===base+'/api/project-write');
    await action();
    // The page clock controls rAF, but the compositor runs on real time.
    const durations=await p.locator('#world').evaluate(async el=>{
      const animations=el.getAnimations();
      await Promise.all(animations.map(a=>a.finished));
      return animations.map(a=>a.effect.getTiming().duration);
    });
    assert(durations.every(ms=>ms<=200));
    await tick(220);
    await checkFocus(node,scale);
    await tick(600);assert((await write).ok());
  }
  const before=(await api('read')).project;
  assert.equal(await toggle.innerText(),'14 条对话');
  const leave=()=>p.mouse.move(955,705);
  await toggle.hover();await tick(30);await leave();await tick(300);await expanded(false);
  const button=await toggle.boundingBox(),x=button.x+button.width/2;
  await p.locator('#projects').hover();await p.mouse.down();
  await p.mouse.move(x,button.y+button.height/2);await tick(300);await expanded(false);
  await p.mouse.up();await leave();
  await toggle.hover();await tick(45);await expanded(false);
  assert(!await menu.isVisible(),'preparing the menu must not reveal it before the hover delay');
  assert(await menu.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(r.left+40,r.top+30));
  }),'a hidden menu must not intercept canvas clicks');
  await tick(30);await expanded(true);await tick(800);
  await checkMenuAnchor();
  for(const [id,key] of [['fox','poster'],['sample0','sketch']]){
    const cover=row(id).locator('.project-cover img');
    assert.equal(await cover.evaluate(el=>new URL(el.src).pathname),'/assets/'+key+'.jpg');
  }
  // The list floats below the trigger. Moving through the gap should not dismiss it.
  const gap=(button.y+button.height+(await menu.boundingBox()).y)/2;
  await p.mouse.move(x,gap);await tick(380);await expanded(true);
  await row('fox').hover();await tick(270);await checkPreview('fox');
  await overview('fox').hover();await tick(270);await checkPreview('fox',true);
  await row('fox').hover();await tick(270);await checkPreview('fox');
  await leave();await tick(50);await expanded(true);
  await row('meadow').hover();await tick(270);await checkPreview('meadow');
  for(const id of ['sample0','sample1']){
    await row(id).hover();await tick(270);await checkPreview(id);
  }
  await leave();await tick(650);await expanded(false);
  await checkPreview();assert.deepEqual(await camera(),board.camera);
  await p.locator('#assetToggle').click();await tick(1200);
  await toggle.hover();await tick(650);await expanded(true);
  const panel=await p.locator('#assetPanel').boundingBox(),list=await menu.boundingBox();
  await checkMenuAnchor();
  assert(panel.x+panel.width>0&&list.x>=panel.x+panel.width,'asset sidebar should not cover the conversation list');
  await row('fox').hover();await tick(270);await checkPreview('fox');
  await row('sample2').hover();await tick(270);
  const local=await p.locator('[data-node=sample2Text]').boundingBox();
  assert(local.width>100&&local.x>=panel.x+panel.width&&local.x+local.width<=p.viewportSize().width&&
    local.y>=0&&local.y+local.height<=p.viewportSize().height,'a distant pinned card must not shrink or displace the grid');
  assert(local.x>=list.x+list.width||local.y>=list.y+list.height);
  await p.locator('#assetBack').click();await tick(1200);
  await checkPreview();assert.deepEqual(await camera(),board.camera);
  await tick(900);await open();await leave();await tick(450);await expanded(true);
  await row('fox').hover();await tick(45);
  await row('meadow').hover();await tick(45);
  await row('fox').hover();await tick(55);
  await checkPreview();assert.deepEqual(await camera(),board.camera);
  await tick(30);
  assert.equal(await p.locator('[data-group=fox].conversation-preview').count(),1);
  await tick(160);
  const first=await camera();
  await checkPreview('fox');
  await tick(100);assert.deepEqual(await camera(),first,'distant preview should have settled');
  await row('meadow').hover();await tick(270);
  await checkPreview('meadow');
  assert.notDeepEqual(await camera(),first);
  await p.keyboard.press('Escape');await tick(900);
  await checkPreview();assert.deepEqual(await camera(),board.camera);
  assert.equal(await toggle.getAttribute('aria-expanded'),'false');
  await open();await row('hat').hover();await tick(145);
  const mid=await camera();
  await tick(125);
  await checkPreview('hat');
  assert.notDeepEqual(mid,board.camera);
  assert.notDeepEqual(mid,await camera(),'nearby group should move smoothly');
  assert.equal(await p.locator('[data-group=hat] [data-images-only]').getAttribute('aria-pressed'),'true');
  await p.mouse.click(955,705);await tick(900);
  await checkPreview();assert.deepEqual(await camera(),board.camera);
  assert.equal((await api('read')).project.meta.revision,before.meta.revision,'preview should not write the project');
  await open();await row('fox').hover();await tick(120);
  await row('meadow').hover();await tick(110);
  assert.equal(await p.locator('[data-group=meadow].conversation-preview').count(),1);
  await p.keyboard.press('Escape');await tick(900);
  await checkPreview();assert.deepEqual(await camera(),board.camera);
  await toggle.hover();await tick(900);await row('fox').hover();await tick(270);
  await confirm(()=>row('fox').click(),'foxLast',board.camera.z);
  const committed=await camera();
  await p.clock.resume();await p.reload();await p.locator('[data-node=hatPic].selected').waitFor();
  assert.deepEqual(await camera(),committed);
  await p.clock.pauseAt(await p.evaluate(()=>Date.now()+5000));
  await open();await row('meadow').hover();await tick(115);
  await confirm(()=>row('meadow').click(),'meadowText',board.camera.z);
  await open();await row('fox').hover();await tick(270);
  await confirm(()=>row('hat').click(),'hatPic',board.camera.z);
  assert.equal(await p.locator('[data-group=hat] [data-images-only]').getAttribute('aria-pressed'),'true');

  await p.clock.resume();await p.goto(base+'/?project='+smallId);await p.locator('[data-node=hatPic].selected').waitFor();
  await p.clock.pauseAt(await p.evaluate(()=>Date.now()+5000));
  await open();await row('meadow').hover();await tick(270);await checkPreview('meadow');
  assert((await camera()).z>small.z,'preview should enlarge a distant small group');
  await row('fox').hover();await tick(270);await checkPreview('fox');
  await overview('fox').hover();await tick(270);await checkPreview('fox',true);
  await p.keyboard.press('Escape');await tick(900);assert.deepEqual(await camera(),small);
  await open();await row('fox').hover();await tick(270);
  await confirm(()=>row('fox').click(),'foxLast',.8);
  await toggle.press('Enter');await tick(900);
  await confirm(()=>row('meadow').press('Enter'),'meadowText',.8);
  const lowFocus=await camera();
  await p.setViewportSize({width:1440,height:900});
  await open();await checkMenuAnchor();
  await row('fox').hover();await tick(270);await checkPreview('fox');
  await p.keyboard.press('Escape');await tick(900);
  await p.setViewportSize({width:420,height:800});await p.emulateMedia({reducedMotion:'reduce'});
  await toggle.click();await row('fox').hover();await tick(90);
  await checkMenuAnchor();
  await checkPreview('fox');
  const instant=await camera();
  await tick(300);assert.deepEqual(await camera(),instant);
  await p.keyboard.press('Escape');await tick(400);assert.deepEqual(await camera(),lowFocus);
  await p.close();
  const touch=await browser.newPage({viewport:{width:420,height:800},hasTouch:true,reducedMotion:'reduce'});
  touch.on('pageerror',e=>errors.push(e.message));
  await touch.route('**/api/coach-check',r=>r.fulfill({json:{enabled:true,empty:true}}));
  await touch.goto(base+'/?project='+smallId);
  await touch.locator('#conversationToggle').tap();
  const saved=touch.waitForResponse(r=>r.url()===base+'/api/project-write');
  await touch.locator('[data-conversation=fox]').tap();assert((await saved).ok());
  await checkFocus('foxLast',.8,touch);
  assert.deepEqual(errors,[]);console.log('PASS conversation previews, overview hover and last visible card by click, keyboard or touch');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  await rm(root,{recursive:true,force:true});
}
