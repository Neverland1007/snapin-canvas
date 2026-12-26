// Run with node tests/fold-smoke.mjs. Synthetic history and a temporary board only.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'fold-smoke-'));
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
  const makeNode=i=>({id:'item'+i,turnId:'turn'+i,kind:i%2?'inputText':'generatedImage',status:'completed',title:i%2?'你 · 文字':'Codex · 生成图',prompt:'探索角色造型 '+i,assets:i%2?[]:[{key:'sample/fox',url:'assets/fox.jpg'}]});
  const lane={id:'one',kind:'chatgpt',title:'早期对话',code:'A',grid:true,origin:{x:60,y:110},nodes:Array.from({length:66},(_,i)=>makeNode(i+1))};
  const other={...lane,id:'two',kind:'real',code:'B',title:'另一条对话',threadId:'00000000-0000-4000-8000-000000000001',lastRunAt:Date.now(),clarificationsSynced:true,origin:{x:1040,y:110},nodes:[makeNode(101)]};
  const snapshot={...lane,id:'copy',kind:'real',code:'C',title:'离线副本',snapshotThreadId:'00000000-0000-4000-8000-000000000002',origin:{x:2050,y:110},nodes:[makeNode(102)]};
  const board={lanes:[lane,other,snapshot],selected:[],positions:{},prompt:'',camera:{x:70,y:110,z:1},removedNodes:{item60:155}};
  assert.equal((await api('write',{id:'default',name:'折叠验证',revision:0,board})).status,200);
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  p.setDefaultTimeout(4000);
  const errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await p.route('**/api/coach-check',r=>r.fulfill({json:{enabled:true,empty:true}}));
  await p.route('**/api/turn-activity',r=>r.fulfill({json:{turns:{}}}));
  await p.route('**/api/history',r=>r.fulfill({json:{nodes:Array.from({length:55},(_,i)=>({...makeNode(i+1),eventId:'a'})),turnStates:[]}}));
  await p.route('**/app.js*',async r=>{const response=await r.fetch();await r.fulfill({response,body:await response.text()+'\nwindow.testSync=sync;'});});
  await p.goto(base+'/?project=default',{waitUntil:'domcontentloaded'});
  const group=p.locator('[data-group=one]'),fold=group.locator('[data-fold-lane]'),cards=p.locator('#nodes .card[data-lane=one]');
  const read=async()=> (await (await api('read',{id:'default'})).json()).project;
  await fold.waitFor();
  for(const [id,origin] of [['one',null],['two',other.threadId],['copy',snapshot.snapshotThreadId]]){
    const frame=p.locator('[data-group='+id+']');
    assert.equal(await frame.locator('[data-stream]').count(),1);
    assert.equal(await frame.locator('[data-images-only]').count(),1);
    const source=frame.locator('a[aria-label="打开 Codex 原对话"]');
    assert.equal(await source.count(),origin?1:0);
    if(origin)assert.equal(await source.getAttribute('href'),'codex://threads/'+origin);
    assert.equal(await frame.locator('[data-rename-thread]').count(),id==='two'?1:0);
  }
  await p.locator('[data-group=copy] [data-stream]').dispatchEvent('click');
  assert.equal(await p.locator('.turn-list[data-lane=copy] .turn-entry').count(),1);
  assert.equal(await p.locator('#modal').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(28, 28, 28)');
  await p.keyboard.press('Escape');
  assert.equal(await cards.count(),65);
  const frame=await group.boundingBox();
  await fold.click();
  assert.equal(await cards.count(),30);
  assert.equal(await cards.first().getAttribute('data-node'),'item36');
  assert.equal(await cards.last().getAttribute('data-node'),'item66');
  assert.equal((await group.boundingBox()).y,frame.y);
  assert.ok((await group.boundingBox()).height<frame.height);
  assert.equal(await p.locator('[data-group=two] [data-fold-lane]').getAttribute('aria-pressed'),'false');
  await p.locator('[data-node=item37] .textpic').click();
  assert.equal(await p.locator('[data-node=item37].selected').count(),1);
  assert.equal(await p.locator('#modal[open]').count(),0);
  await p.keyboard.press('Space');
  await p.locator('#modal.message-reader[open]').waitFor();
  assert.equal(await p.locator('#dialogBody').textContent(),'探索角色造型 37');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Backspace');
  assert.equal(await cards.count(),30);assert.equal(await cards.first().getAttribute('data-node'),'item35');
  await p.keyboard.press('Meta+z');assert.equal(await cards.first().getAttribute('data-node'),'item36');
  await group.locator('[data-stream]').click();assert.equal(await p.locator('.turn-entry').count(),66);await p.keyboard.press('Escape');
  await group.locator('[data-images-only]').click();assert.equal(await cards.count(),30);assert.equal(await cards.first().getAttribute('data-node'),'item6');
  await group.locator('[data-images-only]').click();
  await p.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  const saved=await read();assert.equal(saved.board.lanes[0].folded,true);assert.equal(saved.board.lanes[0].nodes.length,66);
  saved.board.lanes[0].nodes.push(makeNode(67));
  assert.equal((await api('write',{id:'default',revision:saved.meta.revision,name:'折叠验证',board:saved.board})).status,200);
  await p.reload({waitUntil:'domcontentloaded'});await fold.waitFor();
  assert.equal(await cards.count(),30);assert.equal(await cards.first().getAttribute('data-node'),'item37');
  assert.equal(await cards.last().getAttribute('data-node'),'item67');
  await fold.press('Enter');assert.equal(await cards.count(),66);assert.equal(await cards.first().getAttribute('data-node'),'item1');
  // Exercise the normal history refresh without waiting for the 25 second poll.
  const b=p.locator('[data-group=two] [data-fold-lane]');
  await b.click();await p.evaluate(()=>window.testSync());
  const bc=p.locator('#nodes .card[data-lane=two]');assert.equal(await bc.count(),30);assert.equal(await bc.first().getAttribute('data-node'),'two_turn26#a');
  assert.equal(await cards.count(),66);
  await b.press('Space');assert.equal(await bc.count(),55);
  assert.deepEqual(errors,[]);console.log('PASS');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  await rm(root,{recursive:true,force:true});
}
