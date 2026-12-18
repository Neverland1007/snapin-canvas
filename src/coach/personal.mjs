import {familyOf} from './guides.mjs';
// Derived views only. Reports, event keys, revisions and feedback belong to their source.
import {digest} from './data.mjs';
import {methodKey} from './methods.mjs';

export function practiceOf(value){
  if(!value||typeof value!=='object')return;
  const {method,criterion}=value;
  // A portable action and observable outcome, never a project, turn ID or full prompt.
  if(![method,criterion].every(s=>typeof s==='string'&&/^[\p{Script=Han}，、]{6,32}$/u.test(s)))return;
  if(method===criterion)return;
  return {method,criterion};
}
export const identity=n=>n.practice?
  digest([n.coaching.audience,n.practice.method,n.practice.criterion]):methodKey(n);

export function personalNotes(sources){
  const methods=new Map();
  for(const {id,name,notes} of sources){
    for(const n of notes){
      const key=n.earlier?digest([id,n.id]):identity(n);
      const sourceId=digest([id,n.id]);
      if(!methods.has(key))methods.set(key,[]);
      methods.get(key).push({...n,sourceId,projectId:id,projectName:name});
    }
  }
  const result=[];
  for(const [key,group] of methods){
    group.sort((a,b)=>Number(!!a.trace)-Number(!!b.trace)||b.events.at(-1).time-a.events.at(-1).time||a.sourceId.localeCompare(b.sourceId));
    const main=group[0],events=[],variants={},seen=new Set();
    for(const {events:items,...source} of group){
      variants[source.sourceId]=source;
      for(const e of items){
        const uid=e.lineage||source.projectId+':'+e.key;
        if(seen.has(uid))continue;
        seen.add(uid);
        events.push({...e,sourceId:source.sourceId,projectId:source.projectId,projectName:source.projectName});
      }
    }
    events.sort((a,b)=>a.time-b.time||a.key.localeCompare(b.key));
    const projects=new Set(events.map(e=>e.projectId)).size;
    const progress=group.some(n=>!n.trace)&&group.filter(n=>!n.trace).every(n=>n.progress==='mastered')?'mastered':
      group.some(n=>n.progress==='effective')?'effective':undefined;
    const coaching={...main.coaching};
    // Keep a family link when another project contributes only a follow-up.
    if(!coaching.transfer)coaching.transfer=group.find(n=>n.coaching.transfer)?.coaching.transfer;
    const gaps=group.filter(n=>['gap','agent'].includes(n.coaching.basis));
    const incidents=new Set(gaps.flatMap(n=>n.events.filter(e=>e.state!=='applied').map(e=>e.task)));
    if(projects>1&&new Set(gaps.map(n=>n.projectId)).size>1)coaching.incidents=incidents.size;
    result.push({...main,id:'personal-'+key,variants,projects,events,coaching,progress,
      preferred:group.some(n=>n.preferred),earlier:group.every(n=>n.earlier)});
  }
  return result.sort((a,b)=>b.events.at(-1).time-a.events.at(-1).time||a.id.localeCompare(b.id));
}

// Only abstract, portable actions are available for matching in the usual analysis.
// No historic conversation, project name, feedback text, evidence or source ID is sent.
export function practiceCatalog(notes){
  return notes.filter(n=>n.active!==false&&n.practice&&!n.trace&&!n.earlier&&n.progress!=='mastered')
    .sort((a,b)=>Number(b.events.some(e=>e.confirmed))-Number(a.events.some(e=>e.confirmed)))
    .slice(0,24).map((n,i)=>({key:'G'+i,family:familyOf(n),audience:n.coaching.audience,...n.practice,
      tasks:new Set(n.events.map(e=>e.task)),since:Math.max(...n.events.map(e=>e.time)),gap:['gap','agent'].includes(n.coaching.basis),
      effective:n.events.some(e=>e.confirmed)||n.progress==='effective'}));
}

// Never send this index to inference. A different criterion is a different outcome.
export function trackPractices(notes,prior){
  const quiet=new Set(),mastered=new Set(),local=new Set();
  for(const n of notes){
    if(n.active===false||!n.practice||n.earlier||n.coaching.retired)continue;
    const key=identity(n);
    if(n.progress==='mastered')mastered.add(key);
    if(n.progress==='effective'||n.events.some(e=>e.confirmed))quiet.add(key);
  }
  for(const {coaching} of prior){
    if(coaching.practice)local.add(identity({coaching,practice:coaching.practice}));
  }
  const practices=practiceCatalog(notes.filter(n=>!n.coaching.retired&&!local.has(identity(n))));
  return {quiet,mastered,practices};
}
