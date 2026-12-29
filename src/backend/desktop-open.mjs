// Copied into the desktop app. Always go through the installed launcher so
// later upgrades, rollback and the user's original workspace stay intact.
import {execFile,spawn} from 'node:child_process';
import {access,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';

const config=JSON.parse(await readFile(new URL('./board.json',import.meta.url)));
const {port,scope,instance,personal,folder,workspace,plugin,codexHome}=config;
const url='http://127.0.0.1:'+port+'/';

// Only a normal user launch may ask the default browser to select a tab.
// The check and explicit new-tab paths never request Automation permission.
async function destination(){
  if(!process.argv.includes('--reuse'))return url;
  const script=fileURLToPath(new URL('./desktop-focus.js',import.meta.url));
  try{
    const {stdout}=await promisify(execFile)('/usr/bin/osascript',['-l','JavaScript',script,url],
      {timeout:15000,maxBuffer:4096,killSignal:'SIGKILL'});
    if(stdout.trim()==='focused')return 'focused';
    if(stdout.trim()==='missing')return url+'#snapin-dock';
  }catch{}
  return url;
}

async function status(){
  const res=await fetch(url+'api/session',{redirect:'error',signal:AbortSignal.timeout(2000)}).catch(error=>{
    if(error.cause?.code!=='ECONNREFUSED')throw Error('暂时无法连接本机画板，请稍后重试。');
  });
  if(!res)return 'offline';
  if(res.status===503)return 'waiting';
  const board=await res.json().catch(()=>null);
  if(!res.ok||board?.storageScope!==scope||board.instance!==instance||board.legacyPreferences!==personal)
    throw Error('端口上的服务与原画板不匹配，已停止打开。');
  return 'ready';
}

async function start(){
  for(const name of Object.keys(process.env)){
    if(name.startsWith('BOARD_')||name.startsWith('CANVAS_TEAM_'))delete process.env[name];
  }
  if(codexHome)process.env.CODEX_HOME=codexHome;
  if(personal){
    const script=join(folder,'打开画布.command');
    await access(join(folder,'画布资料','工程'));
    await access(script);
    const child=spawn('/bin/zsh',['-f',script],{cwd:folder,detached:true,stdio:'ignore',
      env:{...process.env,BOARD_NO_OPEN:'1',BOARD_PORT:String(port),BOARD_WORKSPACE:workspace,BOARD_PERSONAL_UPDATES:'1'}});
    child.unref();
    return;
  }
  // Match run-node.sh: legacy workers locate their plugin via the supervisor's cwd.
  process.chdir(plugin);
  process.env.CANVAS_TEAM_PORT=String(port);
  process.env.CANVAS_TEAM_DATA_DIR=folder;
  const {openBoard}=await import(pathToFileURL(join(plugin,'scripts','launch-board.mjs')));
  await openBoard();
}

try{
  const deadline=Date.now()+24000;
  let state=await status();
  if(state==='offline')await start();
  while(state!=='ready'&&Date.now()<deadline){
    await pause(160);
    state=await status();
  }
  if(state!=='ready')throw Error('画板启动超时，请稍后重试。');
  // Only look for tabs after the service has proved its board identity.
  console.log(await destination());
}catch(error){
  console.error(error.code?'无法打开原画板，请检查安装目录与文件访问权限。':error.message);
  process.exitCode=1;
}
