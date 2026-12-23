import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {projectStorage} from '../../src/backend/project-storage.mjs';
import {startDiscovery,rankSuggestions,conversationFor,createCardReads,currentSuggestion} from '../../src/coach/coach-panel.js';
import {coachService} from '../../src/coach/service.mjs';
import {semanticData,batchFor,needsAnalysis,requestText,compileActive} from '../../src/coach/semantic.mjs';
import {checkReview} from '../../src/coach/review.mjs';

const id='default';
const baseTime=Date.now()+60000;
const turn=(n,prompt='重拍与镜头切换相差半秒。以后每次都逐帧核对。',image=false)=>[
  {id:'user'+n,kind:'inputText',prompt},
  image?{id:'img'+n,kind:'generatedImage',assets:[{url:'/private/path'}]}:{id:'agent'+n,kind:'assistantText',reply:'只看了画面，没有核对重拍。'}
].map(node=>({...node,assets:node.assets||[],turnId:'T'+n,status:'completed',createdAt:baseTime+n}));
const board=()=>({lanes:[{kind:'real',id:'secret-lane',title:'secret-name',threadId:'secret-thread',nodes:turn(1)}]});
const finding=(ids=['S1-1-1','S1-1-2'])=>({audience:'agent',title:'切镜时对齐重拍',why:'切镜位置有偏差。',
  kind:'improve',when:'剪片时',verify:'切换点和重拍在同一帧。',newStep:'在重拍帧切镜',
  diagnosis:{basis:'agent',original:'以后每次都逐帧核对',outcome:'',impact:'节拍和画面的偏差仍然没有验证。',reason:'逐帧检查能发现肉眼不易察觉的偏差。'},
  prompt:'在重拍帧切镜。',previous:'',cases:[{summary:'配乐',ids,proof:{user:'重拍与镜头切换相差半秒',reply:'只看了画面',result:'没有核对重拍'}}]});
const output=(...findings)=>({answer:{findings}});
async function setup(t,infer,reviewer,{authorized=true}={}){
  const root=await mkdtemp(join(tmpdir(),'coach-active-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const svc=coachService(root,join(root,'reports'),{infer,reviewer}),db=projectStorage(root),b=board();
  let revision=0;
  const save=()=>db('write',{id,revision:revision++,name:'模拟工程',board:b});
  await save();
  const call=(action,args={},signal)=>svc.handle(action,{id,...args},signal);
  const enable=async()=>call('enable',{...await call('active-preview'),consent:true});
  if(authorized)await enable();
  return {call,save,enable,b,db,root};
}
test('image-only replies and browser comments count without exposing references, markup, paths or unfinished work',()=>{
  const b=board();
  b.lanes[0].kind='chatgpt';
  b.lanes[0].nodes=[
    ...turn(1,'画布参考图：请读图\n参考图 1：/Users/name/a.png\n\n配乐要对齐。',true),
    ...turn(2,'# Browser comments:\n## User Comment 1\nprivateEvidence\nComment:\n重拍慢了。\n## My request:\n<in-app-browser-context>secret</in-app-browser-context>',true),
    ...turn(3,'skip',true).map(n=>({...n,status:'interrupted'})),
    ...turn(4,'skip',true),...turn(5,'skip',true).map(n=>({...n,draft:true}))];
  b.removedNodes={img4:true};
  const data=semanticData({meta:{id},board:b}),batch=batchFor(data);
  assert.equal(batch.coverage.images,2);
  assert.match(requestText(batch),/重拍慢了/);
  assert.doesNotMatch(requestText(batch),/private|secret|Users|skip|img1|user1/);
  const imageFinding=finding(['S1-1-1','S1-2-1']);
  assert.deepEqual(compileActive(data,batch,null,output(imageFinding)).issues,[]);
  const report=compileActive(data,batch,null,output({...imageFinding,audience:'me',kind:'opportunity',
    diagnosis:{basis:'method',original:'配乐要对齐',outcome:'',impact:'以节拍为标记，能找到切换偏差。'}}));
  assert.deepEqual(checkReview(data,report).invalid,[]);
  assert.equal(report.issues[0].events[0].evidence[1].kind,'feedback');
});
test('new and copied boards require a separate explicit grant before any model calls',async t=>{
  let calls=0;
  const {call,save,b,db,enable}=await setup(t,async()=>{calls++;await delay(20);return output(finding());},null,{authorized:false});
  assert.equal((await call('list')).enabled,false);
  assert.equal((await call('check',{retry:true})).enabled,false);
  assert.equal(calls,0);
  const prev=await call('active-preview');
  assert.equal(prev.consentRequired,true);
  await assert.rejects(call('enable',prev),{status:409});
  b.lanes[0].nodes[0].prompt+='新要求';await save();
  await assert.rejects(call('enable',{...prev,consent:true}),{status:409});
  await enable();
  const [a,c]=await Promise.all([call('check'),call('check')]);
  assert.ok(a.reportId);
  assert.equal(a.reportId,c.reportId);
  b.camera={x:900,y:500,z:2};await save();
  assert.equal((await call('check')).cached,true);
  await call('pause');
  const copy=(await db('copy',{id})).meta.id;
  const info=await call('list',{id:copy});
  assert.equal(info.enabled,false);
  assert.equal((await call('check',{id:copy})).enabled,false);
  assert.deepEqual(info.history,[]);
  assert.equal((await call('check')).enabled,false);
  assert.equal(calls,1);
});
test('legacy automatic settings require consent again and the new choice survives restart',async t=>{
  const {writeFile,mkdir}=await import('node:fs/promises');
  const {root,call,enable}=await setup(t,()=>assert.fail('unexpected model call'),null,{authorized:false});
  const reports=join(root,'reports'),folder=join(reports,'projects',id);
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'active.json'),JSON.stringify({enabled:true,since:1}));
  assert.equal((await call('check')).enabled,false);
  await enable();
  const since=(await call('active-preview')).since;
  assert.ok(since>1);
  const restarted=coachService(root,reports);
  assert.equal((await restarted.handle('active-preview',{id})).since,since);
  await restarted.handle('pause',{id});
  assert.equal((await call('list')).enabled,false);
});
test('new automatic checks exclude older and undated text even as context',async t=>{
  const sent=[];
  const {call,b,save}=await setup(t,async({text})=>{sent.push(text);return output();});
  const lane=b.lanes[0];
  lane.nodes=[...turn(1,'早期内容').map(n=>({...n,createdAt:1})),...turn(2,'时间未知').map(n=>({...n,createdAt:null}))];
  await save();
  assert.deepEqual(await call('check'),{enabled:true,empty:true});
  lane.nodes.push(...turn(3,'本次新对话'));await save();
  const result=await call('check');
  assert.equal(sent.length,1);
  assert.match(sent[0],/本次新对话/);
  assert.doesNotMatch(sent[0],/早期内容|时间未知/);
  assert.equal((await call('read',result)).status.stale,false);
});
test('an empty board waits for the first complete turn and clearing history keeps new checks active',async t=>{
  const messages=[];
  const {call,b,save}=await setup(t,async({text})=>{messages.push(text);return output();});
  const lane=b.lanes[0];
  b.lanes=[];await save();
  assert.deepEqual(await call('check'),{enabled:true,empty:true});
  lane.nodes=turn(2,'声音先出现');lane.nodes[1].status='inProgress';
  b.lanes.push(lane);await save();await call('check');
  assert.equal(messages.length,0);
  lane.nodes[1].status='completed';await save();await call('check');
  assert.equal(messages.length,1);
  await call('clear',{version:(await call('list')).version});
  assert.deepEqual(await call('check'),{enabled:true,empty:true});
  lane.nodes.push(...turn(3,'人物随后出场'));await save();await call('check');
  assert.equal(messages.length,2);
  assert.match(messages[1],/人物随后出场/);
  assert.doesNotMatch(messages[1],/声音先出现/);
  await call('pause');
  await call('clear',{version:(await call('list')).version});
  assert.equal((await call('check')).enabled,false);
});
test('new turn uses earlier context and feedback, stale citations are removed without model calls',async t=>{
  let calls=0;
  const {call,save,b,enable}=await setup(t,async({text})=>{
    if(!calls++)return output(finding());
    const {turns,notes}=JSON.parse(text.split('\n').at(-1));
    assert.deepEqual(turns.map(t=>t.fresh),[false,true]);
    assert.equal(notes[0].feedback,'wrong');
    return output();
  });
  await enable();
  const first=await call('check');
  const {report}=await call('read',first),code=report.issues[0].code;
  await call('feedback',{...first,revision:0,field:'verdict',code,value:'wrong'});
  b.lanes[0].nodes.push(...turn(2));await save();
  const second=await call('check');
  assert.equal((await call('read',second)).feedback[code].verdict,'wrong');
  b.removedNodes={user1:true};await save();
  assert.ok((await call('read',first)).status.invalid.length);
  assert.deepEqual((await call('read',await call('check'))).report.issues,[]);
  assert.equal(calls,2);
});
test('pause cancels only this job, late or invalid results never publish',async t=>{
  let start;
  const started=new Promise(r=>start=r);
  const {call,enable}=await setup(t,async({signal})=>{
    start();await delay(100,null,{signal});return output(finding(['S9-9-9','S1-1-2']));
  });
  await enable();
  const job=call('check');await started;
  const cancelled=assert.rejects(job,{name:'AbortError'});
  await call('pause');await cancelled;
  assert.equal((await call('check')).enabled,false);
  await enable();assert.ok((await call('check')).failed);await assert.rejects(call('check',{retry:true}),/校验/);
  assert.deepEqual((await call('list')).history,[]);
});
test('invalid evidence, reversed order, wrong scope, overlong titles and ungrounded old-only claims fail closed',()=>{
  const b=board();
  b.lanes.push({id:'B',kind:'real',nodes:turn(2)});
  const data=semanticData({meta:{id},board:b}),batch=batchFor(data);
  for(const bad of [finding(['S1-1-2','S1-1-1']),finding(['S1-1-1','S2-1-2']),finding(['S1-1-1','S1-1-1']),
    {...finding(),title:'错'.repeat(43)},{...finding(),why:'/Users/account/project'}])
    assert.throws(()=>compileActive(data,batch,null,output(bad)));
  const report=compileActive(data,batch,null,output(finding()));
  assert.throws(()=>compileActive(data,batchFor(data,report),report,output(finding())));
});
test('single check is bounded and the per-project daily cap survives pause and restart',async t=>{
  let calls=0;
  const {call,save,b,enable}=await setup(t,async({text})=>{
    assert.ok(JSON.parse(text.split('\n').at(-1)).turns.length<=32);
    calls++;return output();
  });
  for(let n=2;n<=42;n++)b.lanes[0].nodes.push(...turn(n));
  await save();await enable();
  for(let n=43;n<=54;n++){
    b.lanes[0].nodes.push(...turn(n));await save();await call('check');
  }
  await call('pause');await enable();b.lanes[0].nodes.push(...turn(55));await save();
  assert.ok((await call('check')).limit);
  assert.equal(calls,12);
});
test('daily analysis cap stays out of the suggestions feed',async()=>{
  let done;
  const checked=new Promise(resolve=>{done=resolve;});
  const live=startDiscovery({projectId:id,canRun:()=>true,changed:done,
    call:async()=>({enabled:true,limit:true})});
  live.start();
  await checked;
  assert.equal(live.message,'');
  live.stop();
});
test('card reads follow a suggestion across reports but not changed advice or other projects',async t=>{
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  t.after(()=>delete globalThis.localStorage);
  const first={code:'ai_a',coaching:{audience:'me',prompt:'检查时间轴',title:'检查帧'}};
  const second={code:'ai_b',coaching:{audience:'agent',prompt:'检查时间轴'}};
  const report={mode:'active-coach',reportId:'one',issues:[first,second],bestPractices:[],unresolved:[]};
  const reads=createCardReads(id);
  await reads.prepare(report);
  assert.equal(store.size,0);
  reads.mark(first);
  assert.ok(reads.has(first)&&!reads.has(second));
  assert.doesNotMatch([...store.values()].join(''),/检查/);
  const carried={...first,events:[{state:'applied'}]};
  const next={...report,reportId:'two',issues:[second,carried]};
  const reopened=createCardReads(id);
  await reopened.prepare(next);
  assert.ok(reopened.has(carried)&&!reopened.has(second));
  const other=createCardReads('another');
  await other.prepare(next);
  assert.ok(!other.has(carried));
  const changed={...first,coaching:{...first.coaching,prompt:'对比两个时间轴'}};
  await reopened.prepare({...next,issues:[changed]});
  assert.ok(!reopened.has(changed));
  reopened.clear();
  assert.equal(store.size,0);
});
test('the bulb follows all eligible unread versions across panels, reports and reloads',async t=>{
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  t.after(()=>delete globalThis.localStorage);
  const issues=['a','b','c'].map(code=>({code,coaching:{audience:code==='a'?'me':'agent',prompt:code,selfCheck:code==='c'}}));
  const report={mode:'active-coach',reportId:'one',issues,newCodes:['a','b','c'],bestPractices:[],unresolved:[]};
  async function check(){
    const cardReads=createCardReads(id);
    let changed;
    const ready=new Promise(resolve=>{changed=resolve});
    const live=startDiscovery({projectId:id,cardReads,canRun:()=>true,changed,
      call:async action=>action==='check'?{enabled:true,reportId:report.reportId}:
        {report:structuredClone(report),feedback:{},status:{stale:false}}});
    live.start();await ready;
    await cardReads.prepare(report);
    return {live,cardReads};
  }
  const {live,cardReads}=await check();
  assert.ok(live.offer());
  live.viewed('one');
  assert.ok(live.pending());
  cardReads.mark(issues[0]);
  assert.equal(live.pending().code,'b');
  assert.ok(!live.offer());
  report.reportId='two';report.newCodes=[];
  const next=await check();
  assert.equal(next.live.pending().code,'b');
  assert.ok(!next.live.offer());
  next.cardReads.mark(issues[1]);
  assert.ok(!next.live.pending());
  assert.ok(!(await check()).live.pending());
});
test('cached evidence changes, empty checks and panel reads retire only unavailable alerts',async t=>{
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  t.after(()=>delete globalThis.localStorage);
  const issues=['a','b'].map(code=>({code,coaching:{audience:'me',prompt:code},
    events:[{evidence:[{id:code}]}]}));
  const report={mode:'active-coach',reportId:'one',issues,newCodes:['a','b']};
  const cardReads=createCardReads(id);
  let result={enabled:true,reportId:'one',cached:true},status={stale:false,invalid:[]},done;
  const live=startDiscovery({projectId:id,cardReads,canRun:()=>true,changed(){done();},
    call:async action=>action==='check'?result:{report,feedback:{},status}});
  t.after(()=>live.stop());
  const check=()=>new Promise(resolve=>{done=resolve;live.start();});
  await check();
  assert.ok(live.offer());
  const first=live.pending();
  status={stale:true,invalid:[first.code]};
  await new Promise(resolve=>{done=resolve;live.saved();live.resume();});
  const remaining=live.pending();
  assert.ok(remaining&&remaining!==first);
  live.reconcile({report,feedback:{},status:{stale:true,invalid:['a','b']}});
  assert.ok(!live.pending());
  assert.ok(issues.every(i=>!cardReads.has(i)));
  live.reconcile({report,feedback:{},status});
  assert.equal(live.pending(),remaining);
  assert.ok(!live.offer());
  result={enabled:true,empty:true};
  await check();
  assert.ok(!live.pending());
  assert.ok(!cardReads.has(remaining));
});
test('a delayed discovery read cannot relight the bulb after a newer panel read',async t=>{
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  t.after(()=>delete globalThis.localStorage);
  const reading=Promise.withResolvers(),reply=Promise.withResolvers(),finished=Promise.withResolvers();
  const live=startDiscovery({projectId:id,canRun:()=>true,changed(){},onCheck:active=>{if(!active)finished.resolve();},
    call:async action=>{
      if(action==='check')return {enabled:true,reportId:'old'};
      reading.resolve();return reply.promise;
    }});
  t.after(()=>live.stop());
  live.start();await reading.promise;
  live.reconcile({report:{mode:'active-coach',reportId:'new',issues:[],newCodes:[]},status:{invalid:[]},feedback:{}});
  reply.resolve({report:{reportId:'old',issues:[{code:'a',coaching:finding()}],newCodes:['a']},feedback:{},status:{stale:false}});
  await finished.promise;
  assert.ok(!live.pending());
});

