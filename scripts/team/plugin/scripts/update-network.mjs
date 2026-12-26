// Keep proxy settings local to update requests. Board/CLI traffic is unrelated.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {get as httpGet} from 'node:http';
import https from 'node:https';
import {isIPv6} from 'node:net';
import {setTimeout as pause} from 'node:timers/promises';

const exec=promisify(execFile);
const headers={'user-agent':'Snapin-Canvas-Updater','cache-control':'no-cache'};
const network='网络连接异常，请稍后重试';
const unavailable='更新服务暂时不可用';

export function macProxy(text){
  const fields=Object.fromEntries([...text.matchAll(/^\s*(\w+)\s+:\s+([^\s]+)\s*$/gm)].map(m=>[m[1],m[2]]));
  const host=fields.HTTPSProxy?.replace(/^\[(.*)\]$/,'$1'),port=Number(fields.HTTPSPort);
  if(fields.HTTPSEnable!=='1'||!host||(!/^[a-z0-9.-]+$/i.test(host)&&!isIPv6(host))||
    !Number.isInteger(port)||port<1||port>65535)return;
  const exceptions=text.match(/ExceptionsList\s*:\s*<array>\s*\{([^}]*)\}/)?.[1]||'';
  const bypass=[...exceptions.matchAll(/\d+\s*:\s*(\S+)/g)].map(m=>m[1]).join(',');
  const address=isIPv6(host)?'['+host+']':host;
  return {HTTPS_PROXY:'http://'+address+':'+port,NO_PROXY:bypass};
}
async function proxySettings(){
  const {https_proxy,HTTPS_PROXY,http_proxy,HTTP_PROXY,no_proxy,NO_PROXY}=process.env;
  const proxy=https_proxy||HTTPS_PROXY||http_proxy||HTTP_PROXY;
  if(proxy)return {HTTPS_PROXY:proxy,NO_PROXY:no_proxy||NO_PROXY||''};
  if(process.platform!=='darwin')return;
  const result=await exec('/usr/sbin/scutil',['--proxy'],{timeout:800,maxBuffer:65536}).catch(()=>null);
  if(result)return macProxy(result.stdout);
}

// The alternate endpoint reads exactly the same branch. Never infer a channel
// from /releases/latest, or send a private/custom feed to another service.
export function alternateFeed(url){
  const match=url.href.match(/^https:\/\/raw\.githubusercontent\.com\/([\w.-]+\/[\w.-]+)\/team-updates\/stable\.json$/);
  if(match)return new URL('https://api.github.com/repos/'+match[1]+'/contents/stable.json?ref=team-updates');
}

class Transient extends Error {}
function request(url,signal,agent){
  const secure=url.protocol==='https:';
  const options={agent:secure?agent:false,signal,headers:url.hostname==='api.github.com'?
    {...headers,accept:'application/vnd.github.raw+json'}:headers};
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    // Node can defer request errors until a CONNECT handshake returns.
    const abort=()=>reject(signal.reason);
    const req=(secure?https.get:httpGet)(url,options,resolve).on('error',reject);
    signal.addEventListener('abort',abort,{once:true});
    req.once('close',()=>signal.removeEventListener('abort',abort));
  });
}

async function read(url,limit,progress,signal,agent){
  let res=await request(url,signal,agent);
  if(res.statusCode===302&&url.origin==='https://github.com'){
    res.destroy();
    const next=new URL(res.headers.location);
    if(next.origin!=='https://release-assets.githubusercontent.com'||next.username||next.password)
      throw Error('下载来源无效');
    res=await request(next,signal,agent);
  }
  try{
    const status=res.statusCode;
    if(status!==200){
      if(status>=500||[403,404,408,429].includes(status))throw new Transient(unavailable);
      throw Error('更新服务响应异常');
    }
    if(Number(res.headers['content-length'])>limit)throw Error('更新文件过大');
    let count=0;
    const chunks=[];
    for await(const chunk of res){
      count+=chunk.length;
      if(count>limit)throw Error('更新文件过大');
      chunks.push(chunk);
      progress?.(Math.floor(100*count/limit));
    }
    return Buffer.concat(chunks);
  }finally{res.destroy();}
}

export async function download(location,limit,progress,cancel){
  const url=new URL(location);
  const local=url.hostname==='127.0.0.1'&&url.protocol==='http:';
  if(url.username||url.password||!(url.protocol==='https:'||local))throw Error('更新地址无效');
  cancel?.throwIfAborted();
  const proxy=local?undefined:await proxySettings();
  // Bound the proxy handshake too, even before a socket is assigned to
  // the HTTPS request. The signal still caps the entire response body.
  const agent=new https.Agent({proxyEnv:proxy,keepAlive:false,timeout:progress?15000:3500});
  // 0.8.0 workers allow 15 s for a check. Share one budget across all
  // attempts and never silently restart a partially downloaded package.
  const budget=AbortSignal.timeout(progress?120000:13000);
  const overall=cancel?AbortSignal.any([cancel,budget]):budget;
  const fallback=progress?null:alternateFeed(url);
  const sources=progress?[url]:[url,fallback||url,url];
  try{
    for(const [i,source] of sources.entries()){
      if(i)await pause(i*180,undefined,{signal:overall});
      const signal=progress?overall:AbortSignal.any([overall,AbortSignal.timeout(3800)]);
      try{
        return await read(source,limit,progress,signal,agent);
      }catch(error){
        cancel?.throwIfAborted();
        const transport=signal.aborted||/^(EAI_AGAIN|ENOTFOUND|ENET\w+|EHOST\w+|ECONN\w+|EPIPE|ETIMEDOUT|ERR_STREAM_PREMATURE_CLOSE|ERR_PROXY_CONNECTION_FAILED|ERR_PROXY_TUNNEL)$/.test(error.code);
        if(!transport&&!(error instanceof Transient))throw error;
        if(progress){
          if(budget.aborted)throw budget.reason;
          if(transport)throw new TypeError('更新包下载中断',{cause:error});
          throw error;
        }
        if(i===sources.length-1||overall.aborted)throw Error(transport?network:unavailable,{cause:error});
      }
    }
  }catch(error){
    cancel?.throwIfAborted();
    if(budget.aborted)throw progress?budget.reason:Error(network,{cause:error});
    throw error;
  }finally{agent.destroy();}
}
