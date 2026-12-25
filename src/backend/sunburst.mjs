import https from 'node:https';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {dimensions,openImageTool} from './sunburst-tool.mjs';

const exec=promisify(execFile);
export const model='gpt-image-2.6-sunburst';
const helper=fileURLToPath(new URL('./sunburst-keychain.swift',import.meta.url));
const MB=1024*1024;
class ImageError extends Error {}
export function keychain(account){
  return (action,key='')=>new Promise((resolve,reject)=>{
    const child=execFile('/usr/bin/swift',[helper,action,account],{timeout:30000,maxBuffer:8192},(err,value)=>{
      if(err)reject(new ImageError('无法访问本机钥匙串，请检查权限及 Swift 命令行工具。'));
      else resolve(value);
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(key);
  });
}
async function systemProxy(){
  if(process.env.HTTPS_PROXY||process.env.https_proxy||process.platform!=='darwin')return process.env;
  const {stdout}=await exec('/usr/sbin/scutil',['--proxy'],{timeout:3000});
  if(!/HTTPSEnable : 1/.test(stdout))return {};
  const host=stdout.match(/HTTPSProxy : ([\w.-]+)/)?.[1],port=stdout.match(/HTTPSPort : (\d+)/)?.[1];
  if(!host||!port)throw Error('proxy');
  return {HTTPS_PROXY:'http://'+host+':'+port};
}

export async function requestOpenAI(key,body,signal){
  const url='https://api.openai.com/v1/'+(!body?'models/'+model:body instanceof FormData?'images/edits':'images/generations');
  const headers={Authorization:'Bearer '+key};
  let data;
  if(body instanceof FormData){
    const req=new Request(url,{method:'POST',body});
    headers['Content-Type']=req.headers.get('content-type');
    data=Buffer.from(await req.arrayBuffer());
  }else if(body){
    data=Buffer.from(JSON.stringify(body));headers['Content-Type']='application/json';
  }
  if(data)headers['Content-Length']=data.length;
  try{
    const agent=new https.Agent({proxyEnv:await systemProxy(),keepAlive:false});
    return await new Promise((resolve,reject)=>{
      const req=https.request(url,{agent,method:body?'POST':'GET',headers,signal},res=>{
        const code=res.statusCode;
        if(code!==200){
          res.resume();
          const message=code===401?'密钥无效或已失效，请在设置中更换。':
            code===403||code===404?'无权访问 Sunburst，请检查项目权限和模型可用性。':
            code===429?'额度不足或请求过于频繁，请检查 API 账单和限额。':
            code===400?'请求未通过，请检查提示词、参考图和模型权限。':'OpenAI 请求失败（'+code+'）。';
          reject(new ImageError(message));return;
        }
        const chunks=[];let length=0;
        res.on('error',reject);
        res.on('data',c=>{if((length+=c.length)>64*MB)res.destroy(Error('response size'));else chunks.push(c)});
        res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks)))}catch{reject(Error('response'))}});
      });
      req.on('error',reject);
      req.end(data);
    });
  }catch(err){
    if(err instanceof ImageError)throw err;
    throw new ImageError(body?'图片请求中断或超时，结果未确认。请检查用量后再决定是否重试。':'无法连接 OpenAI，请检查网络和系统代理。');
  }
}

function validateQuality(quality){
  if(!['auto','high','xhigh','max'].includes(quality))throw new ImageError('请选择有效的生图画质。');
}
export async function imageRequest({prompt,aspect_ratio},files,quality='auto'){
  validateQuality(quality);
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>32000)throw new ImageError('生图提示词为空或过长。');
  let size;
  try{size=dimensions(aspect_ratio)}catch(err){throw new ImageError(err.message)}
  const params={model,prompt,size,quality,output_format:'png',n:1};
  if(!files.length)return params;
  const form=new FormData();
  for(const [key,value] of Object.entries(params))form.set(key,String(value));
  let total=0;
  for(const [i,file] of files.entries()){
    if((total+=(await fs.stat(file)).size)>100*MB)throw new ImageError('参考图合计超过 100 MB，请减少图片。');
    const bytes=await fs.readFile(file);
    const type=bytes[0]===255?'jpeg':bytes.toString('ascii',1,4)==='PNG'?'png':bytes.toString('ascii',8,12)==='WEBP'?'webp':null;
    if(!type)throw new ImageError('请使用 PNG、JPEG 或 WebP 参考图。');
    form.append('image[]',new Blob([bytes],{type:'image/'+type}),'image-'+(i+1)+'.'+type);
  }
  return form;
}

