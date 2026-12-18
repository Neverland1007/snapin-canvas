// Local validation and publication for a user-authorized, manually reviewed snapshot.
// No inference. The plan contains only selected substrings, never full board data.
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {digest} from './data.mjs';
import {readSnapshot,reviewScope} from './preview.mjs';

const attribution=new Set(['agent','mixed','unknown','exploration','tool','model','user']);
const confidence=new Set(['high','medium','low']);
const parts=['issues','bestPractices','unresolved'];
const roles={request:'user',reply:'assistant',feedback:'user',followup:'assistant',qualification:'user'};
const unique=items=>[...new Set(items)];
function check(ok,reason){if(!ok)throw Error(reason);}
function prose(value,max=600){
  check(typeof value==='string'&&value.trim().length>0&&value.length<=max,'字段长度无效');
  return value;
}

export const suggestionTitleLimit=42;

// Only the review author supplies coaching copy. It cannot change the cited evidence.
function coachingCopy({audience,title,why,prompt}){
  check(audience==='me'||audience==='agent','建议对象无效');
  return {audience,title:prose(title,suggestionTitleLimit),why:prose(why,100),prompt:prose(prompt,160)};
}

// Enrich an existing review without changing its identity or detaching its feedback.
export function withCoaching(report,notes){
  check(report.mode==='authorized-current-chat-review','仅适用于已复核的报告');
  const result=structuredClone(report);
  const items=parts.flatMap(key=>result[key]);
  check(Object.keys(notes).length===items.length,'建议数量与复核结果不符');
  for(const item of items){
    check(Object.hasOwn(notes,item.code),'缺少建议');
    item.coaching=coachingCopy(notes[item.code]);
  }
  return result;
}

export function compileReview(data,plan){
  check(data.fingerprint===plan.fingerprint,'范围或内容已变化，需重新核对预览');
  const rows=new Map(data.rows.map(row=>[row.id,row]));
  const tasks=new Map(),owners=new Map(),citations={},groups={};
  const used=new Set();
  for(const [key,title,session,ranges] of plan.tasks){
    check(/^K\d+$/.test(key)&&!tasks.has(key),'任务重复或编号错误');
    const turnIds=[];
    for(const [from,to] of ranges){
      check(Number.isInteger(from)&&Number.isInteger(to)&&from>0&&to>=from&&to<=data.summary.paired,'轮次范围无效');
      for(let i=from;i<=to;i++){
        const turn=session+'-'+i;
        check(rows.has(turn+'-1')&&!owners.has(turn),'轮次重复或不存在 '+turn);
        owners.set(turn,key);
        turnIds.push(turn);
      }
    }
    tasks.set(key,{taskId:key,title:prose(title,80),turnIds});
  }
  check(owners.size===data.summary.paired,'未覆盖全部轮次');
  for(const section of parts){
    groups[section]=plan[section].map(item=>{
      const {code,title,category,observation,uncertainty,action,check:method}=item;
      check(/^[a-z_]+$/.test(code)&&!used.has(code),'类别编号无效');
      used.add(code);
      check(attribution.has(item.attribution)&&confidence.has(item.confidence)&&
        (section!=='issues'||!['exploration','unknown'].includes(item.attribution)&&item.confidence!=='low'),'归因或可信度无效');
      check(item.events.length>0,'缺少事件');
      const events=item.events.map(([taskId,summary,quotes])=>{
        check(tasks.has(taskId)&&quotes.length>=2,'事件无依据');
        const evidence=[];
        let prior=-1;
        for(const [kind,id,excerpt] of quotes){
          const row=rows.get(id),source=data.index[id];
          check(/^S\d+-\d+-\d+$/.test(id),'编号格式错误');
          check(row&&Object.hasOwn(roles,kind)&&roles[kind]===row.role&&source.projectId===data.scope.projectId&&
            data.scope.laneIds.includes(source.laneId)&&owners.get(id.slice(0,id.lastIndexOf('-')))===taskId,'证据归属错误 '+id);
          const pos=data.rows.indexOf(row);
          check(pos>=prior&&row.text.includes(prose(excerpt,180)),'引文或顺序不符 '+id);
          prior=pos;
          const {messageId,laneId,nodeId,turnId,contentHash,projectId,createdAt}=source;
          citations[id]={messageId,laneId,nodeId,turnId,contentHash,projectId,createdAt,role:row.role,taskId};
          evidence.push({kind,id,excerpt});
        }
        const kinds=evidence.map(e=>e.kind);
        check(kinds[0]==='request'&&kinds.includes('reply'),'缺少原始要求或回复');
        if(section!=='unresolved'){
          const response=kinds.indexOf('reply'),feedback=kinds.indexOf('feedback');
          check(feedback>response&&evidence[feedback].id.split('-')[1]!==evidence[response].id.split('-')[1],
            '缺少后续反馈');
        }
        return {taskId,summary:prose(summary),evidence};
      });
      check(unique(events.map(e=>e.taskId)).length===events.length,'同任务同类事件应先归并');
      const feedbackIds=unique(events.flatMap(e=>e.evidence.filter(x=>x.kind==='feedback').map(x=>x.id)));
      return {code,title:prose(title,90),category:prose(category,50),attribution:item.attribution,
        confidence:item.confidence,observation:prose(observation),uncertainty:prose(uncertainty),
        ...(item.coaching?{coaching:coachingCopy(item.coaching)}:{}),
        suggestion:{action:prose(action),check:prose(method)},tasks:events.length,feedbackCount:feedbackIds.length,events};
    });
  }
  check(groups.issues.length<=3,'仅展示前三项');
  const sessions=Object.entries(Object.groupBy([...owners.keys()],t=>t.split('-')[0]))
    .map(([id,turns])=>({id,turns:turns.length}));
  const report={schemaVersion:1,mode:'authorized-current-chat-review',createdAt:new Date().toISOString(),
    revision:data.revision,scope:data.scope,fingerprint:data.fingerprint,coverage:data.summary,sessions,
    tasks:[...tasks.values()],...groups,citations,preferenceCandidates:[],feedback:[],adopted:[]};
  report.reportId=digest([data.fingerprint,plan]);
  return report;
}

