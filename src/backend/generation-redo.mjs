import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {artifactFilename,fileExtension} from '../components/file-types.mjs';

export function legacyGeneration(inputs){
  const refs=[],parts=[];
  const add=entry=>refs.push({id:randomUUID(),index:0,...entry});
  for(const node of inputs){
    if(node.kind==='inputImage'){
      add({title:node.title,asset:node.assets[0],missing:!node.assets[0]});continue;
    }
    let text=node.prompt||'';
    text=text.replace(/^画布参考(?:文件|文本)：[^\n]*\n((?:参考(?:文件|文本) \d+：[^\n]+(?:\n|$))+)/gm,(_,lines)=>{
      for(const line of lines.trim().split('\n')){
        try{
          const value=JSON.parse(line.slice(line.indexOf('：')+1));
          if(typeof value.text==='string')add({title:value.title||'参考文本',text:value.text});
          else{
            const url='/artifacts/'+path.basename(value.path);
            add(artifactFilename(url)?{title:value.name,file:{url,name:value.name,ext:fileExtension(value.name)}}:{title:value.name||'参考文件',missing:true});
          }
        }catch{add({title:'旧版引用',missing:true});}
      }
      return '';
    }).trim().replace(/^请(?:直接使用内置图像生成工具，按以下要求处理所附原图并返回成图。创作要求：|使用内置图像生成工具生成一张图片。创作要求：)/,'');
    if(text)parts.push(text);
  }
  return {prompt:parts.join('\n\n'),refs};
}

export function generationRecords(dir){
  const file=(key)=>path.join(dir,createHash('sha256').update(JSON.stringify(key)).digest('hex')+'.json');
  return {
    async read(...key){
      try{return JSON.parse(await fs.readFile(file(key),'utf8'));}
      catch(e){if(e.code!=='ENOENT')throw e;return null;}
    },
    async write(value,...key){
      await fs.mkdir(dir,{recursive:true,mode:0o700});
      const target=file(key),temp=target+'.'+randomUUID();
      await fs.writeFile(temp,JSON.stringify(value),{mode:0o600,flush:true});
      await fs.rename(temp,target);
    }
  };
}

async function listTurns(call,threadId){
  const rows=[];let cursor;
  do{
    const page=await call('thread/turns/list',{threadId,limit:100,sortDirection:'asc',itemsView:'notLoaded',cursor});
    rows.push(...page.data);cursor=page.nextCursor;
  }while(cursor);
  return rows;
}

export async function redoRange(call,threadId,turnId){
  const rows=await listTurns(call,threadId),ids=rows.map(t=>t.id);
  const index=ids.indexOf(turnId);
  if(index<0)throw Error('原轮次已不在会话中，请重新同步画布。');
  return {ids,index};
}

const locks=new Set();
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const requestDigest=body=>createHash('sha256').update(JSON.stringify(body)).digest('hex');

async function submittedTurn(call,id,current,prefix,requestId){
  if(current.length<=prefix.length||!same(current.slice(0,prefix.length),prefix))return null;
  const turnId=current[prefix.length];
  let cursor;
  do{
    const page=await call('thread/items/list',{threadId:id,turnId,limit:32,cursor});
    if(page.data.some(({item})=>item.type==='userMessage'&&item.clientId===requestId))return turnId;
    cursor=page.nextCursor;
  }while(cursor);
  throw Error('会话已有新轮次，无法确认是本次提交。请先同步核对。');
}

// A lost HTTP response can be recovered even while the newly submitted turn owns the writer.
export async function recoverRedo(body,records,call){
  const key=['operation',body.requestId],job=await records.read(...key);
  if(!job)return null;
  if(job.digest!==requestDigest(body))throw Error('重试请求内容不一致，请重新打开草稿。');
  if(job.result)return job.result;
  if(job.phase!=='sending')return null;
  const id=job.destination||body.redo.threadId;
  const current=(await listTurns(call,id)).map(t=>t.id);
  const prefix=job.ids.slice(0,job.ids.indexOf(body.redo.turnId));
  const turnId=await submittedTurn(call,id,current,prefix,body.requestId);
  if(!turnId)return null;
  const result={id,turnId};
  await records.write(job.draft,'input',id,turnId);
  await records.write({...job,result},...key);
  return result;
}

