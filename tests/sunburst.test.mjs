import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {dimensions,openImageTool,toolName} from '../src/backend/sunburst-tool.mjs';
import {imageRequest,imageService,model,sunburstNode} from '../src/backend/sunburst.mjs';

const args={prompt:'按上轮主视觉改成横版',aspect_ratio:'16:9'};
const photo=name=>fileURLToPath(new URL('../assets/'+name+'.jpg',import.meta.url));

test('4K 按目标画幅换算，非标准比例在像素预算内',()=>{
  assert.equal(dimensions('16:9'),'3840x2160');
  assert.equal(dimensions('9：16'),'2160x3840');
  assert.equal(dimensions('1:1'),'2880x2880');
  for(const ratio of ['4:3','3:4','21:9','3:1','2:3','3840x2160']){
    const [w,h]=dimensions(ratio).split('x').map(Number);
    assert(w%16===0&&h%16===0&&w*h<=8294400&&w*h>=655360&&w<=3840&&h<=3840);
  }
  for(const ratio of [undefined,'0:1','20:1','1:0','16:9;'])assert.throws(()=>dimensions(ratio));
});

test('纯文字和有序原图、引导图、附加参考图使用不同请求格式',async()=>{
  const params=await imageRequest(args,[]);
  assert.deepEqual(params,{model:'gpt-image-2.6-sunburst',prompt:args.prompt,n:1,quality:'auto',output_format:'png',size:'3840x2160'});
  const form=await imageRequest({...args,aspect_ratio:'9:16'},['fox','drawing','meadow'].map(photo));
  assert.equal(form.get('size'),'2160x3840');
  assert.equal(form.get('model'),model);
  assert.deepEqual(form.getAll('image[]').map(f=>f.name),['image-1.jpeg','image-2.jpeg','image-3.jpeg']);
  assert.equal(form.getAll('image[]')[0].size,(await import('node:fs')).statSync(photo('fox')).size);
});

test('画质由画布选择，文字生图和参考图编辑使用同一档位，工具不能改写',async()=>{
  for(const quality of ['auto','high','xhigh','max']){
    const input={...args,quality:'low'};
    assert.equal((await imageRequest(input,[],quality)).quality,quality);
    assert.equal((await imageRequest(input,[photo('fox')],quality)).get('quality'),quality);
  }
  const service=imageService({vault:async()=>assert.fail('非法画质不应读取密钥')});
  for(const invalid of [null,'low','ultra','MAX',{}])await assert.rejects(service.prepare([],invalid),/画质/);
});

function mockVault(){
  let value='';
  return async(action,key)=>{
    if(action==='save')value=key;
    if(action==='remove')value='';
    return value;
  };
}
test('验证失败不覆盖已有密钥，读取只返回末四位，移除后不可发起任务',async()=>{
  const key='sk-fixture-only-test-1234';
  const vault=mockVault();
  const service=imageService({vault,request:async(k,b)=>{assert.equal(b,null);return {id:k===key?model:'unavailable'}}});
  await assert.rejects(service.prepare([]),/设置/);
  assert.deepEqual(await service.settings({action:'save',key}),{configured:true,suffix:'1234'});
  await assert.rejects(service.settings({action:'save',key:key+'bad'}));
  assert.equal(await vault('get'),key);
  assert.deepEqual(await service.settings({action:'get'}),{configured:true,suffix:'1234'});
  await service.settings({action:'remove'});
  await assert.rejects(service.prepare([]),/设置/);
});

