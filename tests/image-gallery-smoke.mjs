// Isolated Chrome, disposable board, local files only. Set BOARD_TEST_RUNTIME
// to a staged candidate, adding --personal for the personalized copy.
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

const repo=fileURLToPath(new URL('../',import.meta.url));
const runtime=resolve(process.env.BOARD_TEST_RUNTIME||repo);
const personal=process.argv.includes('--personal');
if(personal)assert((await readFile(join(runtime,'src/backend/server.mjs'),'utf8')).includes('boardStorage(process.cwd())'));
const home=await realpath(await mkdtemp(join(tmpdir(),'snapin-gallery-')));
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port;
await new Promise(resolve=>reserve.close(resolve));
const origin='http://127.0.0.1:'+port;
const env={PATH:process.env.PATH,HOME:home,CODEX_HOME:join(home,'codex'),BOARD_PORT:String(port),
  BOARD_WORKSPACE:home,BOARD_CODEX:'/usr/bin/false',BOARD_PREDICTIONS:'0'};
if(!personal)Object.assign(env,{BOARD_PROJECT_DIR:join(home,'projects'),BOARD_UPLOAD_DIR:join(home,'uploads')});
const child=spawn(process.execPath,[join(runtime,'server.mjs')],{cwd:home,env,stdio:['ignore','pipe','inherit']});
let browser;
try{
  await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)});
  const info=await (await fetch(origin+'/api/session')).json();
  assert.equal(info.storageScope,boardStorage(personal?home:runtime,env,home).storageScope);
  assert.equal(info.legacyPreferences,personal);
  const post=async (endpoint,body)=>{
    const response=await fetch(origin+'/api/'+endpoint,{method:'POST',headers:{origin,'x-board-token':info.token},
      body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    assert.equal(response.status,200);
    return response.json();
  };
  const positions={},nodes=[];
  for(const [i,[id,label]] of [['fox','登山包'],['hat','渔夫帽'],['plush','毛绒玩偶'],['sketch','角色草图'],
    ['drawing','场景草图'],['meadow','春日草地'],['poster','春游海报']].entries()){
    const asset=await post('upload',await readFile(join(repo,'assets/'+id+'.jpg')));
    positions[id]={x:110+i%4*260,y:i<4?150:440};
    nodes.push({id,title:label+'.jpg',status:'asset',assets:[asset]});
  }
  positions.text={x:890,y:440};
  nodes.push({id:'text',title:'文字',kind:'canvasText',prompt:'混合选择测试',status:'asset',assets:[]});
  const first=nodes[0],last=nodes[6];
  last.assets[0].previewUrl=first.assets[0].url;
  const board={lanes:[{id:'gallery',code:'A',kind:'upload',title:'春游素材',nodes:[...nodes].reverse()}],
    selected:[],positions,camera:{x:0,y:0,z:1},prompt:''};
  await post('project-write',{id:'default',name:'浏览测试',revision:0,board});
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:1360,height:850}});
  page.setDefaultTimeout(6000);
  const errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/\/api\/(image-export|project-write)$/.test(r.url()))writes.push(r.url());});
  const shot=async name=>{
    if(!process.env.BOARD_TEST_SHOTS)return;
    await mkdir(process.env.BOARD_TEST_SHOTS,{recursive:true});
    await page.screenshot({path:join(process.env.BOARD_TEST_SHOTS,name+'.png')});
  };
  const pic=id=>page.locator('#nodes [data-node="'+id+'"] .pic');
  const menu=action=>page.locator('#actionMenu [data-action="'+action+'"]');
  const right=id=>pic(id).click({button:'right'});
  const gallery=page.locator('dialog.image-gallery[open]');
  const current=gallery.locator('[data-current]');
  const waitFor=async (index,view='arc')=>{
    await page.locator('dialog.image-gallery[data-index="'+index+'"][data-view="'+view+'"] [data-current] img').waitFor();
  };
  const keys=key=>page.keyboard.press(key);
  const selected=()=>page.locator('#nodes .card.selected').evaluateAll(els=>els.map(el=>el.dataset.node).sort());
  const camera=()=>page.locator('#world').evaluate(el=>el.style.transform);
  await page.goto(origin+'/?project=default');
  await right('fox');
  assert.equal(await menu('browse').count(),0);assert(await menu('copyImage').isVisible());
  await keys('Escape');
  const depth=dialog=>dialog.evaluate(el=>{
    const layer=getComputedStyle(el.querySelector('.viewer-depth'));
    const backdrop=getComputedStyle(el,'::backdrop');
    return [layer.backgroundColor,layer.backdropFilter,getComputedStyle(el).backgroundColor,
      backdrop.backgroundColor,backdrop.backdropFilter];
  });
  await keys('Space');
  const viewer=page.locator('dialog.image-viewer[open]');
  await viewer.locator('.viewer-depth').waitFor();
  await page.waitForTimeout(450);
  const singleDepth=await depth(viewer);
  assert.deepEqual(singleDepth.slice(0,2),['rgba(0, 0, 0, 0.75)','blur(22px)']);
  await keys('Escape');await viewer.waitFor({state:'detached'});
  await pic('text').click({modifiers:['Shift']});
  await right('fox');
  assert.equal(await menu('browse').count(),0);assert(await menu('imageFolder').isVisible());
  await keys('Escape');
  await page.mouse.move(55,118);await page.mouse.down();
  await page.mouse.move(1180,740,{steps:12});await page.mouse.up();
  assert.equal((await selected()).length,8);
  await right('fox');
  assert(await menu('compare').isVisible());
  assert.equal(await menu('imageFolder').textContent(),'打包成文件夹（7 张）');
  await shot('menu');
  const before=await selected(),transform=await camera(),previous=writes.length;
  await menu('browse').click();
  await waitFor(0);
  await page.mouse.move(15,12);
  await page.waitForTimeout(210);await shot('enter');
  const entering=await current.boundingBox();
  assert(Math.abs(entering.x+entering.width/2-680)<12,'The first cover should approach from the centre');
  await page.waitForTimeout(1250);await shot('arc');
  assert.deepEqual(await depth(gallery),singleDepth);
  const checkNoTitles=async pageNumber=>{
    assert.equal(await gallery.locator('.gallery-name,.gallery-labels').count(),0);
    assert.equal((await gallery.innerText()).replace(/\s/g,''),pageNumber+'/07');
  };
  await checkNoTitles('01');
  const cursor=el=>el.evaluate(node=>getComputedStyle(node).cursor);
  await current.hover();
  assert.equal(await cursor(current.locator('.gallery-art')),'pointer');
  const art=current.locator('.gallery-art');
  const checkKeyboardCover=async()=>{
    assert(await gallery.locator('.gallery-track').evaluate(el=>el.matches(':focus-visible')));
    assert.equal(await art.evaluate(el=>getComputedStyle(el).outlineStyle),'none');
  };
  const hoverScale=()=>art.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).a);
  await page.waitForTimeout(690);
  assert(Math.abs(await hoverScale()-1.035)<.001);
  await page.mouse.move(15,12);
  await page.waitForTimeout(610);
  assert.equal(await hoverScale(),1);
  assert.equal(await current.getAttribute('aria-label'),'登山包.jpg，第 1 张');
  const center=await current.boundingBox();
  assert(Math.abs(center.x+center.width/2-680)<2);
  const side=gallery.locator('[data-slot="1"]');
  assert((await side.boundingBox()).y+((await side.boundingBox()).height/2)>center.y+center.height/2+32);
  // A white stripe behind the viewport mask makes its actual rendered
  // intensity measurable regardless of the colours in the test photos.
  async function checkFade(full,fade=.23){
    const stripe=await page.addStyleTag({content:
      '.image-gallery .viewer-depth{background:black}'+
      '.gallery-track::after{content:"";position:absolute;inset:50% 0 auto;height:4px;background:white;z-index:500}'});
    const {width,height}=page.viewportSize();
    const png=await page.screenshot({clip:{x:0,y:Math.floor(height/2)+1,width,height:1}});
    await stripe.evaluate(el=>el.remove());
    const samples=await page.evaluate(async ({src,fade})=>{
      const img=new Image();
      img.src=src;await img.decode();
      const canvas=document.createElement('canvas');
      canvas.width=img.width;canvas.height=1;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0);
      const row=ctx.getImageData(0,0,img.width,1).data;
      return [0,.22*fade,.44*fade,.25].map(x=>{
        const i=Math.round(x*img.width);
        return [row[i*4],row[(img.width-1-i)*4]];
      });
    },{src:'data:image/png;base64,'+png.toString('base64'),fade});
    for(const [left,right] of samples)assert(Math.abs(left-right)<5,'Symmetric edge mask '+JSON.stringify(samples));
    if(full)assert(samples.every(([v])=>v>250),'Original image should not dim at either edge');
    else{
      const [[edge],[outer],[middle],[inner]]=samples;
      assert(edge<20&&outer>edge&&outer<55&&middle>65&&middle<185&&inner>250,JSON.stringify(samples));
    }
  }
  for(const [width,height] of [[1068,488],[768,488],[893,924],[893,892],[390,740],[2560,1440],[1360,850]]){
    await page.setViewportSize({width,height});
    await page.waitForTimeout(130);
    const hero=await current.boundingBox(),right=await side.boundingBox();
    const left=await gallery.locator('[data-slot="-1"]').boundingBox();
    assert(Math.abs(hero.x+hero.width/2-width/2)<1);
    assert(Math.min(right.x-hero.x-hero.width,hero.x-left.x-left.width)>hero.width*.2,'Tilted covers need space');
    assert(hero.y+hero.height<(await gallery.locator('nav').boundingBox()).y);
    if(width>=768&&width<=1068){
      assert(Math.abs(hero.width-200)<2&&Math.abs(hero.height-293)<2);
      await checkFade(false);
    }
    await shot('layout-'+width+'x'+height);
    if(width===2560){
      const track=gallery.locator('.gallery-track');
      const mask=()=>track.evaluate(el=>el.style.maskSize);
      const restingMask=await mask();
      assert.equal(parseFloat(restingMask),100);
      await keys('Space');await waitFor(0,'full');
      await page.waitForTimeout(650);
      const expandedMask=await mask();
      assert(parseFloat(expandedMask)>100);
      await checkFade(true);
      await keys('ArrowRight');await waitFor(1,'full');
      assert.equal(await mask(),expandedMask);
      await keys('ArrowLeft');await waitFor(0,'full');
      await keys('Escape');await waitFor(0);
      await page.waitForFunction(size=>document.querySelector('.gallery-track').style.maskSize===size,restingMask);
      await checkFade(false,.12);
      await page.waitForTimeout(400);
    }
  }
  await side.click();
  await waitFor(1,'full');
  await page.waitForTimeout(940);
  await shot('full');
  await checkNoTitles('02');
  await current.hover();
  assert.equal(await cursor(current.locator('.gallery-art')),'pointer');
  assert.deepEqual(await depth(gallery),singleDepth);
  await checkFade(true);
  await keys('ArrowLeft');await waitFor(0,'full');
  await checkKeyboardCover();
  await keys('ArrowLeft');await waitFor(6,'full');
  const original=last.assets[0].url;
  await page.waitForFunction(url=>document.querySelector('.gallery-item[data-current] img')?.src.endsWith(url),original);
  await page.waitForTimeout(960);
  const box=await current.boundingBox();
  assert(Math.abs(box.width/box.height-355/408)<.01);
  assert(box.height<=850&&box.width<=1360);
  await keys('Escape');await waitFor(6);
  await gallery.locator('[data-current][data-state="preview"]').waitFor();
  assert((await current.locator('img').getAttribute('src')).endsWith(first.assets[0].url));
  await gallery.getByRole('button',{name:'下一张'}).click();await waitFor(0);
  // At this width half a step is about 214 input pixels. A short scroll
  // or a paused drag should return to the current card, without a forced flip.
  await page.mouse.move(660,360);await page.mouse.wheel(205,0);
  await page.waitForTimeout(300);
  assert.equal(await gallery.getAttribute('data-index'),'0');
  await page.mouse.wheel(225,0);
  await waitFor(1);
  await page.waitForTimeout(760);
  await page.mouse.move(650,365);await page.mouse.down();
  await page.mouse.move(820,365,{steps:5});await page.waitForTimeout(150);
  await page.mouse.up();await page.waitForTimeout(250);
  assert.equal(await gallery.getAttribute('data-index'),'1');
  await page.mouse.move(860,365);await page.mouse.down();
  await page.mouse.move(410,365,{steps:15});await page.waitForTimeout(150);
  assert.equal(await cursor(gallery.locator('.gallery-track')),'grabbing');
  assert.equal(await cursor(current),'grabbing');
  await page.mouse.up();await waitFor(2);
  // Consecutive deltas can cross multiple images and reverse before settling.
  await page.mouse.wheel(500,0);await page.mouse.wheel(500,0);await waitFor(4);
  await page.mouse.wheel(-500,0);await page.mouse.wheel(-500,0);
  await page.waitForTimeout(300);await waitFor(2);
  await keys('Escape');await gallery.waitFor({state:'detached'});
  assert.deepEqual(await selected(),before);assert.equal(await camera(),transform);assert.equal(writes.length,previous);
  await pic('fox').click();await pic('hat').click({modifiers:['Shift']});await right('fox');
  await menu('browse').click();await waitFor(0);
  const covers=gallery.locator('.gallery-item');
  const prev=gallery.getByRole('button',{name:'上一张'}),next=gallery.getByRole('button',{name:'下一张'});
  const checkPair=async width=>{
    assert.equal(await covers.count(),2);
    const left=await gallery.locator('[data-slot="0"]').boundingBox(),right=await side.boundingBox();
    assert(left.x>0&&left.x+left.width<right.x&&right.x+right.width<width);
    assert(left.x+left.width/2<width/2&&right.x+right.width/2>width/2);
  };
  await page.waitForTimeout(240);await shot('pair-enter');
  await page.waitForTimeout(800);await checkPair(1360);await shot('pair');
  assert(await prev.isDisabled());
  await keys('ArrowRight');await waitFor(1);await checkKeyboardCover();
  await keys('ArrowLeft');await waitFor(0);
  await checkKeyboardCover();
  await next.click();await waitFor(1);assert(await next.isDisabled());
  await keys('ArrowRight');await waitFor(1);
  await keys('ArrowLeft');await waitFor(0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:740});
  await page.waitForTimeout(160);await shot('narrow');
  await checkPair(390);
  await current.hover();
  assert.equal(await hoverScale(),1);
  await page.mouse.move(350,300);await page.mouse.down();
  await page.mouse.move(10,300,{steps:3});await page.mouse.up();await waitFor(1);
  await page.mouse.wheel(0,1200);await page.waitForTimeout(200);
  await waitFor(1);await checkPair(390);
  await page.mouse.wheel(0,-1200);await waitFor(0);
  await page.waitForTimeout(200);
  await keys('End');await waitFor(1);
  await keys('Space');await waitFor(1,'full');
  await keys('ArrowRight');await waitFor(1,'full');assert.equal(await covers.count(),2);
  await keys('Home');await waitFor(0,'full');await keys('End');await waitFor(1,'full');
  await page.mouse.click(20,44);await waitFor(1);
  await gallery.locator('.preview-close').click();
  await gallery.waitFor({state:'detached'});
  assert.equal((await selected()).length,2);
  await page.setViewportSize({width:1360,height:850});
  for(const [i,id] of ['plush','sketch','drawing'].entries()){
    if(i===1)await page.setViewportSize({width:2000,height:1024});
    if(i<2)await page.emulateMedia({reducedMotion:'no-preference'});
    await pic(id).click({modifiers:['Shift']});await right('fox');await menu('browse').click();
    await waitFor(0);assert.equal(await covers.count(),i+3);assert(await prev.isDisabled());
    if(i===0){
      // Interrupt the entrance, then verify there is no delayed return to the first cover.
      await keys('ArrowRight');await waitFor(1);
      await keys('Space');await waitFor(1,'full');
      await page.waitForTimeout(1000);
      assert.equal(await gallery.getAttribute('data-index'),'1');
      const opened=await current.boundingBox();
      assert(Math.abs(opened.x+opened.width/2-680)<2);
      await page.emulateMedia({reducedMotion:'reduce'});
      await keys('Escape');await waitFor(1);
      await keys('Home');await waitFor(0);
    }
    if(i===1){
      // The short row is already centred at this width. Check the moving
      // covers, since the final positions alone cannot catch a crossover.
      const gap=await gallery.evaluate(async dialog=>{
        let smallest=Infinity;
        const cards=[...dialog.querySelectorAll('.gallery-item')];
        const start=performance.now();
        do{
          const boxes=cards.map(card=>card.getBoundingClientRect());
          for(let j=1;j<boxes.length;j++)smallest=Math.min(smallest,boxes[j].left-boxes[j-1].right);
          await new Promise(requestAnimationFrame);
        }while(performance.now()-start<950);
        return smallest;
      });
      assert(gap>0,'Four covers must remain in left-to-right order during entrance');
      await page.emulateMedia({reducedMotion:'reduce'});
    }
    await shot('row-'+(i+3));
    await keys('End');await waitFor(i+2);assert(await next.isDisabled());
    await keys('ArrowRight');await waitFor(i+2);assert.equal(await covers.count(),i+3);
    await keys('Escape');await gallery.waitFor({state:'detached'});
  }
  // Broken resources must not block other cards, even in large selections.
  const id='182bbccb-6d08-46f3-95c0-806d1392583e';
  const many=Array.from({length:40},(_,i)=>({...first,id:'entry'+i,title:'照片 '+i}));
  many[0].assets=[{key:'upload/missing',url:'/uploads/'+'a'.repeat(64)+'.png'}];
  for(const n of many.slice(2,8))n.assets=last.assets;
  const large={...board,lanes:[{...board.lanes[0],nodes:many}],
    selected:many.map(n=>({id:n.id,index:0})),
    positions:Object.fromEntries(many.map((n,i)=>[n.id,{x:110+i%4*260,y:150+Math.floor(i/4)*280}]))};
  await post('project-write',{id,name:'缺图测试',revision:0,board:large});
  await page.setViewportSize({width:1360,height:850});
  await page.goto(origin+'/?project='+id);
  await right('entry1');await menu('browse').click();
  await gallery.locator('[data-current][data-state="error"]').waitFor();
  assert((await gallery.locator('.gallery-item').count())<12);
  const mounted=await gallery.locator('.gallery-item').elementHandles();
  await keys('End');await waitFor(39);
  assert.equal(await current.getAttribute('aria-label'),'照片 39，第 40 张');
  await keys('ArrowRight');
  await gallery.locator('[data-current][data-state="error"]').waitFor();
  await keys('ArrowRight');await waitFor(1);
  // A continuous key repeat must not load every intervening original.
  await keys('Space');await waitFor(1,'full');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const upgrades=await gallery.evaluate(async dialog=>{
    const seen=new Set();
    const watch=new MutationObserver(records=>{
      for(const {target} of records)if(target.dataset.state==='upgrading')seen.add(target.dataset.slot);
    });
    watch.observe(dialog,{subtree:true,attributes:true,attributeFilter:['data-state']});
    for(let i=0;i<5;i++){
      dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    watch.disconnect();
    return seen.size;
  });
  assert.equal(upgrades,0);
  await waitFor(6,'full');
  await gallery.locator('[data-current][data-state="original"]').waitFor();
  assert((await current.locator('img').getAttribute('src')).endsWith(original));
  assert.equal(await current.getAttribute('aria-label'),'照片 6，第 7 张');
  assert(await Promise.all(mounted.map(el=>el.evaluate(node=>node.isConnected))).then(flags=>flags.every(Boolean)));
  await keys('Escape');await waitFor(6);
  await keys('Escape');await gallery.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log(personal?'personal':'team','PASS gallery, selection, order, originals, keyboard, drag, wheel, reduced motion, narrow layout and exit');
}finally{
  await browser?.close();
  if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}
  await rm(home,{recursive:true,force:true});
}
