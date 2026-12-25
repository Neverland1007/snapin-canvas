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
source scripts/team/publish.sh "$1"
`;
const step=name=>run('bash',['-c',simulate,'simulation',name]);
const read=name=>JSON.parse(git('show','team-updates:'+name+'.json'));
const uploads=()=>readFile(join(cwd,'uploads'),'utf8');
async function advance(channel,version,rollout,operation='release'){
  Object.assign(env,{TEAM_CHANNEL:channel,TEAM_VERSION:version,TEAM_ROLLOUT:String(rollout),TEAM_OPERATION:operation});
  await rm(join(cwd,'dist'),{recursive:true,force:true});
  step('snapshot');
  run(process.execPath,['scripts/team/package.mjs','--sign'],{
    TEAM_SIGNING_KEY:privateKey.export({format:'pem',type:'pkcs8'})
  });
  step('publish');
  const release=manifest(read(channel),pub,channel);
  assert.equal(release.version,version);
  assert.equal(release.rollout,rollout);
  return release;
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
  Object.assign(env,{TEAM_CHANNEL:'stable',TEAM_VERSION:'0.8.1',TEAM_OPERATION:'release',TEAM_PUBLISH:'false'});
  assert.throws(()=>step('snapshot'));
  env.TEAM_PUBLISH='true';
  env.GITHUB_REF='refs/heads/test';
  assert.throws(()=>step('snapshot'));
  env.GITHUB_REF='refs/heads/main';
  assert.throws(()=>step('unknown'));
  const stable=await advance('stable','0.8.1',10);
  const beta=await advance('beta','0.9.0-beta.1',100);
  assert.deepEqual(read('stable').release,stable);
  const created=await uploads();
  assert.match(created,/--prerelease=false/);
  assert.match(created,/--prerelease=true/);
  for(const rollout of [0,50,100]){
    const updated=await advance('stable','0.8.1',rollout,'rollout');
    assert.deepEqual(updated,{...stable,rollout});
    assert.deepEqual(read('beta').release,beta);
  }
  await advance('beta','0.9.0-beta.1',0,'rollout');
  assert.equal(read('stable').release.rollout,100);
  await assert.rejects(advance('stable','0.8.0',100,'rollout'),/只能调整/);
  await assert.rejects(advance('beta','0.9.0-beta.1',100),/更高/);
  await assert.rejects(advance('beta','0.9.0',10),/通道/);
  assert.equal(await uploads(),created);
  assert.equal(git('rev-parse','HEAD'),env.GITHUB_SHA);
  assert.equal(git('diff','--cached','--name-only'),'');
  console.log('PASS isolated release simulation, two channels, pause and expand, no new assets for rollout, invalid changes refused');
}finally{
  await rm(cwd,{recursive:true,force:true,maxRetries:3});
}