export async function redoGeneration({body,records,writer,input,saveInput,verifySource,hasQueuedInput}){
  const {threadId,turnId,ids,mode}=body.redo;
  const index=Array.isArray(ids)?ids.indexOf(turnId):-1;
  if(index<0||!['replace','branch'].includes(mode))throw Error('重做范围无效');
  if(locks.has(threadId))throw Error('这个会话正在处理另一项重做，请稍后重试。');
  locks.add(threadId);
  const call=writer.call.bind(writer),key=['operation',body.requestId];
  let job;
  const persist=()=>records.write(job,...key);
  try{
    const digest=requestDigest(body);
    job=await records.read(...key);
    if(job&&job.digest!==digest)throw Error('重试请求内容不一致，请重新打开草稿。');
    if(job?.result)return job.result;
    const {thread:parent}=await call('thread/read',{threadId,includeTurns:false});
    if(mode==='replace'&&parent.historyMode!=='paginated')throw Error('原会话不支持回退，可以选择「分支生成」。');
    const existing=await listTurns(call,threadId);
    if(!job&&JSON.stringify(existing.map(t=>t.id))!==JSON.stringify(ids))throw Error('会话历史已变化，请核对新的替换范围。');
    if(!job){
      if(existing[index]?.status!=='completed')throw Error('只能重做已完成轮次。');
      if(parent.status?.type==='active'||existing.some(t=>t.status==='inProgress')||await hasQueuedInput?.(threadId))
        throw Error('会话正在运行或有排队消息，请结束后重新核对范围。');
      const original=await verifySource();
      job={digest,original,draft:body.snapshot,ids,mode,phase:'prepared'};
      await persist();
    }
    let id=job.destination||(mode==='replace'?threadId:null);
    if(!id){
      if(JSON.stringify(existing.map(t=>t.id))!==JSON.stringify(ids))throw Error('会话历史已变化，请核对新的替换范围。');
      const fork=await call('thread/fork',{threadId,beforeTurnId:turnId,cwd:parent.cwd,excludeTurns:true});
      id=fork.thread.id;
      job.destination=id;await persist();
    }else{
      await call('thread/resume',{threadId:id,excludeTurns:true});
    }
    writer.track(id);
    await writer.checkImageTool?.();
    if(mode==='branch'){
      const {thread}=await call('thread/read',{threadId:id,includeTurns:false});
      if(parent.projectId&&thread.projectId!==parent.projectId)await call('thread/metadata/update',{threadId:id,projectId:parent.projectId});
      if(parent.section?.id&&thread.section?.id!==parent.section.id)await call('thread/section/move',{threadId:id,sectionId:parent.section.id});
    }
    const rows=await listTurns(call,id),current=rows.map(t=>t.id),prefix=ids.slice(0,index);
    const finish=async(newId)=>{
      const result={id,turnId:newId};
      await saveInput(result);
      job.result=result;await persist();return result;
    };
    if(job.phase==='sending'&&current.length>index&&same(current.slice(0,index),prefix)){
      return await finish(await submittedTurn(call,id,current,prefix,body.requestId));
    }
    const {thread}=await call('thread/read',{threadId:id,includeTurns:false});
    if(thread.status?.type==='active'||rows.some(t=>t.status==='inProgress')||
       (await call('thread/queue/list',{threadId:id,limit:1})).data.length||await hasQueuedInput?.(id))throw Error('会话正在运行或有排队消息，请结束后重新核对范围。');
    if(mode==='replace'&&same(current,ids)){
      job.reverting=true;await persist();
      await call('thread/revert',{threadId:id,beforeTurnId:turnId});
    }else if(!same(current,prefix)||mode==='replace'&&job.phase==='prepared'&&!job.reverting){
      throw Error('会话历史已变化，请核对新的替换范围。');
    }
    job.phase='sending';await persist();
    const retained=await listTurns(call,id);
    if(!same(retained.map(t=>t.id),prefix))throw Error('历史前缀与预期不一致，已停止发送。');
    const {turn}=await call('turn/start',{threadId:id,clientUserMessageId:body.requestId,input,...(body.model?{model:body.model}:{}),...(body.effort?{effort:body.effort}:{}),...(body.fast===true?{serviceTierForTurn:'priority'}:{})});
    writer.started(turn);
    const submitted=await listTurns(call,id);
    if(submitted[index]?.id!==turn.id||!same(submitted.slice(0,index).map(t=>t.id),prefix))throw Error('新轮次的持久历史尚未确认，请重试核对。');
    return await finish(turn.id);
  }catch(e){
    if(job?.phase==='prepared'&&job.reverting&&mode==='replace'){
      const rows=await listTurns(call,threadId).catch(()=>null);
      if(rows&&same(rows.map(t=>t.id),ids.slice(0,index))){
        job.phase='sending';await persist();
      }
    }
    if(job?.phase==='sending'&&mode==='replace')throw Error('已回退到第 '+index+' 轮，生成请求未确认。'+e.message);
    if(/active writer/i.test(e.message))throw Error('原会话正由另一连接持有写入权，请释放后重试，或选择「分支生成」。');
    throw e;
  }finally{locks.delete(threadId);}
}
