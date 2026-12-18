import {digest} from './data.mjs';

// A topic code survives rewriting. Only the same prescription can share results.
export function methodKey({coaching:t}){
  return digest([t.audience,t.action||'',t.prompt.trim().normalize('NFC'),t.verify||'']);
}
export function markFor(mark={},item){
  const {methods,progress,draft,confirmations,...topic}=mark;
  return {...topic,...methods?.[methodKey(item)]};
}
export function reportMarks(marks={},report){
  const result={...marks};
  for(const item of [...report.issues,...report.bestPractices])if(marks[item.code])result[item.code]=markFor(marks[item.code],item);
  return result;
}
export const observationKey=(item,event)=>digest([item.code,event.state,event.focus||event.evidence.map(q=>q.id)]);
// For older snapshots, bind each observation to the method it first accompanied.
// Preserve the files as written. A later revision cannot claim the same action.
export function legacyIndex(reports){
  const owners=new Map(),versions=new Map();
  for(const r of [...reports].sort((a,b)=>a.createdAt.localeCompare(b.createdAt))){
    for(const item of r.issues){
      const method=methodKey(item);
      if(!versions.has(item.code))versions.set(item.code,new Set());
      versions.get(item.code).add(method);
      for(const e of item.events)if(e.state&&!e.method){
        const key=observationKey(item,e);
        if(!owners.has(key))owners.set(key,method);
      }
    }
  }
  return {owners,versions};
}
export function bindLegacy(report,{owners}){
  for(const item of report.issues){
    const method=methodKey(item);
    item.events=item.events.filter(e=>!e.state||(e.method||owners.get(observationKey(item,e)))===method);
    for(const e of item.events)if(e.state&&!e.method)e.method=method;
  }
  report.issues=report.issues.filter(i=>i.events.length);
}
