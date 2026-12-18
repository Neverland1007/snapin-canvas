// Synthetic conversations only. Uses the existing Codex account when explicitly requested.
import assert from 'node:assert/strict';
import {schema,requestText,batchFor,semanticData,compileActive} from './semantic.mjs';
import {runCoach} from './inference.mjs';
if(!process.argv.includes('--live'))throw Error('需要 --live，使用现有 Codex 额度，仅发送合成样本。');
const lanes=[]
function add(...pairs){
 const id='case'+lanes.length
 lanes.push({kind:'real',id,threadId:id,nodes:pairs.flatMap(([prompt,reply],i)=>[
 {kind:'inputText',prompt},{kind:'assistantText',reply}
 ].map((n,j)=>({...n,id:id+i+j,turnId:id+i,status:'completed',assets:[],createdAt:1000*lanes.length+100*i+j+1})))})
}
add(['请把这两封邀请函排成两个版本，我想看哪种版式更容易找到时间和地点。','我用不同的邀请函分别做了两版。'],['日期位置和活动介绍全不一样，内容也不同，我根本没法判断是哪种版式更好读。','明白了，下次再调整。'])
add(['请把合同摘要里第三条的语气改柔和一点，其他条款和数字一律不要动。','已经顺手把所有期限从七天统一成了五天。'],['我说了数字别动，七天是谈好的期限，现在得逐条改回去。','确实改动了期限。'])
const data=semanticData({meta:{id:'default'},board:{lanes}})
const batch=batchFor(data)
batch.practices=[{key:'G0',audience:'me',method:'比较不同模型时固定同一道题目',criterion:'问题一致时能看出答案差别',family:'test-a'},
{key:'G1',audience:'agent',method:'局部改图前列出保留项并在改后对照',criterion:'原图人物的动作不变',family:'test-b'}]
const out=await runCoach({text:requestText(batch),schema})
const r=compileActive(data,batch,null,out)
console.log(out.answer.findings.map(f=>[f.title,f.transfer.related,f.transfer.scope,f.value]))
console.log(r.issues.map(i=>[i.coaching.audience,i.coaching.transfer]))
for(const [actor,family] of [['agent','test-b'],['me','test-a']]){
  const matches=r.issues.filter(i=>i.coaching.audience===actor);
  assert.ok(matches.some(i=>i.coaching.transfer?.family===family),'跨场景关联遗漏 '+actor);
  assert.ok(matches.every(i=>i.coaching.transfer?.family!==(actor==='agent'?'test-a':'test-b')));
}
assert.equal(r.issues.flatMap(i=>i.events).some(e=>e.state),false);