async function preview(file){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'snapin-preview-'));
  try{
    const thumb=path.join(temp,'preview.jpg');
    await exec('/usr/bin/sips',['-s','format','jpeg','-Z','768',file,'--out',thumb],{timeout:15000});
    return {type:'image',mimeType:'image/jpeg',data:(await fs.readFile(thumb)).toString('base64')};
  }finally{await fs.rm(temp,{force:true,recursive:true})}
}

// Project only after the reader's turn status has been reconciled with the writer.
export function sunburstNode({id,status,imageGenerating},record){
  const ended=['completed','failed','interrupted'].includes(status);
  if(!record&&!ended&&!imageGenerating)return null;
  const asset=record?.asset;
  const failed=!asset&&(Boolean(record?.error)||ended);
  return {eventId:'sunburst:'+id,turnId:id,status,kind:'generatedImage',
    title:asset?'Sunburst · '+record.size.replace('x',' × '):'Sunburst · 生成图',prompt:'',
    reply:record?.error||record?.warning||(asset?'':failed?'本轮未收到 Sunburst 成图，请核对 Codex 回复。':'正在生成…'),
    imageFailed:failed,assets:asset?[asset]:[]};
}

export function imageService({vault,records,storeImage,uploads,notify,request=requestOpenAI}){
  const rendering=new Map();
  const status=key=>({configured:Boolean(key),suffix:key.slice(-4)});
  async function settings({action,key}){
    if(action==='get')return status(await vault('get'));
    if(action==='remove'){await vault('remove');return status('')}
    if(action!=='save'||typeof key!=='string'||!/^sk-[\w.-]{15,600}$/.test(key))throw Error('请填写有效的 OpenAI API Key。');
    const info=await request(key,null,AbortSignal.timeout(20000));
    if(info.id!==model)throw Error('无法确认 Sunburst 的访问权限。');
    await vault('save',key);
    return status(key);
  }
  async function prepare(files,quality='auto'){
    validateQuality(quality);
    const key=await vault('get');
    if(!key)throw Error('请先在设置中填写 OpenAI API Key。');
    return openImageTool(async(turnId,args,signal)=>{
      // Codex may wrap MCP calls in code execution without a separate tool event.
      rendering.set(turnId,Date.now());
      notify('activity-ready');
      const save=async value=>{
        await records.write(value,'sunburst',turnId);
        rendering.delete(turnId);
        notify('image-ready',turnId);
      };
      try{
        const body=await imageRequest(args,files,quality);
        if(signal.aborted||await vault('get')!==key)throw new ImageError('本轮已取消或密钥已更换，请重新发送。');
        const response=await request(key,body,AbortSignal.any([signal,AbortSignal.timeout(600000)]));
        const data=Buffer.from(response?.data?.[0]?.b64_json||'','base64');
        if(data.length<33||data.toString('hex',0,8)!=='89504e470d0a1a0a'||data.toString('ascii',12,16)!=='IHDR'||data.toString('ascii',data.length-8,data.length-4)!=='IEND')
          throw new ImageError('未收到完整 PNG，请检查 API 用量。');
        const size=data.readUInt32BE(16)+'x'+data.readUInt32BE(20);
        const expected=body instanceof FormData?body.get('size'):body.size;
        const asset=await storeImage(data);
        const warning=size!==expected?'返回尺寸 '+size+' 与请求 '+expected+' 不符，已保留原图。':'';
        await save({asset,size,expected,warning,model});
        const file=path.join(uploads,path.basename(asset.key));
        const thumbnail=await preview(file).catch(()=>null);
        return {content:[{type:'text',text:'画布已保存 Sunburst 原图 '+size+'。'+warning+' 无需再次生成。'},...(thumbnail?[thumbnail]:[])]};
      }catch(err){
        const message=err instanceof ImageError?err.message:'Sunburst 出图未完成，请检查本机文件和 API 用量。';
        await save({error:message});
        return {isError:true,content:[{type:'text',text:message+' 请停止，不重复调用。'}]};
      }finally{rendering.delete(turnId)}
    });
  }
  return {settings,prepare,busy:()=>rendering.size>0,startedAt:turnId=>rendering.get(turnId)};
}
