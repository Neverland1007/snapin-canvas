import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {historyReader,referenceCache} from '../src/backend/history-cache.mjs';

function thread(count,options){
  const turns=Array.from({length:count},(_,i)=>({
    id:'t'+i,startedAt:i,completedAt:i+1,status:'completed',
    items:[{type:'agentMessage',id:'a'+i,text:'回答 '+i}]
  }));
  const log=[];
  const rpc=async (method,{itemsView,sortDirection,limit,cursor=0})=>{
    assert.equal(method,'thread/turns/list');
    log.push([itemsView,sortDirection,limit]);
    const start=Number(cursor),end=start+limit;
    if(rpc.legacy&&itemsView==='notLoaded')throw Error('unsupported');
    const list=sortDirection==='desc'?turns.slice().reverse():turns;
    const data=structuredClone(list.slice(start,end));
    if(itemsView==='notLoaded')for(const t of data)delete t.items;
    if(rpc.race&&sortDirection==='desc')data[0].id='changed';
    return {data,nextCursor:end<list.length?String(end):null};
  };
  const cache=historyReader(rpc,options);
  async function read(opts){
    log.length=0;
    const rows=[];
    await cache.read('thread',turn=>rows.push(turn),opts);
    assert.deepEqual(rows.map(t=>t.id),turns.map(t=>t.id));
    return rows;
  }
  return {read,turns,rpc,cache,log};
}

test('paged history rechecks headers, reads the live tail and includes desktop appends',async()=>{
  const {read,turns,log}=thread(101);
  await read();
  assert.equal(log.length,6);
  turns.at(-1).items[0].text='new';
  assert.equal((await read()).at(-1).items[0].text,'new');
  assert.deepEqual(log,[['notLoaded','asc',100],['notLoaded','asc',100],['full','desc',1]]);
  turns.push({id:'external',status:'inProgress',items:[]});
  assert.equal((await read()).at(-1).status,'inProgress');
  assert.deepEqual(log.at(-1),['full','desc',2]);
  turns.at(-1).status='completed';
  assert.equal((await read()).at(-1).status,'completed');
  assert.deepEqual(log.at(-1),['full','desc',1]);
});

test('rollback, replacement, timestamp change, competing append and legacy CLI use complete pages',async()=>{
  const {read,turns,log,cache,rpc}=thread(42);
  const full=async opts=>{await read(opts);assert.deepEqual(log.at(-1),['full','asc',20]);};
  await full();
  turns.splice(10);
  await full();
  turns[3].id='redone';
  await full();
  turns[4].completedAt++;
  await full();
  rpc.race=true;await full();
  rpc.race=false;rpc.legacy=true;await full();
  rpc.legacy=false;await full({fresh:true});
  cache.forget('thread');await full();
  turns.push(turns[0]);
  await assert.rejects(read(),/轮次不完整/);
});

test('missing generated files, inline payloads, expired and oversize histories keep the full read path',async()=>{
  for(const opts of [{ttl:0},{capacity:4},{}]){
    const {read,turns,log}=thread(3,opts);
    turns[0].items.push({type:'imageGeneration',result:'data',savedPath:'out.png'});
    await read();await read({available:()=>false});
    assert.equal(log[0][0],'full');
    turns[0].items.push({type:'userMessage',content:[{type:'image',url:'data:image/png;base64,...'}]});
    await read();await read();
    assert.equal(log[0][0],'full');
  }
});

test('references coalesce, invalidate on same-size replacement, survive deletion and rebuild a missing copy',async t=>{
  const root=await fs.mkdtemp(join(tmpdir(),'snapin-ref-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=join(root,'source'),dest=name=>join(root,name);
  let copies=0;
  const load=referenceCache(async bytes=>{
    copies++;
    const name=createHash('sha256').update(bytes).digest('hex')+'.png';
    await fs.writeFile(dest(name),bytes);
    return {key:'upload/'+name};
  },dest);
  await fs.writeFile(file,'1234');
  const [first]=await Promise.all(Array.from({length:30},()=>load(file)));
  assert.deepEqual(await load(file),first);assert.equal(copies,1);
  const {mtime}=await fs.stat(file);
  await fs.writeFile(file+'.next','abcd');await fs.utimes(file+'.next',mtime,mtime);
  await fs.rename(file+'.next',file);
  const next=await load(file);
  assert.notEqual(first.key,next.key);
  assert.equal(await fs.readFile(dest(first.key.slice(7)),'utf8'),'1234');
  await fs.unlink(file);
  await assert.rejects(load(file),{code:'ENOENT'});
  await fs.writeFile(file,'abcd');
  assert.deepEqual(await load(file),next);
  await fs.unlink(dest(next.key.slice(7)));
  assert.deepEqual(await load(file),next);
  assert.equal(await fs.readFile(dest(next.key.slice(7)),'utf8'),'abcd');
  await assert.rejects(load(file,true),/GIF/);
});
