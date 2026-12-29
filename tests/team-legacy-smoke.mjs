// Run locally with the released ZIP and the personal launcher source as inputs.
// Only copies of the launchers and sample JPGs enter this disposable home.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {copyFile,mkdir,mkdtemp,realpath,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir,release as osRelease} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {boardStorage} from '../src/coach/profile.mjs';
import {build,signed} from '../scripts/team/package.mjs';
import {digest,manifest} from '../scripts/team/plugin/scripts/distribution.mjs';

const [zip,source]=process.argv.slice(2,4).map(p=>resolve(p));
assert(zip&&source,'指定 v0.8.0 团队 ZIP 和个人启动器源码目录');
const home=await realpath(await mkdtemp(join(tmpdir(),'snapin-v080-')));
const {privateKey:key}=generateKeyPairSync('ed25519');
const codex=join(home,'codex'),team=join(codex,'plugins/cache/project-canvas-team/project-canvas/0.8.0');
const personal=join(home,'personal'),fixName='Snapin-Canvas-Update-Fix-0.8.1';
const fix=join(home,'extracted',fixName);
const retrofit=!process.argv.includes('--unchanged');
let child,browser,failures=0,checks=0,version,app;
const feed=createServer((req,res)=>{
  if(req.url==='/stable.json'){
    checks++;
    if(failures>0){failures--;return req.socket.destroy()}
    return res.end(JSON.stringify(version));
  }
  if(req.url==='/team-v0.8.1/canvas.gz')return res.end(app.bytes);
  res.writeHead(404).end();
});
async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}
async function stop(){
  if(child&&child.exitCode===null&&!child.signalCode){
    const exited=once(child,'exit');
    process.kill(-child.pid,'SIGTERM');
    await exited;
  }
  child=null;
}
const json=async p=>JSON.parse(await readFile(p));
try{
  const base='http://127.0.0.1:'+await listen(feed)+'/';
  app=await build({out:home,key,version:'0.8.1',feed:base+'stable.json',base,notes:['更新连接优化']});
  execFileSync('unzip',['-q',join(home,fixName+'.zip'),'-d',dirname(fix)]);
  await mkdir(join(home,'Desktop'));
  const env={PATH:process.env.PATH,HOME:home,CODEX_HOME:codex,BOARD_CODEX:'/usr/bin/false',
    BOARD_NO_OPEN:'1',BOARD_PERSONAL_UPDATES:'1',CANVAS_TEAM_DATA_DIR:join(home,'team-data')};
  const unzip=(archive,name)=>execFileSync('unzip',['-p',archive,'Snapin-Canvas-Team-0.8.0/plugins/project-canvas/'+name],{maxBuffer:64*1024*1024});
  const config=JSON.parse(unzip(zip,'config.json')),original=unzip(zip,'canvas.gz');
  const old=manifest(config.bootstrap,config.key);
  assert.equal(old.version,'0.8.0');
  assert.equal(digest(original),old.sha256);
  assert.equal(config.key,(await json(join(source,'scripts/personal/config.json'))).key);
  const fixture=await json(join(app.plugin,'config.json'));
  fixture.bootstrap=signed(original,old.version,old.notes,key);
  await mkdir(join(team,'scripts'),{recursive:true});
  for(const f of ['scripts/distribution.mjs','scripts/launch-board.mjs'])await writeFile(join(team,f),unzip(zip,f));
  await writeFile(join(team,'canvas.gz'),original);
  const scripts='scripts/team/plugin/scripts/';
  for(const f of ['server.mjs','scripts/personal/launcher.mjs','src/coach/profile.mjs',
    scripts+'distribution.mjs',scripts+'supervisor.mjs',...['fox','sketch','hat','drawing','meadow','plush','poster'].map(s=>'assets/'+s+'.jpg')]){
    await mkdir(dirname(join(personal,f)),{recursive:true});
    await copyFile(join(source,f),join(personal,f));
  }
  // Already-repaired personal launchers import the network helper. Original v0.8.0 copies do not.
  const network=scripts+'update-network.mjs';
  const alreadyRepaired=(await readFile(join(personal,scripts,'distribution.mjs'),'utf8')).includes('./update-network.mjs');
  if(alreadyRepaired){
    await copyFile(join(source,network),join(personal,network));
  }
  const profile=boardStorage(personal,{},home);
  const root=join(home,'Library/Application Support/Snapin Canvas/PersonalUpdates',profile.storageScope);
  for(const dir of [root,profile.projectDir,profile.uploads])await mkdir(dir,{recursive:true});
  await writeFile(join(root,'bootstrap.gz'),original);
  browser=await chromium.launch({channel:process.env.CI?undefined:'chrome'});
  for(const solo of [false,true]){
    const name=solo?'personal':'team',cwd=solo?personal:team;
    const cfg=join(cwd,solo?'scripts/personal/config.json':'config.json');
    await writeFile(cfg,JSON.stringify(fixture));
    const reserved=createServer(),port=await listen(reserved),url='http://127.0.0.1:'+port;
    await new Promise(r=>reserved.close(r));
    const state=()=>fetch(url+'/api/session').then(r=>r.ok?r.json():null).catch(()=>null);
    async function start(){
      child=spawn(process.execPath,solo?['server.mjs']:['scripts/launch-board.mjs','--serve'],{
        cwd,detached:true,env:{...env,BOARD_PORT:String(port),CANVAS_TEAM_PORT:String(port)},stdio:['ignore','ignore','inherit']});
      for(let i=0;i<130;i++){
        if(child.exitCode!=null)throw Error('启动器提前退出 '+name);
        const info=await state();
        if(info)return info;
        await pause(100);
      }
      throw Error('启动超时 '+name);
    }
    version=fixture.bootstrap;
    const before=await start();
    assert.equal(before.version,'0.8.0');
    assert.equal(before.legacyPreferences,solo);
    const page=await browser.newPage({reducedMotion:'reduce'});
    page.setDefaultTimeout(15000);
    await page.goto(url+'/?project=default');
    await page.locator('#projectLogo[aria-haspopup=dialog]').waitFor();
    const draft='保留草稿-'+name;
    await page.locator('#blank').click();
    await page.locator('#newNode').click();
    await page.locator('#prompt').fill(draft);
    await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
    const path=join(solo?profile.projectDir:join(env.CANVAS_TEAM_DATA_DIR,'工程'),'default.json');
    assert.equal((await json(path)).board.prompt,draft);
    const saved=await readFile(path),href=page.url();
    if(retrofit){
      const repair=()=>solo?
        execFileSync(process.execPath,['repair.mjs','--personal',personal],{cwd:fix,env,encoding:'utf8'}):
        execFileSync(join(fix,'修复团队版更新.command'),[],{cwd:fix,env,encoding:'utf8'});
      assert.match(repair(),solo&&alreadyRepaired?/此启动器已修复/:/已修复更新连接/);
      assert.match(repair(),/此启动器已修复/);
      assert.equal((await state()).token,before.token);
      assert.deepEqual(await readFile(path),saved);
      assert.deepEqual(await json(cfg),fixture);
      await stop();
      const fixed=await start();
      assert.equal(fixed.version,'0.8.0');
      assert.equal(fixed.storageScope,before.storageScope);
    }
    version=app.bootstrap;
    failures=retrofit?1:0;
    const count=checks;
    await page.reload();
    await page.locator('#projectLogo.has-update').waitFor();
    assert(checks>=count+(retrofit?2:1));
    await page.locator('#projectLogo').click();
    const reload=page.waitForEvent('load',{timeout:35000});
    await page.locator('#updateAction:enabled').click();
    await reload;
    await page.locator('#boardUpdate[data-complete]').waitFor();
    const after=await state();
    assert.equal(after.version,'0.8.1');
    assert.equal(after.legacyPreferences,solo);
    assert.equal(after.storageScope,before.storageScope);
    assert.equal(page.url(),href);
    assert.equal((await json(path)).board.prompt,draft);
    if(process.platform==='darwin'&&Number.parseInt(osRelease(),10)>=22){
      const result=await fetch(url+'/api/desktop-install',{method:'POST',
        headers:{origin:url,'x-board-token':after.token,'content-type':'application/json'},body:'{}'});
      assert.deepEqual(await result.json(),{installed:true});
      const app=join(home,'Desktop',solo?'Snapin Canvas.app':'Snapin Canvas 团队版.app');
      execFileSync('/usr/bin/codesign',['--verify','--strict',app]);
      const config=await json(join(app,'Contents/Resources/board.json'));
      assert.equal(config.personal,solo);
      assert.equal(config.scope,before.storageScope);
      assert.equal(config.codexHome,codex);
      assert.equal(config.codexCLI,env.BOARD_CODEX);
      const executable=join(app,'Contents/MacOS/SnapinLauncher');
      const address=execFileSync(executable,['--check'],{env,encoding:'utf8',timeout:10000}).trim();
      assert.equal(address,url+'/');
      assert.equal((await state()).token,after.token);
      console.log('PASS',name,'native Dock launcher and original board identity');
    }
    // The new UI also retries one legacy fetch failure on an untouched launcher.
    version=app.bootstrap;
    failures=1;
    const previous=checks;
    await page.locator('#updateAction:enabled').click();
    await page.locator('#updateAction:enabled').waitFor({state:'attached'});
    await page.waitForFunction(()=>document.querySelector('#updateTitle').textContent==='已是最新版本');
    assert.equal(checks-previous,2);
    await page.close();
    await stop();
    version=app.bootstrap;
    assert.equal((await start()).version,'0.8.1');
    await stop();
    console.log('PASS',name,retrofit?'repaired':'unchanged','v0.8.0 launcher, badge, install, retry, URL, draft, scope, preferences and relaunch');
  }
}finally{
  await browser?.close();
  await stop();
  feed.closeAllConnections();feed.close();
  await rm(home,{recursive:true,force:true,maxRetries:3});
}