test('dock suppresses repeated, muted and fourth daily alerts and never stores conversation text',async t=>{
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  t.after(()=>delete globalThis.localStorage);
  let code,verdict,current;
  const cardReads=createCardReads(id);
  const live=startDiscovery({projectId:id,cardReads,canRun:()=>true,changed(){current();},
    call:async a=>a==='check'?{enabled:true,reportId:code}:{report:{reportId:code,issues:[{code,coaching:finding()}],newCodes:[code]},
      feedback:{[code]:{verdict}},status:{stale:false}}});
  const run=async id=>{code=id;await new Promise(r=>{current=r;live.start();});};
  await run('a');assert.ok(live.offer());cardReads.mark(live.pending());await run('a');assert.ok(!live.pending());
  verdict='explore';await run('b');assert.ok(!live.pending());verdict='';
  await run('c');assert.ok(live.offer());await run('d');assert.ok(live.offer());
  await run('e');assert.ok(!live.offer());
  assert.doesNotMatch([...store.values()].join(''),/重拍/);
  live.clear();assert.equal(store.size,0);
});

test('coach uses eight lenses without requiring quotas and keeps the evidence for a strength',async()=>{
  const {schema,dimensions}=await import('../../src/coach/semantic.mjs');
  assert.equal(Object.keys(dimensions).length,8);
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const text=requestText(batch);
  for(const d of Object.keys(dimensions))assert.ok(text.includes(d+' '));
  assert.deepEqual(schema.required,['findings','observations']);
  for(const action of ['phrase','check','example','template','skill','project','automation']){
    const entry={...finding(),kind:'strength',diagnosis:{...finding().diagnosis,basis:'agentStrength'},action,dimension:'iteration',verify:'逐帧对照',when:'剪片时'};
    const r=compileActive(data,batch,null,output(entry));
    assert.equal(r.issues[0].coaching.action,action);
    assert.equal(r.issues[0].coaching.kind,'strength');
    assert.deepEqual(checkReview(data,r).invalid,[]);
  }
  for(const bad of [{kind:'score'},{dimension:'other'},{verify:'/Users/local/notes'},{action:'execute'}])
    assert.throws(()=>compileActive(data,batch,null,output({...finding(),...bad})));
});

