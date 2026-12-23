import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectStorage} from '../src/backend/project-storage.mjs';
import {collectProjectAssets,projectAssetIndex} from '../src/components/project-assets.mjs';

const image={url:'/media/thread/source.png',key:'thread/source.png',width:4096,height:2304};
const fixture=()=>({lanes:[
  {id:'old',kind:'real',title:'旧标题',threadId:'thread',nodes:[
    {id:'first',title:'生成结果',assets:[{...image}],turnId:'018ef12a-1200-7000-9999-abcd'},
    {id:'second',kind:'assistantText',title:'参考',attachments:[{ref:'path/p.pdf',asset:{url:'/artifacts/p.pdf',ext:'pdf'}}]}
  ]},
  {id:'new',kind:'upload',title:'新标题',nodes:[
    {id:'third',title:'原图',assets:[{...image,previewUrl:'/uploads/preview.png'}],createdAt:10}
  ]}
]});

test('incremental asset index retains duplicate source, clocks, search terms and output across undo',()=>{
  const board=fixture(),times={'/artifacts/p.pdf':55};
  const index=projectAssetIndex(times);
  const first=index(board);
  assert.deepEqual(first,collectProjectAssets(board,times));
  assert.equal(first.length,2);
  assert.deepEqual(first[0].resource,board.lanes[1].nodes[0].assets[0]);
  assert.equal(first[0].createdAt,parseInt('018ef12a1200',16));
  assert.equal(first[0].output,true);
  assert.equal(first[0].search,'新标题\n原图\nthread/source.png\n旧标题\n生成结果');
  assert.equal(first[1].name,'p.pdf');assert.equal(first[1].createdAt,55);
  board.lanes[0].nodes[1].reply='new text';board.camera={x:99};
  assert.equal(index(board),first);
  const latest=board.lanes.pop();
  const removed=index(board);
  assert.deepEqual(removed,collectProjectAssets(board,times));
  assert.equal(removed[1].resource.previewUrl,undefined);
  board.lanes.push(latest);
  assert.deepEqual(index(board),first);
  latest.nodes[0].assets[0].url='/uploads/changed.png';
  assert.equal(index(board).length,3);
  assert.deepEqual(index(board),collectProjectAssets(board,times));
  board.lanes.reverse();
  assert.deepEqual(index(board),collectProjectAssets(board,times));
});

test('legacy ChatGPT roles, files, pins and in-place edits update the same index',()=>{
  const index=projectAssetIndex(),message={id:'reply-image-1',kind:'inputText'};
  const file={id:'reply-file-1',kind:'artifact',file:{url:'/artifacts/a',name:'a.zip',ext:'zip',size:1234}};
  const pin={id:'pin',title:'视频',pin:{type:'video',url:'clip',source:'pin',poster:'p'}};
  const board={lanes:[{kind:'chatgpt',title:'旧工程',nodes:[message,file,pin]}]};
  let items=index(board);
  assert.equal(items[0].resource.poster,'p');
  assert.equal(items[1].output,false);
  message.kind='assistantText';
  assert.equal(index(board)[1].output,true);
  file.file.role='user';file.file.name='b.zip';
  items=index(board);assert.equal(items[1].output,false);
  assert.equal(items[1].name,'b.zip');
  assert.deepEqual(items,collectProjectAssets(board));
});

test('metadata cache checks external replacement, rename, delete, recovery and 409 against disk',async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'snapin-catalog-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const db=projectStorage(dir),file=join(dir,'default.json'),board=fixture();
  const original=await db('write',{id:'default',name:'A',revision:0,board});
  const list=async()=> (await db('list',{assetVersions:true})).entries;
  const first=await list();
  const readFile=fs.readFile;
  let reads=0;
  t.mock.method(fs,'readFile',async (path,...args)=>{
    if(path===file)reads++;
    return readFile(path,...args);
  });
  assert.deepEqual(await list(),first);
  assert.deepEqual((await db('list',{})).entries,[original.meta]);
  assert.equal(reads,0);
  await db('rename',{id:'default',name:'B'});
  const renamed=(await list())[0];
  assert.equal(renamed.name,'B');assert.equal(renamed.revision,1);
  assert.notEqual(renamed.assetVersion,first[0].assetVersion);
  const restored=JSON.parse(await fs.readFile(file,'utf8'));
  restored.meta.name='C';
  restored.board.lanes[1].nodes[0].assets[0].previewUrl='/uploads/changed.png';
  await fs.writeFile(file+'.new',JSON.stringify(restored));
  await fs.rename(file+'.new',file);
  const fresh=(await list())[0];
  assert.equal(fresh.name,'C');assert.equal(fresh.cover,'/uploads/changed.png');
  assert.notEqual(fresh.assetVersion,renamed.assetVersion);
  const other=projectStorage(dir);
  await other('write',{id:'default',revision:1,board:restored.board});
  await assert.rejects(db('write',{id:'default',revision:1,board}),{status:409});
  assert.equal((await list())[0].revision,2);
  const before=await fs.readFile(file);
  await db('delete',{id:'default'});
  assert.ok(!(await list()).some(e=>e.id==='default'));
  const trash=join(dir,'回收站','default.json');
  assert.deepEqual(await fs.readFile(trash),before);
  await fs.rename(trash,file);
  assert.equal((await list()).find(e=>e.id==='default').name,'C');
  assert.deepEqual((await db('read',{id:'default'})).project.board,restored.board);
  assert.deepEqual(await fs.readFile(file),before);
});

test('failed atomic replacement leaves previous history readable and the queue reusable',async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'snapin-commit-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const db=projectStorage(dir),board=fixture();
  await db('write',{id:'default',name:'测试',revision:0,board});
  const file=join(dir,'default.json'),before=await fs.readFile(file);
  const fail=t.mock.method(fs,'rename',async()=>{throw Error('disk error');});
  await assert.rejects(db('write',{id:'default',revision:1,board:{lanes:[]}}),/disk error/);
  fail.mock.restore();
  assert.deepEqual(await fs.readFile(file),before);
  assert.deepEqual(await fs.readdir(dir),['default.json']);
  assert.equal((await db('write',{id:'default',revision:1,board})).meta.revision,2);
});
