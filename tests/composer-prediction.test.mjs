import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,mkdir,writeFile,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {approved,desktopPredictions} from '../src/prediction/desktop.mjs';

const id=randomUUID(),turnId=randomUUID();
const items=[{type:'userMessage',content:[{type:'text',text:'先梳理一下问题。'}]},
  {type:'agentMessage',phase:'commentary',text:'进度'},
  {type:'agentMessage',text:'发现重复数据，可以按城市汇总。'}];
const stamp={pid:456,stamp:100};
const hint='那就按城市汇总，给我看前 3 行。';
function setup(options={}){
  let count=0,ms=1000;
  const reader=desktopPredictions({enabled:true,now:()=>ms,lookup:async()=>stamp,
    read:async input=>{count++;assert.equal(input.question,items[0].content[0].text);assert.equal(input.answer,items[2].text);return hint;},...options});
  const observe=(t=turnId,status='completed',title='分析',thread=id)=>reader.observe(thread,{id:t,status},items,title,ms);
  return {reader,observe,get:()=>reader.get(id,turnId),count:()=>count,advance:()=>{ms+=76000;}};
}
test('visible suggestions survive midnight and log growth, newer decisions win',async t=>{
  const root=await mkdtemp(join(tmpdir(),'board-decisions-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const when=new Date(2026,4,1,23,59,30),at=when.getTime();
  const folder=join(root,'2026','05','01');
  await mkdir(folder,{recursive:true});
  const file=join(folder,'codex-desktop-'+randomUUID()+'-456-t0-i1-012345-0.log');
  const entry=(ms,turn=turnId,flag=false)=>new Date(ms).toISOString()+' info [cumberbatch] cumberbatch_safety_decision sourceThreadId='+id+' sourceTurnId='+turn+' suppressed='+flag+'\n';
  const decision=(time=at+40000)=>approved(id,turnId,time,root);
  await writeFile(file,entry(at));
  assert.deepEqual(await decision(),{pid:456,stamp:at/1000});
  await appendFile(file,'unrelated diagnostic output\n'.repeat(55_000));
  assert.deepEqual(await decision(at+600001),{pid:456,stamp:at/1000});
  assert.deepEqual(await decision(at+3*86400000),{pid:456,stamp:at/1000});
  assert.equal(await approved(randomUUID(),turnId,at+5,root),null);
  await appendFile(file,entry(at+10,randomUUID()));
  assert.equal(await decision(),null);
  await writeFile(file,entry(at,turnId,true));
  assert.equal(await decision(),null);
  await writeFile(file,entry(at)+entry(at+100));
  assert.deepEqual(await decision(),{pid:456,stamp:(at+100)/1000});
  await appendFile(file,entry(at+300,turnId,true));
  assert.equal(await decision(),null);
  await appendFile(file,entry(at+500));
  assert.deepEqual(await decision(),{pid:456,stamp:(at+500)/1000});
  const window={pid:456,start:(at-1000)/1000};
  assert.deepEqual(await approved(id,turnId,at+900,root,window),{pid:456,stamp:(at+500)/1000});
  assert.equal(await approved(id,randomUUID(),at+900,root,window),null);
});
test('no selection, disabled mode, missing decision or stale turn do not read a window',async()=>{
  for(const options of [{enabled:false},{lookup:async()=>null},{}]){
    const x=setup(options);
    assert.equal(await x.get(),null);
    x.observe();
    if(!Object.keys(options).length)x.advance();
    assert.equal(await x.get(),null);
    assert.equal(x.count(),0);
  }
});
test('one read per concurrent target, including precise whitespace and late title resolution',async()=>{
  const x=setup({resolveTitle:async()=>'已匹配'});
  x.observe(turnId,'completed','');
  assert.deepEqual(await Promise.all([x.get(),x.get()]),[hint,hint]);
  assert.equal(x.count(),1);
  x.observe(randomUUID());
  assert.equal(await x.get(),null);
});
test('run, invalidation and title collisions cannot leak old suggestions',async()=>{
  for(const mode of ['active','switch','duplicate','stop']){
    const x=setup();x.observe();
    if(mode==='duplicate')x.observe(randomUUID(),'completed','分析',randomUUID());
    const r=x.get();
    if(mode==='active')x.observe(turnId,'inProgress');
    if(mode==='switch')x.observe(randomUUID());
    if(mode==='stop')x.reader.invalidate(id);
    assert.equal(await r,null);
  }
});
test('lost confirmation, wrong process and reader errors fail closed',async()=>{
  for(const v of [null,{pid:457,stamp:100},{pid:456,stamp:99}]){
    let n=0;
    const x=setup({lookup:async()=>++n===1?stamp:v});x.observe();
    assert.equal(await x.get(),null);
  }
  for(const read of [async()=>{throw Error('access denied')},async()=>' ',async()=>({})]){
    const x=setup({read});x.observe();assert.equal(await x.get(),null);
  }
});
test('a conflicting title or expired activity during recognition discards the result',async()=>{
  for(const mode of ['expired','duplicate']){
    const x=setup({read:async()=>{
      if(mode==='expired')x.advance();
      else x.observe(randomUUID(),'completed','分析',randomUUID());
      return hint;
    }});
    x.observe();assert.equal(await x.get(),null);
  }
});
test('closing the last waiting draft stops OCR, with independent results for other tabs',async()=>{
  for(const keep of [true,false]){
    const started=Promise.withResolvers(),result=Promise.withResolvers();
    const x=setup({read:async(_,signal)=>{started.resolve(signal);return result.promise;}});
    x.observe();
    const controller=new AbortController();
    const first=x.reader.get(id,turnId,controller.signal);
    const scan=await started.promise;
    const second=keep?x.get():null;
    controller.abort();
    assert.equal(scan.aborted,!keep);
    result.resolve(hint);
    assert.equal(await first,null);
    if(keep)assert.equal(await second,hint);
  }
});

test('verify the current window each time, and do not cache a disappeared mixed language hint',async()=>{
  const raw='先在 Dark Mode 检查 API，再在浅色模式检查 Tab。';
  let visible=true;
  const x=setup({read:async()=>visible?raw:null});
  x.observe();
  assert.equal(await x.get(),raw);
  x.advance();x.observe();
  assert.equal(await x.get(),raw);
  visible=false;
  assert.equal(await x.get(),null);
});

test('when old desktop logs are gone, fallback requires a confirmed live window',async t=>{
  const root=await mkdtemp(join(tmpdir(),'board-rotated-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(await approved(id,turnId,200000,root),null);
  const scope={pid:456,start:100};
  assert.deepEqual(await approved(id,turnId,200000,root,scope),stamp);
});