test('follow-ups require a later exact quote from the correct actor, and distinguish cross-task recurrence',()=>{
  const b=board(),snapshot=()=>semanticData({meta:{id},board:b});
  const base=snapshot(),prev=compileActive(base,batchFor(base),null,output(finding()));
  const next=turn(2);next[1].reply='我已逐帧确认切镜与重拍对齐。';
  b.lanes[0].nodes.push(...next);
  const evaluate=(state,ids=['S1-2-1','S1-2-2'],quote='逐帧确认切镜与重拍对齐')=>{
    const data=snapshot(),batch=batchFor(data,prev);
    const report=compileActive(data,batch,prev,{answer:{findings:[],observations:[{state,previous:'P0',quote,methodStep:'在重拍帧切镜',change:'实际检查切镜',evidence:{summary:'后续检查',ids}}]}});
    assert.deepEqual(report.newCodes,[]);
    assert.deepEqual(checkReview(data,report).invalid,[]);
    return report.issues[0].events;
  };
  const observed=evaluate('applied')[0];
  assert.equal(observed.state,'applied');
  assert.equal(observed.focus,observed.evidence[1].id);
  assert.equal(observed.evidence[1].excerpt,'逐帧确认切镜与重拍对齐');
  assert.equal(evaluate('applied',undefined,'重拍与镜头切换相差半秒').length,1);
  assert.equal(evaluate('applied',undefined,'已逐帧对照所有音轨').length,1);
  assert.equal(evaluate('effective').length,1);
  assert.equal(evaluate('repeat').length,1);
  b.lanes.push({kind:'real',id:'B',threadId:'new',nodes:turn(3)});
  b.lanes[1].nodes[1].reply='又漏掉了重拍检查。';
  assert.equal(evaluate('repeat',['S2-1-1','S2-1-2'],'又漏掉了重拍检查')[0].state,'repeat');
  b.lanes[1].nodes.forEach(n=>n.createdAt=1);
  assert.equal(evaluate('repeat',['S2-1-1','S2-1-2'],'又漏掉了重拍检查').length,1);
});
test('project-local drafts and progress survive checks without sending edits to inference; mastery stops pushes',async t=>{
  let count=0;
  const {call,b,save}=await setup(t,async({text})=>{
    if(!count++)return output({...finding(),action:'skill'});
    assert.ok(!text.includes('草稿私密编辑'));
    const {notes}=JSON.parse(text.split('\n').at(-1));
    assert.equal(notes[0].progress,'mastered');
    return output({...finding(['S1-2-1','S1-2-2']),previous:'P0',title:'重拍时再切',prompt:'先标记重拍再剪辑。'});
  });
  const first=await call('check');
  const {report}=await call('read',first),code=report.issues[0].code;
  const send=(field,value,revision=0)=>call('feedback',{...first,code,field,value,revision});
  await assert.rejects(send('progress','auto'));
  await assert.rejects(send('draft',{type:'project',text:'错误类型'}));
  await assert.rejects(send('draft',{type:'skill',text:'x'.repeat(8001)}));
  await send('draft',{type:'skill',text:'草稿私密编辑'});
  await assert.rejects(send('progress','mastered',0),{status:409});
  await send('progress','mastered',1);
  b.lanes[0].nodes.push(...turn(2));await save();
  const next=await call('read',await call('check'));
  assert.equal(next.feedback[code].draft.text,'草稿私密编辑');
  assert.deepEqual(next.report.newCodes,[]);
  assert.equal(next.report.issues[0].coaching.title,finding().title);
  const summary=await call('list',{includeProgress:true});
  assert.equal(summary.records.length,1);
  assert.equal(summary.records[0].state,'mastered');
  assert.equal(summary.records[0].draft,true);
  assert.ok(!JSON.stringify(summary).includes('草稿私密编辑'));
  await send('draft',null,2);await send('progress','',3);
  assert.deepEqual((await call('list',{includeProgress:true})).records,[]);
});
test('reusable files include scope and an acceptance check, not the original conversation',async()=>{
  const {draftText}=await import('../../src/coach/coach-panel.js');
  for(const action of ['check','template','project','skill','automation']){
    const text=draftText({code:'ai_demo',coaching:{...finding(),when:'剪片时',verify:'逐帧对照',action}});
    assert.match(text,/剪片时/);assert.match(text,/逐帧对照/);
    assert.doesNotMatch(text,/S1-1-1|切镜位置有偏差/);
    if(action==='skill')assert.match(text,/^---\nname: canvas-ai-demo\ndescription: "[^"]+"\n---\n/);
  }
});

test('settings distinguish pending, running, completed, cached and paused without triggering analysis',async t=>{
  let ready,finish;
  const started=new Promise(resolve=>{ready=resolve;});
  const {call}=await setup(t,()=>new Promise(resolve=>{ready();finish=resolve;}));
  const status=()=>call('active-preview');
  assert.equal((await status()).state,'pending');
  const check=call('check');
  await started;
  assert.equal((await status()).state,'checking');
  finish(output());await check;
  const result=await status();
  assert.equal(result.state,'waiting');
  assert.ok(Date.parse(result.analyzedAt));
  assert.ok((await call('check')).cached);
  assert.equal((await status()).analyzedAt,result.analyzedAt);
  await call('pause');
  assert.equal((await status()).state,'paused');
});
test('feedback can be revised or undone and only valid optional reasons reach the next analysis',async t=>{
  const {canSuggest}=await import('../../src/coach/coach-panel.js');
  let notes;
  const {call,b,save}=await setup(t,async({text})=>{
    notes=JSON.parse(text.split('\n').at(-1)).notes;
    return notes.length?output():output(finding());
  });
  const first=await call('check');
  const {report}=await call('read',first),code=report.issues[0].code;
  let rev=0;
  const vote=async(value,reason)=>{
    const r=await call('feedback',{...first,code,field:'verdict',value,reason,revision:rev});
    rev=r.revision;return r.feedback[code];
  };
  await assert.rejects(vote('helpful','known'));
  await assert.rejects(vote('unhelpful','free text'));
  const down=await vote('unhelpful');
  assert.ok(!canSuggest(down));
  assert.ok(canSuggest(down,down.deferUntil));
  assert.ok(!canSuggest(await vote('unhelpful','misread'),Infinity));
  const vague=await vote('unhelpful','vague');
  assert.ok(!canSuggest(vague,vague.deferUntil-1));
  b.lanes[0].nodes.push(...turn(2));await save();await call('check');
  assert.equal(notes[0].feedback,'unhelpful');assert.equal(notes[0].reason,'vague');
  const up=await vote('helpful');
  assert.deepEqual(up,{verdict:'helpful'});
  assert.ok(canSuggest(up));
  assert.ok(!canSuggest({...up,progress:'mastered'}));
  assert.ok(!canSuggest({...up,progress:'effective'}));
  assert.deepEqual(await vote(''),{verdict:''});
});
test('only substantive new advice from a liked theme gets priority, negative reasons stop misattributed updates',()=>{
  const b=board(),snapshot=()=>semanticData({meta:{id},board:b});
  const base=snapshot(),prev=compileActive(base,batchFor(base),null,output(finding()));
  const code=prev.issues[0].code;
  b.lanes[0].nodes.push(...turn(2));
  const data=snapshot(),next=finding(['S1-2-1','S1-2-2']);
  const changed={...next,previous:'P0',prompt:'先标出重拍，再逐帧验收。',newStep:'先标出重拍，再逐帧验收'};
  const other={...next,title:'统一音量',newStep:'对照前后段音量',prompt:'对照前后段音量。'};
  const run=(mark,...items)=>compileActive(data,batchFor(data,prev,{[code]:mark}),prev,output(...items));
  const helpful={verdict:'helpful'};
  assert.equal(run(helpful,other,changed).newCodes[0],code);
  assert.equal(run({verdict:'unhelpful',reason:'vague'},changed,other).newCodes.at(-1),code);
  assert.deepEqual(run(helpful,{...next,previous:'P0'}).newCodes,[]);
  for(const reason of ['known','irrelevant','misread'])assert.deepEqual(run({verdict:'unhelpful',reason},changed).newCodes,[]);
});
test('a literal echo of the screenshot, including punctuation changes, is dropped without an error',()=>{
  const original='请挑两段真实对话，并排展示教练原来的建议和参考 OpenAI 官方指引后的新版。用两三句话说清我当时怎么做、还有什么更好的办法，再给一句下次能直接用的提示词。';
  const b=board();
  b.lanes[0].nodes=turn(1,original);
  const data=semanticData({meta:{id},board:b});
  const diagnosis={basis:'method',original:'请挑两段真实对话',outcome:'',impact:'遮住版本名称后，更容易按建议本身判断。'};
  const run=(prompt,newStep)=>compileActive(data,batchFor(data),null,output({...finding(),audience:'me',kind:'opportunity',diagnosis,prompt,newStep}));
  for(const text of [original,original.replaceAll('，',' '),'请你'+original+'谢谢。'])
    assert.deepEqual(run(text).newCodes,[]);
  assert.deepEqual(run('给两个匿名版本分别评分。','').newCodes,[]);
  assert.deepEqual(run('给两个匿名版本分别评分。','并排展示教练原来的建议').newCodes,[]);
  assert.equal(run('先隐藏版本名称，再选更有用的那版。','先隐藏版本名称').newCodes.length,1);
});

