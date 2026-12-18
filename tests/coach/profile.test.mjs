import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {boardStorage} from '../../src/coach/profile.mjs';
import {projectStorage} from '../../src/backend/project-storage.mjs';
import {coachService} from '../../src/coach/service.mjs';
import {createCardReads,startDiscovery} from '../../src/coach/coach-panel.js';

test('standalone paths stay compatible and member directories do not depend on port or client parameters',()=>{
  const plain=boardStorage('/app',{});
  assert.equal(plain.projectDir,'/app/画布资料/工程');
  assert.equal(plain.uploads,'/app/画布资料/上传图片');
  assert.equal(plain.coachDir,'/app/画布资料/创作洞察');
  assert.equal(plain.legacyPreferences,true);
  assert.equal(boardStorage('/app',{BOARD_PROJECT_DIR:'/custom'}).legacyPreferences,false);
  assert.equal(boardStorage('/app',{BOARD_MEMBER_ID:'A'}).legacyPreferences,false);
  const env={BOARD_MEMBER_ID:'甲/../其他',BOARD_PROJECT_DIR:'/vol/doc',BOARD_COACH_DIR:'/vol/reports',BOARD_UPLOAD_DIR:'/vol/files'};
  const a=boardStorage('/app',env);
  assert.deepEqual(a,boardStorage('/app',{...env,BOARD_PORT:'2333'}));
  assert.ok(a.coachDir.startsWith('/vol/reports/.members/'));
  assert.doesNotMatch(JSON.stringify(a),/甲|其他|\.\./);
  const b=boardStorage('/app',{...env,BOARD_MEMBER_ID:'乙'});
  for(const k of ['projectDir','uploads','coachDir','storageScope'])assert.notEqual(a[k],b[k]);
  assert.throws(()=>boardStorage('/app',{BOARD_MEMBER_ID:''}));
  assert.notEqual(boardStorage('/app',{BOARD_MEMBER_ID:'A'},'/users/a').coachDir,
    boardStorage('/app',{BOARD_MEMBER_ID:'A'},'/users/b').coachDir);
});

test('two members with the same default ID cannot inherit reports, feedback, notes or preferences',async t=>{
  const root=await mkdtemp(join(tmpdir(),'coach-members-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const id='default',base=Date.now()+60000;
  async function make(member){
    const storage=boardStorage(root,{BOARD_MEMBER_ID:member,BOARD_PROJECT_DIR:join(root,'p'),BOARD_COACH_DIR:join(root,'r')});
    const {projectDir,coachDir}=storage;
    const db=projectStorage(projectDir);
    const call=coachService(projectDir,coachDir,{infer:async({text})=>{
      const input=JSON.parse(text.split('\n').at(-1));
      assert.deepEqual(input.notes,[]);assert.deepEqual(input.practices,[]);
      return {answer:{findings:[{title:'核对数量时要同时检查单位',audience:'agent',kind:'improve',previous:'',
        why:'清单要求按箱数，回复却按件数。',prompt:'逐项对照数量与单位两列。',newStep:'逐项对照数量与单位两列',
        verify:'数量的单位与原始单据一致',when:'整理出货单时',
        practice:{method:'逐条比对清单数量与单位',criterion:'每条记录都与单据单位相符'},
        diagnosis:{basis:'agent',impact:'直接按件发货会少发。',reason:'能发现计量单位不同的行。'},
        cases:[{ids:['S1-1-1','S1-1-2'],summary:'清单',proof:{user:'请按箱统计',reply:'我按件统计了',result:'我按件统计了'}}]}]}};
    }});
    const board={lanes:[{id:'lane',kind:'real',threadId:'same',nodes:[
      {kind:'inputText',prompt:member+'请按箱统计'},{kind:'assistantText',reply:'我按件统计了'}
    ].map((n,i)=>({...n,id:'node'+i,turnId:'same',status:'completed',createdAt:base+i,assets:[]}))}]};
    await db('write',{id,revision:0,board,name:member});
    return (action,params={})=>call.handle(action,{id,...params});
  }
  const a=await make('甲'),b=await make('乙');
  await a('enable',{...await a('active-preview'),consent:true});
  const first=await a('check'),item=(await a('read',first)).report.issues[0];
  await a('feedback',{...first,code:item.code,field:'verdict',value:'helpful',revision:0});
  await a('pause');
  const personal={includeNotebook:true,notebookScope:'personal'};
  const empty=await b('list',{...personal,memberId:'甲',scope:'甲'});
  assert.deepEqual(empty.notes,[]);assert.equal(empty.enabled,false);assert.deepEqual(empty.history,[]);
  await assert.rejects(b('read',first));
  await assert.rejects(b('feedback',{...first,code:item.code,field:'verdict',value:'wrong',revision:0}));
  await b('enable',{...await b('active-preview'),consent:true});
  const second=await b('check');
  assert.deepEqual((await b('read',second)).feedback,{});
  assert.deepEqual((await b('list',personal)).notes.map(n=>n.projectName),['乙']);
  await b('clear',{version:(await b('list')).version});
  assert.equal((await a('read',first)).feedback[item.code].verdict,'helpful');
  assert.deepEqual((await a('list',personal)).notes.map(n=>n.projectName),['甲']);
  assert.equal((await a('list')).enabled,false);
});

test('members in the same browser do not share read or push state for identical cards',async t=>{
  const storage=new Map();
  globalThis.localStorage={getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  t.after(()=>delete globalThis.localStorage);
  const report={reportId:'same',issues:[{code:'test',coaching:{title:'同一条'}}],bestPractices:[],unresolved:[],newCodes:['test']};
  for(const [member,seen] of [['A',false],['B',false],['A',true]]){
    const projectId=boardStorage('/app',{BOARD_MEMBER_ID:member}).storageScope+'.default';
    const reads=createCardReads(projectId);
    await reads.prepare(report);assert.equal(reads.has(report.issues[0]),seen);
    const {promise,resolve}=Promise.withResolvers();
    const live=startDiscovery({projectId,cardReads:reads,changed:resolve,canRun:()=>true,call:async a=>a==='check'?
      {enabled:true,reportId:'same'}:{report,status:{stale:false},feedback:{}}});
    live.start();await promise;assert.equal(!!live.offer(),!seen);
    reads.mark(report.issues[0]);assert.ok(!live.pending());live.stop();
  }
});
