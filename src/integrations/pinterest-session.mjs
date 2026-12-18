// Sidebar tabs share a profile used only by Snapin Canvas. During sign-in the
// ordinary Chrome process owns it exclusively. Chrome handles its own session.
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,mkdtemp,copyFile,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const profile=process.env.BOARD_PINTEREST_PROFILE||join(homedir(),'Library','Application Support','Snapin Canvas','Pinterest-'+(process.env.BOARD_PORT||46287));
const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const script=fileURLToPath(new URL('./pinterest-extract.js',import.meta.url));
const runFile=promisify(execFile);
export const surfaceScale=2;
let context,desktop,queue=Promise.resolve();
export const loginOpen=()=>Boolean(desktop);
export function profileChange(work){
  const next=queue.then(work);
  queue=next.catch(()=>{});
  return next;
}
export async function sidebarContext(){
  if(context)return context;
  const {chromium}=await import('playwright-core');
  await mkdir(profile,{recursive:true,mode:0o700});
  const ctx=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,chromiumSandbox:true,
    ignoreDefaultArgs:['--password-store=basic','--use-mock-keychain'],
    viewport:null,handleSIGTERM:false,timeout:15000,acceptDownloads:false,serviceWorkers:'block',
    args:['--force-device-scale-factor='+surfaceScale,'--disable-sync','--disk-cache-size=1048576','--media-cache-size=1048576']})
    .catch(()=>{throw Error('无法启动 Pinterest 浏览器，请关闭之前的登录窗口后重试。');});
  try{
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      const allowed=url.protocol==='https:'&&!url.port&&/(^|\.)(pinterest\.com|pinimg\.com)$/.test(url.hostname);
      return allowed?route.continue():route.abort();
    });
    await ctx.addInitScript({path:script});
    // Discard any tab Chrome restored before attaching the sidebar.
    const blank=ctx.pages().find(page=>page.url()==='about:blank')||await ctx.newPage();
    await Promise.all(ctx.pages().filter(p=>p!==blank).map(p=>p.close()));
    context=ctx;
    ctx.on('close',()=>{if(context===ctx)context=null;});
    return ctx;
  }catch(error){await ctx.close();throw error;}
}
export async function releaseContext(){
  const old=context;context=null;
  if(old)await old.close();
}
export async function startLogin(){
  if(desktop)return;
  await releaseContext();
  await mkdir(profile,{recursive:true,mode:0o700});
  // Pinterest owns the sign-in and its same-site return navigation. Observe
  // only this one destination in the dedicated profile, including when the
  // canvas tab is in the background. No access to the authorization page.
  const destination=new URL('https://www.pinterest.com/ideas/');
  destination.searchParams.set('snapin_return',randomUUID());
  const signin=new URL('/login/',destination);
  signin.searchParams.set('next',destination.pathname+destination.search);
  const child=spawn(chrome,['--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',
    '--disable-background-mode','--disable-sync','--new-window',signin.href],{stdio:'ignore'});
  const exited=new Promise(resolve=>child.once('exit',resolve));
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  const session={child,exited};
  desktop=session;
  const history=join(profile,'Default','History');
  let timer,lastChecked;
  async function checkReturn(){
    if(desktop!==session)return;
    let dir;
    try{
      const {mtimeMs}=await stat(history);
      if(lastChecked!==mtimeMs){
        // Chrome holds an exclusive SQLite lock even between transactions.
        // Query a private APFS clone of its committed history, then discard it.
        const journal=await stat(history+'-journal').catch(()=>null);
        if(!journal?.size){
          dir=await mkdtemp(join(tmpdir(),'snapin-return-'));
          const snapshot=join(dir,'History');
          await copyFile(history,snapshot,constants.COPYFILE_FICLONE);
          const {stdout}=await runFile('/usr/bin/sqlite3',['-readonly',snapshot,
            "SELECT EXISTS(SELECT 1 FROM urls WHERE url='"+destination.href+"' AND visit_count>0)"],{timeout:1500});
          if(stdout.trim()==='1'){
            await profileChange(async()=>{if(desktop===session)await finishLogin();});
            return;
          }
          lastChecked=mtimeMs;
        }
      }
    }catch{/* Chrome may still be creating or flushing the history database. */}
    finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});}
    if(desktop===session)timer=setTimeout(checkReturn,1200);
  }
  timer=setTimeout(checkReturn,1200);
  void exited.then(()=>{clearTimeout(timer);if(desktop===session)desktop=null;});
}
export async function finishLogin(){
  if(!desktop)return;
  const {child,exited}=desktop;
  child.kill('SIGTERM'); // A normal Chrome shutdown flushes the dedicated profile.
  let timer;
  try{
    await Promise.race([exited,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('请关闭 Pinterest 专用登录窗口，再返回画布。')),7000);})]);
  }finally{clearTimeout(timer);}
}
process.once('exit',()=>desktop?.child.kill('SIGTERM'));
