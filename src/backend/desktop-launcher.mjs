import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {chmod,copyFile,lstat,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {homedir,release} from 'node:os';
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

// Older Macs keep the static AppleScript launcher. Neither shell source nor paths come from HTTP.
// osacompile provides a native applet on both Intel and Apple Silicon Macs.
const automation='用于切回已打开的 Snapin Canvas 画板标签页，避免重复打开。';
const script=`on run
  try
    set resources to (POSIX path of (path to me)) & "Contents/Resources/"
    set address to do shell script "cd " & quoted form of resources & " && /bin/sh start.sh --reuse"
    if address is not "focused" then do shell script "/usr/bin/open " & quoted form of address
  on error reason
    display alert "无法打开 Snapin Canvas" message reason as warning
  end try
end run`;
const shell=`set -eu
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:$PATH"
for runtime in "$(cat node-path)" "/Applications/ChatGPT.app/Contents/Resources/node" /opt/homebrew/bin/node /usr/local/bin/node; do
  if [ -x "$runtime" ]; then exec "$runtime" desktop-open.mjs "$@"; fi
done
echo '请先安装 ChatGPT 桌面端或 Node.js。' >&2
exit 1
`;

// Extract the original 1024px PNG, without re-encoding its color profile.
function dockArt(icon){
  for(let pos=8;pos+8<=icon.length;){
    const size=icon.readUInt32BE(pos+4);
    if(size<8||pos+size>icon.length)break;
    if(icon.toString('ascii',pos,pos+4)==='ic10')return icon.subarray(pos+8,pos+size);
    pos+=size;
  }
  throw Error('启动器图标缺少原图。');
}

// Give the worker its own Launch Services identity before it can load AppKit.
// Sign inside out. The outer bundle owns the scripts and the single board.json.
async function buildFocusAgent(app,id,bin){
  const agent=join(app,'Contents','Helpers','SnapinFocus.app');
  const exe=join(agent,'Contents','MacOS','SnapinFocus');
  const plist=join(agent,'Contents','Info.plist');
  await mkdir(dirname(exe),{recursive:true});
  await copyFile(bin,exe);
  await chmod(exe,0o755);
  await writeFile(plist,JSON.stringify({
    CFBundleIdentifier:id+'.focus',CFBundleExecutable:'SnapinFocus',CFBundlePackageType:'APPL',
    CFBundleName:'Snapin Focus',CFBundleVersion:'1',LSMinimumSystemVersion:'13.0',
    LSUIElement:true,NSAppleEventsUsageDescription:automation
  }));
  await tool('plutil',['-convert','xml1',plist]);
  await tool('codesign',['--force','-s','-','--timestamp=none',agent]);
  await tool('codesign',['--verify','--strict',agent]);
}

async function build(app,config){
  const dir=join(app,'Contents','Resources'),plist=join(app,'Contents','Info.plist');
  const id='local.snapin.canvas.'+(config.personal?'personal':'team');
  // Darwin 22 is macOS 13. No compiler or developer tools needed on the user's Mac.
  const native=Number.parseInt(release(),10)>=22;
  if(native){
    const bin=join(app,'Contents','MacOS','SnapinLauncher');
    await mkdir(dirname(bin),{recursive:true});
    await mkdir(dir);
    await copyFile(new URL('./dock/SnapinLauncher',import.meta.url),bin);
    await chmod(bin,0o755);
    await buildFocusAgent(app,id,bin);
    await copyFile(new URL('./dock/Water.metal',import.meta.url),join(dir,'Water.metal'));
    await writeFile(plist,JSON.stringify({
      CFBundleIdentifier:id,CFBundleExecutable:'SnapinLauncher',CFBundlePackageType:'APPL',
      CFBundleName:config.personal?'Snapin Canvas':'Snapin Canvas 团队版',CFBundleIconFile:'applet.icns',
      CFBundleVersion:'6',CFBundleShortVersionString:'1.4.1',LSMinimumSystemVersion:'13.0',
      NSAppleEventsUsageDescription:automation,NSHighResolutionCapable:true,SnapinScope:config.scope,SnapinPort:config.port
    }));
    await tool('plutil',['-convert','xml1',plist]);
  }else{
    await tool('osacompile',['-o',app,'-e',script]);
    await tool('plutil',['-insert','CFBundleIdentifier','-string',id,plist]);
    // Some osacompile versions already include this key.
    const usage=['NSAppleEventsUsageDescription','-string',automation,plist];
    await tool('plutil',['-replace',...usage]).catch(()=>tool('plutil',['-insert',...usage]));
    await tool('plutil',['-insert','SnapinScope','-string',config.scope,plist]);
    await tool('plutil',['-insert','SnapinPort','-integer',String(config.port),plist]);
    await tool('plutil',['-remove','CFBundleIconName',plist]).catch(()=>{});
    await rm(join(dir,'Assets.car'),{force:true});
  }
  await copyFile(new URL('../../assets/desktop-launcher.icns',import.meta.url),join(dir,'applet.icns'));
  if(native)await writeFile(join(dir,'Icon.png'),dockArt(await readFile(join(dir,'applet.icns'))));
  for(const file of ['desktop-open.mjs','desktop-focus.js']){
    await copyFile(new URL('./'+file,import.meta.url),join(dir,file));
  }
  await writeFile(join(dir,'board.json'),JSON.stringify(config),{mode:0o600});
  await writeFile(join(dir,'node-path'),process.execPath,{mode:0o600});
  await writeFile(join(dir,'start.sh'),shell,{mode:0o600});
  await tool('codesign',['--force','-s','-','--timestamp=none',app]);
  await tool('codesign',['--verify','--strict',app]);
}

export function desktopLauncher({scope,port,personal,projectDir,workspace,codexCLI,codexHome}){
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
    const config={scope,port,personal,instance:process.env.BOARD_INSTANCE,codexHome,codexCLI,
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
