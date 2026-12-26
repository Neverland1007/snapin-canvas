// Exercise the workflow's shell commands with a disposable signing key and
// repository. No remotes, tokens or network. Replace both upload operations.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {cp,mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {manifest} from '../scripts/team/plugin/scripts/distribution.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const cwd=await mkdtemp(join(tmpdir(),'canvas-local-release-'));
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const pub=publicKey.export({format:'pem',type:'spki'});
const env={HOME:cwd,PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'file',
  GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',
  TEAM_PUBLISH:'true',TEAM_NOTES:'本机测试'};
const run=(cmd,args,extra)=>execFileSync(cmd,args,{cwd,env:{...env,...extra},encoding:'utf8',stdio:'pipe'});
const git=(...args)=>run('git',args).trim();
const simulate=`
git(){
  case "$1" in
    ls-remote) command git ls-remote . "$3" ;;
    fetch) command git rev-parse refs/heads/team-updates > .git/FETCH_HEAD ;;
    push) command git update-ref refs/heads/team-updates "\${3%%:*}" ;;
    *) command git "$@" ;;
  esac
}
gh(){ printf '%s\\n' "$@" >> uploads; }
source scripts/team/publish.sh
`;
const publish=()=>run('bash',['-c',simulate]);
const uploads=()=>readFile(join(cwd,'uploads'),'utf8');
async function prepare(version){
  env.TEAM_VERSION=version;
  await rm(join(cwd,'dist'),{recursive:true,force:true});
  run(process.execPath,['scripts/team/package.mjs'],{
    TEAM_SIGNING_KEY:privateKey.export({format:'pem',type:'pkcs8'})
  });
}
function verifyStable(version){
  assert.equal(git('ls-tree','--name-only','team-updates'),'stable.json');
  const doc=JSON.parse(git('show','team-updates:stable.json'));
  const release=manifest(doc,pub);
  assert.equal(release.version,version);
  assert.deepEqual(Object.keys(release).sort(),['channel','notes','schema','sha256','size','version']);
}
try{
  for(const name of ['scripts/team','assets','src','server.mjs','package.json','package-lock.json',
    'LICENSE','SECURITY.md','THIRD_PARTY_NOTICES.md','node_modules/playwright-core']){
    await cp(join(root,name),join(cwd,name),{recursive:true});
  }
  git('init','-q','-b','main');
  git('config','gc.auto','0');
  git('add','--','scripts','assets','src','server.mjs','package.json','package-lock.json','LICENSE','SECURITY.md','THIRD_PARTY_NOTICES.md');
  git('-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','test');
  env.GITHUB_SHA=git('rev-parse','HEAD');
  await prepare('0.8.1');
  env.TEAM_PUBLISH='false';
  assert.throws(publish);
  env.TEAM_PUBLISH='true';
  env.GITHUB_REF='refs/heads/test';
  assert.throws(publish);
  env.GITHUB_REF='refs/heads/main';
  await assert.rejects(uploads(),{code:'ENOENT'});
  publish();
  verifyStable('0.8.1');
  assert.throws(publish,/版本、密钥或更新包不匹配/);
  await prepare('0.8.2');
  publish();
  verifyStable('0.8.2');
  const created=await uploads();
  assert.match(created,/Snapin-Canvas-Update-Fix-0\.8\.2\.zip/);
  assert.deepEqual(created.match(/^team-v.*$/gm),['team-v0.8.1','team-v0.8.2']);
  await assert.rejects(prepare('0.9.0-beta.1'),/请提供团队版版本/);
  verifyStable('0.8.2');
  assert.equal(await uploads(),created);
  assert.equal(git('rev-parse','HEAD'),env.GITHUB_SHA);
  assert.equal(git('diff','--cached','--name-only'),'');
  console.log('PASS stable releases only, explicit confirmation on main, duplicate versions and prereleases refused');
}finally{
  await rm(cwd,{recursive:true,force:true,maxRetries:3});
}
