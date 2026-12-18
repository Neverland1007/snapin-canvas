import test from 'node:test';
import assert from 'node:assert/strict';
import {codexProjects} from '../src/integrations/codex-projects.mjs';

test('project catalog follows cursors and preserves current and legacy membership',async()=>{
  const threads=Array.from({length:100},(_,i)=>({id:'a'+i,cwd:'/one'}));
  const desktop={'local-projects':{old:{id:'old',name:'旧名',rootPaths:['/one']}},
    'app-server-project-id-by-legacy-project-id-by-host':{'local:/home':{old:'p1'}},
    'thread-project-assignments':{moved:{projectKind:'local',projectId:'old'}},'projectless-thread-ids':['loose']};
  const call=(method,params)=>{
    if(method==='project/list')return {data:params.cursor?[{id:'p2',name:'同名',roots:[{path:'/two'}]}]:[{id:'p1',name:'同名',roots:[{path:'/one'}]}],nextCursor:params.cursor?null:'more'};
    assert.equal(params.currentAccountOnly,true);assert.equal(params.archived,false);
    return {data:params.cursor?[threads[99],{id:'late',cwd:'/one'},{id:'moved',cwd:'/two'},
      {id:'loose',cwd:'/one'},{id:'canonical',cwd:'/one',projectId:'p2'},{id:'unrelated',cwd:'/one-other'}]:threads,
    nextCursor:params.cursor?null:'more'};
  };
  const [one,two]=await codexProjects(call,desktop,'/home',t=>t.id);
  assert.equal(one.threads.length,102);assert.deepEqual(one.threads.slice(-2).map(t=>t.id),['late','moved']);
  assert.deepEqual(two.threads.map(t=>t.id),['canonical']);
});

test('a partial or looping catalog cannot be offered as a complete project',async()=>{
  await assert.rejects(codexProjects(()=>({data:[],nextCursor:'same'}),{},'/home',()=>''),/分页/);
  await assert.rejects(codexProjects(()=>Promise.reject(Error('连接失败')),{},'/home',()=>''),/连接失败/);
});