test('notebook deduplicates snapshots, requires distinct confirmations, and excludes deleted evidence and other projects',async t=>{
  let calls=0;
  const {call,b,save,db}=await setup(t,async()=>{
    if(!calls++)return output(finding());
    if(calls===2)return {answer:{findings:[],observations:[{previous:'P0',state:'applied',
      quote:'逐帧确认切镜与重拍对齐',methodStep:'在重拍帧切镜',change:'逐帧确认了重拍。',evidence:{summary:'切换检查',ids:['S1-2-1','S1-2-2']}}]}};
    return output();
  });
  const list=()=>call('list',{includeNotebook:true});
  await call('check');
  const second=turn(2);second[1].reply='我已逐帧确认切镜与重拍对齐。';
  b.lanes[0].nodes.push(...second);await save();await call('check');
  b.lanes[0].nodes.push(...turn(3));await save();await call('check');
  assert.equal((await call('list')).notes,undefined);
  const {notes,history}=await list();
  assert.equal(history.length,3);
  assert.equal(notes.length,1);
  const {code,events}=notes[0];
  assert.deepEqual(events.map(e=>[e.state,e.confirmed]),[['source',false],['applied',false]]);
  assert.ok(!JSON.stringify(notes).includes('secret-lane'));
  const mark=(e,revision,value=true)=>call('feedback',{reportId:e.reportId,code,field:'confirm',value,revision,index:e.index,key:e.key});
  await assert.rejects(mark({...events[0],key:events[1].key},0),{status:409});
  await assert.rejects(mark(events[0],0),{status:409});
  await mark(events[1],0);
  await assert.rejects(mark(events[1],0),{status:409});
  await mark(events[1],1);
  const count=async()=> (await list()).notes[0].events.filter(e=>e.confirmed).length;
  assert.equal(await count(),1);
  await mark(events[1],2);assert.equal(await count(),1);
  const copy=(await db('copy',{id})).meta.id;
  assert.deepEqual((await call('list',{id:copy,includeNotebook:true})).notes,[]);
  await mark(events[1],3,false);assert.equal(await count(),0);
  b.removedNodes={agent2:true};await save();
  assert.equal(await count(),0);
  await assert.rejects(mark(events[1],4),{status:409});
  b.removedNodes.user1=true;await save();
  assert.deepEqual((await list()).notes,[]);
  assert.equal(calls,3);
});

test('recommendations reserve proven for two explicit results and avoid duplicate rows',async()=>{
  const {recommend,phase}=await import('../../src/coach/coach-notes.js');
  const example=(code,audience='me')=>({code,coaching:{audience},events:[{state:'source'}]});
  const a=example('a'),b=example('b'),c=example('c','agent'),d=example('d');
  a.coaching.basis='gap';
  b.events.push({state:'applied',task:'b'});
  d.events.push({state:'applied',task:'d'});
  d.progress='effective';
  const rows=()=>recommend([a,b,c,d]).rows.map(([k])=>k);
  assert.deepEqual(rows(),['progress','agent','effective']);
  d.events[0].confirmed=true;
  assert.deepEqual(rows(),['progress','agent','effective']);
  d.events[1].confirmed=true;
  d.events.push({state:'applied',task:'d',confirmed:true});
  assert.deepEqual(rows(),['progress','agent','effective']);
  d.events.push({state:'applied',task:'different',confirmed:true});
  assert.deepEqual(rows(),['progress','agent','proven']);
  assert.equal(phase(d),'progress');
  d.events.push({state:'applied',task:'third'});
  assert.equal(phase(d),'habit');
  d.events.push({state:'repeat'});
  assert.equal(phase(d),'repeat');
  assert.equal(recommend([a,c],'c').lead,a);
  a.coaching.basis='method';
  assert.equal(recommend([a,c],'c').lead,c);
  c.progress='mastered';
  assert.equal(recommend([a,c],'c').lead,a);
});

test('personal coaching requires an explanation, a new action and matching evidence in chronological order',()=>{
  const b=board();
  const first=turn(1,'把这两版合一下，发我预览。');
  first[1].reply='我换成了第二版的布局。';
  const second=turn(2,'我想保留第一版布局，麻烦重做。');
  second[1].reply='已改回第一版布局。';
  b.lanes[0].nodes=[...first,...second];
  const data=semanticData({meta:{id},board:b}),batch=batchFor(data);
  const diagnosis={basis:'gap',original:'把这两版合一下',outcome:'麻烦重做',impact:'Agent 换掉了你想保留的布局，后来又改了回来。'};
  const entry={...finding(['S1-1-1','S1-1-2','S1-2-1']),audience:'me',title:'选定底稿再合并',
    why:'你说合并两版，没说要保留哪版的布局。',diagnosis,newStep:'把底稿和结果并排',prompt:'以第一版为底稿，只取第二版配色，把底稿和结果并排展示。'};
  const check=(d,extra={})=>compileActive(data,batch,null,output({...entry,diagnosis:d,...extra})).issues;
  const [gap]=check(diagnosis);
  assert.equal(gap.coaching.impact,diagnosis.impact);
  assert.equal(gap.coaching.basis,'gap');
  assert.ok(!('original' in gap.coaching));
  for(const patch of [{basis:'exploration'},{basis:'agent'},{outcome:''},{outcome:'没有引用的内容'},
    {original:'我换成了第二版的布局'},{original:'我想保留第一版布局',outcome:'我换成了第二版的布局'},
    {impact:''},{impact:entry.why},{impact:entry.prompt}])
    assert.deepEqual(check({...diagnosis,...patch}),[]);
  assert.deepEqual(check(undefined),[]);
  assert.deepEqual(check(diagnosis,{audience:'agent'}),[]);
  assert.deepEqual(check(diagnosis,{newStep:''}),[]);
  const risk={...diagnosis,basis:'risk',outcome:''};
  assert.deepEqual(check(risk,{kind:'opportunity'}),[]);
  assert.equal(check({...risk,impact:'没提到底稿，可能连原本想留下的部分也换掉。'},{kind:'opportunity'})[0].coaching.basis,'risk');
  assert.equal(check({basis:'strength',original:'我想保留第一版布局',outcome:'已改回第一版布局',impact:'具体到版本和布局，双方就能按同一处检查。'},
    {cases:finding(['S1-2-1','S1-2-2']).cases,audience:'me',kind:'strength',why:'你说清了保留哪部分。',newStep:entry.newStep,prompt:entry.prompt})[0].coaching.basis,'strength');
  const report=compileActive(data,batch,null,output({...entry,diagnosis:{...diagnosis,outcome:'凭空推测'}},
    {...finding(),cases:[{summary:'合并',ids:entry.cases[0].ids,proof:{user:'把这两版合一下',reply:'我换成了第二版',result:'麻烦重做'}}]}));
  assert.deepEqual(report.issues.map(i=>i.coaching.audience),['agent']);
});

test('Agent diagnosis grounds the request, response and outcome and separates risks from facts',()=>{
  const b=board(),data=semanticData({meta:{id},board:b}),batch=batchFor(data);
  const f=finding(),c=f.cases[0],d=f.diagnosis;
  const run=patch=>compileActive(data,batch,null,output({...f,...patch})).issues;
  const proof=patch=>({cases:[{...c,proof:{...c.proof,...patch}}]});
  for(const patch of [proof({reply:c.proof.user}),proof({user:c.proof.reply}),proof({result:'并未提到这句话'}),
    proof({result:''}),{verify:''},{verify:f.prompt},{diagnosis:{...d,reason:''}},{diagnosis:{...d,impact:f.why}},
    {diagnosis:{...d,basis:'agentRisk'},kind:'opportunity',...proof({result:''})}])assert.deepEqual(run(patch),[]);
  const [risk]=run({kind:'opportunity',diagnosis:{...d,basis:'agentRisk',impact:'这可能会漏掉错位的切镜点。'},...proof({result:''})});
  assert.equal(risk.coaching.incidents,undefined);
  const [issue]=run({action:'automation'});
  assert.equal(issue.coaching.incidents,1);
  assert.equal(issue.events[0].focus,issue.events[0].evidence[1].id);
  assert.equal(issue.events[0].evidence[1].excerpt,c.proof.result);
  assert.equal(issue.coaching.reason,d.reason);
});
test('separate tasks support a durable Agent rule, repeated edits in one task only support a check',()=>{
  const b=board(),snapshot=()=>semanticData({meta:{id},board:b});
  const entry=(ids)=>({...finding(ids),action:'project',diagnosis:{...finding().diagnosis,original:''}});
  const first=snapshot(),prev=compileActive(first,batchFor(first),null,output(entry()));
  assert.equal(prev.issues[0].coaching.action,'check');
  b.lanes[0].nodes.push(...turn(2));
  b.lanes.push({kind:'real',id:'second',threadId:'other',nodes:turn(3)});
  const data=snapshot(),batch=batchFor(data);
  const a=entry(),b2=entry(['S1-2-1','S1-2-2']),c=entry(['S2-1-1','S2-1-2']);
  const run=(...items)=>compileActive(data,batch,null,output(...items)).issues;
  const [single]=run({...a,cases:[...a.cases,...b2.cases]});
  assert.equal(single.coaching.incidents,1);
  assert.equal(single.coaching.action,'check');
  const grouped=run(a,c);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].coaching.incidents,2);
  assert.equal(grouped[0].coaching.action,'project');
  const fresh={...c,previous:'P0',prompt:'每次先把音轨波峰标出来。',newStep:'先把音轨波峰标出来'};
  const next=compileActive(data,batchFor(data,prev),prev,output(fresh));
  assert.deepEqual(checkReview(data,next).invalid,[]);
  assert.equal(next.issues[0].coaching.incidents,2);
  assert.equal(next.issues[0].coaching.action,'project');
  assert.equal(prev.issues[0].coaching.incidents,1);
});
test('test plans are editable local drafts only',async t=>{
  const {call}=await setup(t,async()=>output({...finding(),action:'automation'}));
  const first=await call('check'),{report}=await call('read',first),item=report.issues[0];
  const {draftText}=await import('../../src/coach/coach-panel.js');
  const draft={type:'automation',text:draftText(item)};
  assert.match(draft.text,/预期结果/);
  await call('feedback',{...first,code:item.code,field:'draft',value:draft,revision:0});
  const {feedback}=await call('read',first);
  assert.deepEqual(feedback[item.code].draft,draft);
  assert.equal(feedback[item.code].progress,undefined);
});

