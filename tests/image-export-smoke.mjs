// Run locally with Chrome. The output folder opens in Finder, --finder also
// reveals the original. All uploads and downloads live in a test HOME.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile,readdir,realpath,rm,mkdtemp,mkdir} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {boardStorage} from '../src/coach/profile.mjs';

const repo=fileURLToPath(new URL('../',import.meta.url));
const runtime=resolve(process.env.BOARD_TEST_RUNTIME||repo);
const home=await realpath(await mkdtemp(join(tmpdir(),'board-download-')));
const personal=process.argv.includes('--personal'),finder=process.argv.includes('--finder');
const reserve=createServer().listen(0,'127.0.0.1');
await once(reserve,'listening');
const port=reserve.address().port;
await new Promise(resolve=>reserve.close(resolve));
const origin='http://127.0.0.1:'+port;
const env={PATH:process.env.PATH,HOME:home,CODEX_HOME:join(home,'codex'),BOARD_PORT:String(port),
  BOARD_WORKSPACE:home,BOARD_CODEX:'/usr/bin/false',BOARD_PREDICTIONS:'0'};
if(!personal)Object.assign(env,{BOARD_PROJECT_DIR:join(home,'工程'),BOARD_UPLOAD_DIR:join(home,'上传素材')});
// In personal mode use only a staged package adapted by personalize().
if(personal)assert((await readFile(join(runtime,'src/backend/server.mjs'),'utf8')).includes('boardStorage(process.cwd())'));
const child=spawn(process.execPath,[join(runtime,'server.mjs')],{cwd:home,env,stdio:['ignore','pipe','inherit']});
let browser;
try{
  await once(child.stdout,'data',{signal:AbortSignal.timeout(10000)});
  const info=await (await fetch(origin+'/api/session')).json();
  assert.equal(info.storageScope,boardStorage(personal?home:runtime,env,home).storageScope);
  assert.equal(info.legacyPreferences,personal);
  const post=(endpoint,body,headers={})=>fetch(origin+'/api/'+endpoint,{method:'POST',headers:{
    origin,'x-board-token':info.token,...headers},body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
  assert.equal((await post('image-export',{}, {origin:'https://example.org'})).status,403);
  assert.equal((await post('image-export',{}, {'x-board-token':'invalid'})).status,403);
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1200,height:770},permissions:['clipboard-read','clipboard-write']});
  p.setDefaultTimeout(6000);
  const errors=[];
  p.on('pageerror',error=>errors.push(error.message));
  const png=Buffer.from(await p.evaluate(()=>{
    const c=document.createElement('canvas');
    c.width=1248;c.height=832;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#00aeef';ctx.fillRect(0,0,624,832);
    return c.toDataURL().split(',')[1];
  }),'base64');
  const jpeg=await readFile(join(repo,'assets/fox.jpg'));
  const original=await (await post('upload',png)).json();
  const other=await (await post('upload',jpeg)).json();
  const card=(id,title,assets,extra={})=>({id,title,assets,status:'asset',...extra});
  const first=card('one','同名.png',[{...original,width:1248,height:832,previewUrl:other.url}]);
  const second=card('two','同名.jpg',[other]);
  const note=card('text','文字',[],{kind:'canvasText',prompt:'混合选择测试'});
  const onlyText=card('note','正文',[],{kind:'canvasText',prompt:'非图片节点'});
  const board={lanes:[{id:'oneLane',kind:'upload',code:'A',title:'图片',nodes:[second,first]},
    {id:'twoLane',kind:'upload',code:'B',title:'文本',nodes:[note,onlyText]}],selected:[],prompt:'',
    positions:{one:{x:120,y:170},two:{x:408,y:170},text:{x:725,y:170},note:{x:725,y:390}},camera:{x:0,y:0,z:1}};
  assert.equal((await post('project-write',{id:'default',name:'导出测试',revision:0,board})).status,200);
  await p.goto(origin+'/?project=default');
  const node=id=>p.locator('#nodes [data-node="'+id+'"] .pic');
  const action=id=>p.locator('#actionMenu [data-action="'+id+'"]');
  const toast=msg=>p.waitForFunction(msg=>document.querySelector('#toast').innerText.includes(msg),msg);
  const right=async id=>{await node(id).click({button:'right'});await p.locator('#actionMenu').waitFor();};
  const shot=async name=>{
    if(!process.env.BOARD_TEST_SHOTS)return;
    await mkdir(process.env.BOARD_TEST_SHOTS,{recursive:true});
    await p.screenshot({path:join(process.env.BOARD_TEST_SHOTS,name+'.png')});
  };
  await right('one');
  assert(await action('crop').isVisible());
  assert(await action('revealImage').isVisible());
  assert.equal(await action('imageFolder').count(),0);
  await shot('single');
  const clipboard=()=>p.evaluate(async()=>{
    const [item]=await navigator.clipboard.read();
    const bitmap=await createImageBitmap(await item.getType('image/png'));
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    ctx.drawImage(bitmap,0,0);
    const dimensions=[bitmap.width,bitmap.height,ctx.getImageData(bitmap.width-1,0,1,1).data[3]];
    bitmap.close();
    return dimensions;
  });
  await action('copyImage').click();
  await toast('已复制图片');
  assert.deepEqual(await clipboard(),[1248,832,0]);
  // Exercise an actual paste outside the board's custom node clipboard.
  await p.evaluate(()=>{
    const editor=document.createElement('div');
    editor.id='paste-target';
    editor.contentEditable='true';
    document.body.append(editor);
    editor.focus();
  });
  await p.keyboard.press('ControlOrMeta+v');
  await p.waitForFunction(()=>document.querySelector('#paste-target img')?.naturalWidth===1248);
  await p.locator('#paste-target').evaluate(el=>el.remove());
  await right('two');
  assert.equal(await p.locator('#nodes .card.selected').getAttribute('data-node'),'two');
  const readJPEG=p.waitForResponse(origin+other.url);
  await action('copyImage').click();
  assert.equal((await readJPEG).status(),200);
  let pasted=await clipboard();
  for(let i=0;i<30&&pasted[0]===1248;i++){
    await p.waitForTimeout(100);
    pasted=await clipboard();
  }
  console.log('JPEG clipboard',pasted,await p.locator('#toast').textContent(),errors);
  assert.deepEqual(pasted,[255,203,255]);
  await node('two').click();
  await p.keyboard.press('ControlOrMeta+c');
  await toast('已复制 1 个节点');
  await node('text').click();
  await node('note').click({modifiers:['Shift']});
  await right('text');
  assert.equal(await action('imageFolder').count(),0);
  await p.keyboard.press('Escape');
  if(finder){
    await right('one');
    const response=p.waitForResponse(origin+'/api/image-export');
    await action('revealImage').click();
    assert.deepEqual(await (await response).json(),{saved:1,opened:true,downloaded:false});
    await assert.rejects(readdir(join(home,'Downloads')),{code:'ENOENT'});
  }
  await p.mouse.move(74,149);
  await p.mouse.down();
  await p.mouse.move(983,375,{steps:12});
  await p.mouse.up();
  assert.equal(await p.locator('#nodes .card.selected').count(),3);
  await right('two');
  assert(await action('compare').isVisible());
  assert(await action('group').isVisible());
  assert.equal(await action('imageFolder').textContent(),'打包成文件夹（2 张）');
  assert.equal(await action('copyImage').count(),0);
  await shot('folder');
  const response=p.waitForResponse(origin+'/api/image-export');
  await action('imageFolder').click();
  const result=await (await response).json();
  assert.equal(result.saved,2);
  if(finder)assert(result.opened);
  const dir=join(home,'Downloads',result.name);
  assert.deepEqual((await readdir(dir)).filter(f=>!f.startsWith('.')).sort(),['01_同名.png','02_同名.jpg']);
  assert.deepEqual(await readFile(join(dir,'01_同名.png')),png);
  assert.deepEqual(await readFile(join(dir,'02_同名.jpg')),jpeg);
  await toast('已导出 2 张图片');
  assert.equal(await p.locator('#nodes .card.selected').count(),3);
  assert.deepEqual(errors,[]);
  console.log(personal?'personal':'team','OK',result);
}finally{
  await browser?.close();
  child.kill();
  await rm(home,{recursive:true,force:true});
}
