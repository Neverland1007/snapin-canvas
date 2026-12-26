// Run with node tests/reply-gallery-smoke.mjs. Use only disposable local fixtures.
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'reply-gallery-'));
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
  browser=await chromium.launch({channel:'chrome'});
  const desktop={width:1360,height:1120};
  const page=await browser.newPage({viewport:desktop,reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const errors=[],downloads=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('download',file=>downloads.push(file.suggestedFilename()));
  await mkdir(join(env.BOARD_UPLOAD_DIR,'artifacts'),{recursive:true});
  const images=[],attachments=[];
  const names=['原景精简','夜空留白','柔光纵深','清晨','初雪','霞光','星河','灯会'];
  for(const [i,name] of names.entries()){
    const width=i%2?160:90,height=i%2?90:160;
    const b64=await page.evaluate(([w,h,index])=>{
      const c=document.createElement('canvas');
      c.width=w;c.height=h;
      const ctx=c.getContext('2d');
      ctx.fillStyle='hsl('+index*43+' 80% 50%)';ctx.fillRect(0,0,w,h);
      return c.toDataURL().split(',')[1];
    },[width,height,i]);
    const bytes=Buffer.from(b64,'base64'),file=createHash('sha256').update(bytes).digest('hex')+'.png';
    await writeFile(join(env.BOARD_UPLOAD_DIR,file),bytes);
    const ref='/image-'+(i+1)+'.png',url='/uploads/'+file;
    attachments.push({ref,asset:{key:'upload/'+file,url,width,height}});
    images.push({bytes,url,link:'[方案'+'一二三四五六七八'[i]+' · '+name+']('+ref+')'});
  }
  const notes=Buffer.from('# 完整提示词'),md=createHash('sha256').update(notes).digest('hex')+'.md';
  await writeFile(join(env.BOARD_UPLOAD_DIR,'artifacts',md),notes);
  attachments.push({ref:'/notes.md',asset:{name:'notes.md',url:'/artifacts/'+md,ext:'md',size:notes.length}});
  const answer=(id,reply)=>({id,turnId:id,kind:'assistantText',title:'Codex · 回复',status:'completed',reply,assets:[],attachments});
  const nodes=[];
  for(let n=2;n<=8;n++){
    const lines=images.slice(0,n).map(({link},i)=>'- '+link+(n===2?'':' — 保留第'+(i+1)+'版的色彩。'));
    nodes.push(answer('list'+n,'已完成设计。\n\n'+lines.join('\n')+'\n\n**我最推荐第 '+n+' 版**，保留灯会氛围。\n\n[完整提示词](/notes.md)'));
  }
  const [a,b]=images.map(x=>x.link);
  nodes.push(answer('table','| 方案 | 设计思路 | 备注 |\n| --- | --- | --- |\n| '+a+' | 减少装饰 | [设计规范](https://example.org/) |\n| '+b+' | 突出人物 | 增加留白 |'));
  const fallback={
    single:[a,'[说明](/notes.md)'],
    duplicate:[a,'[另一版](/image-1.png)'],
    remote:['[参考一](https://example.org/a.png)','[参考二](https://example.org/b.png)'],
    mixed:[a,b,'以下是后续步骤。']
  };
  for(const [id,lines] of Object.entries(fallback))nodes.push(answer(id,'- '+lines.join('\n- ')));
  const positions=Object.fromEntries(nodes.map(({id},i)=>[id,{x:125+i%4*300,y:130+Math.floor(i/4)*320}]));
  const lane={id:'gallery',kind:'real',code:'A',title:'方案对比',nodes};
  const board={lanes:[lane],selected:[],prompt:'',camera:{x:0,y:0,z:1},positions};
  const write=await fetch(base+'/api/project-write',{method:'POST',headers:{'x-board-token':token,'content-type':'application/json'},
    body:JSON.stringify({id:'default',name:'方案对比',revision:0,board})});
  assert.equal(write.status,200);
  await page.route('**/api/coach-check',r=>r.fulfill({json:{enabled:true,empty:true}}));
  await page.goto(base+'/?project=default');
  const modal=page.locator('#modal[open]'),gallery=modal.locator('.reply-gallery');
  const choices=gallery.locator('.reply-choice');
  for(const id of ['list3','table']){
    const text=page.locator('#nodes .card[data-node="'+id+'"] .textpic');
    const paint=await text.evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).boxShadow]);
    assert.deepEqual(paint,['rgb(27, 27, 27)','rgb(48, 48, 48) 0px 0px 0px 1px']);
  }
  async function open(id,via='select'){
    const card=page.locator('#nodes .card[data-node="'+id+'"]');
    if(via==='space'){await card.focus();await page.keyboard.press('Space');}
    else if(via==='more')await card.locator('[data-detail]').click();
    else {
      await card.locator('.textpic').click();
      assert.equal(await modal.count(),0);
      assert.equal(await page.locator('#nodes .card.selected').getAttribute('data-node'),id);
      await page.keyboard.press('Space');
    }
    await modal.locator('[data-detail-node="'+id+'"]').waitFor();
  }
  async function close(){
    await page.keyboard.press('Escape');
    await modal.waitFor({state:'hidden'});
  }
  async function checkGallery(n){
    assert.equal(await gallery.count(),1);
    assert.equal(await choices.count(),n);
    const columns=await gallery.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(columns,n<=4?n:n<=6?3:4);
    for(let i=0;i<n;i++){
      const choice=choices.nth(i);
      assert.ok((await choice.innerText()).includes(names[i]));
      await choice.locator('img').evaluate(img=>img.decode());
      for(const selector of ['a.detail-file[download]','a.reply-download[download]']){
        const link=choice.locator(selector);
        assert.equal(await link.evaluate(el=>el.href),base+images[i].url);
        assert.equal(await link.getAttribute('download'),'image-'+(i+1)+'.png');
      }
    }
    const [first,second]=await choices.evaluateAll(els=>els.map(el=>el.getBoundingClientRect()));
    assert.ok(Math.abs(first.top-second.top)<2 && second.left>=first.right,'方案应并排可见');
  }
  for(let n=2;n<=8;n++){
    await open('list'+n);
    await checkGallery(n);
    assert.equal(await gallery.locator('.choice-star').count(),1);
    assert.equal(await choices.last().locator('.choice-star').count(),1);
    assert.match(await modal.innerText(),/保留灯会氛围/);
    assert.equal(await modal.locator('a.detail-file[download="notes.md"]').count(),1);
    if(n>2)assert.ok((await choices.last().innerText()).includes('保留第'+n+'版的色彩'));
    if(n===3){
      const choice=choices.nth(1);
      await choice.locator('img').click();
      const viewer=page.locator('.image-viewer[open]');
      await viewer.locator('img').evaluate(img=>img.decode());
      assert.equal(await viewer.locator('img').getAttribute('src'),images[1].url);
      await viewer.locator('.preview-close').click();
      await viewer.waitFor({state:'detached'});
      assert.deepEqual(downloads,[]);
      const [download]=await Promise.all([page.waitForEvent('download'),choice.locator('a.reply-download').click()]);
      assert.deepEqual(await readFile(await download.path()),images[1].bytes);
      assert.deepEqual(downloads,['image-2.png']);
    }
    if(n===8){
      const jump=modal.locator('.gallery-jump');
      await page.setViewportSize({width:1170,height:620});
      await jump.waitFor();
      assert.equal(await jump.textContent(),'查看附件');
      await jump.click();
      await page.waitForFunction(()=>document.querySelector('.gallery-jump')?.textContent==='回到开头');
      await jump.click();
      await page.waitForFunction(()=>document.querySelector('#modal .detail-scroll').scrollTop===0);
      await page.setViewportSize({width:390,height:690});
      assert.equal(await gallery.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),2);
      for(const el of [modal,modal.locator('.detail-scroll'),gallery]){
        assert.ok(await el.evaluate(e=>e.scrollWidth<=e.clientWidth+1 && e.getBoundingClientRect().right<=innerWidth+1),'移动端横向溢出');
      }
      assert.ok(await modal.locator('.detail-scroll').evaluate(e=>{
        e.scrollTop=e.scrollHeight;
        return e.scrollTop>0 && e.getBoundingClientRect().bottom<=innerHeight+1;
      }),'八张方案可在弹窗内滚动');
    }
    await close();
    if(n===8)await page.setViewportSize(desktop);
  }
  for(const via of ['space','more']){
    await open('list3',via);
    await checkGallery(3);
    await close();
  }
  await open('table');
  await checkGallery(2);
  assert.equal(await gallery.locator('.choice-star').count(),0);
  const content=await modal.innerText();
  for(const text of ['减少装饰','突出人物','增加留白','设计规范'])assert.ok(content.includes(text));
  assert.ok(await modal.locator('a[href="https://example.org/"]').first().isVisible());
  await close();
  for(const [id,lines] of Object.entries(fallback)){
    await open(id);
    assert.equal(await modal.locator('.gallery-jump').count(),0);
    assert.equal(await gallery.count(),0,id);
    assert.equal(await modal.locator('.reply-prose li').count(),lines.length,id);
    assert.equal(await modal.locator('.reply-prose li a:not(.reply-download)').count(),id==='mixed'?2:lines.length,id);
    await close();
  }
  assert.deepEqual(errors,[]);
  console.log('Reply gallery passed: 2–8 options, table, fallbacks, entry points, preview, original download and mobile overflow.');
}finally{
  await browser?.close();
  child.kill();
  if(child.exitCode===null&&child.signalCode===null)await once(child,'exit');
  await rm(root,{force:true,recursive:true});
}
