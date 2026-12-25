import {createHash} from 'node:crypto';
import {fork,spawn} from 'node:child_process';
import {mkdir,open,readFile,rm,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {current,distribution,manifest,setCurrent,stage} from './distribution.mjs';

const self=fileURLToPath(import.meta.url);
const bundle=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(await readFile(join(bundle,'config.json'),'utf8'));
export const version=config.bootstrap.release.version;
const data=resolve(process.env.CANVAS_TEAM_DATA_DIR||join(homedir(),'Library','Application Support','Project Canvas Team'));
const root=join(data,'程序'),workspace=join(data,'工作区');
const instance=createHash('sha256').update('project-canvas-team\n'+data).digest('hex');
const port=Number(process.env.CANVAS_TEAM_PORT||46317);
if(!Number.isInteger(port)||port<1024||port>65535||[46287,46289].includes(port))throw Error('团队版端口无效');
const url='http://127.0.0.1:'+port;
const updates=distribution(config,root);

async function status(){
  const response=await fetch(url+'/api/session',{signal:AbortSignal.timeout(1500),redirect:'error'}).catch(e=>{
    if(e.cause?.code!=='ECONNREFUSED')throw Error('无法确认画布状态，已保留原服务。');
  });
  if(!response)return null;
  if(response.status===503)return 'starting';
  const info=await response.json().catch(()=>null);
  if(!response.ok||info?.instance!==instance)throw Error('团队版端口已有其他服务');
  return info;
}
let starting;
export function openBoard(){
  starting??=launch().finally(()=>{starting=null});
  return starting;
}
async function launch(){
  const info=await status();
  if(info&&info!=='starting')return url;
  if(!info){
    await mkdir(data,{recursive:true,mode:0o700});
    const log=await open(join(data,'canvas.log'),'a',0o600);
    try{
      const proc=spawn(process.execPath,[self,'--serve'],{detached:true,stdio:['ignore',log.fd,log.fd]});
      proc.unref();
    }finally{await log.close();}
  }
  for(let i=0;i<100;i++){
    await pause(150);
    const ready=await status();
    if(ready&&ready!=='starting')return url;
  }
  throw Error('启动超时，请查看团队版 canvas.log');
}

let active;
function send(child,message){
  if(child.connected)child.send(message,err=>{if(err)console.error(err.message)});
}
async function boot(entry,trial){
  const channel=await updates.channel();
  const child=fork(join(root,entry.id,'server.mjs'),[],{
    cwd:workspace,execArgv:[],env:{...process.env,BOARD_PORT:String(port),BOARD_INSTANCE:instance,
      CANVAS_TEAM_BUILD:entry.version,CANVAS_TEAM_CHANNEL:channel,CANVAS_TEAM_TRIAL:trial?JSON.stringify(trial):'',
      BOARD_WORKSPACE:workspace,BOARD_PROJECT_DIR:join(data,'工程'),BOARD_UPLOAD_DIR:join(data,'上传素材'),
      BOARD_GPT_LIBRARY:join(data,'ChatGPT 快照'),BOARD_PINTEREST_PROFILE:join(data,'Pinterest')}
  });
  child.on('error',e=>console.error(e.message));
  child.once('exit',()=>{if(active===child)process.exitCode=1});
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('新版启动超时')),12000);
      const fail=()=>{clearTimeout(timer);reject(Error('画板启动失败'))};
      child.once('exit',fail);
      child.once('message',message=>{
        clearTimeout(timer);
        child.off('exit',fail);
        if(message?.type!=='listening'||message.version!==entry.version||
          trial&&message.scope!==trial.scope)return reject(Error('团队数据目录或版本不匹配'));
        resolve();
      });
    });
    if(!child.connected)throw Error('画布进程已退出');
    child.on('message',async request=>{
      if(child!==active)return;
      if(request.type==='drained'){
        await switchBoard(child,entry,request);
      }else if(request.type==='update'){
        const reply={type:'reply',id:request.id};
        try{reply.value=await updates.query(request,entry.version);}
        catch(error){reply.error=error.message;}
        send(child,reply);
      }
    });
    return child;
  }catch(error){
    // This child has never accepted user work.
    if(child.connected)child.kill();
    throw error;
  }
}

// Keep the previous worker resident and read-only until the new one has
// bound the same port, loaded the exact project revision and passed startup.
async function switchBoard(previous,installed,request){
  let next,entry;
  try{
    // Workers installed before channel support have no pre-drain check.
    if(!request.authorized)await updates.query({action:'authorize',version:request.version},installed.version);
    entry=updates.take(request.version,installed.version);
    next=await boot(entry,request);
    await setCurrent(root,entry);
    if(!next.connected){
      await setCurrent(root,installed);
      throw Error('新版启动失败');
    }
    active=next;
    send(next,{type:'live'});
    send(previous,{type:'retire'});
  }catch(error){
    console.error('更新失败，恢复旧版',error.message);
    if(next?.connected){
      const exited=new Promise(resolve=>next.once('exit',resolve));
      next.kill();
      await exited;
    }
    send(previous,{type:'resume',attempt:request.attempt});
    if(entry)await rm(join(root,entry.id),{force:true,recursive:true}).catch(()=>{});
  }
}

async function serve(){
  await mkdir(root,{recursive:true,mode:0o700});
  await mkdir(workspace,{recursive:true,mode:0o700});
  // A second MCP opener must not race a port handoff or first installation.
  const lock=join(root,'launcher.pid');
  try{
    const pid=Number(await readFile(lock,'utf8'));
    if(!Number.isSafeInteger(pid)||pid<=1)return;
    process.kill(pid,0); // existence check only
    return;
  }catch(e){
    if(e.code==='ESRCH')await rm(lock,{force:true});
    else if(e.code!=='ENOENT')throw e;
  }
  await writeFile(lock,String(process.pid),{flag:'wx',mode:0o600});
  let entry=await current(root);
  const initial=!entry;
  if(!entry){
    entry=await stage(root,manifest(config.bootstrap,config.key),await readFile(join(bundle,'canvas.gz')));
  }
  active=await boot(entry);
  try{
    if(initial)await setCurrent(root,entry);
  }catch(error){
    active.kill(); // startup gate still locked
    throw error;
  }
  send(active,{type:'live'});
}

if(process.argv[2]==='--serve')await serve();
if(process.argv[2]==='--check-install'){
  const info=await status();
  if(info)throw Error('团队画板仍在运行，安装已暂停。请先保存所有画板并等任务完成，重启 Mac 后再安装。');
}
