import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,lstat,mkdtemp,rename,rm,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname,isAbsolute,join} from 'node:path';

const run=promisify(execFile);
const tool=(file,args)=>run('/usr/bin/'+file,args,{timeout:20000});
const conflict='桌面有同名文件，请先移走或重命名。';

// Older team plugins do not pass their path to the worker. Their --serve
// process runs from the installed plugin, while this worker runs in 工作区.
async function teamPlugin(){
  let root=process.env.CANVAS_TEAM_PLUGIN;
  if(!root){
    const {stdout}=await run('/usr/sbin/lsof',['-a','-p',String(process.ppid),'-d','cwd','-Fn'],{timeout:5000});
    root=stdout.split('\n').find(line=>line.startsWith('n/'))?.slice(1);
  }
  if(!root||!isAbsolute(root)||!(await lstat(join(root,'scripts','launch-board.mjs'))).isFile()||
    !(await lstat(join(root,'config.json'))).isFile())throw Error('未找到团队版启动器。');
  return root;
}

// Static AppleScript only. Neither shell source nor paths come from HTTP.
// osacompile provides a native applet on both Intel and Apple Silicon Macs.
const script=`on run
  try
    set resources to (POSIX path of (path to me)) & "Contents/Resources/"
    set address to do shell script "cd " & quoted form of resources & " && /bin/sh start.sh"
    do shell script "/usr/bin/open " & quoted form of address
  on error reason
    display alert "无法打开 Snapin Canvas" message reason as warning
  end try
end run`;
const shell=`set -eu
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:$PATH"
for runtime in "$(cat node-path)" "/Applications/ChatGPT.app/Contents/Resources/node" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -x "$runtime" ]; then exec "$runtime" desktop-open.mjs; fi
done
echo '请先安装 ChatGPT 桌面端或 Node.js。' >&2
exit 1
`;

async function build(app,config){
  await tool('osacompile',['-o',app,'-e',script]);
  const dir=join(app,'Contents','Resources'),plist=join(app,'Contents','Info.plist');
  const id='local.snapin.canvas.'+(config.personal?'personal':'team');
  await tool('plutil',['-insert','CFBundleIdentifier','-string',id,plist]);
  await tool('plutil',['-insert','SnapinScope','-string',config.scope,plist]);
  await tool('plutil',['-insert','SnapinPort','-integer',String(config.port),plist]);
  await tool('plutil',['-remove','CFBundleIconName',plist]).catch(()=>{});
  await rm(join(dir,'Assets.car'),{force:true});
  await copyFile(new URL('../../assets/desktop-launcher.icns',import.meta.url),join(dir,'applet.icns'));
  await copyFile(new URL('./desktop-open.mjs',import.meta.url),join(dir,'desktop-open.mjs'));
  await writeFile(join(dir,'board.json'),JSON.stringify(config),{mode:0o600});
  await writeFile(join(dir,'node-path'),process.execPath,{mode:0o600});
  await writeFile(join(dir,'start.sh'),shell,{mode:0o600});
  await tool('codesign',['--force','-s','-','--timestamp=none',app]);
  await tool('codesign',['--verify','--strict',app]);
}

export function desktopLauncher({scope,port,personal,projectDir,workspace}){
  const desktop=join(homedir(),'Desktop');
  const name=personal?'Snapin Canvas.app':'Snapin Canvas 团队版.app';
  const target=join(desktop,name);
  async function installed(){
    const file=await lstat(target).catch(error=>{
      if(error.code!=='ENOENT')throw error;
    });
    if(!file)return false;
    if(!file.isDirectory())throw Error(conflict);
    const plist=join(target,'Contents','Info.plist');
    const {stdout}=await tool('plutil',['-convert','json','-o','-',plist]).catch(()=>{throw Error(conflict)});
    const meta=JSON.parse(stdout);
    // Recognize the existing personal preview without overwriting it.
    if(meta.CFBundleIdentifier==='local.snapin.canvas.'+(personal?'personal':'team')&&
      (meta.SnapinScope??meta.PersonalScope)===scope&&Number(meta.SnapinPort??meta.PersonalPort)===port)
      return true;
    throw Error(conflict);
  }
  async function install(){
    if(await installed())return;
    const config={scope,port,personal,instance:process.env.BOARD_INSTANCE,codexHome:process.env.CODEX_HOME,
      folder:personal?process.cwd():dirname(projectDir),workspace,plugin:personal?undefined:await teamPlugin()};
    const tmp=await mkdtemp(join(desktop,'.snapin-'));
    try{
      const app=join(tmp,name);
      await build(app,config);
      if(!await installed())await rename(app,target);
    }finally{
      await rm(tmp,{recursive:true,force:true});
    }
  }
  let pending;
  return async function handle(create){
    try{
      if(create)pending??=install().finally(()=>{pending=null});
      if(pending)await pending;
      return {installed:await installed()};
    }catch(error){
      if(error.code==='EPERM'||error.code==='EACCES')throw Error('请允许访问桌面后重试。');
      if(error.message===conflict)throw error;
      throw Error('无法创建桌面启动器，请检查桌面权限与安装目录。');
    }
  };
}
