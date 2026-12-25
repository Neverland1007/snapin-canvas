import {execFileSync} from 'node:child_process';
import {createPrivateKey,createPublicKey,generateKeyPairSync,sign} from 'node:crypto';
import {chmod,copyFile,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {channelOf,digest,manifest,newer,validRollout,validVersion} from './plugin/scripts/distribution.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const load=path=>readFile(join(root,path));
const json=async path=>JSON.parse(await load(path));
const tracked=paths=>execFileSync('git',['ls-files','-z','--',...paths],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const defaults='Neverland1007/snapin-canvas';
function seal(release,key){
  const signature=sign(null,Buffer.from(JSON.stringify(release)),key).toString('base64');
  return {release,signature};
}

function validateTarget(version,channel,rollout){
  if(!validVersion(version)||channelOf(version)!==channel||!validRollout(rollout))
    throw Error('版本号、通道或灰度比例无效');
}
export function signed(bytes,version,notes,key,channel='stable',rollout=100){
  validateTarget(version,channel,rollout);
  return seal({channel,schema:2,rollout,version,notes,size:bytes.length,sha256:digest(bytes)},key);
}
const publicKey=key=>createPublicKey(key).export({format:'pem',type:'spki'});
export function adjustRollout(previous,{key,version,channel,rollout}){
  validateTarget(version,channel,rollout);
  const release=manifest(previous,publicKey(key),channel);
  if(release.version!==version)throw Error('只能调整通道当前版本的灰度比例');
  return seal({...release,schema:2,rollout},key);
}

export async function build({out,version,notes,key,repository=defaults,feed,base,channel='stable',rollout=100}){
  validateTarget(version,channel,rollout);
  if(!notes?.length||key?.asymmetricKeyType!=='ed25519')
    throw Error('请提供团队版版本、更新说明和 Ed25519 发布密钥');
  if(!/^[\w.-]+\/[\w.-]+$/.test(repository))throw Error('发布仓库无效');
  const pkg=await json('package.json'),lock=await json('package-lock.json');
  const pw='node_modules/playwright-core';
  if((await json(pw+'/package.json')).version!==lock.packages[pw].version)throw Error('请先执行 npm ci');
  // Only tracked runtime inputs, never a working copy of the board or user data.
  const names=tracked(['assets','src','scripts/*.swift','scripts/*.py','server.mjs','package.json','package-lock.json',
    'LICENSE','SECURITY.md','THIRD_PARTY_NOTICES.md']).filter(f=>!/^assets\/[^/]+\.jpg$/.test(f));
  const files=[];
  pkg.version=lock.version=lock.packages[''].version=version;
  for(const dirent of await readdir(join(root,pw),{recursive:true,withFileTypes:true})){
    if(dirent.isFile()&&!dirent.name.startsWith('.'))names.push(join(dirent.parentPath,dirent.name).slice(root.length));
  }
  for(const name of names.sort()){
    let bytes=await load(name);
    if(name==='package.json'||name==='package-lock.json')bytes=Buffer.from(JSON.stringify(name==='package.json'?pkg:lock));
    if(name==='src/frontend/index.html')bytes=Buffer.from(bytes.toString().replaceAll('春游海报','未命名项目'));
    files.push([name,bytes.toString('base64')]);
  }
  const bytes=gzipSync(JSON.stringify(files));
  const bootstrap=signed(bytes,version,notes,key,channel,rollout);
  const config={bootstrap,key:publicKey(key),
    feed:feed||'https://raw.githubusercontent.com/'+repository+'/team-updates/stable.json',
    base:base||'https://github.com/'+repository+'/releases/download/'};
  manifest(bootstrap,config.key);
  const label='Snapin-Canvas-Team-'+version;
  const bundle=join(out,label),plugin=join(bundle,'plugins/project-canvas');
  await mkdir(out,{recursive:true});
  await mkdir(bundle);
  await mkdir(join(plugin,'assets'),{recursive:true});
  await copyFile(join(root,'assets/project-logo-still.svg'),join(plugin,'assets/project-logo-still.svg'));
  for(const name of tracked(['scripts/team/plugin','scripts/team/.agents'])){
    const dest=join(bundle,name.slice('scripts/team/'.length).replace(/^plugin\//,'plugins/project-canvas/'));
    await mkdir(dirname(dest),{recursive:true});
    if(name.endsWith('/plugin.json'))await writeFile(dest,JSON.stringify({...await json(name),version},null,2));
    else await copyFile(join(root,name),dest);
  }
  await copyFile(join(root,'scripts/team/install.command'),join(bundle,'安装团队版.command'));
  await chmod(join(bundle,'安装团队版.command'),0o755);
  await chmod(join(plugin,'scripts/run-node.sh'),0o755);
  await writeFile(join(plugin,'config.json'),JSON.stringify(config));
  await writeFile(join(plugin,'canvas.gz'),bytes);
  await writeFile(join(out,'canvas.gz'),bytes);
  await writeFile(join(out,channel+'.json'),JSON.stringify(bootstrap));
  await writeFile(join(bundle,'使用说明.txt'),'保留解压后的文件夹，双击「安装团队版.command」。首次安装后请重启 ChatGPT，在 Codex 中发送「打开项目画布」。\n升级旧版时，先等任务结束并保存所有画板。若提示服务仍在运行，请重启 Mac 后再安装。\n以后点击左上角 Logo 查看更新。团队工程和素材仍在 ~/Library/Application Support/Project Canvas Team/。\n');
  execFileSync('zip',['-Xqr',label+'.zip',label],{cwd:out});
  return {bundle,plugin,bootstrap,bytes};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {TEAM_SIGNING_KEY,TEAM_VERSION:version,TEAM_NOTES,GITHUB_REPOSITORY,TEAM_CHANNEL:channel='stable',
    TEAM_ROLLOUT:percent='100',TEAM_OPERATION:operation='release'}=process.env;
  delete process.env.TEAM_SIGNING_KEY;
  const preview=process.argv[2]==='--preview';
  if(!['release','rollout'].includes(operation)||!/^(0|[1-9]\d?|100)$/.test(percent))throw Error('发布参数无效');
  const rollout=Number(percent);
  validateTarget(version,channel,rollout);
  if(!preview&&!TEAM_SIGNING_KEY)throw Error('未配置团队发布密钥');
  const key=preview?generateKeyPairSync('ed25519').privateKey:createPrivateKey(TEAM_SIGNING_KEY);
  const out=join(root,'dist/team');
  const options={key,version,channel,rollout};
  let previous;
  if(process.argv[2]==='--sign'){
    // Verify both existing channels with the same pinned signing identity.
    for(const name of ['stable','beta']){
      const stored=await readFile(join(out,'previous-'+name+'.json'),'utf8').catch(error=>{
        if(error.code!=='ENOENT')throw error;
      });
      if(stored===undefined)continue;
      const doc=JSON.parse(stored);
      manifest(doc,publicKey(key),name);
      if(name===channel)previous=doc;
    }
  }
  if(operation==='rollout'){
    if(!preview){
      if(!previous)throw Error('找不到此通道的当前发布版本');
      await writeFile(join(out,channel+'.json'),JSON.stringify(adjustRollout(previous,options)));
    }
  }else{
    if(!newer(version,previous?.release.version||'0.7.0'))throw Error('必须使用更高的团队版本号');
    await build({...options,notes:TEAM_NOTES?.split('\n').map(s=>s.trim()).filter(Boolean),
      repository:GITHUB_REPOSITORY,out});
  }
}
