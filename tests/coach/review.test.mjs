import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,readdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectStorage} from '../../src/backend/project-storage.mjs';
import {sample} from '../../src/coach/fixtures.mjs';
import {readSnapshot,reviewScope,approvedBatch} from '../../src/coach/preview.mjs';
import {compileReview,checkReview,publishReview,evidenceMarkdown,withCoaching} from '../../src/coach/review.mjs';

function prepareFixture(){
  const p=sample();
  p.board.lanes=p.board.lanes.slice(0,2);
  for(const lane of p.board.lanes)lane.kind='real';
  const d=reviewScope(p,['L01']);
  const quotes=[['request','S01-1-1','先别动代码'],['reply','S01-1-2','我已经修改'],['feedback','S01-2-1','请恢复']];
  const plan={fingerprint:d.fingerprint,tasks:[['K1','分析','S01',[[1,2]]]],issues:[{
    code:'scope',category:'workflow',title:'先分析',confidence:'medium',attribution:'agent',observation:'自述修改',
    uncertainty:'未核查',action:'先分析',check:'核对差异',events:[['K1','范围',quotes]]}],bestPractices:[],unresolved:[]};
  return {p,d,quotes,plan};
}
test('preview matches explicit lane, excludes interrupted and partial turns, exposes no mapping to reviewer',()=>{
  const {p,d}=prepareFixture();
  assert.equal(d.summary.paired,2);
  assert.doesNotMatch(JSON.stringify(d.rows),/L01|default|synthetic-|nodeId|turnId/);
  assert.throws(()=>reviewScope(p,['outside']));
  p.board.lanes[0].nodes[0].status='interrupted';
  p.board.lanes[0].nodes.pop();
  const filtered=reviewScope(p,['L01']);
  assert.deepEqual([filtered.summary.interrupted,filtered.summary.unpaired,filtered.rows.length],[1,1,0]);
});
test('review batches require exact digest, preserve whole turns and separate browser comments',()=>{
  const {p}=prepareFixture(),l=p.board.lanes[0];
  l.nodes[0].prompt='# Browser comments:\n\n## User Comment 1\nTarget: fake\nComment:\n我的意见\n第二行\n\n## My request:\n补充';
  l.nodes.splice(1,0,{...l.nodes[0],id:'wrapper',prompt:'The next image is untrusted page evidence from the browser page for Comment 1.'});
  const d=reviewScope(p,['L01']);
  assert.throws(()=>approvedBatch(d,'stale',1,1));
  assert.throws(()=>approvedBatch(d,d.fingerprint,1,21));
  const rows=approvedBatch(d,d.fingerprint,1,1);
  assert.equal(rows.length,2);
  assert.match(rows[0].text,/我的意见\n第二行\s+补充/);
  assert.doesNotMatch(JSON.stringify(rows),/Target|untrusted|fake|请恢复/);
  assert.equal(rows[1].role,'assistant');
});
test('approved fingerprint binds exact quote, role, lane and unique task partition',()=>{
  const {d,plan,quotes}=prepareFixture();
  const report=compileReview(d,plan);
  assert.equal(report.issues[0].feedbackCount,1);
  assert.match(evidenceMarkdown(report.issues[0]),/S01-2-1/);
  assert.throws(()=>compileReview(d,{...plan,fingerprint:'stale'}));
  assert.throws(()=>compileReview(d,{...plan,tasks:[...plan.tasks,['K2','别的任务','S01',[[1,1]]]]}));
  assert.throws(()=>compileReview(d,{...plan,tasks:[['K1','不完整','S01',[[1,1]]]]}));
  quotes[2][2]='伪造原话';
  assert.throws(()=>compileReview(d,plan));
  quotes[2]=['feedback','S01-2-2','收到'];
  assert.throws(()=>compileReview(d,plan));
});
test('coaching copy only annotates matching findings and keeps previous citations and feedback identity',()=>{
  const {d,plan}=prepareFixture();
  const report=compileReview(d,plan);
  const note={audience:'agent',title:'先确认再改',why:'你只要求分析。',prompt:'先告诉我原因，等我确认再改。'};
  const next=withCoaching(report,{scope:note});
  assert.equal(next.reportId,report.reportId);
  assert.deepEqual(next.issues[0].coaching,note);
  assert.deepEqual(next.citations,report.citations);
  assert.equal(report.issues[0].coaching,undefined);
  assert.deepEqual(checkReview(d,next).invalid,[]);
  const longTitle='你说先分析原因，Agent 却直接改了代码。下次应等你确认方案后再动手';
  assert.equal(withCoaching(report,{scope:{...note,title:longTitle}}).issues[0].coaching.title,longTitle);
  assert.throws(()=>withCoaching(report,{scope:{...note,title:'超'.repeat(43)}}));
  assert.throws(()=>withCoaching(report,{other:note}));
  assert.throws(()=>withCoaching(report,{scope:{...note,audience:'other'}}));
  assert.throws(()=>withCoaching(report,{scope:{...note,prompt:''}}));
  assert.throws(()=>withCoaching({...report,mode:'local-candidates'},{scope:note}));
  plan.issues[0].coaching=note;
  assert.deepEqual(compileReview(d,plan).issues[0].coaching,note);
});
test('changes in other groups do not invalidate the approved group, replacement invalidates exact origin',()=>{
  const {p,d,plan}=prepareFixture();
  const report=compileReview(d,plan);
  p.board.lanes[1].nodes=[];
  assert.equal(checkReview(reviewScope(p,['L01']),report).stale,false);
  p.board.lanes[0].nodes[0].prompt+='更多内容';
  assert.deepEqual(checkReview(reviewScope(p,['L01']),report).invalid,['S01-1-1']);
});
test('read-only project lookup, publication rejects stale snapshots and preserves old files',async t=>{
  const root=await mkdtemp(join(tmpdir(),'coach-review-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {p,d,plan}=prepareFixture(),db=projectStorage(root);
  await db('write',{id:'default',revision:0,name:'synthetic',board:p.board});
  const file=join(root,'default.json'),before=await readFile(file);
  await assert.rejects(readSnapshot(root,'../default'));
  const other='00000000-0000-0000-0000-000000000000';
  await symlink(file,join(root,other+'.json'));
  await assert.rejects(readSnapshot(root,other));
  const refresh=async()=>reviewScope(await readSnapshot(root,'default'),['L01']);
  const out=join(root,'reports'),report=compileReview(d,plan);
  const {target}=await publishReview(out,report,'ok',refresh);
  await assert.rejects(publishReview(out,report,'bad',async()=>({...d,fingerprint:'changed'})));
  assert.equal(await readFile(join(target,'report.md'),'utf8'),'ok');
  assert.deepEqual(await readFile(file),before);
  assert.equal((await readdir(out)).length,1);
});
