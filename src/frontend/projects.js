function openLegacyDatabase(name,upgrade){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(name,1);
    request.onupgradeneeded=()=>upgrade(request.result);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
export async function legacyProjects(){
  const db=await openLegacyDatabase('codex-canvas-projects',db=>{
    db.createObjectStore('projects',{keyPath:'id'});
    db.createObjectStore('boards');
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['projects','boards']);
      const records=tx.objectStore('projects').getAll(),projects=[];
      records.onsuccess=()=>{
        for(const meta of records.result){
          const request=tx.objectStore('boards').get(meta.id);
          request.onsuccess=()=>{if(request.result)projects.push({meta,board:request.result});};
        }
      };
      tx.oncomplete=()=>resolve(projects);
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close();}
}
export async function legacyGPTRecord(id){
  const db=await openLegacyDatabase('project-canvas-chatgpt',db=>db.createObjectStore('snapshots'));
  try{
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('snapshots').objectStore('snapshots').get(id);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }finally{db.close();}
}
function isModelOutput(lane,node,messageRoles){
  if(lane.kind==='upload')return false;
  if(node.kind==='generatedImage'||node.kind==='assistantText')return true;
  if(node.kind==='artifact'){
    if(node.file?.role)return node.file.role==='assistant';
    if(lane.kind==='real')return true;
    return messageRoles.get(node.id?.replace(/-file-\d+$/,''))==='assistant';
  }
  if(node.kind)return false;
  return node.title?.startsWith('Codex · 生成图')||node.title?.startsWith('ChatGPT 生成图');
}

export function collectPromptAssets(entries){
  return entries.map(({id,title,text,category,createdAt=0})=>({
    type:'prompt',name:text,promptId:id,title,category,createdAt,search:[title,text].filter(Boolean).join('\n').toLowerCase()
  }));
}

export function collectProjectAssets(board,fileTimes={}){
  const items=new Map();
  for(const lane of [...board.lanes].reverse()){
    // Older share imports identify each message and its attachments by the same prefix.
    const messageRoles=new Map();
    if(lane.kind==='chatgpt'){
      for(const n of lane.nodes){
        if(['inputText','inputImage','assistantText','generatedImage'].includes(n.kind)){
          messageRoles.set(n.id.replace(/-image-\d+$/,''),n.kind.startsWith('input')?'user':'assistant');
        }
      }
    }
    for(const node of [...lane.nodes].reverse()){
      const output=isModelOutput(lane,node,messageRoles);
      // Older Codex boards kept the UUIDv7 turn ID but no event time.
      const turnTime=lane.threadId&&/^[a-f\d]{8}-[a-f\d]{4}-7[\da-f]{3}-/i.test(node.turnId)
        ?parseInt(node.turnId.slice(0,13).replace('-',''),16):0;
      function add(type,name,url='',asset={},isOutput=output){
        if(!name)return;
        const key=type+'\n'+(url||name);
        const terms=[lane.title,node.title,name,asset.key].filter(Boolean);
        const createdAt=node.createdAt||asset.createdAt||turnTime||fileTimes[url]||0;
        const existing=items.get(key);
        if(existing){
          existing.createdAt=Math.max(existing.createdAt,createdAt);
          if(isOutput)existing.output=true;
          for(const term of terms)existing.terms.add(term);
        }else{
          items.set(key,{type,name,url,createdAt,resource:asset,output:isOutput,ext:asset.ext,size:asset.size,terms:new Set(terms)});
        }
      }
      if(node.pin?.source)add(node.pin.type==='video'?'file':'image',node.title,node.pin.url||node.pin.source,node.pin,false);
      for(const asset of node.assets||[]){
        if(!asset?.url)continue;
        const legacyGeneration=!node.kind&&lane.kind==='real'&&asset.url.startsWith('/media/');
        add('image',asset.name||node.title||'图片',asset.url,asset,output||legacyGeneration);
      }
      if(node.file?.url)add('file',node.file.name||node.title||'文件',node.file.url,node.file);
      for(const {asset,ref} of node.attachments||[]){
        if(!asset?.url)continue;
        const name=asset.name||ref?.split('/').pop()||node.title||'附件';
        add(asset.ext||asset.url.startsWith('/artifacts/')?'file':'image',name,asset.url,asset);
      }
    }
  }
  return Array.from(items.values(),({terms,...item})=>({...item,search:[...terms].join('\n').toLowerCase()}));
}
