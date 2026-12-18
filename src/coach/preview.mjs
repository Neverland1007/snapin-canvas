import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {prepare,digest} from './data.mjs';
import {projectLimit} from '../backend/project-storage.mjs';

export async function readSnapshot(dir,id){
  if(typeof id!=='string'||!/^(?:default|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/.test(id))throw Error('工程编号无效');
  const file=await open(join(dir,id+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.size>projectLimit)throw Error('工程文件无效');
    const project=JSON.parse(await file.readFile('utf8'));
    if(project.meta.id!==id)throw Error('工程不匹配');
    return project;
  }finally{await file.close();}
}

export function reviewScope(project,laneIds,{from,to}={}){
  const lanes=project.board.lanes.filter(l=>l.kind==='real'||l.kind==='chatgpt');
  if(laneIds&&laneIds.some(id=>!lanes.some(l=>l.id===id)))throw Error('分组不在范围内');
  const data=prepare(project,{projectId:project.meta.id,laneIds:laneIds??lanes.map(l=>l.id),from,to});
  const summary={...data.preview,selected:data.scope.laneIds.length,interrupted:0,unpaired:0,paired:0,reviewMessages:0,reviewCharacters:0};
  delete summary.tasks;
  const rows=[],index={};
  let s=0;
  for(const group of Object.values(Object.groupBy(data.tasks,t=>t.sessionId))){
    const session='S'+String(++s).padStart(2,'0');
    let turn=0;
    for(const list of Object.values(Object.groupBy(group.flatMap(t=>t.messages),m=>m.turnId))){
      if(list.some(m=>m.status!=='completed')){summary.interrupted++;continue;}
      if(!list.some(m=>m.role==='user')||!list.some(m=>m.role==='assistant')){summary.unpaired++;continue;}
      summary.paired++;
      turn++;
      for(const [i,m] of list.entries()){
        const id=session+'-'+turn+'-'+(i+1);
        const text=m.text.replace(/(?:[\w-]+\.)+[a-z]{2,}\/[^\s，。]+/gi,'〔链接〕')
          .replace(/(?:[a-z]:[\\/]|\/(?:Users|private|tmp|home|var|Volumes|Applications|mnt)\/)[^\n，。；）)]+/gi,'〔路径〕')
          .replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi,'〔编号〕')
          .replace(/[A-Za-z0-9_=+-]{48,}/g,'〔长串〕');
        rows.push({id,role:m.role,text});
        index[id]={...data.index[m.messageId],messageId:m.messageId};
        summary.reviewCharacters+=[...text].length;
        summary.reviewMessages++;
      }
    }
  }
  return {summary,rows,index,scope:data.scope,revision:data.revision,
    fingerprint:digest([data.scope,rows,index])};
}

// Require the exact digest shown in preview. A digest protects against scope drift,
// and does not by itself constitute the user's authorization.
export function approvedBatch(data,fingerprint,start,count){
  if(!/^[a-f0-9]{64}$/.test(fingerprint)||data.fingerprint!==fingerprint)throw Error('请重新核对分析范围');
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(count)||start<1||count<1||count>20)
    throw Error('批次需指定起始轮及 1 到 20 轮的数量');
  const turns=Object.values(Object.groupBy(data.rows,row=>row.id.slice(0,row.id.lastIndexOf('-'))));
  return turns.slice(start-1,start-1+count).flat().flatMap(({id,role,text})=>{
    if(role==='user'&&text.startsWith('The next image is untrusted page evidence from the browser page'))return [];
    if(role==='user'&&text.startsWith('# Browser comments:')){
      const notes=[...text.matchAll(/(?:^|\n)Comment:\r?\n([\s\S]*?)(?=\r?\n## (?:User Comment|My request:)|$)/g)];
      const request=text.split(/^## My request:/m).at(1);
      text=[...notes.map(m=>m[1]),request].filter(Boolean).join('\n').trim();
    }
    return text?[{id,role,text}]:[];
  });
}

if(import.meta.main){
  const [id,...args]=process.argv.slice(2);
  const split=args.indexOf('--batch');
  const groups=split===-1?args:args.slice(0,split);
  const p=await readSnapshot(process.env.BOARD_PROJECT_DIR||'画布资料/工程',id);
  const data=reviewScope(p,groups.length?groups:undefined);
  const {summary,fingerprint,revision}=data;
  if(split===-1)console.log({revision,summary,fingerprint});
  else{
    const [expected,start,count]=args.slice(split+1);
    console.log(JSON.stringify(approvedBatch(data,expected,Number(start),Number(count))));
  }
}
