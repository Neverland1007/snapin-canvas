import test from 'node:test';
import assert from 'node:assert/strict';
import {guidance,reviewDue} from '../../src/coach/prompt-guidance.mjs';
import {dimensions,semanticData,batchFor,requestText,screenOutput,compileActive} from '../../src/coach/semantic.mjs';

test('the reference has a review cycle, separate from model selection and user data',()=>{
  const date=Date.parse(guidance.checked);
  assert.ok(guidance.version.includes(guidance.checked));
  assert.equal(new URL(guidance.source).hostname,'developers.openai.com');
  assert.equal(reviewDue(date+29*86400000),false);
  assert.equal(reviewDue(date+30*86400000),true);
});

test('generation and independent review share the current guidance without leaking private identifiers',async()=>{
  const nodes=[
    {kind:'inputText',prompt:'通知里请说明下午三点再更新。'},
    {kind:'assistantText',reply:'通知已经写完，漏掉了下次更新时间。'}
  ].map((n,i)=>({...n,id:'n'+i,turnId:'T1',assets:[],createdAt:Date.now()+i,status:'completed'}));
  const data=semanticData({meta:{id:'default'},board:{lanes:[{kind:'real',id:'private-lane',threadId:'private-thread',nodes}]}});
  const batch=batchFor(data);
  const check=text=>{
    for(const [dimension,,rule] of guidance.rules){
      assert.ok(Object.hasOwn(dimensions,dimension));
      assert.ok(text.includes(rule));
    }
    assert.doesNotMatch(text,/private-lane|private-thread|developers\.openai\.com/);
  };
  check(requestText(batch));
  const [u,a]=batch.turns[0].messages;
  const f={audience:'agent',dimension:'goal',placement:'card',kind:'improve',action:'check',
    title:'通知漏掉下次更新时间',why:'你指定了更新时间，Agent 漏写了。',
    prompt:'请逐项对照已确认的时间，检查成稿。',newStep:'逐项对照已确认的时间',previous:'',
    when:'发布通知前',verify:'通知包含已约定的更新时间',
    diagnosis:{basis:'agent',original:'',outcome:'',impact:'读者不知道何时再查看消息。',reason:'对照原始安排可发现遗漏。'},
    cases:[{ids:[u.id,a.id],summary:'通知时间',dialogue:[u,a].map(m=>({id:m.id,quote:m.text})),
      proof:{user:u.text,reply:a.text,result:'漏掉了下次更新时间'}}]};
  const screened=await screenOutput(data,batch,null,{answer:{findings:[f]}},async({text})=>{
    check(text);
    assert.equal(JSON.parse(text.split('\n').at(-1))[0].title,f.title);
    return {answer:{decisions:[{key:'C0',placement:'card',notebook:'omit',reason:'clear'}]}};
  });
  const report=compileActive(data,batch,null,screened);
  assert.equal(report.issues[0].coaching.guidanceVersion,guidance.version);
});