test('adoption and effective flags cannot carry over to a new method under one topic',async t=>{
  let checks=0;
  const {call,b,save}=await setup(t,async()=>{
    checks++;
    if(checks===1)return output(finding());
    if(checks===2)return {answer:{findings:[],observations:[{previous:'P0',state:'applied',
      quote:'逐帧确认切镜与重拍对齐',methodStep:'在重拍帧切镜',change:'逐帧确认了重拍。',evidence:{summary:'逐帧确认',ids:['S1-2-1','S1-2-2']}}]}};
    return output({...finding(['S1-3-1','S1-3-2']),previous:'P0',title:'导出前看音轨',newStep:'先把音轨波峰标出来',prompt:'每次先把音轨波峰标出来。'});
  });
  const first=await call('check');
  const {report}=await call('read',first),code=report.issues[0].code;
  const next=turn(2);next[1].reply='我已逐帧确认切镜与重拍对齐。';
  b.lanes[0].nodes.push(...next);await save();
  const second=await call('check');
  await call('feedback',{...second,field:'progress',code,value:'effective',revision:0});
  b.lanes[0].nodes.push(...turn(3));await save();
  const changed=await call('read',await call('check'));
  assert.equal(changed.report.issues[0].code,code);
  assert.equal(changed.feedback[code].progress,undefined);
  assert.ok(changed.report.issues[0].events.every(e=>!e.state));
  const {notes}=await call('list',{includeNotebook:true});
  assert.equal(notes.length,2);
  assert.equal(notes.find(n=>n.earlier).progress,'effective');
  assert.equal(notes.find(n=>n.events.some(e=>e.state==='applied')).coaching.prompt,finding().prompt);
  assert.equal((await call('read',second)).feedback[code].progress,'effective');
});

test('historical observations without version tags stay with their first recorded method',async()=>{
  const {legacyIndex,bindLegacy}=await import('../../src/coach/methods.mjs');
  const snapshot=(createdAt,prompt)=>({createdAt,issues:[{code:'topic',coaching:{audience:'me',prompt},
    events:[{state:'applied',focus:'quote'},{}]}]});
  const a=snapshot('2026-12-13','用真实案例对比'),b=snapshot('2026-12-14','遮住提示词');
  const index=legacyIndex([b,a]);
  bindLegacy(b,index);bindLegacy(a,index);
  assert.equal(a.issues[0].events.length,2);
  assert.deepEqual(b.issues[0].events,[{}]);
});

test('notebook summaries add a transferable lesson without rejecting good advice when the summary fails',async()=>{
  const b=board(),data=semanticData({meta:{id},board:b}),batch=batchFor(data);
  const lesson={title:'把时间差换算成帧数',before:'画面和重拍差了半秒。',insight:'只听声音很难确认偏差发生在哪一帧。',next:'字幕对不上口型时，也可以在时间线上逐帧看。'};
  const read=lesson=>compileActive(data,batch,null,output({...finding(),lesson})).issues[0].coaching;
  assert.deepEqual(read(lesson).lesson,lesson);
  for(const patch of [{title:'<img src=x>'},{next:finding().prompt},{before:''},{insight:'这种方法已经掌握'}]){
    assert.equal(read({...lesson,...patch}).lesson,undefined);
  }
});

test('a follow-up has to match an actual step, a later quote and its own task',()=>{
  const b=board(),snapshot=()=>semanticData({meta:{id},board:b});
  const data=snapshot(),prev=compileActive(data,batchFor(data),null,output(finding()));
  const next=turn(2);next[1].reply='我已逐帧确认切镜与重拍对齐。';
  b.lanes[0].nodes.push(...next);
  const d=snapshot(),batch=batchFor(d,prev);
  const run=patch=>compileActive(d,batch,prev,{answer:{findings:[],observations:[{previous:'P0',state:'applied',
    quote:'逐帧确认切镜与重拍对齐',methodStep:'在重拍帧切镜',change:'逐帧确认了切换点。',evidence:{summary:'逐帧核对',ids:['S1-2-1','S1-2-2']},...patch}]}}).issues[0].events;
  assert.equal(run({})[0].change,'逐帧确认了切换点。');
  for(const patch of [{methodStep:'听声音对齐'},{change:'已经掌握'},{quote:'好的，稍后我会试一试'}])assert.equal(run(patch).length,1);
});

test('effective results count verified uses in distinct tasks and undo cleanly',async t=>{
  const {recommend}=await import('../../src/coach/coach-notes.js');
  let k=0;
  const {call,b,save}=await setup(t,async()=>{
    if(!k++)return output(finding());
    const ref=['','','S1-2','S1-3','S2-1'][k];
    return {answer:{findings:[],observations:[{previous:'P0',state:'applied',
      quote:'逐帧确认切镜与重拍对齐',methodStep:'在重拍帧切镜',change:'实际核对了切换点。',evidence:{summary:'核对',ids:[ref+'-1',ref+'-2']}}]}};
  });
  await call('check');
  for(let j=2;j<=4;j++){
    const nodes=turn(j);nodes[1].reply='我已逐帧确认切镜与重拍对齐。';
    if(j===4)b.lanes.push({kind:'real',id:'different',threadId:'new',nodes});
    else b.lanes[0].nodes.push(...nodes);
    await save();await call('check');
  }
  const list=async()=>(await call('list',{includeNotebook:true})).notes[0];
  const {code,events}=await list();
  const uses=events.filter(e=>e.state==='applied');
  assert.equal(uses.length,3);
  const vote=(e,revision,value=true)=>call('feedback',{reportId:e.reportId,code,field:'confirm',value,revision,index:e.index,key:e.key});
  const result=async()=>recommend([{code:'other',coaching:{audience:'me',basis:'gap'},events:[]},await list()]).rows[0][0];
  await vote(uses[0],0);await vote(uses[1],1);assert.equal(await result(),'effective');
  await vote(uses[2],2);assert.equal(await result(),'proven');
  await vote(uses[2],3,false);assert.equal(await result(),'effective');
});

test('personal archive shares verified methods across projects, with local history, revisions, confirmations and deletion',async t=>{
  const practice={method:'在重拍帧切换镜头',criterion:'重拍与镜头起点同帧'};
  const prompts=[];
  const {call,db}=await setup(t,async({text})=>{
    prompts.push(text);
    if(prompts.length===1)return output({...finding(),practice});
    return {answer:{findings:[],observations:[{previous:'G0',state:'applied',
      quote:'逐帧确认切镜与重拍对齐',methodStep:practice.method,change:'导出前逐帧核对了重拍。',
      evidence:{summary:'切换检查',ids:['S1-1-1','S1-1-2']}}]}};
  });
  const from=await call('check');
  const other=(await db('copy',{id})).meta.id;
  const personal=(project=id,scope='')=>call('list',{id:project,includeNotebook:true,notebookScope:'personal',notebookProject:scope});
  const empty=await personal(other);
  assert.equal(empty.history.length,0);
  assert.equal(empty.notes.length,1);
  assert.equal(empty.notes[0].projectId,id);
  const next=board();
  Object.assign(next.lanes[0],{id:'other-lane',threadId:'other-thread',nodes:turn(2,'请处理这段配乐。')});
  next.lanes[0].nodes[1].reply='我已逐帧确认切镜与重拍对齐。';
  await db('write',{id:other,revision:1,name:'另一工程',board:next});
  await call('enable',{id:other,...await call('active-preview',{id:other}),consent:true});
  await call('check',{id:other});
  assert.equal(prompts.length,2);
  assert.ok(prompts[1].includes(practice.criterion));
  assert.doesNotMatch(prompts[1],/重拍与镜头切换相差半秒|模拟工程|secret-lane|只看了画面/);
  const view=await personal(other);
  assert.equal(view.history.length,1);
  assert.notEqual(view.history[0].reportId,from.reportId);
  assert.deepEqual(view.notes,(await personal()).notes);
  assert.equal(view.notes.length,1);
  const [n]=view.notes;
  assert.equal(n.projects,2);
  assert.deepEqual(n.events.map(e=>[e.projectId,e.state,e.confirmed]),[[id,'source',false],[other,'applied',false]]);
  const e=n.events[1];
  const change={id:other,reportId:e.reportId,code:n.variants[e.sourceId].code,field:'confirm',value:true,
    revision:view.revisions[other],index:e.index,key:e.key};
  await call('feedback',change);
  await assert.rejects(call('feedback',change),{status:409});
  const marked=await personal();
  assert.equal(marked.notes[0].events[1].confirmed,true);
  assert.equal(marked.revisions[id],view.revisions[id]);
  assert.equal((await personal(other,id)).notes[0].events.length,1);
  assert.equal((await personal(id,other)).notes[0].events[0].confirmed,true);
  await call('clear',{id:other,version:(await call('list',{id:other})).version});
  assert.equal((await personal()).notes[0].projects,1);
  assert.equal((await personal()).notes[0].events.length,1);
  assert.equal(prompts.length,2);
});

test('personal grouping respects method versions, audience, criteria and copied occurrences',async()=>{
  const {personalNotes,practiceOf}=await import('../../src/coach/personal.mjs');
  const practice={method:'在重拍帧切换镜头',criterion:'重拍与镜头起点同帧'};
  assert.equal(practiceOf({...practice,method:'文件 /tmp/a.png'}),undefined);
  const note={id:'n',practice,coaching:{audience:'agent',prompt:'检查'},events:[{key:'k',lineage:'one',time:1,state:'source'}]};
  const group=other=>personalNotes([{id:'a',notes:[note]},{id:'b',notes:[{...note,...other}]}]);
  assert.equal(group({})[0].events.length,1);
  assert.equal(group({earlier:true}).length,2);
  assert.equal(group({coaching:{...note.coaching,audience:'me'}}).length,2);
  assert.equal(group({practice:{...practice,criterion:'切镜与节拍错开半秒'}}).length,2);
  assert.equal(group({events:[{key:'k',lineage:'other',time:2,state:'source'}]})[0].projects,2);
});

