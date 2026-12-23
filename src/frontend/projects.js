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
export {collectProjectAssets,projectAssetIndex} from '../components/project-assets.mjs';

export function collectPromptAssets(entries){
  return entries.map(({id,title,text,category,createdAt=0})=>({
    type:'prompt',name:text,promptId:id,title,category,createdAt,search:[title,text].filter(Boolean).join('\n').toLowerCase()
  }));
}
