// Run with node tests/thread-dialog-smoke.mjs. Temporary board and mock conversation lists only.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'thread-dialog-smoke-'));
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
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1080,height:800},deviceScaleFactor:2});
  p.setDefaultTimeout(6000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/coach-check',r=>r.fulfill({json:{enabled:false}}));
  await p.route('**/api/models',r=>r.fulfill({json:{models:[]}}));

  const threads=[{id:'t-demo',name:'新对话'}];
  await p.route('**/api/threads',r=>r.fulfill({json:{data:threads}}));
  await p.route('**/api/codex-projects',r=>r.fulfill({json:{projects:[{id:'p-demo',name:'示例项目',threads},{id:'p-empty',name:'空项目',threads:[]}]}}));
  await p.goto(base+'/?project=default');
  await p.locator('#boardLoad').waitFor({state:'hidden'});
  await p.locator('#add').click();
  const dialog=p.locator('#modal');
  const grey='rgb(248, 248, 248)';
  const background=el=>getComputedStyle(el).backgroundColor;
  const recent=dialog.locator('button.thread-entry').first();
  await recent.hover();
  assert.equal(await recent.evaluate(background),grey);
  await dialog.locator('[data-view=projects]').click();
  const project=dialog.locator('.project-thread-head').first();
  const toggle=project.locator('button');
  async function checkProjectHover(){
    await toggle.hover();
    assert.equal(await project.evaluate(background),grey);
    assert.equal(await toggle.evaluate(background),'rgba(0, 0, 0, 0)');
    await project.locator('input').hover();
    assert.equal(await project.evaluate(background),grey);
  }
  await checkProjectHover();
  await toggle.click();
  await checkProjectHover();
  const row=dialog.locator('.project-thread-row').first();
  await row.hover();
  assert.equal(await row.evaluate(background),grey);
  assert.deepEqual(errors,[]);
  console.log('PASS recent conversation, collapsed and expanded project, checkbox and child conversation hover');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  await rm(root,{recursive:true,force:true});
}
