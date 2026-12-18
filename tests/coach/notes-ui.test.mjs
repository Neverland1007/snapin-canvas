import test from 'node:test';
import assert from 'node:assert/strict';
import { accentFor, notebookGroups } from '../../src/coach/coach-notes.js';

function note(code, audience = 'user', events = []) {
  return {code, coaching: {audience, basis: audience === 'agent' ? 'agent' : 'gap'}, events};
}

test('personal review separates recent changes from Agent reminders and excludes archived notes', () => {
  const lead = note('gap');
  const change = note('change', 'agent', [{state:'applied', task:'a'}]);
  const shared = {...note('shared', 'agent'), projects: 2};
  const single = {...note('one', 'agent'), projects: 1};
  const retired = note('old');
  retired.coaching.retired = true;
  const mastered = {...note('done'), progress: 'mastered'};
  const input = [retired, mastered, single, lead, change, shared];
  const groups = notebookGroups(input);
  assert.equal(groups.lead, lead);
  assert.deepEqual(groups.changes, [change]);
  assert.deepEqual(groups.agents, [shared, single]);
  assert.deepEqual(groups.visible, [single, lead, change, shared]);
  assert.equal(input.length, 6);
});

test('an Agent-only project can show one lead without duplicating it, empty scopes stay empty', () => {
  const one = note('one','agent');
  assert.deepEqual(notebookGroups([one]), {lead:one, visible:[one], changes:[], agents:[]});
  assert.deepEqual(notebookGroups([]), {lead:undefined, visible:[], changes:[], agents:[]});
});

test('review headline highlights words that occur in the actual note', () => {
  assert.equal(accentFor('把建议和对应操作放在同一个底框里'), '放在同一个底框里');
  assert.equal(accentFor('改图前，先列出保留项。'), '先列出保留项');
  assert.equal(accentFor(''), '');
});

import {families,statusForNote,changeText} from '../../src/coach/coach-notes.js';
test('review and library group methods without pooling different criteria or actors',()=>{
  const a=note('a','me'),b=note('b','me'),c=note('c','agent');
  for(const n of [a,b,c])n.coaching.transfer={scope:'portable',family:'same'};
  a.events.push({state:'applied',task:'1',confirmed:true,change:'你按同样标准复查了两版。'});
  b.events.push({state:'applied',task:'2',confirmed:true,change:'你对照了同一份输入。'});
  assert.deepEqual(families([a,b,c]),[[a,b],[c]]);
  assert.equal(statusForNote(a),'已确认有效');
  assert.equal(statusForNote(b),'已确认有效');
  const {lead,agents,changes}=notebookGroups([a,b,c]);
  assert.equal(lead,c);assert.deepEqual(changes,[a]);assert.deepEqual(agents,[]);
});
test('review distinguishes use, distinct confirmed tasks and later recurrence',()=>{
  const n=note('a','agent',[{state:'applied',task:'p'},{state:'applied',task:'p'}]);
  assert.equal(statusForNote(n),'已尝试');
  n.events.forEach(e=>e.confirmed=true);
  assert.equal(statusForNote(n),'已确认有效');
  n.events.push({state:'applied',task:'q',confirmed:true});
  assert.equal(statusForNote(n),'2 个任务已确认有效');
  n.events.push({state:'repeat',change:'Agent 只检查了宽屏。'});
  assert.equal(statusForNote(n),'再次遇到');
  assert.match(changeText(n),/再次遇到.*只检查了宽屏/);
});
test('a change has to be recent, and a later attempt no longer heads unresolved issues',()=>{
  const a=note('a','me',[{state:'applied',time:Date.now()-31*86400000}]);
  const b=note('b','me',[{state:'source',time:Date.now()}]);
  const c=note('c','me',[{state:'applied',change:'你更换了样本。',time:Date.now()}]);
  const result=notebookGroups([a,c,b]);
  assert.equal(result.lead,b);assert.deepEqual(result.changes,[c]);
  assert.equal(changeText(c),'你更换了样本。');
});

test('the reusable rule includes the proven check only and falls back when a vote is undone',async()=>{
  const {promptFor}=await import('../../src/coach/coach-notes.js');
  const n=note('a','agent',[{state:'applied',task:'a',confirmed:true},{state:'applied',task:'b',confirmed:true}]);
  n.practice={method:'对照原稿检查修改范围',criterion:'保留项没有被改动'};
  n.coaching.transfer={scope:'portable',family:'edit',prompt:'修改后检查。'};
  assert.match(promptFor(n),/对照原稿检查修改范围.*保留项没有被改动/);
  n.events[1].confirmed=false;
  assert.equal(promptFor(n),n.coaching.transfer.prompt);
  n.events[1].confirmed=true;
  n.events.push({state:'repeat',task:'c'});
  assert.equal(promptFor(n),n.coaching.transfer.prompt);
});

test('library references never fill the review, and the chosen example owns its copy',async()=>{
  const {promptFor}=await import('../../src/coach/coach-notes.js');
  const a=note('a','agent'),b=note('b','agent');
  for(const n of [a,b]){
    n.coaching.reference=true;
    n.coaching.transfer={scope:'portable',family:'compare',prompt:'一次只改一个条件',use:n.code};
  }
  const {visible,lead,agents}=notebookGroups([a,b]);
  assert.equal(visible.length,2);assert.equal(lead,undefined);assert.deepEqual(agents,[]);
  assert.deepEqual(families(visible)[0].map(promptFor),['a','b']);
});
test('the review leads with a documented change ahead of an optional tip and never calls use a success',()=>{
  const method=note('tip','me');method.coaching.basis='method';
  const t=Date.now();
  const changed=note('new','agent',[{state:'source',time:t-1000},{state:'applied',time:t,change:'只修改了预览。'}]);
  const result=notebookGroups([method,changed]);
  assert.equal(result.lead,changed);
  assert.deepEqual(result.changes,[]);
  assert.equal(statusForNote(changed),'已尝试');
  assert.equal(changeText(changed),'Agent 只修改了预览。');
});
test('optional Agent checks remain searchable without being presented as a confirmed problem',()=>{
  const check=note('check','agent',[{state:'source',time:Date.now()-1000}]);
  Object.assign(check.coaching,{basis:'agentRisk',selfCheck:true});
  const groups=notebookGroups([check]);
  assert.deepEqual(groups.visible,[check]);
  assert.equal(groups.lead,undefined);
  assert.deepEqual(groups.agents,[]);
  check.events.push({state:'applied',time:Date.now(),task:'one'});
  assert.equal(notebookGroups([check]).lead,check);
  assert.equal(statusForNote(check),'已尝试');
});
