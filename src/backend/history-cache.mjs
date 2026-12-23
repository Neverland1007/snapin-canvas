import fs from 'node:fs/promises';

// Only the local process owns these entries. No cache fields are written to
// projects, generation records or Codex histories.
export const fileVersion=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':');

export function referenceCache(storeImage,uploadPath){
  const files=new Map(),pending=new Map();
  async function load(file,version,gifOnly){
    const hit=files.get(file);
    if(hit?.version===version){
      const dest=await fs.stat(hit.dest,{bigint:true}).catch(()=>null);
      if(dest&&fileVersion(dest)===hit.copyVersion)return hit.asset;
    }
    const bytes=await fs.readFile(file);
    if(gifOnly&&!['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6)))throw Error('文件并非 GIF 动图');
    const source=await fs.stat(file,{bigint:true});
    if(version!==fileVersion(source))throw Error('参考图已变化，请重新同步');
    const asset=await storeImage(bytes);
    const dest=uploadPath(asset.key.slice(7));
    const copyVersion=fileVersion(await fs.stat(dest,{bigint:true}));
    files.delete(file);
    files.set(file,{version,asset,dest,copyVersion});
    if(files.size>2048)files.delete(files.keys().next().value);
    return asset;
  }
  return async (file,gifOnly=false)=>{
    const stat=await fs.stat(file,{bigint:true});
    if(!stat.isFile()||stat.size>40*1024*1024)throw Error('原图无法读取');
    const version=fileVersion(stat),key=JSON.stringify([file,version,gifOnly]);
    if(!pending.has(key))pending.set(key,load(file,version,gifOnly).finally(()=>pending.delete(key)));
    const asset=await pending.get(key);
    if(gifOnly&&!asset.key.endsWith('.gif'))throw Error('文件并非 GIF 动图');
    return asset;
  };
}

// Retain just the items the board can display. The last turn is always read
// live (activity, predictions, late tool results). Never retain image payloads,
// private reasoning, tool output or command logs in the prefix.
function compact(turn){
  const items=[];
  for(const [index,item] of turn.items.entries()){
    const id=item.id||String(index);
    switch(item.type){
      case 'userMessage':{
        if(item.content.some(c=>c.type==='image'&&c.url))return null;
        items.push({id,type:item.type,content:item.content});break;
      }
      case 'agentMessage':
        items.push({id,type:item.type,phase:item.phase,text:item.text,questions:item.questions});break;
      case 'imageGeneration':
        if(item.result&&!item.savedPath)return null;
        items.push({id,type:item.type,status:item.status,failure:Boolean(item.failure),savedPath:item.savedPath});break;
      case 'plan':items.push({id,type:item.type,text:item.text});break;
      case 'mcpToolCall':items.push({id,type:item.type,server:item.server,tool:item.tool});break;
    }
  }
  return {id:turn.id,status:turn.status,startedAt:turn.startedAt,completedAt:turn.completedAt,
    error:turn.error?.message?{message:turn.error.message}:null,items};
}
const same=(a,b)=>a&&b&&a.id===b.id&&a.status===b.status&&a.startedAt===b.startedAt&&a.completedAt===b.completedAt;
export function historyReader(rpc,{ttl=120000,capacity=24*1024*1024}={}){
  const entries=new Map();
  let used=0;
  function forget(id){
    const old=entries.get(id);
    if(old){used-=old.size;entries.delete(id);}
  }
  async function* pages(threadId,itemsView){
    const seen=new Set();
    let cursor;
    do{
      const page=await rpc('thread/turns/list',{threadId,itemsView,limit:itemsView==='full'?20:100,sortDirection:'asc',...(cursor?{cursor}:{})});
      cursor=page.nextCursor;
      if(cursor&&(!page.data.length||seen.has(cursor)))throw Error('对话分页异常');
      seen.add(cursor);
      yield page.data;
    }while(cursor);
  }
  async function tail(id,old){
    const headers=[];
    for await(const batch of pages(id,'notLoaded'))headers.push(...batch);
    const count=headers.length-old.prefix.length;
    if(count<1||count>20||!old.prefix.every((t,i)=>same(t,headers[i])))return;
    const {data}=await rpc('thread/turns/list',{threadId:id,itemsView:'full',limit:count,sortDirection:'desc'});
    const recent=data.slice().reverse();
    if(recent.length!==count||!recent.every((t,i)=>same(t,headers[i+old.prefix.length])))return;
    return recent;
  }
  async function read(id,visit,{fresh=false,available=()=>true}={}){
    const old=entries.get(id);
    let recent;
    if(!fresh&&old&&Date.now()-old.at<ttl&&old.files.every(available)){
      // Older CLI versions may not support metadata-only pagination. Never
      // combine a partial/mismatched suffix with a previously saved history.
      try{recent=await tail(id,old);}catch{}
    }
    const prefix=recent?old.prefix.slice():[];
    const files=new Set(recent?old.files:[]);
    const ids=new Set();
    let size=recent?old.size:0,cacheable=true,previous;
    const accept=async turn=>{
      if(!turn.id||ids.has(turn.id)||!Array.isArray(turn.items))throw Error('对话轮次不完整，请重新同步');
      ids.add(turn.id);
      await visit(turn);
    };
    const append=async turn=>{
      if(previous&&cacheable){
        const record=previous.status==='completed'&&compact(previous);
        if(!record||(size+=Buffer.byteLength(JSON.stringify(record)))>capacity/4)cacheable=false;
        else{
          prefix.push(record);
          for(const item of record.items)if(item.type==='imageGeneration'&&item.savedPath){
            if(!available(item.savedPath))cacheable=false;
            files.add(item.savedPath);
          }
        }
      }
      await accept(turn);
      previous=turn;
    };
    if(recent){
      for(const t of prefix)await accept(t);
      for(const t of recent)await append(t);
    }else{
      for await(const batch of pages(id,'full'))for(const t of batch)await append(t);
    }
    // A concurrent full refresh or revert wins over an older reader.
    if(entries.get(id)!==old)return;
    forget(id);
    if(!cacheable||!prefix.length)return;
    while(entries.size>=128||used+size>capacity)forget(entries.keys().next().value);
    entries.set(id,{at:recent?old.at:Date.now(),prefix,files:[...files],size});
    used+=size;
  }
  return {read,forget};
}
