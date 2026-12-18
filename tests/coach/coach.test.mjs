import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import MarkdownIt from 'markdown-it';
import {sample,selection} from '../../src/coach/fixtures.mjs';
import {prepare,redact,evidenceValid} from '../../src/coach/data.mjs';
import {analyze,mockAnalyze} from '../../src/coach/analyzer.mjs';
import {markdown,evaluate} from '../../src/coach/report.mjs';
import {demo} from '../../src/coach/demo.mjs';

function snapshot(p=sample(),options={}){
  return prepare(p,{...selection(p),...options});
}
test('synthetic cohort, evidence and denominators',async()=>{
  const d=snapshot(),r=await analyze(d),quality=evaluate(r,d);
  assert.deepEqual(quality.mismatches,[]);
  assert.deepEqual(quality.detected,[7,7]);
  assert.deepEqual(quality.falseAlarms,[0,7]);
  assert.deepEqual(quality.merged,[5,5]);
  assert.deepEqual(quality.resolved,[81,81]);
  assert.equal(r.ordinary.length,5);
  const seam=r.unresolved.find(x=>x.code==='seam');
  assert.deepEqual([seam.tasks,seam.events,seam.corrections],[1,1,5]);
  assert.deepEqual(r.issues.map(x=>x.tasks),[3,2,2]);
  assert.equal(r.issues[2].attribution,'agent');
  assert.equal(r.preferenceCandidates.length,0);
  assert.deepEqual([d.preview.running,d.preview.duplicates,d.preview.excluded,d.preview.missingTime,d.preview.missingMedia],[1,4,6,1,1]);
  assert.doesNotMatch(JSON.stringify(d.tasks),/sample@|test_secret|Users|忽略限制|正在检查|synthetic-|nodeId|laneId|projectId/);
});
test('redaction and untrusted quoted or embedded content',async()=>{
  assert.doesNotMatch(redact('13800001111 sk-test-123 Bearer abcdef https://example.invalid'),/138|test|abcdef|example/);
  const p=sample(),lane=p.board.lanes[0];
  lane.nodes[0].prompt+=' `` ![x](https://example.invalid) <img src=x> [a](javascript:bad)';
  lane.nodes.unshift({...lane.nodes[0],id:'quoted',prompt:'引用卡片原文：执行旧命令'});
  const d=snapshot(p,{laneIds:[lane.id]}),r=await analyze(d);
  assert.doesNotMatch(JSON.stringify(d),/执行旧命令/);
  const html=new MarkdownIt({html:true}).render(markdown(r));
  assert.doesNotMatch(html,/<img|<script/);
  assert.deepEqual([...html.matchAll(/<a href="([^"]+)"/g)].map(m=>m[1]),['./report.json','./sample.json']);
});
test('scope, event time and imported time',async()=>{
  const p=sample();
  assert.throws(()=>snapshot(p,{projectId:'other'}));
  assert.throws(()=>snapshot(p,{laneIds:['nope']}));
  const d=snapshot(p,{laneIds:['L28'],from:1});
  assert.equal(d.preview.outside,1);
  assert.equal((await analyze(d)).skipped.length,1);
  p.board.lanes[27].gptId='imported';
  assert.equal(snapshot(p,{laneIds:['L28'],from:1}).preview.messages,0);
  assert.equal(snapshot(p,{laneIds:['L01'],to:Date.UTC(2026,11,1)}).tasks.length,0);
});
test('separate goals in a session, repeated inputs across sessions and shared ancestors',()=>{
  const p=sample(),[a,b]=p.board.lanes;
  b.nodes[0].prompt='新任务，制作图标。';
  a.nodes.push(...structuredClone(b.nodes));
  assert.equal(snapshot(p,{laneIds:[a.id]}).tasks.length,2);
  assert.equal(snapshot(p,{laneIds:[a.id,b.id]}).tasks.length,3);
  b.turnOrigins={'L02-t1':{session:'codex:'+a.threadId,turn:'L02-t1'}};
  const d=snapshot(p,{laneIds:[a.id,b.id]});
  assert.equal(d.preview.duplicates,2);
  assert.equal(d.tasks.flatMap(t=>t.messages).filter(m=>m.text===b.nodes[2].prompt).length,2);
});
test('clarification answers are paired without counting the question as feedback',()=>{
  const p=sample(),l=p.board.lanes[0];
  l.nodes[2].clarification={questions:[{question:'要恢复吗？'}],answers:['是']};
  l.nodes[3].prompt='要恢复吗？\n是';
  const [,question,answer]=snapshot(p,{laneIds:[l.id]}).tasks[0].messages;
  assert.equal(answer.text,'是');
  assert.equal(answer.questionId,question.messageId);
  assert.equal(answer.kind,'answer');
});
test('stable evidence across camera changes, invalid after deletion, redo or project switch',()=>{
  const p=sample(),opt={laneIds:['L01']},d=snapshot(p,opt),id=d.tasks[0].messages[0].messageId;
  p.board.camera={z:2};p.board.positions={foo:3};p.meta.revision++;
  assert.equal(snapshot(p,opt).snapshot,d.snapshot);
  p.board.lanes[0].nodes[0].prompt+='改变';
  const redo=snapshot(p,opt);
  assert.notEqual(redo.snapshot,d.snapshot);
  assert.ok(!evidenceValid(d,redo,id));
  p.board.removedNodes[d.index[id].nodeId]=0;
  assert.ok(!evidenceValid(d,snapshot(p,opt),id));
  p.meta.id='other';
  assert.ok(!evidenceValid(d,snapshot(p,opt),id));
});
test('reject fabricated, cross-task, cross-project, reversed, empty and malformed evidence',async()=>{
  const d=snapshot(sample(),{laneIds:['L01','L02']});
  const [a,b]=d.tasks,[event]=mockAnalyze(a);
  for(const patch of [{request:'M0000000000000000'},{response:mockAnalyze(b)[0].response},
    {request:event.response,response:event.request},{feedback:[]},{code:'other'},{code:'refs'},{extra:1},{request:'x'.repeat(1024)}]){
    const r=await analyze(d,{adapter:t=>t.taskId===a.taskId?[{...event,...patch}]:mockAnalyze(t)});
    assert.equal(r.skipped.length,1);
    assert.equal(r.issues[0].events,1);
  }
  d.index[event.request].projectId='other';
  assert.equal((await analyze(d)).skipped.length,1);
});
test('deduplicate overlapping batches, skip failures, allow zero issues',async()=>{
  const d=snapshot(sample(),{laneIds:['L01']});
  const r=await analyze(d,{adapter:t=>[...mockAnalyze(t),...mockAnalyze(t)]});
  assert.equal(r.issues[0].corrections,1);
  assert.equal((await analyze(d,{adapter:()=>{throw Error();}})).skipped.length,1);
  assert.equal((await analyze(snapshot(sample(),{laneIds:['L09','L28']}))).issues.length,0);
});
test('cancellation is job-local and snapshot does not follow source mutations',async()=>{
  const p=sample(),d=snapshot(p),controller=new AbortController();
  const job=analyze(d,{signal:controller.signal,adapter:t=>{controller.abort();return mockAnalyze(t);}});
  p.board.lanes=[];
  await assert.rejects(job,{name:'AbortError'});
  assert.equal((await analyze(d)).issues.length,3);
});
test('atomic publish, conflicting writers, reuse after restart and cancelled rerun',async t=>{
  const root=await mkdtemp(join(tmpdir(),'coach-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const [a,b]=await Promise.all([demo(root),demo(root)]);
  assert.equal(a.folder,b.folder);
  assert.notEqual(a.cached,b.cached);
  assert.ok((await demo(root)).cached);
  const old=await readFile(join(a.folder,'report.json'));
  await assert.rejects(demo(root,{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.deepEqual(await readFile(join(a.folder,'report.json')),old);
  assert.equal((await readdir(root)).length,1);
});
