// Run with node tests/sunburst-settings-smoke.mjs. Temporary board and mock key responses only.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'sunburst-settings-smoke-'));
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
  const errors=[],writes=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/coach-check',r=>r.fulfill({json:{enabled:false}}));
  await p.route('**/api/models',r=>r.fulfill({json:{models:[]}}));
  let configured=false;
  const gate=Promise.withResolvers(),disconnect=Promise.withResolvers();
  let failDisconnect=true,holdRead;
  await p.route('**/api/sunburst-key',async r=>{
    const {action,key}=r.request().postDataJSON();
    if(action==='get'&&holdRead)await holdRead.promise;
    if(action!=='get')writes.push(action);
    if(action==='save'){
      if(key==='invalid')return r.fulfill({status:400,json:{error:'密钥无效'}});
      assert.equal(key,'sk-fixture-only');
      await gate.promise;
      configured=true;
    }
    if(action==='remove'){
      if(failDisconnect)return r.fulfill({status:400,json:{error:'移除失败'}});
      await disconnect.promise;
      configured=false;
    }
    await r.fulfill({json:{configured,suffix:configured?'only':''}});
  });
  const gear=p.locator('#gear'),dialog=p.locator('#config'),key=p.locator('#fill');
  const button=p.locator('#confirm'),eye=p.locator('#eye');
  const backdrop=()=>button.evaluate(async el=>{
    const style=getComputedStyle(el);
    void style.backgroundColor;
    await Promise.all(el.getAnimations().map(animation=>animation.finished));
    return style.backgroundColor;
  });
  const idle='rgb(41, 41, 41)',hover='rgb(57, 57, 57)';
  async function checkHover(){
    await button.hover();
    assert.equal(await backdrop(),hover);
    assert.ok(await button.evaluate(el=>el.matches(':hover')));
  }
  async function checkLocked(){
    assert.ok(await key.isDisabled());
    const box=await key.boundingBox();
    await p.mouse.click(box.x+20,box.y+box.height/2);
    await p.keyboard.insertText('not editable');
    assert.ok(await key.evaluate(el=>document.activeElement!==el&&getComputedStyle(el).cursor!=='text'));
    assert.equal(await key.inputValue(),'');
    assert.equal(await button.getAttribute('aria-pressed'),'true');
  }
  const joined=()=>p.locator('#confirm .joined img').waitFor();
  async function drag(dx){
    const {x,y}=await button.boundingBox();
    await p.mouse.move(x+55,y+34);
    await p.mouse.down();
    await p.mouse.move(x+55+dx,y+34,{steps:8});
    await p.mouse.up();
  }
  await p.goto(base+'/?project=default');
  await p.locator('#boardLoad').waitFor({state:'hidden'});
  // Reverse the opening spring before its rows have entered. The dialog
  // must remain modal while it collapses and be clean on the next open.
  await p.evaluate(async()=>{
    document.querySelector('#gear').click();
    await new Promise(requestAnimationFrame);
    const d=document.querySelector('#config');
    window.enteringSettings=d.open&&!!d.style.clipPath&&d.querySelector('.intro').style.opacity==='0';
    document.querySelector('#cross').click();
    window.closingSettings=d.open&&d.inert&&!!d.style.clipPath;
  });
  assert.ok(await p.evaluate(()=>window.enteringSettings&&window.closingSettings));
  await dialog.waitFor({state:'hidden'});
  await gear.click();
  await p.waitForFunction(()=>!document.querySelector('#fill').readOnly);
  assert.ok(await button.isEnabled());
  await p.evaluate(()=>document.fonts.ready);
  await p.waitForFunction(()=>!document.querySelector('#config').style.clipPath);
  assert.ok(await dialog.evaluate(el=>!el.inert&&[...el.querySelectorAll('.line,.intro,#getKey,#keybox,.actions')]
    .every(row=>!row.style.opacity&&!row.style.transform)));
  const box=await dialog.boundingBox();
  assert.equal(box.width,514);assert.equal(box.height,367);
  const palette=await dialog.evaluate(el=>{
    const panel=getComputedStyle(el),field=getComputedStyle(el.querySelector('#keybox'));
    return [panel.backgroundColor,panel.color,panel.boxShadow,field.backgroundColor,
      getComputedStyle(el.querySelector('.intro p')).color,getComputedStyle(el.querySelector('#getKey')).color,
      getComputedStyle(el.querySelector('#fill'),'::placeholder').color];
  });
  assert.deepEqual(palette,[
    'rgb(21, 21, 21)','rgb(238, 238, 238)',
    'rgb(34, 34, 34) 0px 0px 0px 1.2px inset, rgba(0, 0, 0, 0.5) 0px 6px 24px 0px',
    'rgb(27, 27, 27)','rgb(170, 170, 176)','rgb(121, 179, 255)','rgb(147, 147, 147)'
  ]);
  assert.equal(await dialog.locator('.line').evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
  const keybox=p.locator('#keybox');
  assert.ok(await key.evaluate(el=>document.activeElement===el));
  const focusColor=await keybox.evaluate(el=>getComputedStyle(el).borderColor);
  assert.equal(await backdrop(),idle);
  await checkHover();
  await button.click();
  const shake=await keybox.evaluate(async el=>{
    const motion=el.getAnimations()[0];
    const frames=motion.effect.getKeyframes().map(f=>f.transform);
    await motion.finished;
    return {frames,rest:getComputedStyle(el).transform};
  });
  assert.ok(shake.frames.some(t=>t.includes('translateX(-')));
  assert.ok(shake.frames.some(t=>/translateX\([1-9]/.test(t)));
  assert.equal(shake.rest,'none');
  assert.equal(await keybox.evaluate(el=>getComputedStyle(el).borderColor),focusColor);
  assert.ok(await key.evaluate(el=>document.activeElement===el));
  assert.equal(await key.getAttribute('aria-invalid'),'true');
  assert.equal(await dialog.locator('#note').textContent(),'');
  await key.fill('   ');
  await key.press('Enter');
  assert.equal(await key.getAttribute('aria-invalid'),'true');
  assert.deepEqual(writes,[]);
  await p.mouse.move(0,0);
  await key.fill('invalid');
  assert.equal(await key.getAttribute('aria-invalid'),null);
  await checkHover();
  await p.mouse.move(0,0);
  assert.equal(await backdrop(),idle);
  await eye.click();
  assert.equal(await key.getAttribute('type'),'text');
  await eye.click();
  await key.press('Enter');
  await dialog.getByText('密钥无效').waitFor();
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  await key.fill('sk-fixture-only');
  await drag(8);
  assert.deepEqual(writes,['save']);
  await drag(55);
  await p.locator('#confirm[aria-busy=true]').waitFor();
  assert.equal(await button.locator('.plug-label span').first().textContent(),'Checking…');
  assert.equal(await backdrop(),idle);
  await p.keyboard.press('Escape');
  assert.ok(await dialog.isVisible());
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  await p.evaluate(()=>{
    const flash=document.querySelector('#confirm .flash');
    window.sawSpark=false;
    new MutationObserver(()=>{if(Number(flash.style.opacity)>0)window.sawSpark=true})
      .observe(flash,{attributeFilter:['style']});
  });
  gate.resolve();
  await joined();
  assert.ok(await p.evaluate(()=>window.sawSpark));
  assert.ok(await button.evaluate(el=>el.matches(':hover')));
  assert.equal(await backdrop(),hover);
  assert.equal(await button.locator('.plug-label span').last().evaluate(el=>getComputedStyle(el).color),'rgb(50, 221, 130)');
  await p.mouse.move(0,0);
  assert.equal(await key.inputValue(),'');
  assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.ok(await dialog.locator('img').evaluateAll(images=>images.length===5&&images.every(i=>i.naturalWidth)));
  await eye.click();
  assert.match(await key.getAttribute('placeholder'),/only$/);
  await checkLocked();
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  // A slow read must not delay the controls or briefly show a disconnected plug.
  holdRead=Promise.withResolvers();
  const entry=await p.evaluate(async()=>{
    document.querySelector('#gear').click();
    const dialog=document.querySelector('#config');
    const rows=[...dialog.querySelectorAll('.line,.intro,#getKey,#keybox,.actions')];
    const frames=[];
    while(dialog.style.clipPath){
      frames.push(rows.map(row=>Number(getComputedStyle(row).opacity)));
      if(frames.at(-1).at(-1)>=.85)break;
      await new Promise(requestAnimationFrame);
    }
    return frames;
  });
  // Each row should visibly lead the next, with overlapping fades even on a slow read.
  for(let i=0;i<4;i++){
    assert.ok(entry.some(frame=>frame[i]-frame[i+1]>.2),'distinct stagger after row '+i);
    assert.ok(entry.some(frame=>frame[i]<.95&&frame[i+1]>.2),'overlapping entrance after row '+i);
  }
  await p.waitForFunction(()=>!document.querySelector('#config').style.clipPath);
  assert.ok(await keybox.isVisible()&&await button.isVisible());
  assert.ok(await button.isDisabled());
  assert.ok(await button.locator('.plug').isHidden()&&await button.locator('.plug-label').isHidden());
  assert.equal(await keybox.evaluate(el=>getComputedStyle(el).borderColor),'rgb(57, 57, 57)');
  assert.ok(await key.isDisabled());
  assert.equal((await dialog.boundingBox()).height,box.height);
  await p.evaluate(()=>{
    window.flashed=false;
    const d=document.querySelector('#config'),button=d.querySelector('#confirm');
    function observe(){
      if(document.activeElement===d.querySelector('#fill') ||
         (getComputedStyle(button.querySelector('.plug')).visibility==='visible'&&button.ariaPressed!=='true'))window.flashed=true;
      if(d.open&&(button.ariaBusy==='true'||d.style.clipPath))requestAnimationFrame(observe);
    }
    observe();
  });
  holdRead.resolve();
  holdRead=null;
  await joined();
  assert.ok(await dialog.evaluate(el=>!el.style.clipPath&&!el.querySelector('.actions').style.transform));
  assert.equal(await p.evaluate(()=>window.flashed),false);
  await checkLocked();
  await p.mouse.move(0,0);
  await checkHover();
  await drag(-54);
  await dialog.getByText('移除失败').waitFor();
  await joined();
  await checkLocked();
  failDisconnect=false;
  await button.click();
  await p.locator('#confirm[aria-busy=true][aria-pressed=false]').waitFor();
  assert.equal(await button.locator('.plug-label span').first().textContent(),'Connect');
  assert.equal(await dialog.locator('.actions button').count(),1);
  assert.equal(await dialog.locator('#note').textContent(),'');
  assert.equal((await dialog.boundingBox()).height,box.height);
  assert.equal(await backdrop(),idle);
  assert.ok(await button.isDisabled());
  disconnect.resolve();
  await p.locator('#confirm[aria-busy=false]').waitFor();
  assert.ok(await key.isEditable());
  assert.ok(await button.isEnabled());
  assert.deepEqual(writes,['save','save','remove','remove']);
  await p.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.ok(await gear.evaluate(el=>el===document.activeElement));
  await p.setViewportSize({width:360,height:650});
  await p.emulateMedia({reducedMotion:'reduce'});
  await gear.click();
  assert.ok(await dialog.evaluate(el=>el.open&&!el.style.clipPath&&!el.querySelector('.actions').style.transform));
  await p.waitForFunction(()=>!document.querySelector('#fill').readOnly);
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  await button.click();
  assert.equal(await key.getAttribute('aria-invalid'),'true');
  assert.equal(await keybox.evaluate(el=>el.getAnimations().length),0);
  assert.equal(await keybox.evaluate(el=>getComputedStyle(el).borderColor),focusColor);
  await key.fill('sk-fixture-only');
  await button.click();
  await joined();
  assert.ok(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth));
  await checkLocked();
  await checkHover();
  assert.equal(await button.evaluate(el=>el.getAnimations().length),0);
  await drag(-8);
  assert.ok(await button.isVisible());
  await button.click();
  await p.locator('#confirm[aria-busy=false][aria-pressed=false]').waitFor();
  assert.equal(await dialog.locator('#note').textContent(),'');
  assert.deepEqual(writes,['save','save','remove','remove','save','remove']);
  assert.ok(await button.isEnabled());
  assert.equal(await button.evaluate(el=>el.style.transform),'');
  await p.locator('#cross').click();
  await p.setViewportSize({width:1080,height:800});
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.locator('#blank').click();
  await p.locator('#newNode').click();
  await p.locator('#imageMode').click();
  await p.locator('#composerPicker [data-value=sunburst]').click();
  await key.waitFor();
  await key.fill('sk-fixture-only');
  await button.click();
  await p.locator('#confirm[aria-pressed=true]').waitFor();
  await dialog.waitFor({state:'hidden'});
  await p.locator('#composerPicker #imageQuality').waitFor();
  assert.ok(await p.locator('#imageBilling').isVisible());
  assert.deepEqual(writes,['save','save','remove','remove','save','remove','save']);
  assert.deepEqual(errors,[]);
  console.log('PASS settings motion, reversal, focus return, border, sustained hover, shake and focus, key validation, plug drag, locked key, one-click disconnect, rollback, narrow layout, reduced motion and return to image quality');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  await rm(root,{recursive:true,force:true});
}
