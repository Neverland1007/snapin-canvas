import path from 'node:path';

async function pages(read,visit){
  const seen=new Set();let cursor;
  do{
    const page=await read(cursor);
    for(const item of page.data)visit(item);
    cursor=page.nextCursor;
    if(cursor&&seen.has(cursor))throw Error('Codex 返回了重复的分页，请重新读取。');
    seen.add(cursor);
  }while(cursor);
}

// Keep membership metadata separate from thread visibility: only thread/list
// decides which conversations this account can actually import.
export async function codexProjects(call,desktop,home,title){
  const groups=new Map(),aliases=desktop['app-server-project-id-by-legacy-project-id-by-host']?.['local:'+home]||{};
  const roots=new Map(),projectless=new Set(desktop['projectless-thread-ids']||[]);
  function add(id,name,paths){
    if(!groups.has(id))groups.set(id,{id,name,threads:[]});
    for(const root of paths){
      if(typeof root!=='string'||!root)continue;
      const key=path.normalize(root);
      roots.set(key,roots.has(key)&&roots.get(key)!==id?null:id);
    }
  }
  try{
    await pages(cursor=>call('project/list',{limit:100,cursor}),p=>add(p.id,p.name,p.roots.map(r=>r.path)));
  }catch(error){
    if(!Object.keys(desktop['local-projects']||{}).length||!/unknown method|method not found|unsupported method/i.test(error.message))throw error;
  }
  const canonical=new Set(groups.keys());
  for(const p of Object.values(desktop['local-projects']||{})){
    const mapped=aliases[p.id];
    // Ignore stale legacy entries for projects deleted after migration.
    if(mapped&&canonical.size&&!canonical.has(mapped))continue;
    add(mapped||p.id,p.name,p.rootPaths||[]);
  }
  const seen=new Set();
  await pages(cursor=>call('thread/list',{limit:100,cursor,currentAccountOnly:true,archived:false,sortKey:'updated_at',sortDirection:'desc'}),t=>{
    if(seen.has(t.id))return;
    seen.add(t.id);
    const assignment=desktop['thread-project-assignments']?.[t.id];
    let id=t.projectId;
    if(!id){
      if(projectless.has(t.id))return;
      if(assignment)id=assignment.projectKind==='local'&&(aliases[assignment.projectId]||assignment.projectId);
      else if(t.cwd)id=roots.get(path.normalize(t.cwd));
    }
    groups.get(id)?.threads.push({id:t.id,name:title(t)||t.id});
  });
  return [...groups.values()];
}
