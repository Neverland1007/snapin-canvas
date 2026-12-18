import {mkdtemp,readFile,writeFile,rename,rm,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {projectStorage} from '../backend/project-storage.mjs';
import {sample,selection} from './fixtures.mjs';
import {prepare,digest} from './data.mjs';
import {analyze,version} from './analyzer.mjs';
import {markdown,evaluate,reviewSheet} from './report.mjs';

const encode=o=>JSON.stringify(o,null,2)+'\n';

// Only the built-in synthetic project is accepted by this entry point.
export async function demo(root,{signal}={}){
  signal?.throwIfAborted();
  const work=await mkdtemp(join(tmpdir(),'snapin-fixture-'));
  try{
    const db=projectStorage(join(work,'projects'));
    const fixture=sample(),id=fixture.meta.id;
    await db('write',{id,revision:0,name:fixture.meta.name,board:fixture.board});
    const {project}=await db('read',{id});
    const data=prepare(project,selection(project));
    const reportId=digest([version,data.snapshot]);
    const folder=join(root,reportId);
    await mkdir(root,{recursive:true,mode:0o700});
    async function cached(){
      const report=JSON.parse(await readFile(join(folder,'report.json'),'utf8'));
      if(report.reportId!==reportId||report.snapshot!==data.snapshot||report.mode!=='synthetic-mock'||
        await readFile(join(folder,'sample.json'),'utf8')!==encode(data)||
        await readFile(join(folder,'review.md'),'utf8')!==reviewSheet(data)||
        await readFile(join(folder,'report.md'),'utf8')!==markdown(report))throw Error('缓存校验失败');
      return {folder,cached:true,quality:report.quality};
    }
    try{return await cached();}catch(e){if(e.code!=='ENOENT')throw e;}
    const report=await analyze(data,{signal});
    report.quality=evaluate(report,data);
    report.createdAt=new Date().toISOString();
    if(report.skipped.length)throw Error('合成样本未全部完成');
    const stage=await mkdtemp(join(root,'.pending-'));
    try{
      for(const [name,text] of [['report.json',encode(report)],['sample.json',encode(data)],
        ['review.md',reviewSheet(data)],['report.md',markdown(report)]]){
        signal?.throwIfAborted();
        await writeFile(join(stage,name),text,{mode:0o600,flush:true});
      }
      const last=(await db('read',{id})).project;
      if(last.meta.revision!==project.meta.revision||digest(last.board)!==digest(project.board))throw Error('快照已变化');
      signal?.throwIfAborted();
      try{await rename(stage,folder);}
      catch(e){if(['ENOTEMPTY','EEXIST'].includes(e.code))return cached();throw e;}
      return {folder,cached:false,quality:report.quality};
    }finally{await rm(stage,{recursive:true,force:true});}
  }finally{await rm(work,{recursive:true,force:true});}
}
if(import.meta.main){
  const root=process.env.BOARD_COACH_DIR?resolve(process.env.BOARD_COACH_DIR):await mkdtemp(join(tmpdir(),'snapin-reports-'));
  const controller=new AbortController();
  process.on('SIGINT',()=>controller.abort());
  console.log(await demo(root,{signal:controller.signal}));
}
