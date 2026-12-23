import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {projectCover} from '../components/project-cover.mjs';
import {fileVersion} from './history-cache.mjs';
import {defaultPromptCategories,personalCategory,promptCategoryOf} from '../components/prompt-data.mjs';

export const projectLimit=64*1024*1024;
const projectId=/^(?:default|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/;
const checkId=id=>{
  if(typeof id!=='string'||!projectId.test(id))throw Error('工程编号无效');
  return id;
};
const projectName=name=>{
  if(typeof name!=='string'||!name.trim())throw Error('请输入项目名称');
  return name.trim().slice(0,80);
};
const checkBoard=board=>{
  if(!Array.isArray(board?.lanes)||board.lanes.some(l=>!Array.isArray(l?.nodes)))throw Error('工程内容格式无效');
  return board;
};
function recoveredId(source,id){
  return createHash('sha256').update(source+':'+id).digest('hex').slice(0,32)
    .replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
}
export function projectStorage(dir){
  let queue=Promise.resolve();
  const run=work=>{
    const next=queue.then(work);
    queue=next.catch(()=>{});
    return next;
  };
  const boardFile=id=>path.join(dir,checkId(id)+'.json');
  const activeFile=path.join(dir,'last-project.json');
  const promptFile=path.join(dir,'prompt-library.json');
  const trash=path.join(dir,'回收站');
  async function read(file){
    let raw;
    try{raw=await fs.readFile(file,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}
    return JSON.parse(raw);
  }
  async function commit(file,data){
    const body=JSON.stringify(data);
    if(Buffer.byteLength(body)>projectLimit)throw Error('工程超过 64 MB，请拆分为多个工程。');
    await fs.mkdir(dir,{recursive:true,mode:0o700});
    const temp=path.join(dir,randomUUID()+'.tmp');
    try{
      await fs.writeFile(temp,body,{mode:0o600,flush:true});
      await fs.rename(temp,file);
    }finally{await fs.unlink(temp).catch(()=>{});}
  }
  async function put(id,name,board,old,extra={}){
    const meta={id,name:projectName(name),revision:(old?.revision||0)+1,updated:Date.now(),groups:board.lanes.length,cover:projectCover(board),...extra};
    await commit(boardFile(id),{meta,board});
    return meta;
  }
  async function projects(){
    const files=await fs.readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const entries=await Promise.all(files.filter(f=>f.endsWith('.json')&&projectId.test(f.slice(0,-5))).map(f=>read(path.join(dir,f))));
    return entries.filter(Boolean).sort((a,b)=>b.meta.updated-a.meta.updated);
  }
  // The catalog is local to this storage scope. Never consult it for writes,
  // migration or recovery. External restores can reuse the same revision.
  const summaries=new Map();
  async function library(withVersions=false){
    const files=await fs.readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const ids=files.filter(f=>f.endsWith('.json')&&projectId.test(f.slice(0,-5))).map(f=>f.slice(0,-5));
    const live=new Set(ids);
    for(const id of summaries.keys())if(!live.has(id))summaries.delete(id);
    async function summary(id){
      const file=boardFile(id);
      const stat=await fs.stat(file,{bigint:true}).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
      if(!stat)return;
      const version=fileVersion(stat);
      let entry=summaries.get(id);
      if(entry?.version!==version){
        const project=await read(file);
        if(!project)return;
        const meta={...project.meta,cover:projectCover(project.board)};
        entry={meta,version,tag:createHash('sha256').update(version).digest('hex')};
        summaries.set(id,entry);
      }
      return withVersions?{...entry.meta,assetVersion:entry.tag}:{...entry.meta};
    }
    const entries=[];
    for(let i=0;i<ids.length;i+=12)entries.push(...await Promise.all(ids.slice(i,i+12).map(summary)));
    return entries.filter(Boolean).sort((a,b)=>b.updated-a.updated);
  }
  function importPrompts(target,{meta,board}){
    if(target.importedProjects.includes(meta.id)||!(board.savedPrompts?.length||board.promptCategories?.length||board.promptCategoryOrder))return false;
    target.importedProjects.push(meta.id);
    const categories=new Set(target.categories), ids=new Map(target.entries.map(entry=>[entry.id,entry]));
    for(const name of [...(board.promptCategoryOrder||[]),...(board.promptCategories||[])]){
      if(name&&name!=='全部'&&!defaultPromptCategories.includes(name))categories.add(name);
    }
    for(const entry of board.savedPrompts||[]){
      if(typeof entry?.text!=='string'||!entry.text.trim())continue;
      const category=promptCategoryOf(entry);
      const old=ids.get(entry.id);
      if(old&&!entry.nodeId&&!old.nodeId&&old.text===entry.text&&old.category===category&&old.title===entry.title)continue;
      const id=entry.id&&!old?entry.id:randomUUID();
      const imported={...entry,id,category};
      if(entry.nodeId)imported.projectId=meta.id;
      target.entries.push(imported);
      ids.set(id,imported);
      categories.add(category);
    }
    target.categories=[...categories];
    return true;
  }
  async function promptLibrary(preferred){
    const stored=await read(promptFile);
    if(stored)return stored;
    const boards=await projects();
    const active=preferred||(await read(activeFile))?.id;
    const order=boards.find(p=>p.meta.id===active&&p.board.promptCategoryOrder)?.board.promptCategoryOrder||
      boards.find(p=>p.board.promptCategoryOrder)?.board.promptCategoryOrder||defaultPromptCategories;
    const initial={revision:0,categories:[...new Set([...order,personalCategory])],entries:[],importedProjects:[]};
    for(const project of boards)importPrompts(initial,project);
    await commit(promptFile,initial);
    return initial;
  }
  async function updatePromptLibrary(action,b){
    const saved=await promptLibrary(b.projectId);
    if(action==='prompt-write'){
      if(saved.revision!==b.revision)throw Object.assign(Error('提示词库已在另一窗口更新，请重新打开提示词库后再试。'),{status:409});
      const {categories,entries}=b;
      if(!Array.isArray(categories)||!categories.includes(personalCategory)||new Set(categories).size!==categories.length||
        categories.some(name=>typeof name!=='string'||!name.trim()||name==='全部'))throw Error('提示词分类无效');
      const names=new Set(categories);
      if(!Array.isArray(entries)||entries.some(entry=>!entry||typeof entry.id!=='string'||!entry.id||
        typeof entry.text!=='string'||!entry.text.trim()||!names.has(promptCategoryOf(entry))||
        (entry.title!==undefined&&typeof entry.title!=='string'))||new Set(entries.map(entry=>entry.id)).size!==entries.length)throw Error('提示词内容无效');
      Object.assign(saved,{categories,entries,revision:saved.revision+1});
      await commit(promptFile,saved);
    }
    const {revision,categories,entries}=saved;
    return {revision,categories,entries};
  }
  async function projectAction(action,b){
    if(action==='list'){
      const entries=await library(b.assetVersions===true),active=(await read(activeFile))?.id;
      return {entries,active:entries.some(meta=>meta.id===active)?active:entries[0]?.id||'default'};
    }
    const id=checkId(b.id),file=boardFile(id),existing=await read(file);
    if(action==='read'){
      if(existing)existing.meta.cover=projectCover(existing.board);
      return {project:existing};
    }
    if(action==='activate'){
      if(!existing)throw Error('工程不存在');
      if((await read(activeFile))?.id!==id)await commit(activeFile,{id});
      return {};
    }
    if(action==='rename'){
      if(!existing)throw Error('工程不存在');
      existing.meta.name=projectName(b.name);
      delete existing.meta.starter;
      await commit(file,existing);
      return {meta:existing.meta};
    }
    if(action==='copy'){
      if(!existing)throw Error('工程不存在');
      const suffix=' · 副本';
      return {meta:await put(randomUUID(),existing.meta.name.slice(0,80-suffix.length)+suffix,existing.board,null)};
    }
    if(action==='delete'){
      if(!existing)throw Error('工程不存在');
      const entries=(await library()).filter(meta=>meta.id!==id);
      const last=(await read(activeFile))?.id;
      let active=entries.find(meta=>meta.id===last)?.id||entries[0]?.id;
      if(!active){
        active=randomUUID();
        await put(active,'未命名项目',{lanes:[],selected:[],positions:{},engine:'real',prompt:'',camera:{x:60,y:75,z:1}},null);
      }
      await fs.mkdir(trash,{recursive:true,mode:0o700});
      if(active!==last)await commit(activeFile,{id:active});
      await fs.rename(file,path.join(trash,id+'.json'));
      return {active};
    }
    if(action==='ensure'){
      const meta=existing?.meta||await put(id,b.name,checkBoard(b.board),null,{starter:true});
      return {meta};
    }
    if(action==='write'){
      const old=existing?.meta;
      if((old?.revision||0)!==b.revision)throw Object.assign(Error('另一窗口已保存新版。可刷新读取，或将此窗口另存为工程。'),{status:409});
      const meta=await put(id,old?.name??b.name,checkBoard(b.board),old,old?.legacySource?{legacySource:old.legacySource}:{});
      return {meta};
    }
    if(action==='migrate'){
      const source=checkId(b.source),board=checkBoard(b.board),name=projectName(b.name);
      const removed=existing?null:await read(path.join(trash,id+'.json'));
      if(removed&&(b.starter===true||removed.meta.legacySource===source||
        name===removed.meta.name&&JSON.stringify(board)===JSON.stringify(removed.board)))return {id:null};
      if(existing?.meta.legacySource===source)return {id};
      if(b.starter===true){
        if(!existing)await put(id,name,board,null,{starter:true,legacySource:source});
        return {id};
      }
      if((!existing&&!removed)||existing?.meta.starter){
        await put(id,name,board,existing?.meta,{legacySource:source});
        return {id};
      }
      if(name===existing?.meta.name&&JSON.stringify(board)===JSON.stringify(existing.board))return {id};
      const recovered=recoveredId(source,id);
      if(!await read(boardFile(recovered)))await put(recovered,name.slice(0,74)+' · 恢复副本',board,null,{legacySource:source});
      return {id:recovered};
    }
    throw Error('工程操作无效');
  }
  return (action,b)=>run(async()=>{
    if(action==='prompt-read'||action==='prompt-write')return updatePromptLibrary(action,b);
    const result=await projectAction(action,b);
    if(action==='migrate'&&result.id){
      const stored=await read(promptFile);
      const project=stored&&await read(boardFile(result.id));
      if(project&&importPrompts(stored,project)){
        stored.revision++;
        await commit(promptFile,stored);
      }
    }
    return result;
  });
}
