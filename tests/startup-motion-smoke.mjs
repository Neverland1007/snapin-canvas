// Disposable Chrome profile and board. Set BOARD_TEST_RUNTIME to a staged
// package and pass --personal only for a copy adapted by the personal launcher.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {boardStorage} from '../src/coach/profile.mjs';

const runtime=resolve(process.env.BOARD_TEST_RUNTIME||fileURLToPath(new URL('../',import.meta.url)));
const personal=process.argv.includes('--personal');
if(personal)assert((await readFile(join(runtime,'src/backend/server.mjs'),'utf8')).includes('boardStorage(process.cwd())'));
const home=await realpath(await mkdtemp(join(tmpdir(),'snapin-motion-')));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port;
await new Promise(resolve=>reserve.close(resolve));
const origin='http://127.0.0.1:'+port;
const env={PATH:process.env.PATH,HOME:home,CODEX_HOME:join(home,'codex'),BOARD_PORT:String(port),
  BOARD_WORKSPACE:home,BOARD_CODEX:'/usr/bin/false',BOARD_PREDICTIONS:'0'};
if(!personal)Object.assign(env,{BOARD_PROJECT_DIR:join(home,'projects'),BOARD_UPLOAD_DIR:join(home,'uploads')});
const errors=[],requests=[];
const video=page=>page.locator('video#startupMotion');
const ready=page=>page.waitForFunction(()=>document.querySelector('#boardLoad')?.hidden&&document.querySelector('#world')?.style.transform);
const open=async page=>{await page.goto(origin+'/?project=default');await ready(page);};
async function shot(page,name,at){
  const dir=process.env.BOARD_TEST_SHOTS;
  if(!dir)return;
  await mkdir(dir,{recursive:true});
  if(at)await page.waitForFunction(t=>document.querySelector('#startupMotion')?.currentTime>=t,at);
  await page.screenshot({path:join(dir,name+'.png')});
}
let child,browser,context;
async function stop(){
  await Promise.all(context.pages().map(page=>page.close()));
  if(child&&child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
}
async function start(){
  await stop();
  requests.length=0;
  child=spawn(process.execPath,[join(runtime,'server.mjs')],{cwd:home,env,stdio:['ignore','pipe','inherit']});
  await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)});
  // Launcher health probes must never consume the one play per service.
  const info=await (await fetch(origin+'/api/session')).json();
  assert.equal(info.storageScope,boardStorage(personal?home:runtime,env,home).storageScope);
  assert.equal(info.legacyPreferences,personal);
  return info;
}
try{
  browser=await chromium.launch({channel:'chrome'});
  context=await browser.newContext({viewport:{width:1360,height:850},reducedMotion:'no-preference'});
  context.setDefaultTimeout(6500);
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  context.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(/^\/assets\/startup-.*\.mp4$/.test(path))requests.push({page:request.frame().page(),path});
  });
  const info=await start();
  const movie=origin+'/assets/startup-wide.mp4';
  const part=await fetch(movie,{headers:{Range:'bytes=0-1'}});
  assert.equal(part.status,206);
  assert.equal(part.headers.get('content-type'),'video/mp4');
  assert.match(part.headers.get('content-range'),/^bytes 0-1\/\d+$/);
  assert.equal((await part.arrayBuffer()).byteLength,2);
  assert.equal((await fetch(movie,{headers:{Range:'bytes=2-1'}})).status,416);
  assert.equal((await fetch(origin+'/assets/startup-other.mp4')).status,404);
  const seed=await fetch(origin+'/api/project-write',{method:'POST',headers:{origin,'x-board-token':info.token},
    body:JSON.stringify({id:'default',name:'启动测试',revision:0,board:{lanes:[],selected:[],positions:{},camera:{x:0,y:0,z:1},prompt:''}})});
  assert.equal(seed.status,200);
  const wide=await context.newPage();
  await wide.goto(origin+'/#snapin-dock');await ready(wide);
  assert.equal(new URL(wide.url()).hash,'#snapin-dock');
  assert.equal(new URL(wide.url()).searchParams.get('project'),'default');
  await wide.waitForFunction(()=>document.querySelector('#startupMotion')?.currentTime>0);
  assert(await video(wide).isVisible(),'Board should render while the film is playing');
  assert.equal(await video(wide).evaluate(v=>v.duration),3.5);
  assert.deepEqual([...new Set(requests.map(r=>r.path))],['/assets/startup-wide.mp4']);
  await shot(wide,'wide',1.84);
  await wide.waitForFunction(()=>document.querySelector('#startupMotion')?.currentTime>=3);
  await video(wide).waitFor({state:'detached'});
  await shot(wide,'board');
  requests.length=0;
  await wide.reload();await ready(wide);
  assert.equal(new URL(wide.url()).hash,'#snapin-dock');
  assert.equal(await video(wide).count(),0);
  const second=await context.newPage();
  await open(second);
  assert.equal(await video(second).count(),0);
  assert.equal(requests.length,0,'No media on reload or another tab');

  await start();
  const narrow=await context.newPage();
  await narrow.setViewportSize({width:600,height:750});
  await open(narrow);
  await narrow.waitForFunction(()=>document.querySelector('#startupMotion')?.currentTime>0);
  assert.deepEqual([...new Set(requests.map(r=>r.path))],['/assets/startup-narrow.mp4']);
  await shot(narrow,'narrow',1.84);
  await narrow.keyboard.press('Escape');
  await video(narrow).waitFor({state:'detached',timeout:1200});

  await start();
  const reduced=await context.newPage();
  await reduced.emulateMedia({reducedMotion:'reduce'});
  await open(reduced);
  assert.equal(await video(reduced).count(),0);
  assert.equal(requests.length,0);

  await reduced.emulateMedia({reducedMotion:'no-preference'});
  await reduced.reload();await ready(reduced);
  assert.equal(requests.length,0,'Enabling motion should not replay a skipped launch');

  await start();
  const broken=await context.newPage();
  await broken.route('**/assets/startup-wide.mp4*',route=>route.abort());
  await open(broken);
  assert(requests.length>0);
  await video(broken).waitFor({state:'detached',timeout:2000});
  await broken.locator('#projectTitle').click();
  await broken.locator('#projectNameEdit').waitFor();

  await start();
  const tabs=await Promise.all([context.newPage(),context.newPage()]);
  await Promise.all(tabs.map(open));
  // Range requests may be split. Only one document may own any of them.
  assert.equal(new Set(requests.map(r=>r.page)).size,1);
  assert.deepEqual(errors,[]);
  console.log(personal?'personal':'team','PASS startup, reload, restart, narrow, skip, reduced motion, media failure and concurrent tabs');
}finally{
  if(context)await stop();
  await browser?.close();
  await rm(home,{recursive:true,force:true});
}