test('notebook links quoted text to the same source and leaves paraphrases unquoted',async()=>{
  const {noteComparison}=await import('../../src/coach/coach-notes.js');
  const original={sourceId:'a',state:'source',excerpt:'这个模块给它加一个底吧。'};
  const different={...original,sourceId:'b'};
  const n={sourceId:'a',events:[different,original],coaching:{why:'你说“这个模块给它加一个底”，没点明操作。',impact:'复制按钮留在外面。'}};
  const result=noteComparison(n,'attention');
  assert.equal(result.event,original);
  assert.equal(result.before,'“这个模块给它加一个底”');
  assert.equal(result.impact,n.coaching.impact);
  n.coaching.why='你只说了“加一个底框”。';
  n.lesson={before:'你只描述了外观。'};
  assert.equal(noteComparison(n,'attention').before,n.lesson.before);
  const change={state:'applied',change:'你列出了需要放在一起的按钮。'};
  n.events.push(change);
  assert.deepEqual(noteComparison(n,'progress'),{before:n.lesson.before,impact:change.change,event:change});
});

test('a standalone title can use the second line without losing the action or context',()=>{
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const title='音乐重拍和镜头切换差了半秒，Agent 交付前要把画面和音轨放在一起核对';
  assert.ok(title.length>32);
  const {coaching}=compileActive(data,batch,null,output({...finding(),title})).issues[0];
  assert.equal(coaching.title,title);
  assert.doesNotMatch(requestText(batch),/尽量在 (17|15) 字内/);
});
test('only ordered verbatim quotes from this case are attached to the original event',()=>{
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const compile=dialogue=>compileActive(data,batch,null,output({...finding(),cases:[{...finding().cases[0],dialogue}]})).issues[0];
  const user={id:'S1-1-1',quote:'重拍与镜头切换相差半秒'},agent={id:'S1-1-2',quote:'只看了画面'};
  const item=compile([user,agent]);
  item.events.unshift({state:'applied',evidence:[]});
  const {index,rows}=conversationFor(item);
  assert.equal(index,1);assert.deepEqual(rows.map(r=>r.quote),[user.quote,agent.quote]);
  for(const bad of [[agent,user],[user,{...agent,quote:'已全部验证'}],[user,{...agent,id:'S2-1-1'}],[user,user]]){
    const rejected=compile(bad);
    assert.equal(rejected.events[0].dialogue,undefined);
    assert.equal(conversationFor(rejected).rows.length,2);
  }
});
test('discard low-value findings and do not transfer agent checks to the user',()=>{
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const count=value=>compileActive(data,batch,null,output({...finding(),value})).issues.length;
  assert.equal(count('omit'),0);
  assert.equal(count('communication'),0);
  assert.equal(count('execution'),1);
});
test('confirmed problems take precedence without reordering the underlying evidence',()=>{
  const a=['agentRisk','agentMethod','agent','agentRisk','agent'].map((basis,id)=>({id,coaching:{basis}}));
  assert.deepEqual(rankSuggestions(a).map(i=>i.id),[2,4,1,0,3]);
  assert.deepEqual(a.map(i=>i.id),[0,1,2,3,4]);
});
test('equivalent new methods are grouped, but different criteria keep separate cards',()=>{
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const practice={method:'对照音轨逐帧核对切镜点',criterion:'切镜与重拍落在同一帧'};
  const first={...finding(),practice},other={...first,title:'切镜跟上鼓点'};
  assert.equal(compileActive(data,batch,null,output(first,other)).issues.length,1);
  other.practice={...practice,criterion:'全部转场的时长保持一致'};
  assert.equal(compileActive(data,batch,null,output(first,other)).issues.length,2);
});

test('a useful method must read as a method and carry one idea through to the prompt',async()=>{
  const {schema}=await import('../../src/coach/semantic.mjs');
  assert.ok(schema.properties.findings.items.required.includes('review'));
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const review={headline:'method',focus:'consistent',gain:'decision'};
  const method={...finding(),audience:'me',kind:'opportunity',value:'decision',review,
    title:'想让转场对准鼓点，先让 Agent 标出重拍在哪一帧',
    why:'你已经指出画面和重拍差了半秒。',
    diagnosis:{basis:'method',original:'重拍与镜头切换相差半秒',outcome:'',impact:'标出具体帧，才能看出要挪动哪个切镜点。'},
    prompt:'先标出重拍所在帧，再逐个核对镜头切换点。',newStep:'先标出重拍所在帧'};
  const check=patch=>compileActive(data,batch,null,output({...method,...patch})).newCodes.length;
  assert.equal(check({}),1);
  assert.equal(check({title:method.diagnosis.original}),0);
  for(const patch of [{headline:'benefit'},{headline:'unclear'},{gain:'recap'},{focus:'drift'}]){
    assert.equal(check({review:{...review,...patch}}),0);
  }
  const agent={...finding(),review:{...review,headline:'problem'}};
  assert.equal(compileActive(data,batch,null,output(agent)).newCodes.length,1);
  assert.equal(compileActive(data,batch,null,output({...agent,review})).newCodes.length,0);
});

const reusable={
  practice:{method:'在重拍帧切换镜头',criterion:'重拍与镜头起点同帧'},
  transfer:{scope:'portable',title:'变化需要同步时，用同一个时间点作参照',
    focus:'让 Agent 逐帧核对两个动作是否同步',why:'凭感觉比较容易漏掉细小的时间差。',
    example:'配字幕时，对照音轨的起点检查文字出现的时间。',
    prompt:'请找出两个动作对应的起始帧，列出相差的帧数。',related:''}
};
test('valid portable guidance links related actions by actor without sharing method evidence',async()=>{
  const {identity}=await import('../../src/coach/personal.mjs');
  const data=semanticData({meta:{id},board:board()}),batch=batchFor(data);
  const read=(patch={},actor='agent')=>{
    batch.practices=[{key:'G0',audience:actor,family:'private-key',method:'逐帧检查字幕位置',criterion:'字幕起点与声音一致'}];
    const result=compileActive(data,batch,null,output({...finding(),...reusable,
      transfer:{...reusable.transfer,related:'G0',...patch}}));
    return result.issues[0].coaching;
  };
  const t=read();
  assert.equal(t.transfer.family,'private-key');
  assert.equal(t.transfer.focus,reusable.transfer.focus);
  assert.notEqual(identity({coaching:t,practice:t.practice}),t.transfer.family);
  assert.notEqual(read({},'me').transfer.family,t.transfer.family);
  assert.doesNotMatch(requestText(batch),/private-key/);
  for(const patch of [{scope:'single'},{why:''},{title:finding().title},{example:'<img src=bad>'},{prompt:'/Users/name/secret'}])
    assert.deepEqual(read(patch).transfer,{scope:'single'});
});

test('single-use advice stays in its report without being promoted into a personal method',async t=>{
  const {call}=await setup(t,async()=>output({...finding(),...reusable,transfer:{scope:'single'}}));
  const latest=await call('check');
  assert.equal((await call('read',latest)).report.issues.length,1);
  assert.equal((await call('list',{includeNotebook:true,notebookScope:'personal'})).notes.length,0);
});

test('archived human reviews cannot supply practice hints or suppress automatic suggestions',async()=>{
  const {trackPractices}=await import('../../src/coach/personal.mjs');
  const stored={coaching:finding(),active:false,practice:reusable.practice,
    progress:'effective',events:[{confirmed:true,time:1,task:'archived'}]};
  const {quiet,mastered,practices}=trackPractices([stored,{...stored,progress:'mastered'}],[]);
  assert.equal(quiet.size+mastered.size+practices.length,0);
  assert.equal(trackPractices([{...stored,active:true}],[]).practices.length,1);
});

test('only exact confirmed methods suppress alerts, mastered ones also skip a new finding',async()=>{
  const {trackPractices}=await import('../../src/coach/personal.mjs');
  const data=semanticData({meta:{id},board:board()});
  const coaching={...finding(),...reusable};
  const run=(progress,criterion=reusable.practice.criterion)=>{
    const stored={coaching,practice:{...reusable.practice,criterion},progress,events:[{time:1,task:'old'}]};
    const batch=Object.assign(batchFor(data),trackPractices([stored],[]));
    return compileActive(data,batch,null,output(coaching));
  };
  assert.equal(run('effective').newCodes.length,0);
  assert.equal(run('effective').issues.length,1);
  assert.equal(run('mastered').issues.length,0);
  assert.equal(run('mastered','另一个独立的验收条件').newCodes.length,1);
});

test('a later independent regression is visible even after an effective result',async()=>{
  const b=board(),snapshot=()=>semanticData({meta:{id},board:b});
  const first=snapshot(),prev=compileActive(first,batchFor(first),null,output(finding()));
  b.lanes.push({kind:'real',id:'new',threadId:'new',nodes:turn(3)});
  b.lanes[1].nodes[1].reply='又漏掉了重拍检查。';
  const data=snapshot(),batch=batchFor(data,prev,{[prev.issues[0].code]:{progress:'effective'}});
  const answer={findings:[],observations:[{previous:'P0',state:'repeat',quote:'又漏掉了重拍检查',methodStep:'在重拍帧切镜',
    change:'Agent 再次遗漏重拍检查。',evidence:{summary:'新的独立任务',ids:['S2-1-1','S2-1-2']}}]};
  assert.equal(compileActive(data,batch,prev,{answer}).issues[0].events[0].state,'repeat');
});

