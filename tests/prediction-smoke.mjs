// Run with node tests/prediction-smoke.mjs. Synthetic history and a temporary board only.
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'prediction-smoke-'));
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
  const id='00000000-0000-4000-8000-000000000001',turnId='00000000-0000-4000-8000-000000000002';
  const hint='那就把转场往后移 4 帧，音轨不动，先给我看开头 6 秒的预览。';
  const node={id:'one_'+turnId+'#a',turnId,kind:'assistantText',status:'completed',title:'Codex · 回复',prompt:'',reply:'可以。转场比鼓点早了 4 帧，向后移 4 帧即可对齐，不用改音轨。',assets:[]};
  const lane={id:'one',kind:'real',title:'视频剪辑',code:'A',threadId:id,grid:true,lastRunAt:Date.now(),
    clarificationsSynced:true,origin:{x:60,y:120},nodes:[node]};
  const board={lanes:[lane],selected:[],positions:{},prompt:'',camera:{x:80,y:60,z:1}};
  assert.equal((await api('write',{id:'default',name:'输入建议验证',revision:0,board})).status,200);
  const request=key=>fetch(base+'/api/composer-prediction',{method:'POST',headers:{'x-board-token':key,'content-type':'application/json'},body:JSON.stringify({id,turnId})});
  assert.equal((await request('invalid')).status,403);
  assert.equal((await (await request(token)).json()).text,null);
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  p.setDefaultTimeout(5000);
  const errors=[],sends=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  p.on('request',r=>{if(/\/api\/(text|generate|steer)$/.test(r.url()))sends.push(r.url());});
  await p.route('**/api/coach-check',r=>r.fulfill({json:{enabled:true,empty:true}}));
  const model={id:'test',name:'测试模型',isDefault:true,fast:true,images:true,defaultEffort:'medium',
    efforts:['low','medium','high','xhigh','max','ultra','persistent']};
  await p.route('**/api/models',r=>r.fulfill({json:{models:[model]}}));
  await p.route('**/api/composer-model',r=>r.fulfill({json:{model:model.id,effort:'high'}}));
  await p.route('**/api/turn-activity',r=>r.fulfill({json:{turns:{[id]:{id:turnId,status:'completed',observedAt:Date.now()}}}}));
  const history={nodes:[{...node,eventId:'a'}],turnStates:[{id:turnId,status:'completed'}]};
  await p.route('**/api/history',r=>r.fulfill({json:history}));
  await p.route('**/app.js*',async r=>{
    const response=await r.fetch();
    await r.fulfill({response,body:await response.text()+`
      window.startTest=()=>beginDraft({x:500,y:120},[],null,state.lanes[0].nodes[0].id);
      window.draftContent=()=>state.prompt;
      window.setTestZoom=z=>{camera.z=z;syncCamera();};
      window.photoAsset=()=>sample("fox");
      window.addFixture=history=>{
        Object.assign(camera,{x:80,y:60,z:1});
        Object.assign(state.draft,{x:720,y:120});
        syncCamera();
        mapHistory(state.lanes[0],history);
        renderBoard();renderPanel();
      };`});
  });
  let count=0,candidate=hint,delay=0;
  await p.route('**/api/composer-prediction',async r=>{
    const b=r.request().postDataJSON();assert.deepEqual(b,{id,turnId});count++;
    const text=candidate;
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    await r.fulfill({json:{...b,text}}).catch(()=>{});
  });
  await p.goto(base+'/?project=default',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.startTest);
  await p.evaluate(()=>window.startTest());
  const input=p.locator('#prompt'),button=p.locator('#acceptPrediction'),send=p.locator('#run');
  const line=p.locator('#predictionLine'),copy=p.locator('#predictionText');
  const visible=()=>button.waitFor({state:'visible'});
  await visible();
  const field=p.locator('#promptField');
  assert.equal(await field.getAttribute('data-prediction'),'offered');
  assert.equal(await field.evaluate(el=>getComputedStyle(el).display),'grid');
  assert.equal(await copy.textContent(),hint);
  assert.ok(await button.evaluate(el=>el.parentElement.id==='predictionLine'&&el.textContent==='Tab'));
  assert.equal(await input.getAttribute('placeholder'),hint);
  assert.equal(await input.inputValue(),'');
  assert.equal(await p.evaluate(()=>window.draftContent()),'');
  assert.ok(await send.isDisabled());
  if(process.env.PREDICTION_SCREENSHOT)await p.locator('#composer').screenshot({path:process.env.PREDICTION_SCREENSHOT});
  const modelButton=p.locator('#modelChoice'),range=p.locator('#effortRange');
  await p.waitForFunction(()=>document.querySelector('#modelChoiceName').textContent==='测试模型'&&document.querySelector('#modelChoiceEffort').textContent==='高');
  assert.ok(await modelButton.locator('svg').isVisible());
  assert.equal((await modelButton.textContent()).trim(),'测试模型 高');
  assert.ok(!await modelButton.evaluate(el=>el.classList.contains('fast-turn')));
  await p.route('**/api/composer-plugins',r=>r.fulfill({json:{items:[]}}));
  await p.emulateMedia({reducedMotion:'no-preference'});
  const tools=p.locator('#draftTools');
  await p.locator('#draftAdd').click();
  assert.ok(await tools.evaluate(el=>el.style.clipPath&&el.querySelector('button').style.transform));
  await p.keyboard.press('Escape');
  assert.ok(await tools.evaluate(el=>el.inert));
  await tools.waitFor({state:'hidden'});
  await modelButton.click();
  const bolts=()=>p.evaluate(()=>['effortFast','modelChoice'].map(id=>
    getComputedStyle(document.querySelector('#'+id+' svg')).fill));
  const off=await bolts();
  assert.equal(off[0],off[1]);
  for(const colorScheme of ['light','dark']){
    await p.emulateMedia({colorScheme});
    assert.deepEqual(await p.locator('#effortPop').evaluate(el=>{
      const style=getComputedStyle(el);
      return [style.colorScheme,style.backgroundColor];
    }),['dark','rgb(34, 34, 36)']);
  }
  await p.emulateMedia({colorScheme:null});
  assert.equal(await range.inputValue(),'3');
  assert.equal(await p.locator('#effortDots b').count(),5);
  const beam=p.locator('.composer-beam [data-beam]');
  const light=p.locator('#ultraLight');
  const expectBeam=async ultra=>{
    await p.waitForFunction(ultra=>{
      const light=document.getElementById('ultraLight');
      const beam=document.querySelector('.composer-beam .composer-beam-surface[data-beam]');
      if(getComputedStyle(light).opacity!==(ultra?'1':'0'))return false;
      if(ultra)return !beam;
      return beam && !beam.getAnimations().some(a=>a.playState==='running');
    },ultra);
    if(ultra){
      const [inset,height,pointer]=await light.evaluate(el=>{
        const r=el.getBoundingClientRect(),form=document.getElementById('composer').getBoundingClientRect();
        return [form.bottom-r.bottom,r.height,getComputedStyle(el).pointerEvents];
      });
      assert.ok(Math.abs(inset)<1);
      assert.equal(height,100);
      assert.equal(pointer,'none');
    }else{
      assert.match(await beam.evaluate(el=>getComputedStyle(el,'::before').maskImage),/52px/);
    }
  };
  await expectBeam(false);
  const effortStyle=()=>p.evaluate(()=>({
    color:getComputedStyle(document.querySelector('#effortName')).color,
    fill:getComputedStyle(document.querySelector('.effort-fill')).backgroundImage
  }));
  const normal=await effortStyle();
  for(const [i,label] of ['轻度','中','高','极高','Ultra'].entries()){
    await range.press(i?'ArrowRight':'Home');
    assert.equal(await p.locator('#effortName').textContent(),label);
    assert.equal(await p.locator('#modelChoiceEffort').textContent(),label);
    assert.equal(await range.getAttribute('aria-valuetext'),label);
    await expectBeam(label==='Ultra');
  }
  assert.equal(await p.locator('#textEffort').inputValue(),'max');
  const ultra=await effortStyle();
  assert.notEqual(ultra.color,normal.color);
  assert.match(ultra.fill,/linear-gradient/);
  await p.emulateMedia({reducedMotion:'reduce'});
  await beam.waitFor({state:'detached'});
  await expectBeam(true);
  assert.equal(await light.evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
  await p.emulateMedia({reducedMotion:'no-preference'});
  await expectBeam(true);
  await range.press('ArrowLeft');
  await expectBeam(false);
  assert.deepEqual(await effortStyle(),normal);
  await range.press('End');
  await expectBeam(true);
  await p.locator('#effortFast').click();
  assert.equal(await p.locator('#effortFast').getAttribute('aria-pressed'),'true');
  const on=await bolts();
  assert.equal(on[0],on[1]);
  assert.notEqual(on[0],off[0]);
  await expectBeam(true);
  await p.locator('#effortReset').click();
  await expectBeam(false);
  assert.deepEqual(await effortStyle(),normal);
  assert.deepEqual(await bolts(),off);
  assert.equal(await p.locator('#effortFast').getAttribute('aria-pressed'),'false');
  assert.equal(await p.locator('#textEffort').inputValue(),'');
  assert.equal(await range.inputValue(),'3');
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('#effortPop').isHidden());
  await input.press('Shift+Tab');assert.equal(await input.inputValue(),'');
  const reveal=p.locator('#promptField[data-prediction="accepting"] #predictionLine');
  assert.equal(await reveal.count(),0);
  await p.emulateMedia({reducedMotion:'no-preference'});
  await p.evaluate(()=>document.addEventListener('keydown',()=>{
    for(const a of document.querySelector('#predictionLine').getAnimations({subtree:true})){
      a.pause();a.currentTime=220;
    }
  },{once:true}));
  await input.focus();await input.press('Tab');
  assert.equal(await input.inputValue(),hint);
  assert.equal(await p.evaluate(()=>window.draftContent()),hint);assert.ok(await send.isEnabled());
  assert.ok(await button.isDisabled());
  assert.equal(await reveal.count(),1);
  assert.equal(await input.evaluate(el=>getComputedStyle(el).color),'rgba(0, 0, 0, 0)');
  assert.equal(await copy.textContent(),hint);
  const [left,right,jump,blur,opacity]=await copy.evaluate(layer=>[
    getComputedStyle(layer.firstElementChild).color,
    getComputedStyle(layer.lastElementChild).color,
    parseFloat(getComputedStyle(layer.children[10]).top),
    getComputedStyle(layer.lastElementChild).filter,
    Number(getComputedStyle(layer.lastElementChild).opacity)
  ]);
  assert.equal(left,'rgb(238, 238, 238)');assert.equal(right,'rgb(137, 137, 137)');
  assert.ok(jump < -1);
  assert.equal(blur,'blur(3.5px)');
  assert.ok(opacity<.2);
  await p.keyboard.insertText('继续');
  assert.equal(await input.inputValue(),hint+'继续');
  assert.equal(await field.getAttribute('data-prediction'),null);
  assert.ok(await line.isHidden());
  assert.equal(await reveal.count(),0);
  await p.emulateMedia({reducedMotion:'reduce'});
  await input.fill('');await visible();
  assert.equal(await line.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await input.press('Tab');
  assert.equal(await input.inputValue(),hint);assert.equal(await reveal.count(),0);
  await p.emulateMedia({reducedMotion:'no-preference'});
  await input.fill('');await visible();
  await input.dispatchEvent('compositionstart');
  assert.ok(await button.isHidden());await input.press('Tab');assert.equal(await input.inputValue(),'');
  await input.dispatchEvent('compositionend');await visible();
  await input.fill('自己输入');await input.press('Tab');assert.equal(await input.inputValue(),'自己输入');
  delay=500;
  await input.fill('');
  await p.waitForRequest('**/api/composer-prediction');
  const route=p.locator('#draftRoute select');
  await route.selectOption('fork',{force:true});
  await p.waitForTimeout(660);
  assert.ok(await button.isHidden());assert.notEqual(await input.getAttribute('placeholder'),hint);
  const previous=count;
  await route.selectOption('new',{force:true});await p.waitForTimeout(320);assert.equal(count,previous);
  candidate=null;delay=0;
  await route.selectOption('continue',{force:true});await p.waitForTimeout(400);
  assert.equal(count,previous+1);assert.equal(await input.getAttribute('placeholder'),'输入想接着聊的内容…');
  await p.locator('#dismiss').click();
  await p.setViewportSize({width:490,height:750});
  candidate='Please check the English copy and the Tab shortcut. 再比较深色模式和浅色模式下的预览，保留原来的交互动效。';
  await p.evaluate(()=>window.startTest());await visible();
  assert.equal(await input.getAttribute('placeholder'),candidate);
  assert.equal(await input.inputValue(),'');
  await line.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.finish()));
  assert.ok(await button.evaluate(el=>{
    const b=el.getBoundingClientRect(),last=el.previousElementSibling.lastElementChild.getBoundingClientRect();
    return b.left>=last.right&&b.left-last.right<20&&Math.abs(last.top-b.top)<8&&b.right<=el.parentElement.getBoundingClientRect().right;
  }));
  await button.click();assert.equal(await input.inputValue(),candidate);
  await reveal.waitFor({state:'detached'});
  assert.ok(await line.isHidden());
  assert.equal(await input.evaluate(el=>el.selectionStart),candidate.length);
  assert.deepEqual(sends,[]);assert.deepEqual(errors,[]);
  console.log('PASS: Ultra beam, authenticated endpoint, inline key, spring, reduced motion, interrupted acceptance, Tab, IME, Shift+Tab, stale response, fork, new chat, no hint, narrow screen, no send');
  await p.setViewportSize({width:1440,height:900});
  await p.route('**/api/expansion-preview',r=>r.fulfill({json:{width:255,height:203}}));
  const requests=[];
  await p.route('**/api/text',r=>{
    requests.push(r.request().postDataJSON());
    return r.fulfill({status:400,json:{error:'隔离验证，未实际发送'}});
  });
  // Keep the editor's source in the periodic history refresh during longer motion checks.
  history.nodes.push({eventId:'photo',turnId,kind:'generatedImage',title:'狐狸',status:'completed',
    assets:[await p.evaluate(()=>window.photoAsset())],prompt:'',reply:''});
  await p.evaluate(data=>{window.originalFrame=document.querySelector('#composerFrame');window.addFixture(data);},history);
  const photo=p.locator('.card[data-node$="#photo"] .pic img').first();
  const editor=p.locator('.image-editor');
  const openPhoto=async()=>{
    await photo.dblclick();
    await editor.locator('#prompt:enabled').waitFor();
    assert.ok(await p.evaluate(()=>window.originalFrame===document.querySelector('.image-editor #composerFrame')));
    assert.equal(await input.inputValue(),'');
    assert.ok(await editor.locator('#voiceInput').isVisible());
  };
  // Compare the actual rendered boxes, including transforms, with one line and one reference.
  const geometry=()=>p.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return ['#composerFrame','#prompt','#draftAdd','#run'].map(selector=>{
      const {width,height}=document.querySelector(selector).getBoundingClientRect();
      return [width,height].map(n=>Math.round(n*10)/10);
    });
  });
  const keyReady=Promise.withResolvers();
  let keyReads=0;
  await p.route('**/api/sunburst-key',async route=>{
    keyReads++;
    await keyReady.promise;
    await route.fulfill({json:{configured:true,suffix:'test'}});
  });
  async function checkPickerSelection(menu){
    await p.keyboard.press('ControlOrMeta+a');
    assert.doesNotMatch(await p.evaluate(()=>getSelection().toString()),/默认生图|API 生图|生成画质/);
    await p.evaluate(()=>getSelection().removeAllRanges());
    // Start inside the padding, outside the option's mousedown handler.
    const {x,y,width,height}=await menu.boundingBox();
    await p.mouse.move(x+42,y+4);
    await p.mouse.down();
    await p.mouse.move(x+width-42,y+height-4,{steps:8});
    await p.mouse.up();
    assert.equal(await p.locator('#imageMode').getAttribute('aria-expanded'),'true');
    assert.equal(await p.evaluate(()=>getSelection().toString()),'');
  }
  async function checkPromptSelection(){
    const {x,y}=await input.boundingBox();
    await p.mouse.move(x+2,y+9);
    await p.mouse.down();
    await p.mouse.move(x+43,y+9,{steps:6});
    await p.mouse.up();
    const selected=await input.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd));
    assert.ok(selected.length>0&&selected.length<(await input.inputValue()).length);
    // Observe the browser's copy command after the app handles it, without
    // overwriting the user's clipboard when running the test.
    await p.evaluate(()=>{
      window.addEventListener('copy',event=>{
        window.promptCopy={id:event.target.id,text:getSelection().toString(),blocked:event.defaultPrevented};
        event.preventDefault();
      },{once:true});
    });
    await input.press('ControlOrMeta+c');
    assert.deepEqual(await p.evaluate(()=>window.promptCopy),{id:'prompt',text:selected,blocked:false});
    await input.press('ControlOrMeta+a');
    assert.equal(await input.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),await input.inputValue());
    await input.press('ArrowRight');
  }
  async function checkImageMenu(exercise=false,testSelection=false){
    const icon=p.locator('#imageMode'),menu=p.locator('#composerPicker.image-options');
    await icon.click();
    await menu.waitFor();
    const anchor=await icon.boundingBox(),box=await menu.boundingBox();
    assert.ok(Math.abs(anchor.y-box.y-box.height-3)<1,'Image menu should sit directly above the icon');
    assert.ok(box.x<=anchor.x+1&&box.x+box.width>=anchor.x+anchor.width-1);
    if(exercise){
      await p.waitForFunction(()=>!document.querySelector('#composerPicker .picker-surface').style.clipPath);
      const quality=menu.locator('#imageQuality'),apiRow=menu.locator('[data-value=sunburst]');
      const native=menu.locator('[data-value=codex]');
      // First open has no key status yet. Selection must paint without waiting
      // and a late response must not override the user's next choice.
      if(exercise==='cold'){
        await apiRow.click();
        await quality.waitFor();
        assert.match(await apiRow.innerText(),/正在读取/);
        await native.click();
        keyReady.resolve();
        await menu.waitFor({state:'hidden'});
        assert.ok(await p.locator('#imageBilling').isHidden());
        await icon.click();
      }
      await apiRow.click();
      await quality.waitFor();
      await p.waitForFunction(()=>!document.querySelector('#composerPicker .picker-surface').style.clipPath&&
        !document.querySelector('#imageQuality').getAnimations().length);
      assert.equal(keyReads,1);
      const expanded=await menu.boundingBox();
      assert.equal(expanded.width,box.width);
      assert.ok(Math.abs(expanded.y+expanded.height-anchor.y+3)<1);
      if(testSelection)await checkPickerSelection(menu);
      // Reverse an in-flight close with the same trigger. The footer should
      // reopen with the rest of the menu, without leaving a stale clip.
      if(exercise==='cold'){
        await icon.evaluate(async button=>{
          button.click();
          await new Promise(requestAnimationFrame);
          button.click();
        });
        await p.waitForFunction(()=>!document.querySelector('#composerPicker').style.clipPath);
        assert.ok(await quality.isVisible());
        assert.equal(await icon.getAttribute('aria-expanded'),'true');
      }
      await native.hover();
      assert.ok(await menu.evaluate(el=>{
        const [a,b]=el.querySelectorAll('.choice-row');
        return a.matches(':hover')&&b.ariaSelected==='true'&&
          getComputedStyle(a).borderRadius===getComputedStyle(b).borderRadius&&
          Math.abs(b.getBoundingClientRect().top-a.getBoundingClientRect().bottom-6)<.5;
      }));
      // Sample the animation itself. Checking the final hidden state alone
      // would miss a fully visible quality panel on a collapsed background.
      const motion=await native.evaluate(async row=>{
        const menu=row.closest('#composerPicker'),surface=menu.querySelector('.picker-surface');
        const detail=menu.querySelector('#imageQuality');
        row.click();
        const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
        let frames=0,leak=false;
        while(!menu.hidden&&frames<180){
          if(!surface.style.clipPath||menu.style.clipPath!==surface.style.clipPath)leak=true;
          frames++;
          await new Promise(requestAnimationFrame);
        }
        return {leak,hidden:menu.hidden&&detail.hidden,animated:reduced?frames===0:frames>1};
      });
      assert.deepEqual(motion,{leak:false,hidden:true,animated:true});
      await icon.click();
      assert.ok(await quality.isHidden());
    }
    await icon.press('Escape');
    await menu.waitFor({state:'hidden'});
    if(testSelection)await checkPromptSelection();
  }
  await input.fill('检查输入框比例');
  for(const zoom of [.8,.82,1]){
    await p.evaluate(z=>window.setTestZoom(z),zoom);
    const home=await geometry();
    if(zoom===.82)await p.emulateMedia({reducedMotion:'reduce'});
    await checkImageMenu(zoom===.8?'cold':true,zoom===1);
    await openPhoto();
    await input.fill('检查输入框比例');
    const image=await geometry();
    await checkImageMenu(true,zoom===1);
    if(zoom===.82)await p.emulateMedia({reducedMotion:'no-preference'});
    assert.deepEqual(image,home);
    assert.equal(image[0][0],Math.round(5700*zoom)/10);
    console.log('composer',zoom,home[0],image[0]);
    await p.locator('#dismiss').click();
    await editor.waitFor({state:'detached'});
    assert.equal(await input.inputValue(),'检查输入框比例');
  }
  await input.fill(candidate);
  await openPhoto();
  await visible();
  await input.press('Tab');
  assert.equal(await input.inputValue(),candidate);
  await p.locator('#draftAdd').click();
  await p.locator('#draftTools [data-action=plan]').click();
  assert.equal(await p.locator('#draftMode').isVisible(),true);
  await modelButton.click();
  await p.locator('#effortModel').click();
  await editor.locator('#composerPicker [data-value="test"]').click();
  await range.press('End');
  await p.locator('#effortFast').click();
  assert.equal(await p.locator('#modelChoiceEffort').textContent(),'Ultra');
  assert.ok(await editor.locator('#composerFrame[data-ultra] #ultraLight').isVisible());
  await range.press('Escape');
  await p.locator('#promptLibraryToggle').click();
  await editor.locator('#promptLibraryPicker').waitFor();
  await p.locator('#promptLibraryToggle').click();
  await input.fill('把背景换成清晨的草地，保留小狐狸的表情。');
  if(process.env.COMPOSER_PREVIEW){
    await p.waitForTimeout(750);
    await p.screenshot({path:process.env.COMPOSER_PREVIEW,clip:{x:360,y:132,width:720,height:768}});
  }
  await p.locator('#draftFiles').setInputFiles('assets/meadow.jpg');
  await editor.locator('.ref').nth(1).waitFor();
  await input.fill('参考 @');
  await editor.locator('#skillPicker .skill-option').nth(1).click();
  assert.equal(await input.inputValue(),'参考 @图2 ');
  await p.route('**/api/skills',r=>r.fulfill({json:{skills:[
    {name:'sketch',label:'草图',path:'/fixture/sketch/SKILL.md',source:'fixture',description:'测试技能'}
  ]}}));
  await input.pressSequentially('修改 @图1 的背景 $');
  await editor.locator('#skillPicker .skill-option').first().click();
  assert.ok((await input.inputValue()).endsWith('$sketch '));
  await input.press('Control+Enter');
  await editor.locator('.ie-status').filter({hasText:'隔离验证'}).waitFor();
  const edit=requests[0];
  assert.deepEqual(edit.skills,['/fixture/sketch/SKILL.md']);
  assert.equal(edit.threadId,id);assert.equal(edit.imageEdit,true);
  assert.equal(edit.model,'test');assert.equal(edit.effort,'max');
  assert.equal(edit.fast,true);assert.equal(edit.plan,true);
  assert.equal(edit.refs.length,2);assert.equal(edit.refs[0],'sample/fox');
  assert.ok(edit.prompt.includes('参考 第2张参考图 修改 第1张参考图 的背景'));
  await editor.locator('[data-tool=draw]').click();
  const canvasBox=await editor.locator('.ie-sheet canvas').boundingBox();
  await p.mouse.move(canvasBox.x+50,canvasBox.y+60);
  await p.mouse.down();await p.mouse.move(canvasBox.x+90,canvasBox.y+110,{steps:6});await p.mouse.up();
  await p.keyboard.press('Escape');
  await send.click();
  await editor.locator('.ie-status').filter({hasText:'隔离验证'}).waitFor();
  assert.equal(requests[1].refs.length,3);
  assert.equal(requests[1].refs[2],edit.refs[1]);
  assert.ok(requests[1].prompt.includes('参考 第3张参考图 修改 第1张参考图 的背景'));
  await p.locator('#dismiss').click();
  await editor.locator('.ie-discard [value=discard]').click();
  await editor.waitFor({state:'detached'});
  assert.ok(await p.locator('#viewport #composerFrame').isVisible());
  assert.equal(await input.inputValue(),candidate);
  assert.ok(await p.locator('#draftMode').isHidden());
  assert.equal(await p.locator('#effortFast').getAttribute('aria-pressed'),'false');
  await openPhoto();
  await editor.locator('[data-tool="upscale"]').click();
  assert.ok(await input.isHidden());
  await p.keyboard.press('Escape');await input.waitFor();
  await editor.locator('[data-tool="expand"]').click();
  assert.equal(await send.getAttribute('aria-label'),'生成扩图');
  await p.keyboard.press('Escape');
  await p.locator('#dismiss').click();
  await editor.waitFor({state:'detached'});
  await modelButton.click();
  await p.locator('body > #effortPop').waitFor();
  await range.press('Escape');
  await p.locator('#dismiss').click();
  await openPhoto();
  await p.setViewportSize({width:390,height:720});
  await input.fill('窄屏检查');
  await checkImageMenu(true);
  assert.ok(await p.locator('#composer').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await p.locator('#routeChoice').click();
  await editor.locator('#composerPicker [data-value="new"]').click();
  await p.locator('#draftAdd').click();
  await editor.locator('#draftTools [data-action=goal]').click();
  await p.locator('#draftObjective').fill('保留图中的小狐狸');
  await p.locator('#actionAccept').click();
  await p.locator('#draftMode').waitFor();
  // No microphone access. A delayed fake capture must stop when the form returns home.
  await p.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
      window.finishCapture=()=>resolve({getTracks:()=>[{stop(){window.captureStopped=true;}}]});
    });
  });
  await p.locator('#voiceInput').click();
  await p.waitForFunction(()=>window.finishCapture);
  await p.locator('#dismiss').click();
  await editor.waitFor({state:'detached'});
  await p.evaluate(()=>window.finishCapture());
  await p.waitForFunction(()=>window.captureStopped);
  assert.equal(await p.locator('#voiceInput').getAttribute('aria-pressed'),'false');
  assert.ok(await input.isHidden());
  assert.equal(requests.length,2);assert.deepEqual(errors,[]);
  console.log('PASS: shared image editor composer');
}finally{
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  await rm(root,{recursive:true,force:true});
}
