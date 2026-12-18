// Restart the real server on the same port and exercise the same Chrome tab.
// The browser cannot pick an identity or silently retry an old write as a new user.
import {chromium} from 'playwright-core';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';

const root=await mkdtemp(join(tmpdir(),'board-profiles-'));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port,origin='http://127.0.0.1:'+port;
await new Promise(resolve=>reserve.close(resolve));
let proc,browser;
async function stop(){
  if(proc&&proc.exitCode===null){
    const done=once(proc,'exit');
    proc.kill('SIGTERM');await done;
  }
}
async function start(member){
  await stop();
  const env={...process.env,HOME:root,CODEX_HOME:join(root,'codex'),BOARD_PORT:String(port),
    BOARD_WORKSPACE:root,BOARD_PROJECT_DIR:join(root,'projects'),BOARD_COACH_DIR:join(root,'reports'),
    BOARD_MEMBER_ID:member,BOARD_UPLOAD_DIR:join(root,'uploads'),BOARD_CODEX:'/usr/bin/false',
    BOARD_PINTEREST_PROFILE:join(root,'pin')};
  proc=spawn(process.execPath,['server.mjs'],{cwd:new URL('../../',import.meta.url),env,stdio:['ignore','pipe','inherit']});
  await once(proc.stdout,'data',{signal:AbortSignal.timeout(10000)});
  const session=await (await fetch(origin+'/api/session')).json();
  assert.equal(session.memberMode,true);
  assert.equal(session.legacyPreferences,false);
  assert.ok(!JSON.stringify(session).includes(member));
  const post=(name,body)=>fetch(origin+'/api/'+name,{method:'POST',headers:{
    'x-board-token':session.token,'content-type':'application/json'},body:JSON.stringify(body)});
  const list=async()=> (await (await post('project-list',{memberId:'member-A'})).json()).entries;
  return {post,list,scope:session.storageScope};
}
try{
  const a=await start('member-A');
  const id='default';
  const seed=async (owner,name)=>assert.equal((await owner.post('project-ensure',
    {id,name,board:{lanes:[],positions:{},selected:[],prompt:'',camera:{x:0,y:0,z:1}}})).status,200);
  await seed(a,'甲的资料');
  await a.post('coach-pause',{id});
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage();
  await page.addInitScript(()=>localStorage.setItem('spring-project-canvas.v1',JSON.stringify({lanes:[]})));
  await page.goto(origin+'/?project=default');
  await page.waitForSelector('#coachToggle',{state:'visible'});
  assert.equal((await a.list()).length,1);
  await page.locator('#coachToggle').click();
  await page.locator('#coachPanel .co-footer').waitFor();
  const b=await start('member-B');
  assert.notEqual(a.scope,b.scope);
  assert.equal((await a.post('project-list',{})).status,403);
  assert.deepEqual(await b.list(),[]);
  await seed(b,'乙的资料');
  const prefs=await (await b.post('coach-list',{id,memberId:'member-A',notebookScope:'personal',includeNotebook:true})).json();
  assert.equal(prefs.enabled,false);assert.deepEqual(prefs.notes,[]);
  const oldRequests=[];
  page.on('response',response=>{if(response.url().includes('/api/coach-'))oldRequests.push(response.status());});
  await page.locator('#coachPanel .co-footer button').first().click();
  await page.waitForTimeout(900);
  assert.ok(oldRequests.includes(403));
  assert.ok(!oldRequests.includes(200));
  await page.reload();await page.waitForSelector('#coachToggle',{state:'visible'});
  assert.deepEqual((await b.list()).map(p=>p.name),['乙的资料']);
  assert.equal(await page.locator('body').innerText().then(t=>t.includes('甲的资料')),false);
  const again=await start('member-A');
  assert.equal(a.scope,again.scope);
  assert.deepEqual((await again.list()).map(p=>p.name),['甲的资料']);
  assert.equal((await (await again.post('coach-list',{id})).json()).enabled,false);
  console.log('PASS A → B → A, identical origin and project ID, no legacy import, stale tab cannot reconnect across members');
}finally{
  await browser?.close();await stop();await rm(root,{recursive:true,force:true});
}
