// Only the bundled synthetic conversations are allowed. No connection to a running board.
import {mkdir,mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {coachService} from '../service.mjs';
import {runCoach} from '../inference.mjs';
import {currentSuggestion,rankSuggestions} from '../coach-panel.js';
import {notebookGroups} from '../coach-notes.js';

const [flag,folder,recheck,prior]=process.argv.slice(2);
if(recheck&&(recheck!=='--recheck'||!prior))throw Error('同批复核需要 --recheck 和原始基线目录。');
if(flag!=='--live'||!folder)throw Error('请用 --live 和新的输出目录。合成对话会使用 Codex 额度。');
const out=resolve(folder);
await mkdir(out,{mode:0o700});
const suite=process.env.COACH_EVAL_SUITE||'scenarios';
assert.ok(['scenarios','astra'].includes(suite));
const samples=JSON.parse(await readFile(new URL('./'+suite+'.json',import.meta.url)));
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=(name,x)=>writeFile(join(out,name),typeof x==='string'?x:JSON.stringify(x,null,2),{flag:'wx',mode:0o600});
if(prior)assert.deepEqual(JSON.parse(await readFile(join(prior,'inputs.json'))),samples);
await save('inputs.json',samples);
async function run(sample){
  const root=await mkdtemp(join(tmpdir(),'coach-eval-'));
  const id=randomUUID(),reports=join(root,'reports'),calls=[];
  try{
    const lanes=sample.lanes.map((pairs,num)=>({id:'a'+num,threadId:randomUUID(),kind:'real',
      nodes:pairs.flatMap(([prompt,reply],i)=>[{kind:'inputText',prompt},{kind:'assistantText',reply}]
        .map((n,j)=>({...n,id:randomUUID(),turnId:'T'+num+'-'+i,status:'completed',assets:[],
          createdAt:Date.now()+1000+num*100+i*10+j})))}));
    const infer=async params=>{
      const input=JSON.parse(params.text.split('\n').at(-1));
      if(!calls.length){
        assert.deepEqual(input.notes,[]);
        assert.deepEqual(input.practices,[]);
        assert.deepEqual(input.turns.flatMap(t=>t.messages.map(m=>m.text)),sample.lanes.flat(2));
      }
      assert.ok(!params.text.includes(id));
      const name=sample.id+(calls.length===2?'.fallback':calls.length?'.review':'.model')+'.json';
      if(prior&&!calls.length){
        // Reuse the exact first pass. Only run the independent reviewer.
        const original=JSON.parse(await readFile(join(prior,sample.id+'.json'))).calls[0];
        assert.deepEqual(input,original.input);
        const raw=await readFile(join(prior,name),'utf8'),answer=JSON.parse(raw);
        assert.equal(sha(answer),original.answerHash);
        await save(name,raw);
        calls.push({...original,replayed:true});
        return {answer,model:original.model};
      }
      const result=await runCoach(params);
      const raw=result.raw;
      assert.equal(typeof raw,'string','缺少未经改写的模型输出');
      assert.deepEqual(JSON.parse(raw),result.answer);
      await save(name,raw);
      calls.push({name,input,model:result.model,usage:result.usage,light:!!params.lightReview,requestHash:sha([params.text,params.schema]),answerHash:sha(result.answer)});
      return result;
    };
    const service=coachService(root,reports,{infer,reviewer:infer});
    const call=(action,opts={})=>service.handle(action,{id,...opts});
    await writeFile(join(root,id+'.json'),JSON.stringify({meta:{name:'临时项目',id,revision:1},board:{lanes}}));
    assert.equal((await call('active-preview')).state,'pending');
    const {reportId}=await call('check');
    const {report,status}=await call('read',{reportId});
    assert.deepEqual(status.invalid,[]);
    const {notes}=await call('list',{includeNotebook:true,notebookScope:'personal'});
    const {visible,lead,changes,agents}=notebookGroups(notes);
    const shown=rankSuggestions(report.issues.filter(currentSuggestion));
    assert.ok(!(await readdir(reports,{recursive:true})).some(x=>/guides|notebook-reviews/.test(x)));
    const panel=shown.map(({coaching:t,code})=>({title:t.title,audience:t.audience,quiet:!!t.selfCheck,push:report.newCodes.includes(code)}));
    const notebook=visible.map(n=>n.coaching.transfer);
    const review=[lead,...changes,...agents].filter(Boolean).map(n=>n.coaching.transfer?.focus||n.coaching.title);
    await save(sample.id+'.json',{inputHash:sha(sample.lanes),calls,panel,notebook,review});
    console.log(sample.id,calls.length,panel.map(i=>i.title),notebook.length);
  }finally{await rm(root,{force:true,recursive:true});}
}
const queue=samples.slice();
async function worker(){
  while(queue.length){
    const sample=queue.shift();
    try{await run(sample);}catch(e){console.error(sample.id,e);process.exitCode=1;}
  }
}
if(prior)await worker();
else await Promise.all([worker(),worker()]);