import {screenOutput} from '../../src/coach/semantic.mjs';

function reviewSample(){
  const b=board();
  b.lanes[0].nodes[1].reply+='已发预览。';
  const data=semanticData({meta:{id},board:b}),batch=batchFor(data);
  const f={...finding(),...reusable,placement:'card'};
  f.cases[0].dialogue=[{id:'S1-1-1',quote:'重拍与镜头切换相差半秒'},{id:'S1-1-2',quote:'已发预览。'}];
  return {data,batch,f};
}
test('an unrelated sentence in the right reply is replaced with verified proof',()=>{
  const {data,batch,f}=reviewSample();
  const report=compileActive(data,batch,null,output(f)),item=report.issues[0];
  const visible=conversationFor(item).rows;
  assert.match(visible[1].quote,/只看了画面，没有核对重拍/);
  assert.deepEqual(checkReview(data,report).invalid,[]);
  item.events[0].dialogue[1].quote='捏造的回复';
  assert.equal(checkReview(data,report).invalid.length,1);
});
test('historic editorial files cannot supply card text, notebook methods or model context',async t=>{
  const {writeFile,readFile}=await import('node:fs/promises');
  const {digest}=await import('../../src/coach/data.mjs');
  const {methodKey}=await import('../../src/coach/methods.mjs');
  const requests=[];
  const f={...finding(),...reusable};
  const {call,root,b,save}=await setup(t,async({text})=>{
    requests.push(text);
    return requests.length===1?output(f):output();
  });
  const {reportId}=await call('check');
  const before=await call('read',{reportId});
  const {notes}=await call('list',{includeNotebook:true});
  const item=before.report.issues[0],note=notes[0];
  const folder=join(root,'reports','projects',id),file=join(folder,reportId+'.json');
  await writeFile(join(folder,'guides.json'),JSON.stringify({
    [digest([item.code,methodKey(item)])]:{cardTitle:'人工覆盖',transfer:{...reusable.transfer,title:'人工覆盖'}}
  }));
  await writeFile(join(folder,'notebook-reviews.json'),JSON.stringify({
    [digest([note.id,note.events.map(e=>e.key).sort()])]:{practice:{...reusable.practice,method:'人工覆盖的检查方法'}}
  }));
  const snapshot=JSON.parse(await readFile(file));
  Object.assign(snapshot.issues[0].coaching,{cardTitle:'人工覆盖',cardPrompt:'人工覆盖',cardExplanation:'人工覆盖'});
  const bytes=JSON.stringify(snapshot);
  await writeFile(file,bytes);
  assert.deepEqual(await call('read',{reportId}),before);
  assert.deepEqual((await call('list',{includeNotebook:true})).notes,notes);
  b.lanes[0].nodes.push(...turn(2,'请继续看下一个镜头'));await save();
  await call('check');
  assert.equal(requests.length,2);
  assert.doesNotMatch(requests[1],/人工覆盖/);
  assert.equal(await readFile(file,'utf8'),bytes);
});
test('the independent reader sees the final quote only and can withhold a card, a note or a family link',async()=>{
  const {data,batch,f}=reviewSample();
  batch.practices=[{key:'G0',audience:'agent',family:'do-not-send',method:'检查字幕时间',criterion:'和旁白同时出现'}];
  f.transfer={...f.transfer,related:'G0'};
  const run=async patch=>{
    const out=await screenOutput(data,batch,null,output(f),async({text})=>{
      assert.match(text,/没有核对重拍/);
      assert.doesNotMatch(text,/secret-lane|secret-thread|do-not-send|已发预览/);
      return {answer:{decisions:[{key:'C0',placement:'card',notebook:'keep',reason:'clear',...patch}]}};
    });
    return compileActive(data,batch,null,out);
  };
  assert.equal((await run({reason:'overreach'})).issues.length,0);
  assert.equal((await run({placement:'omit'})).issues.length,0);
  assert.equal((await run({notebook:'omit'})).issues[0].coaching.transfer.scope,'single');
  assert.notEqual((await run({notebook:'separate'})).issues[0].coaching.transfer.family,'do-not-send');
  const quiet=await run({placement:'reference'});
  assert.equal(quiet.issues[0].coaching.reference,true);
  assert.equal(quiet.newCodes.length,0);
  await assert.rejects(run({key:'C1'}));
});
test('internal product tests and empty batches never need a second call',async()=>{
  const {data,batch,f}=reviewSample();
  for(const proposal of [output({...f,placement:'internal'}),output()]){
    const out=await screenOutput(data,batch,null,proposal,()=>assert.fail('unnecessary request'));
    assert.deepEqual(out.answer.findings,[]);
  }
});

test('active service reviews a batch only once, debits both calls and caches the result',async t=>{
  const {readFile}=await import('node:fs/promises');
  let count=0;
  const {call,root}=await setup(t,async()=>{count++;return output({...finding(),...reusable,placement:'card'});},async({text})=>{
    count++;
    assert.doesNotMatch(text,/secret-name|secret-lane/);
    return {answer:{decisions:[{key:'C0',placement:'reference',notebook:'keep',reason:'clear'}]}};
  });
  const {reportId}=await call('check');
  const {report}=await call('read',{reportId});
  assert.equal(report.issues[0].coaching.reference,true);
  assert.deepEqual(report.newCodes,[]);
  assert.equal((await call('check')).cached,true);
  assert.equal(count,2);
  assert.equal(JSON.parse(await readFile(join(root,'reports','projects',id,'active.json'),'utf8')).used,2);
});

test('an applied method leaves reminders and returns only on a recurrence',async()=>{
  const item={coaching:{transfer:{scope:'portable'}},events:[{state:'applied'},{}]};
  assert.equal(currentSuggestion(item),false);
  item.events.unshift({state:'repeat'});
  assert.equal(currentSuggestion(item),true);
  item.coaching.reference=true;
  assert.equal(currentSuggestion(item),false);
});

test('the reviewer can promote reusable Agent checks to the panel without triggering a push',async()=>{
  const {data,batch,f}=reviewSample();
  Object.assign(f,{action:'check',kind:'opportunity',placement:'reference'});
  f.cases[0].proof.result='';
  f.diagnosis={...f.diagnosis,basis:'agentRisk',impact:'剪辑时可能会漏掉错位的切镜点。'};
  const run=async placement=>{
    const screened=await screenOutput(data,batch,null,output(f),async({text})=>{
      assert.match(text,/"action":"check"/);
      return {answer:{decisions:[{key:'C0',placement,notebook:'keep',reason:'clear'}]}};
    });
    return compileActive(data,batch,null,screened);
  };
  const report=await run('selfCheck'),check=report.issues[0];
  assert.equal(check.coaching.selfCheck,true);
  assert.equal(check.coaching.basis,'agentRisk');
  assert.equal(currentSuggestion(check),true);
  assert.deepEqual(report.newCodes,[]);
  assert.deepEqual(checkReview(data,report).invalid,[]);
  const problem={coaching:{basis:'agent'}},strength={coaching:{basis:'agentStrength'}};
  assert.deepEqual(rankSuggestions([check,strength,problem]),[problem,check,strength]);
  assert.equal(currentSuggestion((await run('reference')).issues[0]),false);
  assert.equal(currentSuggestion((await run('card')).issues[0]),false);
  f.placement='selfCheck';f.diagnosis.basis='agentMethod';
  assert.deepEqual((await run('card')).newCodes,[]);
  assert.equal((await run('reference')).issues[0].coaching.reference,true);
  assert.equal((await run('omit')).issues.length,0);
  for(const patch of [{action:'phrase'},{practice:null},{verify:''}]){
    assert.equal(compileActive(data,batch,null,output({...f,...patch})).issues.length,0);
  }
});

test('display-only checks stay quiet even for a saved report containing the original alert code',async()=>{
  const item={code:'a',coaching:{selfCheck:true,audience:'agent',basis:'agentMethod'}};
  let resolve;
  const checked=new Promise(r=>{resolve=r});
  const live=startDiscovery({projectId:id,canRun:()=>true,changed:resolve,
    call:async action=>action==='check'?{enabled:true,reportId:'test'}:
      {report:{reportId:'test',issues:[item],newCodes:['a']},feedback:{},status:{stale:false}}});
  live.start();await checked;
  assert.equal(live.message,'');
  assert.ok(!live.pending());
  live.stop();
});

test('review cannot credit a promise as a later action when the reader rejects it',async()=>{
  const b=board(),snapshot=()=>semanticData({meta:{id},board:b});
  const data=snapshot(),prev=compileActive(data,batchFor(data),null,output(finding()));
  const next=turn(2);next[1].reply='我下次会逐帧确认切镜与重拍对齐。';
  b.lanes[0].nodes.push(...next);
  const d=snapshot(),batch=batchFor(d,prev);
  const outputCandidate={answer:{findings:[],observations:[{previous:'P0',state:'applied',
    quote:'我下次会逐帧确认切镜与重拍对齐',methodStep:'在重拍帧切镜',change:'逐帧确认了切换点。',evidence:{summary:'逐帧核对',ids:['S1-2-1','S1-2-2']}}]}};
  let called=false;
  const out=await screenOutput(d,batch,prev,outputCandidate,({text})=>{
    called=true;
    assert.match(text,/下次会逐帧/);
    return {answer:{decisions:[{key:'O0',reason:'overreach',placement:'omit',notebook:'omit'}]}};
  });
  assert.equal(called,true);
  assert.equal(compileActive(d,batch,prev,out).issues[0].events.length,1);
});
test('review budget is reserved before the first request and a failed review cannot publish',async t=>{
  const {readFile,writeFile}=await import('node:fs/promises');
  let calls=0;
  const {call,root,b,save}=await setup(t,async()=>{calls++;return output({...finding(),...reusable,placement:'card'});},
    async()=>{calls++;throw Error('review unavailable');});
  await assert.rejects(call('check'));
  assert.equal((await call('list')).history.length,0);
  const path=join(root,'reports','projects',id,'active.json');
  const cfg=JSON.parse(await readFile(path,'utf8'));
  assert.equal(cfg.used,2);
  await writeFile(path,JSON.stringify({...cfg,used:11}));
  b.lanes[0].nodes.push(...turn(2));await save();
  assert.equal((await call('check')).limit,true);
  assert.equal(calls,2);
});