export function checkReview(data,report){
  check(report.scope.projectId===data.scope.projectId,'工程不匹配');
  const byId=new Map(data.rows.map(r=>[data.index[r.id].messageId,r]));
  const invalid=new Set();
  for(const section of parts)for(const item of report[section])for(const e of item.events)for(const q of e.evidence){
    const source=report.citations[q.id],row=byId.get(source.messageId),now=row&&data.index[row.id];
    if(!row||source.taskId!==e.taskId||row.role!==roles[q.kind]||!row.text.includes(q.excerpt)||
      // Earlier editorial quotes removed Markdown emphasis from the original.
      e.dialogue?.some(d=>d.id===q.id&&(!d.quote||!row.text.includes(d.quote)&&!row.text.replaceAll('**','').includes(d.quote)))||
      ['contentHash','projectId','nodeId','turnId','laneId'].some(k=>source[k]!==now[k]))invalid.add(q.id);
  }
  return {stale:data.fingerprint!==report.fingerprint,invalid:[...invalid],citedMessages:Object.keys(report.citations).length};
}

// Only report-author text gets styling. Never interpolate a historical URL, file path or HTML.
const span=s=>'` '+s.replace(/`/g,'ˋ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ')+' `';
const labels={request:'需求',reply:'回复',feedback:'反馈',followup:'后续回复',qualification:'补充'};
export function evidenceMarkdown(item){
  return item.events.map(e=>['**'+e.summary+'**',e.evidence.map(q=>'- '+labels[q.kind]+'　'+span(q.excerpt)+'　'+q.id).join('\n')].join('\n\n')).join('\n\n');
}

export async function publishReview(root,report,markdown,refresh){
  await mkdir(root,{recursive:true,mode:0o700});
  const stage=await mkdtemp(join(root,'.coach-'));
  const target=join(root,report.reportId.slice(0,16));
  try{
    await writeFile(join(stage,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600,flush:true});
    await writeFile(join(stage,'report.md'),markdown,{mode:0o600,flush:true});
    const status=checkReview(await refresh(),report);
    check(!status.stale&&!status.invalid.length,'证据已变化，停止发布');
    await rename(stage,target);
    return {target,...status};
  }finally{await rm(stage,{force:true,recursive:true});}
}
if(import.meta.main){
  const [id,file]=process.argv.slice(2);
  const report=JSON.parse(await readFile(file,'utf8'));
  check(id===report.scope.projectId,'工程不匹配');
  const project=await readSnapshot(process.env.BOARD_PROJECT_DIR||'画布资料/工程',id);
  const status=checkReview(reviewScope(project,report.scope.laneIds),report);
  console.log(status);
  if(status.stale||status.invalid.length)process.exitCode=1;
}
