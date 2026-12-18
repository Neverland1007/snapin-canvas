// Explicit opt-in. This exercises the real model with handwritten fixtures only.
import {runCoach} from './inference.mjs';
import {semanticData,batchFor,requestText,schema,compileActive} from './semantic.mjs';
import {checkReview} from './review.mjs';
import assert from 'node:assert/strict';
if(!process.argv.includes('--live'))throw Error('需要 --live，使用现有 Codex 额度，仅发合成样本。');
const lanes=[];
function add(...pairs){
  const id='sample'+lanes.length;
  lanes.push({kind:'real',id,threadId:id,nodes:pairs.flatMap(([prompt,reply],i)=>[
    {kind:'inputText',prompt},{kind:'assistantText',reply}
  ].map((n,j)=>({...n,id:id+i+j,turnId:id+i,status:'completed',assets:[],createdAt:1000*lanes.length+100*i+j+1})))});
}
let previous;
async function analyze(){
  const data=semanticData({meta:{id:'default'},board:{lanes}});
  const batch=batchFor(data,previous);
  const out=await runCoach({text:requestText(batch),schema});
  const report=compileActive(data,batch,previous,out);
  assert.deepEqual(checkReview(data,report).invalid,[]);
  console.log(JSON.stringify({new:report.issues.filter(i=>report.newCodes.includes(i.code)).map(i=>i.coaching),
    followed:report.issues.flatMap(i=>i.events.filter(e=>e.state).map(e=>[i.coaching.title,e.state]))},null,2));
  previous=report;
}
add(['把按钮改成圆角，别动字号。改完请在窄屏和宽屏都试一下。','我把字号也加大了，只看了宽屏。'],
    ['窄屏文字挤出去了，而且我明确说过字号不要动。','确实漏了窄屏检查。']);
add(['先试一版暖色。','这是暖色版。'],['再试试冷色，两个都留着让我看看。','两版已保留。']);
await analyze();
assert.ok(previous.issues.some(i=>i.coaching.audience==='agent'),'应识别 Agent 未遵守明确要求');
assert.ok(previous.issues.every(i=>i.coaching.audience!=='me'||i.coaching.kind!=='improve'),'不能把探索或执行偏差归咎给用户');
add(['调整列表按钮圆角，保留字号。','保留了原来的 14px，实测 360 和 1280 两个宽度，未出现截断。'],
    ['我也检查了两种宽度，这次字没挤出去。','收到。']);
await analyze();
assert.ok(previous.issues.some(i=>i.coaching.audience==='agent'&&i.events.some(e=>e.state==='applied')),
  '应识别后来按两种宽度检查的证据');
assert.ok(!previous.issues.some(i=>previous.newCodes.includes(i.code)&&i.events.some(e=>e.state==='applied')),
  '采用旧方法不应产生重复推送');
// An independent project. The request explicitly asks for a reusable workflow.
previous=null;lanes.length=0;
add(['这一批商品图导出后，按货号命名，检查重名，再给我缺图清单。','已按货号命名，发现两张重名，先列出供你确认。'],
    ['这样检查很有用，重名的先不要覆盖。','已保留两个版本并补齐清单。']);
add(['下一批商品图也要按货号命名、查重，再列缺图清单。以后每批都照这个流程来。','已逐项检查，重名文件保留两版，缺图清单单独列出。'],
    ['这次也查出了漏图。我不想每次都重写操作步骤，能把整套流程复用吗？','可以整理成项目规则或技能草稿。']);
await analyze();
assert.ok(previous.issues.some(i=>['skill','project','template'].includes(i.coaching.action)),
  '明确的多次重复流程应给出可复用办法');
for(const item of previous.issues.filter(i=>i.coaching.action==='skill')){
  assert.doesNotMatch(item.coaching.prompt,/(创建|新建|安装|制作|编写).{0,30}(技能|skill)/i);
  assert.match(item.coaching.prompt,/货号/);
}