function post(tool,method,params={},headers={}){
  const url=tool.args.at(-1).match(/url="([^"]+)"/)[1];
  return fetch(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
}
const call=tool=>post(tool,'tools/call',{name:toolName,arguments:args}).then(r=>r.json());
test('工具仅允许本次发送，同一轮并行调用合并，不暴露本机文件或密钥参数',async t=>{
  let calls=0;
  const tool=await openImageTool(async(id,input)=>{
    calls++;assert.equal(id,'one');assert.deepEqual(input,args);
    return {content:[{type:'text',text:'ok'}]};
  });
  t.after(()=>tool.close());
  assert.equal((await post(tool,'tools/list',{}, {origin:'http://example.invalid'})).status,403);
  const list=await (await post(tool,'tools/list')).json();
  assert.deepEqual(Object.keys(list.result.tools[0].inputSchema.properties),['prompt','aspect_ratio']);
  assert((await call(tool)).result.isError);
  tool.bind('one');tool.bind('two');
  const results=await Promise.all([call(tool),call(tool)]);
  assert.equal(calls,1);
  assert.equal(results[0].result.content[0].text,'ok');
  assert.deepEqual(...results);
});
test('Sunburst 仅在核实终态或收到明确错误后显示失败，已保存图片优先',()=>{
  const turn={id:'one',status:'interrupted'};
  // A history reader's provisional interruption is overwritten by the live turn.
  for(const status of ['inProgress','confirming']){
    Object.assign(turn,{status,imageGenerating:false});
    assert.equal(sunburstNode(turn,null),null);
    turn.imageGenerating=true;
    const pending=sunburstNode(turn,null);
    assert.equal(pending.imageFailed,false);
    assert.equal(pending.reply,'正在生成…');
    const error=sunburstNode(turn,{error:'密钥无效'});
    assert.equal(error.imageFailed,true);
    assert.equal(error.reply,'密钥无效');
  }
  for(const status of ['completed','interrupted','failed']){
    const ended={...turn,status,imageGenerating:false};
    assert.equal(sunburstNode(ended,null).imageFailed,true);
    const result=sunburstNode(ended,{asset:{key:'output'},size:'2208x3744'});
    assert.equal(result.imageFailed,false);
    assert.equal(result.assets[0].key,'output');
    assert.equal(result.title,'Sunburst · 2208 × 3744');
  }
});

test('工具调用期间按轮次报告生图进度，写入结果后才结束，重复调用不重启',async t=>{
  const blocked=Promise.withResolvers(),started=Promise.withResolvers(),events=[];
  const service=imageService({
    vault:async()=>'test',request:async()=>{started.resolve();await blocked.promise;throw Error('offline')},
    records:{write:async()=>{assert(service.startedAt('one'));events.push('saved')}},
    notify:(event,turnId)=>events.push([event,turnId])
  });
  const tool=await service.prepare([]);
  t.after(()=>{blocked.resolve();tool.close()});
  tool.bind('one');
  assert.equal(service.startedAt('one'),undefined);
  const result=call(tool);
  await started.promise;
  assert(service.startedAt('one')>0);
  assert.equal(service.startedAt('two'),undefined);
  blocked.resolve();
  assert((await result).result.isError);
  await call(tool);
  assert.equal(service.startedAt('one'),undefined);
  assert.deepEqual(events,[['activity-ready',undefined],'saved',['image-ready','one']]);
});

test('中途中断、撤销或错误图片不会切回内置生图或重发',async t=>{
  for(const failure of ['revoked','network','malformed']){
    const vault=mockVault(),key='sk-fixture-only-test-1234';
    await vault('save',key);
    const writes=[];let calls=0;
    const service=imageService({vault,request:async()=>{calls++;if(failure==='network')throw Error(key);return {data:[{b64_json:'AAAA'}]}},
      records:{write:async(...entry)=>writes.push(entry)},notify(){}});
    const tool=await service.prepare([]);t.after(()=>tool.close());
    assert(!JSON.stringify(tool.args).includes(key));
    tool.bind('turn');
    if(failure==='revoked')await vault('remove');
    assert((await call(tool)).result.isError);
    await call(tool);
    assert.equal(calls,failure==='revoked'?0:1);
    assert.equal(writes.length,1);
    assert.deepEqual(writes[0].slice(1),['sunburst','turn']);
    assert(writes[0][0].error);
    assert(!JSON.stringify(writes).includes(key));
  }
});
