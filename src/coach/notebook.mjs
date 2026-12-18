import {practiceOf} from './personal.mjs';
import {methodKey,markFor} from './methods.mjs';
import {digest} from './data.mjs';
import {mode} from './semantic.mjs';

// Snapshot reports carry earlier cases forward. Identify an occurrence by its
// original turn, never by report number or by a model's wording of the case.
export function occurrence(report,event){
  const q=event.evidence.find(q=>q.id===event.focus)||
    event.evidence.find(q=>q.kind==='feedback'&&q.excerpt.trim().length>=8)||
    event.evidence.find(q=>q.kind==='request')||event.evidence[0];
  const c=report.citations[q.id];
  return {q,c,key:digest([c.projectId,c.laneId,c.turnId||c.nodeId])};
}
export function notebook(reports,marks,validate){
  const notes=new Map(),covered=new Set(),latest=new Set();
  for(const report of reports.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))){
    if(report.mode==='local-candidates')continue;
    const active=report.mode===mode;
    const namespace=active?'active':report.reportId;
    const invalid=new Set(validate(report).invalid);
    for(const item of [...report.issues,...report.bestPractices]){
      const {coaching,code}=item;
      if(active&&covered.has(code))continue;
      const mark=active?markFor(marks[namespace]?.[code],item):marks[namespace]?.[code]||{};
      if(!coaching||coaching.transfer?.scope==='single'||['ignore','wrong','explore','unhelpful'].includes(mark.verdict))continue;
      if(item.events.some(e=>!e.state&&e.evidence.some(q=>invalid.has(q.id))))continue;
      if(active)for(const key of item.mergedCodes||[])covered.add(key);
      const topic=namespace+'-'+code,method=methodKey(item);
      const id=topic+'-'+method;
      const earlier=latest.has(topic);
      latest.add(topic);
      for(const [index,event] of item.events.entries()){
        if(event.evidence.some(q=>invalid.has(q.id))||event.state&&event.method!==method)continue;
        const {key,q,c}=occurrence(report,event);
        if(!notes.has(id))notes.set(id,{id,code,active,earlier,trace:item.trace,reportId:report.reportId,coaching,progress:mark.progress,
          preferred:mark.verdict==='helpful',events:new Map()});
        const events=notes.get(id).events;
        if(events.has(key))continue;
        const task=digest([c.projectId,c.sourceTask||c.laneId]);
        const lineage=digest([c.laneId,c.turnId||c.nodeId,c.contentHash,c.createdAt]);
        events.set(key,{key,task,lineage,reportId:report.reportId,index,quoteIndex:event.evidence.indexOf(q),time:c.createdAt||Date.parse(report.createdAt),
          change:event.change,summary:event.summary,excerpt:q.excerpt,state:event.state||'source',
          confirmed:event.state==='applied'&&!!mark.confirmations?.[key]&&mark.confirmations[key]===c.contentHash});
      }
    }
  }
  return [...notes.values()].map(note=>({...note,events:[...note.events.values()].sort((a,b)=>a.time-b.time)}))
    .filter(n=>!n.earlier||n.progress||n.events.some(e=>e.state!=='source'))
    .map(n=>({...n,practice:practiceOf(n.coaching.practice),lesson:n.coaching.lesson}))
    .sort((a,b)=>b.events.at(-1).time-a.events.at(-1).time);
}
