// Offline, explicit retrofit for the 0.8.0 launcher. Never start, stop or
// contact a board, change its trust key, or write to its data/runtime tree.
import {createHash,randomUUID,verify} from 'node:crypto';
import {link,lstat,readFile,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const original='ce8bee41c083543d5e7a392723579dd520190c95e57f40d83276756d511c2fb7';
const digest=data=>createHash('sha256').update(data).digest('hex');
const regular=async file=>{
  try{
    if(!(await lstat(file)).isFile())throw Error('启动器文件类型异常');
    return await readFile(file);
  }catch(e){if(e.code!=='ENOENT')throw e;}
};

// Avoid leaving a partial dependency or backup after an interrupted write.
async function create(file,bytes){
  const tmp=file+'.'+randomUUID();
  try{
    await writeFile(tmp,bytes,{flag:'wx',mode:0o600,flush:true});
    await link(tmp,file);
  }finally{await rm(tmp,{force:true})}
}

export async function repair(mode,folder,patch){
  if(!['--team','--personal'].includes(mode)||(!folder&&mode==='--personal'))throw Error('请选择个人画板源码目录或团队插件目录');
  const root=await realpath(folder||join(process.env.CODEX_HOME||join(homedir(),'.codex'),
    'plugins/cache/project-canvas-team/project-canvas/0.8.0'));
  const personal=mode==='--personal';
  const scripts=personal?join(root,'scripts/team/plugin/scripts'):join(root,'scripts');
  const launcher=personal?join(root,'scripts/personal/launcher.mjs'):join(scripts,'launch-board.mjs');
  if(await realpath(scripts)!==scripts||!(await regular(launcher)))throw Error('未找到对应的启动器');
  const cfg=personal?join(root,'scripts/personal/config.json'):join(root,'config.json');
  const config=JSON.parse(await readFile(cfg,'utf8'));
  if(config.bootstrap?.release?.version!=='0.8.0')throw Error('仅适用于 v0.8.0 启动器');
  const {payload,signature}=patch;
  if(payload?.type!=='snapin-update-network-v1'||!verify(null,Buffer.from(JSON.stringify(payload)),
    config.key,Buffer.from(signature,'base64')))throw Error('修复包签名校验失败');
  const target=join(scripts,'distribution.mjs'),backup=target+'.v0.8.0.bak';
  const network=join(scripts,'update-network.mjs');
  const previous=await regular(target),transport=await regular(network);
  const next=Buffer.from(payload.distribution),module=Buffer.from(payload.network);
  if(previous?.equals(next)&&transport?.equals(module))return false;
  if(!previous||digest(previous)!==original||transport&&!transport.equals(module))
    throw Error('启动器已修改，已保留原文件');
  const saved=await regular(backup);
  if(saved&&!saved.equals(previous))throw Error('已有不同备份，已停止修复');
  if(!saved)await create(backup,previous);
  // The old module has no network import. Install its dependency first;
  // the single rename below is the only activation point.
  if(!transport)await create(network,module);
  const tmp=target+'.'+randomUUID();
  try{
    await writeFile(tmp,next,{flag:'wx',mode:0o600,flush:true});
    if(!(await regular(target))?.equals(previous)||!(await regular(network))?.equals(module))
      throw Error('启动器已变化，已停止修复');
    await rename(tmp,target);
  }finally{await rm(tmp,{force:true})}
  return true;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const patch=JSON.parse(await readFile(new URL('./network.json',import.meta.url),'utf8'));
    const changed=await repair(process.argv[2],process.argv[3],patch);
    console.log(changed?'已修复更新连接，原模块已备份。':'此启动器已修复。');
    console.log('当前画板不会中断。请等任务结束并保存后再重启 Mac，打开画板点击 Logo 检查更新。');
  }catch(error){
    console.error(error.code==='ENOENT'?'找不到 v0.8.0 启动器，请检查安装位置。':error.message);
    process.exitCode=1;
  }
}
