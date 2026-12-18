// macOS only. Never use the user's daemon, account, configuration or real inference.
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {mkdtemp,realpath,rm,readdir} from 'node:fs/promises';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {runCoach} from './inference.mjs';

const dir=await realpath(await mkdtemp('/tmp/snapin-probe-'));
const requests=[];
const server=createServer(async(req,res)=>{
  if(req.method!=='POST'||!req.url.endsWith('/responses'))return res.writeHead(404).end();
  let body='';
  for await(const buf of req)body+=buf;
  const payload=JSON.parse(body);
  requests.push(payload);
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  const emit=(type,fields)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');
  emit('response.created',{response:{id:'resp_probe',status:'in_progress',output:[]}});
  if(JSON.stringify(payload.input).includes('hold-probe'))return;
  const item={type:'message',id:'msg_probe',role:'assistant',status:'completed',
    content:[{type:'output_text',text:'{"ok":true}',annotations:[]}]};
  emit('response.output_item.added',{output_index:0,item:{...item,content:[],status:'in_progress'}});
  emit('response.output_item.done',{output_index:0,item});
  emit('response.completed',{response:{id:'resp_probe',status:'completed',output:[item]}});
  res.end();
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const port=server.address().port;
const profile='(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:'+port+'"))'+
  '(deny file-read* file-write* (subpath "/Users"))';
const config=['model_provider="fixture"','model_providers.fixture.name="fixture"',
  'model_providers.fixture.base_url="http://127.0.0.1:'+port+'/v1"','model_providers.fixture.wire_api="responses"',
  'web_search="disabled"','features.apps=false','features.multi_agent=false','features.shell_tool=false',
  'features.memories=false','features.plugins=false','features.code_mode=false',
  'features.goals=false','features.view_image=false','features.image_generation=false',
  'features.skip_host_skill_discovery=true',
  'features.sleep_tool=false','features.skill_mcp_dependency_install=false'];
const child=spawn('/usr/bin/sandbox-exec',['-p',profile,'/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
  'app-server',...config.flatMap(c=>['-c',c])],{cwd:dir,env:{HOME:dir,CODEX_HOME:dir,TMPDIR:dir,PATH:'/usr/bin:/bin',
    HTTP_PROXY:'http://127.0.0.1:'+port,HTTPS_PROXY:'http://127.0.0.1:'+port,NO_PROXY:'127.0.0.1'}});
const pending=new Map(),events=[];
let seq=0;
child.stderr.pipe(process.stderr);
child.once('exit',code=>{
  for(const resolve of pending.values())resolve({error:{message:'probe app-server exited: '+code}});
  pending.clear();
});
function send(msg){child.stdin.write(JSON.stringify(msg)+'\n');}
createInterface({input:child.stdout}).on('line',line=>{
  const msg=JSON.parse(line);
  if(msg.method){
    if(msg.method==='error'||msg.method==='warning')console.error(msg.params);
    if(msg.id!=null)send({id:msg.id,error:{code:-32601,message:'disabled'}});
    events.push(msg);
    return;
  }
  pending.get(msg.id)?.(msg);
  pending.delete(msg.id);
});
function call(method,params){
  return new Promise((resolve,reject)=>{
    const id=++seq;
    pending.set(id,m=>m.error?reject(Error(m.error.message)):resolve(m.result));
    send({id,method,params});
  });
}
async function until(read){
  for(let i=0;i<200;i++){
    const value=read();
    if(value)return value;
    await delay(40);
  }
  throw Error('No matching event: '+events.map(e=>e.method).join(', '));
}
const timeout=setTimeout(()=>child.kill('SIGKILL'),25000);
try{
  const init=await call('initialize',{clientInfo:{name:'coach_probe',version:'0.1.0'},capabilities:{experimentalApi:true}});
  console.log(init.userAgent);
  send({method:'initialized'});
  const list=async()=> (await call('thread/list',{cwd:dir,limit:10})).data.length;
  assert.equal(await list(),0);
  const start=()=>call('thread/start',{cwd:dir,ephemeral:true,approvalPolicy:'never',sandbox:'read-only',
    environments:[],dynamicTools:[],selectedCapabilityRoots:[],useSearchMcp:false,modelProvider:'fixture',model:'gpt-5.4'});
  const schema={type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false};
  const run=async(threadId,text)=>(await call('turn/start',{threadId,input:[{type:'text',text,text_elements:[]}],
    environments:[],outputSchema:schema,sandboxPolicy:{type:'readOnly',networkAccess:false}})).turn.id;
  const done=id=>events.find(e=>e.method==='turn/completed'&&e.params.turn.id===id)?.params.turn;
  const a=await start(),b=await start();
  assert.notEqual(a.thread.id,b.thread.id);
  console.log({port,provider:a.modelProvider,sandbox:a.sandbox,ephemeral:a.thread.ephemeral});
  for(const s of [a,b]){
    assert.equal(s.modelProvider,'fixture');
    assert.equal(s.thread.ephemeral,true);
    assert.deepEqual(s.sandbox,{type:'readOnly',networkAccess:false});
  }
  const first=await run(a.thread.id,'hold-probe');
  const request=await until(()=>requests[0]);
  console.log({tools:request.tools?.map(t=>t.name||t.type),schema:request.text?.format?.schema});
  const second=await run(b.thread.id,'finish-probe');
  await call('turn/interrupt',{threadId:a.thread.id,turnId:first});
  const cancelled=await until(()=>done(first)),completed=await until(()=>done(second));
  const history=await list();
  const usageUpdates=events.filter(e=>e.method==='thread/tokenUsage/updated').length;
  const logs=(await readdir(dir,{recursive:true})).filter(n=>n.endsWith('.jsonl'));
  console.log({cancelled:cancelled.status,other:completed.status,history,jsonl:logs.length,usageUpdates,
    inferenceEnabled:false});
  assert.equal(history,0);
  assert.equal(logs.length,0);
  assert.ok(events.some(e=>e.method==='item/completed'&&e.params.turnId===second&&
    e.params.item.type==='agentMessage'&&e.params.item.text==='{"ok":true}'));
  assert.equal(cancelled.status,'interrupted');
  assert.equal(completed.status,'completed');
  assert.deepEqual(request.text.format.schema,schema);
  assert.equal(requests.length,2);
  assert.ok(!JSON.stringify(requests[1].input).includes('hold-probe'));
  await assert.rejects(call('thread/sample',{threadId:b.thread.id,expectedTurnId:second,prompt:'sample-probe',
    stream:false,disableMcp:true,interruptOnCancel:true}),/sample source must be a persistent root thread/);
  assert.equal(requests.length,2);
  console.log('thread/sample rejected the ephemeral source before inference');
  const fixture={port,config:config.slice(0,4)};
  const result=await runCoach({fixture,text:'synthetic-only',schema});
  assert.deepEqual(result.answer,{ok:true});
  const packet=requests.at(-1);
  assert.deepEqual(packet.text.format.schema,schema);
  assert.ok(packet.tools.every(t=>t.name==='message_user'));
  assert.ok(!packet.input.some(i=>i.type==='additional_tools'));
  assert.ok(!JSON.stringify(packet.input).includes('hold-probe'));
  const controller=new AbortController();
  const active=runCoach({fixture,text:'hold-probe',schema,signal:controller.signal});
  await until(()=>requests.length===4);
  controller.abort();
  await assert.rejects(active,{name:'AbortError'});
  console.log('Isolated coach adapter: restricted tool set, structured response, cancellation OK');
}finally{
  clearTimeout(timeout);
  if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit');}
  server.close();
  server.closeAllConnections();
  await rm(dir,{recursive:true,force:true});
}
