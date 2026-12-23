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

// Index newest first. A duplicate keeps the newest resource and label, but
// needs the search terms, newest timestamp and output flag of every use.
function indexLane(lane,fileTimes){
  const items=new Map();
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
  return items;
}

function combine(lanes){
  const items=new Map();
  for(let i=lanes.length-1;i>=0;i--){
    for(const [key,item] of lanes[i]){
      const existing=items.get(key);
      if(!existing)items.set(key,{...item,terms:new Set(item.terms)});
      else{
        existing.createdAt=Math.max(existing.createdAt,item.createdAt);
        if(item.output)existing.output=true;
        for(const term of item.terms)existing.terms.add(term);
      }
    }
  }
  return Array.from(items.values(),({terms,...item})=>({...item,search:[...terms].join('\n').toLowerCase()}));
}

export function collectProjectAssets(board,fileTimes={}){
  return combine(board.lanes.map(lane=>indexLane(lane,fileTimes)));
}

// Canvas nodes can change in place. Compare only fields used by indexLane,
// including message roles for attachments in old ChatGPT imports.
function assetSignature(lane){
  const parts=[lane.kind,lane.threadId,lane.title];
  for(const n of lane.nodes){
    if(n.assets?.length||n.file||n.pin||n.attachments?.length)
      parts.push([n.id,n.kind,n.title,n.turnId,n.createdAt,n.assets,n.file,n.pin,n.attachments]);
    else if(lane.kind==='chatgpt')parts.push([n.id,n.kind]);
  }
  return JSON.stringify(parts);
}

export function projectAssetIndex(fileTimes={}){
  const cache=new WeakMap();
  let previous=[],items=[];
  return board=>{
    const lanes=board.lanes.map(lane=>{
      const signature=assetSignature(lane);
      const hit=cache.get(lane);
      if(hit?.signature===signature)return hit.items;
      const items=indexLane(lane,fileTimes);
      cache.set(lane,{signature,items});
      return items;
    });
    if(lanes.length!==previous.length||lanes.some((entry,i)=>entry!==previous[i])){
      previous=lanes;
      items=combine(lanes);
    }
    return items;
  };
}
