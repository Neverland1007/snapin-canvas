// node tests/performance-smoke.mjs — headless Chrome, isolated projects, no model calls.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const root=await mkdtemp(join(tmpdir(),'board-performance-'));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port,base='http://127.0.0.1:'+port;
await new Promise(resolve=>reserve.close(resolve));
const env={...process.env,HOME:root,CODEX_HOME:join(await realpath(root),'codex'),BOARD_PORT:String(port),
  BOARD_WORKSPACE:root,BOARD_PROJECT_DIR:join(root,'projects'),BOARD_COACH_DIR:join(root,'reports'),
  BOARD_MEMBER_ID:'smoke',BOARD_UPLOAD_DIR:join(root,'uploads'),BOARD_CODEX:'/usr/bin/false'};
const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('../',import.meta.url),env,stdio:['ignore','pipe','inherit']});
const slow=Promise.withResolvers(),first=Promise.withResolvers();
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
  const image={key:'sample/fox',url:'assets/fox.jpg'};
  function lane(id,x,y){
    const nodes=Array.from({length:5},(_,i)=>({
      id:id+'_t'+i+'#a',turnId:'t'+i,eventId:'a',status:'completed',
      kind:i%2?'inputText':'generatedImage',assets:i%2?[]:[image],prompt:i%2?'测试文字':'',
      title:i%2?'你 · 文字':'Codex · 生成图'
    }));
    return {id,kind:'chatgpt',title:id,code:id,grid:true,origin:{x,y},nodes};
  }
  const board={lanes:[lane('A',100,140),lane('B',1090,190)],positions:{},selected:[],prompt:'',camera:{x:0,y:0,z:.75}};
  board.lanes[1].parent='A_t0#a';
  board.lanes[1].sources=[{id:'A_t2#a',index:0}];
  await post('write',{id:'default',name:'交互测试',revision:0,board});
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:1600,height:960}});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/coach-check',r=>r.fulfill({json:{enabled:false}}));
  await page.route('**/api/turn-activity',r=>r.fulfill({json:{turns:{}}}));
  await page.goto(base+'/?project=default');
  const card=page.locator('#nodes .card').first(),edge=page.locator('#edges .edge.sequence').first();
  await card.waitFor();
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await frame();
  const mouse=page.mouse;
  const pos=await card.boundingBox(),x=pos.x+60,y=pos.y+50;
  const paths=()=>page.locator('#edges .edge').evaluateAll(items=>items.map(el=>el.getAttribute('d')));
  const before=await paths();
  assert.equal(before.length,10);
  await mouse.click(x,y);
  await edge.locator('..').locator('animateTransform').first().waitFor({state:'attached'});
  const old=await edge.elementHandle();
  await mouse.move(x,y);await mouse.down();
  await mouse.move(x+75,y+45,{steps:6});await mouse.up();await frame();
  const moved=await paths();
  assert.notEqual(moved[0],before[0]);
  assert.notEqual(moved[8],before[8]);
  assert.deepEqual(moved.slice(1,8),before.slice(1,8));
  assert.equal(await old.evaluate(el=>el.isConnected),true);
  const final=await card.boundingBox();
  assert.equal(final.x,pos.x+75);assert.equal(final.y,pos.y+45);
  const portBox=await card.locator('.port').boundingBox();
  await mouse.move(portBox.x+portBox.width/2,portBox.y+portBox.height/2);
  await mouse.down();await mouse.move(780,640,{steps:5});
  assert.equal(await page.locator('#edges path.live').count(),1);
  assert.equal(await old.evaluate(el=>el.isConnected),true);
  await page.keyboard.press('Escape');await mouse.up();
  assert.equal(await page.locator('#edges path.live').count(),0);
  assert.deepEqual(await paths(),moved);
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  await page.reload();await card.waitFor();await frame();
  assert.deepEqual(await paths(),moved,'incremental wire geometry matches a full redraw');
  await page.emulateMedia({reducedMotion:'reduce'});
  await mouse.click(x+75,y+45);
  await page.waitForSelector('#edges animateTransform',{state:'detached'});
  assert.equal(await page.locator('#edges .selected-edge').count(),1);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.waitForSelector('#edges animateTransform',{state:'attached'});
  console.log('PASS drag, branch and reference paths, live wire cancellation, selection animation, reduced motion and reload');
  // Two large originals (one upload and one history file) plus a distant
  // copy test both image routes without using any real projects or threads.
  const bytes=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=4096;canvas.height=2304;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#0467ba';ctx.fillRect(0,0,4096,2304);
    ctx.clearRect(0,0,512,512);
    return canvas.toDataURL().split(',')[1];
  }),'base64');
  const hash=data=>createHash('sha256').update(data).digest('hex');
  const upload=await fetch(base+'/api/upload?board=1',{method:'POST',headers:{'x-board-token':token},body:bytes});
  const {asset,imageSizes}=await upload.json();
  assert.equal(asset.key,'upload/'+hash(bytes)+'.png');
  assert.equal(imageSizes[asset.url].width,4096);
  const dir=join(env.CODEX_HOME,'generated_images','fixture');
  await mkdir(dir,{recursive:true});
  const local={key:'fixture/test.png',url:'/media/fixture/test.png'};
  await writeFile(join(dir,'test.png'),bytes);
  const original=async asset=>{
    const response=await fetch(base+asset.url);
    assert.equal(response.status,200);
    assert.equal(hash(Buffer.from(await response.arrayBuffer())),hash(bytes));
  };
  const images=lane('C',150,180);
  images.nodes=[local,asset,local].map((a,i)=>({...images.nodes[i],kind:'generatedImage',assets:[a]}));
  images.pinned=images.nodes.map(n=>n.id);
  const positions=Object.fromEntries(images.nodes.map((n,i)=>[n.id,{x:[150,540,3800][i],y:180}]));
  const fixture={...board,lanes:[images],positions,camera:{x:0,y:0,z:1}};
  const photos=crypto.randomUUID();
  await post('write',{id:photos,name:'图像测试',revision:0,board:fixture});
  const saved=await post('read',{id:photos});
  const sized=await post('read',{id:photos,imageSizes:true});
  assert.deepEqual(sized.project.board,fixture);
  assert.deepEqual(await post('read',{id:photos}),saved);
  assert.equal(sized.project.imageSizes[local.url].height,2304);
  await page.goto(base+'/?project='+photos);
  const pictures=page.locator('#nodes .pic > img');
  const loaded=(i,width)=>page.waitForFunction(([i,width])=>document.querySelectorAll('#nodes .pic > img')[i]?.naturalWidth===width,[i,width]);
  const scaled=process.platform==='darwin'?768:4096;
  await loaded(0,4096);await loaded(1,scaled);
  assert.equal(await pictures.nth(2).getAttribute('src'),null);
  const heights=()=>pictures.evaluateAll(els=>els.map(el=>el.offsetHeight));
  const initial=await heights();
  assert.ok(initial[0]>0&&initial.every(h=>h===initial[0]));
  await mouse.move(90,150);await mouse.down();
  await mouse.move(810,385,{steps:8});await mouse.up();
  assert.equal(await page.locator('#nodes .card.selected').count(),2);
  await mouse.click(910,450);
  assert.equal(await pictures.nth(2).getAttribute('src'),null);
  const second=page.locator('#nodes .card').nth(1);
  await second.hover();
  await second.locator('[data-detail]').click();
  assert.equal(await page.locator('.details-img').getAttribute('src'),asset.url);
  const editorRequest=page.waitForRequest('**/api/expansion-preview');
  await page.locator('[data-edit-image]').first().click();
  assert.equal((await editorRequest).postDataJSON().key,asset.key);
  await page.waitForFunction(()=>document.querySelector('.ie-sheet canvas')?.width>=2048);
  await page.keyboard.press('Escape');
  await page.locator('.image-editor').waitFor({state:'detached'});
  await page.locator('#modalReference').click();
  await page.waitForSelector('#context img');
  assert.equal(await page.locator('#context img').first().getAttribute('src'),asset.url);
  await page.keyboard.press('Escape');
  await mouse.move(625,240);await page.keyboard.down('Control');
  await mouse.wheel(0,-135);await page.keyboard.up('Control');
  await loaded(1,4096);
  assert.deepEqual(await heights(),initial);
  await mouse.wheel(0,135);
  const far=await pictures.nth(2).boundingBox();
  await mouse.wheel(far.x-500,0);
  await loaded(2,4096);
  assert.deepEqual(await heights(),initial);
  await original(asset);await original(local);
  const after=await post('read',{id:photos});
  assert.deepEqual(after.project.board.lanes[0].nodes.map(n=>n.assets),images.nodes.map(n=>n.assets));
  assert.ok(!JSON.stringify(after.project.board).includes('board-preview'));
  if(process.platform==='darwin'){
    const fresh=crypto.randomUUID();
    await post('write',{id:fresh,name:'预览回退',revision:0,board:fixture});
    const pattern='**/*?board-preview=*';
    await page.route(pattern,route=>route.abort());
    await page.goto(base+'/?project='+fresh);
    await loaded(1,4096);
    assert.equal(await pictures.nth(1).getAttribute('src'),asset.url);
    await page.unroute(pattern);
    await page.locator('#conversationToggle').click();
    await page.locator('[data-conversation="C"]').click();
    await loaded(2,scaled);
    const located=await pictures.nth(2).boundingBox();
    assert.ok(located.x>0&&located.x+located.width<1600);
  }
  const prior=sized.project.imageSizes[local.url].version;
  await writeFile(join(dir,'test.png'),await readFile(new URL('../assets/fox.jpg',import.meta.url)));
  const replaced=await post('read',{id:photos,imageSizes:true});
  assert.notEqual(replaced.project.imageSizes[local.url].version,prior);
  assert.equal((await fetch(base+local.url+'?board-preview='+prior)).status,404);
  assert.deepEqual(errors,[]);
  console.log('PASS viewport, geometry, zoom, references, original 4K bytes and legacy project integrity');
  const lanes=['fast','slow'].map((id,i)=>{
    const l=lane(id,100+950*i,140);
    const turnId=id+'-turn';
    l.nodes=[{id:id+'_'+turnId+'#a',turnId,eventId:'a',status:'inProgress',kind:'inputText',title:'你 · 文字',prompt:'测试生图',assets:[]}];
    return {...l,code:i?'B':'A',kind:'real',threadId:id,generation:{turnId,status:'inProgress'}};
  });
  const id=crypto.randomUUID();
  await post('write',{id,name:'并发测试',revision:0,board:{...board,lanes}});
  const requests={fast:0,slow:0};
  await page.addInitScript(()=>{
    window.EventSource=class extends EventTarget{
      constructor(){super();window.stream=this;}
      close(){}
    };
    window.waves=0;
    new MutationObserver(records=>{
      for(const record of records)for(const node of record.addedNodes)if(node.classList?.contains('film-develop'))window.waves++;
    }).observe(document,{childList:true,subtree:true});
  });
  await page.route('**/api/history',async route=>{
    const {id}=route.request().postDataJSON();
    const n=++requests[id];
    if(id==='slow')await slow.promise;
    else if(n===1)await first.promise;
    const turnId=id+'-turn',status=id==='fast'&&n===1?'inProgress':'completed';
    const nodes=[{...lanes.find(l=>l.id===id).nodes[0],status}];
    if(status==='completed')nodes.push({turnId,status,eventId:'out',kind:'generatedImage',prompt:'',title:'Codex · 生成图',assets:[asset]});
    await route.fulfill({json:{nodes,imageSizes,turnStates:[{id:turnId,status}]}}).catch(()=>{});
  });
  await page.goto(base+'/?project='+id,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.pending-card');
  await page.waitForFunction(()=>{
    const host=document.querySelector('#botStatus .bot-avatar.avatar-ready');
    return host?.querySelector('canvas')?.style.opacity==='1'&&getComputedStyle(host.querySelector('img')).opacity==='0';
  });
  const wake=createHash('sha256').update(token+':fast-turn').digest('hex');
  await page.evaluate(data=>{
    for(let i=0;i<3;i++)window.stream.dispatchEvent(new MessageEvent('image-ready',{data}));
  },wake);
  const start=await card.boundingBox();
  await mouse.move(start.x+40,start.y+35);await mouse.down();
  await mouse.move(start.x+70,start.y+70,{steps:6});
  const response=page.waitForResponse(r=>r.url().endsWith('/api/history')&&requests.fast===2);
  first.resolve();
  await response;await frame();
  const output=page.locator('[data-node="fast_fast-turn#out"] img');
  assert.equal(await output.count(),0,'keep the gesture intact');
  await mouse.up();
  await output.waitFor();
  assert.equal(await page.locator('[data-node="slow_slow-turn#out"]').count(),0);
  await page.waitForFunction(()=>window.waves===1);
  assert.equal(await output.getAttribute('src'),asset.url);
  assert.deepEqual(requests,{fast:2,slow:1});
  slow.resolve();
  await page.locator('[data-node="slow_slow-turn#out"] img').waitFor();
  await page.waitForFunction(()=>window.waves===2&&!document.querySelector('.film-develop'));
  await page.waitForFunction(()=>document.querySelector('#storage').textContent==='本机保存');
  assert.equal((await post('read',{id})).project.board.lanes.filter(l=>l.generation.outputId).length,2);
  assert.equal(await page.locator('.pending-card').count(),0);
  assert.deepEqual(requests,{fast:2,slow:1},'a scoped signal must not schedule a trailing read for the other lane');
  assert.deepEqual(errors,[]);
  console.log('PASS scoped completion, coalesced retry, gesture deferral, independent rendering, one reveal per image and persistence');
}finally{
  first.resolve();slow.resolve();
  await browser?.close();
  if(child.exitCode===null){const done=once(child,'exit');child.kill();await done;}
  await rm(root,{recursive:true,force:true});
}
