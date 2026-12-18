import assert from 'node:assert/strict';
import test from 'node:test';
import {recoverRedo,redoGeneration} from '../src/backend/generation-redo.mjs';

function fixture(){
  const ids=Array.from({length:9},(_,i)=>'turn-'+(i+1));
  const body={requestId:'request',redo:{threadId:'source',turnId:ids[7],ids,mode:'replace'},snapshot:{prompt:'three orange balls'}};
  const state={rows:ids.map(id=>({id,status:'completed',items:[]})),reverts:0,starts:0};
  const data=new Map();
  const records={read:(...key)=>structuredClone(data.get(JSON.stringify(key))),
    write:(value,...key)=>data.set(JSON.stringify(key),structuredClone(value))};
  const writer={track(){},started(){},async call(method,params){
    switch(method){
      case 'thread/read':return {thread:{historyMode:state.legacy?'legacy':'paginated',status:{type:'idle'}}};
      case 'thread/turns/list':return {data:state.rows};
      case 'thread/items/list':return {data:state.rows.find(row=>row.id===params.turnId).items.map(item=>({item}))};
      case 'thread/queue/list':return {data:state.queued?[{}]:[]};
      case 'thread/resume':return {};
      case 'thread/revert':
        state.reverts++;state.rows.splice(state.rows.findIndex(t=>t.id===params.beforeTurnId));
        if(state.revertTimeout)throw Error('revert timed out');
        return {};
      case 'turn/start':{
        state.starts++;
        if(state.reject)throw Error('send failed');
        const turn={id:'new-turn',items:[{type:'userMessage',clientId:params.clientUserMessageId}]};
        state.rows.push(turn);
        if(state.timeout)throw Error('send timed out');
        return {turn};
      }
      default:throw Error('Unexpected '+method);
    }
  }};
  return {state,recover:()=>recoverRedo(body,records,writer.call),run:()=>redoGeneration({body,records,writer,input:[],verifySource:()=>({}),saveInput:()=>{}})};
}

test('retry after revert sends against the retained prefix only once',async()=>{
  const {state,run}=fixture();
  state.reject=true;
  await assert.rejects(run,/已回退到第 7 轮/);
  assert.equal(state.rows.length,7);
  state.reject=false;
  assert.deepEqual(await run(),{id:'source',turnId:'new-turn'});
  assert.deepEqual(await run(),{id:'source',turnId:'new-turn'});
  assert.equal(state.reverts,1);assert.equal(state.starts,2);assert.equal(state.rows.length,8);
});

test('lost start response is reconciled by the persisted client message id',async()=>{
  const {state,run,recover}=fixture();
  state.timeout=true;
  await assert.rejects(run,/生成请求未确认/);
  assert.equal((await recover()).turnId,'new-turn');
  assert.equal((await run()).turnId,'new-turn');
  assert.equal(state.reverts,1);assert.equal(state.starts,1);
});

test('lost revert response reports the retained prefix and retries without reverting twice',async()=>{
  const {state,run}=fixture();
  state.revertTimeout=true;
  await assert.rejects(run,/已回退到第 7 轮/);
  assert.equal(state.rows.length,7);
  assert.equal((await run()).turnId,'new-turn');
  assert.equal(state.reverts,1);assert.equal(state.starts,1);
});

test('changed, queued, running and legacy histories cannot be reverted',async()=>{
  for(const condition of ['changed','queued','running','legacy']){
    const {state,run}=fixture();
    if(condition==='changed')state.rows.push({id:'external'});
    else if(condition==='running')state.rows.at(-1).status='inProgress';
    else state[condition]=true;
    await assert.rejects(run);
    assert.equal(state.reverts,0);assert.equal(state.starts,0);
  }
});
