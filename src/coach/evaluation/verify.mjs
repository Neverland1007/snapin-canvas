// Offline audit. Never imports the canvas, reads user history or initiates model requests.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [root,html]=process.argv.slice(2);
if(!root)throw Error('请指定含 before、recheck、after 的验收目录。可再指定输出 HTML 路径。');
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const suite=process.env.COACH_EVAL_SUITE||'scenarios';
assert.ok(['scenarios','astra'].includes(suite));
const samples=JSON.parse(await readFile(new URL('./'+suite+'.json',import.meta.url)));
const versions=['before','recheck','after'];
const controls=new Set(['neutral','explore']);
const totals={},cases=samples.map(input=>({input}));
for(const version of versions){
  const load=name=>readFile(join(root,version,name),'utf8');
  assert.deepEqual(JSON.parse(await load('inputs.json')),samples);
  const total=totals[version]={generated:0,reviewed:0,shown:0,quiet:0,eligible:0,notes:0,focus:0};
  for(const row of cases){
    const {id,lanes}=row.input;
    const {calls,panel,notebook,review,inputHash}=JSON.parse(await load(id+'.json'));
    assert.equal(sha(lanes),inputHash);
    assert.ok(calls.length>=1&&calls.length<=3);
    const [first,reviewer,fallback]=calls;
    const judge=fallback||reviewer;
    assert.deepEqual(first.input.notes,[]);
    assert.deepEqual(first.input.practices,[]);
    assert.deepEqual(first.input.turns.flatMap(t=>t.messages.map(m=>m.text)),lanes.flat(2));
    if(version!=='before')assert.deepEqual(first.input,row.before.input);
    const readAnswer=async (call,kind)=>{
      assert.equal(call.name,id+'.'+kind+'.json');
      const raw=await load(call.name);
      assert.equal(sha(JSON.parse(raw)),call.answerHash);
      return raw;
    };
    const raw=await readAnswer(first,'model');
    if(version==='recheck'){
      assert.equal(raw,row.before.raw);
      assert.equal(first.replayed,true);
      assert.equal(first.requestHash,row.before.hash);
    }else assert.ok(!first.replayed);
    const {findings}=JSON.parse(raw);
    if(fallback){
      await readAnswer(reviewer,'review');
      assert.ok(reviewer.light&&!fallback.light);
      assert.equal(fallback.requestHash,reviewer.requestHash);
      assert.deepEqual(fallback.input,reviewer.input);
    }
    const reviewRaw=judge?await readAnswer(judge,fallback?'fallback':'review'):'';
    const votes=judge?JSON.parse(reviewRaw).decisions:[];
    assert.deepEqual(votes.map(x=>x.key).sort(),(judge?.input??[]).map(x=>x.key).sort());
    for(const card of panel){
      const i=findings.findIndex(f=>f.title===card.title&&f.audience===card.audience);
      assert.ok(i>=0);
      const vote=votes.find(v=>v.key==='C'+i);
      assert.ok(vote?.reason==='clear'&&['card','selfCheck'].includes(vote.placement));
      if(card.quiet)assert.ok(!card.push&&card.audience==='agent');
      if(version!=='before'&&findings[i].audience==='agent'&&findings[i].action==='check'&&
        ['agentMethod','agentRisk'].includes(findings[i].diagnosis.basis))assert.ok(card.quiet);
    }
    for(const n of notebook)assert.ok(findings.some(f=>
      ['title','why','prompt','focus'].every(k=>n[k]===f.transfer?.[k])));
    for(const focus of review)assert.ok(notebook.some(n=>n.focus===focus));
    if(controls.has(id))assert.equal(panel.length+notebook.length+review.length,0);
    row[version]={raw,reviewRaw,input:first.input,hash:first.requestHash,panel,notebook,review};
    total.generated+=findings.length;
    total.reviewed+=votes.length;
    total.shown+=panel.length;
    total.quiet+=panel.filter(c=>c.quiet).length;
    total.eligible+=panel.filter(c=>c.push).length;
    total.notes+=notebook.length;
    total.focus+=review.length;
  }
}
console.table(totals);
if(html){
  const template=await readFile(new URL('compare.html',import.meta.url),'utf8');
  const payload=JSON.stringify({totals,cases}).replaceAll('<','\\u003c');
  await writeFile(html,template.replace('<!--DATA-->',()=>payload),{mode:0o600});
}