test('a remedy for an evidenced problem can reach independent review without changing the raw candidate',async()=>{
  const {data,batch,f}=reviewSample();
  f.review={headline:'method',focus:'consistent',gain:'decision'};
  const original=structuredClone(f);
  const run=async (candidate,patch={})=>{
    const screened=await screenOutput(data,batch,null,output(candidate),async({text})=>{
      assert.ok(text.includes(candidate.title));
      return {answer:{decisions:[{key:'C0',placement:'card',notebook:'keep',reason:'clear',...patch}]}};
    });
    return compileActive(data,batch,null,screened);
  };
  assert.equal(compileActive(data,batch,null,output(f)).issues.length,0);
  assert.equal((await run(f)).issues[0].coaching.title,f.title);
  assert.deepEqual(f,original);
  for(const reason of ['drift','overreach','unrelated','duplicate'])assert.equal((await run(f,{reason})).issues.length,0);
  const me={...f,audience:'me',action:'phrase',value:'decision',diagnosis:{basis:'gap',
    original:'重拍与镜头切换相差半秒',outcome:'只看了画面',impact:'这段剪辑需要重新校准声音。'}};
  assert.equal((await run(me)).issues[0].coaching.basis,'gap');
  for(const patch of [{outcome:'不存在的后果'},{original:'未说过的要求'}]){
    assert.equal((await run({...me,diagnosis:{...me.diagnosis,...patch}})).issues.length,0);
  }
  for(const patch of [{headline:'unclear'},{headline:'benefit'},{focus:'drift'},{gain:'recap'}]){
    assert.equal((await run({...f,review:{...f.review,...patch}})).issues.length,0);
  }
});
test('a method title for a preventive check is quiet even when the reader suggests a card',async()=>{
  const {data,batch,f}=reviewSample();
  Object.assign(f,{review:{headline:'method',focus:'consistent',gain:'transfer'},kind:'opportunity',action:'check',
    diagnosis:{...f.diagnosis,basis:'agentRisk',impact:'可能错过音画不同步的地方。'}});
  f.cases[0].proof.result='';
  for(const placement of ['selfCheck','card']){
    const result=await screenOutput(data,batch,null,output({...f,placement}),async()=>({
      answer:{decisions:[{key:'C0',placement:'card',notebook:'keep',reason:'clear'}]}
    }));
    const report=compileActive(data,batch,null,result);
    assert.equal(report.issues[0].coaching.selfCheck,true);
    assert.deepEqual(report.newCodes,[]);
    assert.equal(report.issues[0].coaching.incidents,undefined);
  }
});

test('courtesy alone leaves the previous report intact and never consumes a call',async t=>{
  let calls=0;
  const {b,save,enable,call}=await setup(t,async()=>{return ++calls===1?output(finding()):output();});
  await enable();
  const first=await call('check');
  const receipt=turn(2,'收到，谢谢！');
  receipt[1].reply='不客气！';
  b.lanes[0].nodes.push(...receipt);
  await save();
  assert.equal((await call('active-preview')).state,'waiting');
  assert.equal((await call('check')).reportId,first.reportId);
  assert.equal(calls,1);
  b.lanes[0].nodes.push(...turn(3,'谢谢，但漏了最后一帧。'));
  await save();
  assert.equal((await call('active-preview')).state,'pending');
  await call('check');
  assert.equal(calls,2);
});

test('only closed courtesy pairs are skipped, even when more than 32 arrive',()=>{
  const pair=(user,assistant,image=false)=>({fresh:true,image,messages:[
    {role:'user',text:user},{role:'assistant',text:assistant}
  ]});
  const receipt=pair('谢谢','不客气');
  assert.equal(needsAnalysis({turns:[receipt]}),false);
  for(const detail of [pair('收到？','不客气'),pair('thanks','已经同步到正式环境。'),pair('好，改吧','不客气'),
    pair('谢谢','不客气',true),pair('收到，但是有点慢','不客气'),pair('Thanks','You’re welcome. I updated the file.')]){
    assert.equal(needsAnalysis({turns:[receipt,detail]}),true);
  }
  const b=board();
  for(let n=2;n<=34;n++){
    const nodes=turn(n,'收到');
    nodes[1].reply='不用谢';
    b.lanes[0].nodes.push(...nodes);
  }
  const batch=batchFor(semanticData({meta:{id},board:b}));
  assert.equal(batch.turns.length,32);
  assert.equal(needsAnalysis(batch),true);
  assert.equal(batch.turns[0].turn,'S1-1');
});

test('brief generation keeps the full evidence, history and multi-session use full instructions',()=>{
  const {batch}=reviewSample();
  const brief=requestText(batch);
  const payload=t=>JSON.parse(t.split('\n').at(-1));
  assert.deepEqual(payload(brief).turns,batch.turns);
  const history={key:'P0',audience:'agent',method:'检查转场',feedback:'wrong',reason:'misread',progress:'mastered'};
  const full=requestText({...batch,notes:[history]});
  assert.deepEqual(payload(full).notes,[history]);
  assert.ok(brief.length<full.length*0.8);
  for(const change of [{practices:[{key:'G0'}]},{turns:[...batch.turns,{turn:'S2-1',fresh:true}]},
    {turns:[{...batch.turns[0],fresh:false}]}]){
    assert.equal(requestText({...batch,...change}).split('\n').slice(0,-1).join('\n'),full.split('\n').slice(0,-1).join('\n'));
  }
});

function preventiveCheck(){
  const {f}=reviewSample();
  Object.assign(f,{action:'check',kind:'opportunity',placement:'selfCheck'});
  f.cases[0].proof.result='';
  f.diagnosis={...f.diagnosis,basis:'agentRisk',impact:'剪辑时可能会漏掉错位的切镜点。'};
  return f;
}
const verdict=(model,placement='selfCheck')=>({model,usage:{totalTokens:12},
  answer:{decisions:[{key:'C0',placement,notebook:'keep',reason:'clear'}]}});
test('bounded review accepts only matching clear votes and never escalates quiet checks to alerts',async()=>{
  const {data,batch,f}=reviewSample();
  for(const [item,model,allowed] of [[preventiveCheck(),'gpt-6.3-astra',true],[f,'gpt-6.3-astra',false],
    [preventiveCheck(),'other',false],[{...preventiveCheck(),placement:'reference'},'gpt-6.3-astra',false],
    [{...preventiveCheck(),transfer:{...reusable.transfer,related:'G0'}},'gpt-6.3-astra',false]]){
    const calls=[];
    const result=await screenOutput(data,batch,null,{...output(item),model},async p=>{
      calls.push(!!p.lightReview);
      return verdict(p.lightReview?'gpt-6.2-sol':model,'card');
    },null,{allowLight:true});
    assert.deepEqual(calls,[allowed]);
    if(allowed)assert.deepEqual(compileActive(data,batch,null,result).newCodes,[]);
  }
});

test('failed, incomplete or adverse light review is charged and retried once, never past daily cap',async t=>{
  const {readFile,writeFile}=await import('node:fs/promises');
  for(const mode of ['error','invalid','omit','lastTwo']){
    const calls=[];
    const {call,root,enable}=await setup(t,async()=>({...output(preventiveCheck()),model:'gpt-6.3-astra'}),
      async p=>{
        calls.push(!!p.lightReview);
        if(!p.lightReview)return verdict('gpt-6.3-astra');
        if(mode==='error')throw Error('unavailable');
        if(mode==='invalid')return {model:'gpt-6.2-sol',answer:{decisions:[]}};
        return verdict('gpt-6.2-sol','omit');
      });
    await enable();
    const path=join(root,'reports','projects',id,'active.json');
    const cfg=async()=>JSON.parse(await readFile(path,'utf8'));
    if(mode==='lastTwo')await writeFile(path,JSON.stringify({...await cfg(),used:10,day:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})}));
    const result=await call('check');
    assert.deepEqual(calls,mode==='lastTwo'?[false]:[true,false]);
    assert.equal((await cfg()).used,mode==='lastTwo'?12:3);
    const {report}=await call('read',result);
    assert.equal(report.issues.length,1);
    assert.equal(report.usage.reviewModel,'gpt-6.3-astra');
    assert.equal(!!report.usage.lightAttempt,mode!=='lastTwo');
  }
});

test('a cancelled light review never starts another call or publishes',async t=>{
  const controller=new AbortController();
  let reviews=0;
  const {call}=await setup(t,async()=>({...output(preventiveCheck()),model:'gpt-6.3-astra'}),
    async p=>{
      reviews++;
      assert.equal(p.lightReview,true);
      controller.abort();
      throw controller.signal.reason;
    });
  await assert.rejects(call('check',{},controller.signal),{name:'AbortError'});
  assert.equal(reviews,1);
  assert.equal((await call('list')).history.length,0);
});
