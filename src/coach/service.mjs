import {guidance,reviewDue} from './prompt-guidance.mjs';
import {personalNotes,trackPractices} from './personal.mjs';
import {mkdir,readFile,writeFile,rename,rm,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {digest} from './data.mjs';
import {readSnapshot,reviewScope} from './preview.mjs';
import {runCoach} from './inference.mjs';
import {semanticData,batchFor,needsAnalysis,mode,schema,requestText,compileActive,screenOutput} from './semantic.mjs';
import {checkReview} from './review.mjs';
import {bindLegacy,legacyIndex,methodKey,reportMarks,markFor} from './methods.mjs';
import {notebook,occurrence} from './notebook.mjs';

const hex=/^[a-f0-9]{64}$/;
const sections=['issues','bestPractices','unresolved'];
const conflict=()=>Object.assign(Error('内容已变化，请刷新后重试。'),{status:409});
const validId=id=>typeof id==='string'&&hex.test(id);
function verifyReport(report,id){
  if(!validId(report?.reportId)||report.scope?.projectId!==id||report.schemaVersion!==1||
    !['authorized-current-chat-review','local-candidates',mode].includes(report.mode)||
    !Array.isArray(report.scope.laneIds)||!report.scope.laneIds.length)throw Error('报告与工程不匹配');
  for(const item of sections.flatMap(k=>report[k])){
    if(!/^[a-z_][a-z_0-9]*$/.test(item.code)||!item.events?.length)throw Error('报告内容无效');
    for(const event of item.events)for(const q of event.evidence){
      const c=report.citations[q.id];
      if(!c||c.projectId!==id||!report.scope.laneIds.includes(c.laneId)||c.taskId!==event.taskId||
        !validId(c.contentHash)||!q.excerpt)throw Error('报告证据无效');
    }
  }
}
async function commit(dir,file,data){
  await mkdir(dir,{recursive:true,mode:0o700});
  const tmp=join(dir,randomUUID()+'.tmp');
  try{
    await writeFile(tmp,JSON.stringify(data),{mode:0o600,flush:true});
    await rename(tmp,join(dir,file));
  }finally{await rm(tmp,{force:true});}
}
function statusFor(project,report){
  if(report.mode===mode)return checkReview(semanticData(project,report.scope.from??undefined)||{rows:[],index:{},scope:{projectId:project.meta.id}},report);
  const {laneIds,from,to}=report.scope;
  const included=laneIds.filter(id=>project.board.lanes.some(l=>l.id===id&&['real','chatgpt'].includes(l.kind)));
  if(!included.length)return {stale:true,invalid:Object.keys(report.citations)};
  return checkReview(reviewScope(project,included,{from:from??undefined,to:to??undefined}),report);
}

// These cues recall nearby turns for manual review. No inferred blame or task frequency.
const patterns=[
  ['correction','可能需要复查的修改',/还是.{0,10}(不对|没|有问题)|没有按照|没有遵循|说过|弄反了|误改|改错|为什么.{0,20}(改了|跑到|没)|并不能|仍然.{0,15}没有/,
    '先列出原要求和必须保留的部分，再对照实际结果。','核对反馈所指的版本和原始要求，确认确有偏差后再修复。'],
  ['clarity','需要进一步解释的地方',/说人话|没听懂|讲清楚|没看懂|结论是什么/,
    '先说当前能否做到，再说代价和下一步操作。','检查前三句能否直接回答用户的问题。'],
  ['adoption','可能已选定的方向',/按这个来|采用这|好，开动吧|好，加进去|就用这个/,
    '记录用户明确选中的部分，同时保留例外要求。','区分方向确认与最终验收，未确认的部分单列。']
];
async function candidates(data,days,signal){
  const citations={},groups=new Map();
  const turns=Object.values(Object.groupBy(data.rows,r=>r.id.slice(0,r.id.lastIndexOf('-'))));
  let selected=0;
  for(let i=1;i<turns.length;i++){
    if(i%25===0)await yieldTurn();
    signal?.throwIfAborted();
    const prev=turns[i-1],cur=turns[i];
    const plain=r=>r.role==='user'&&!/^(# Browser comments:|The next image is untrusted|画布参考|引用卡片)/.test(r.text);
    const request=prev.find(plain),reply=prev.findLast(r=>r.role==='assistant');
    if(!request||!reply||request.id.split('-')[0]!==cur[0].id.split('-')[0])continue;
    const feedback=cur.find(r=>plain(r)&&r.text.length<400&&patterns.some(p=>p[2].test(r.text)));
    if(!feedback||/换种|试试|更喜欢|再来一版/.test(feedback.text))continue;
    const [code,title,,action,check]=patterns.find(p=>p[2].test(feedback.text));
    const group=groups.get(code)||{code,title,category:'candidate',attribution:'unknown',confidence:'low',
      observation:'按相邻轮次和文字线索筛选，请对照原对话判断。',uncertainty:'相邻消息可能讨论不同任务，未核实产物。',
      suggestion:{action,check},events:[]};
    const taskId=feedback.id.split('-')[0];
    const evidence=[request,reply,feedback].map((row,j)=>{
      const {messageId,laneId,nodeId,turnId,contentHash,projectId,createdAt}=data.index[row.id];
      citations[row.id]={messageId,laneId,nodeId,turnId,contentHash,projectId,createdAt,role:row.role,taskId};
      return {kind:['request','reply','feedback'][j],id:row.id,excerpt:[...row.text].slice(0,160).join('')};
    });
    group.events.push({taskId,summary:[...feedback.text].slice(0,48).join(''),evidence});
    groups.set(code,group);
    if(++selected===60)break;
  }
  return {schemaVersion:1,mode:'local-candidates',reportId:digest(['local-1',data.fingerprint]),createdAt:new Date().toISOString(),
    scope:data.scope,revision:data.revision,fingerprint:data.fingerprint,coverage:data.summary,days,
    limited:selected===60,issues:[],bestPractices:[],unresolved:[...groups.values()],citations};
}

export function coachService(projectDir,root,{infer=runCoach,reviewer=infer===runCoach?runCoach:null,busy=()=>false}={}){
  if(infer===runCoach&&reviewDue())
    console.warn('教练指引已到复查日期，请核对官方更新并执行同组对比。',guidance.version,guidance.source);
  // Reserve room for review, but debit only actual calls to Codex.
  const dailyLimit=12;
  const atLimit=cfg=>cfg.used+(reviewer?2:1)>dailyLimit;
  const dir=id=>join(root,'projects',id);
  const file=reportId=>reportId+'.json';
  let writes=Promise.resolve();
  function serialize(fn){
    const next=writes.then(fn);
    writes=next.catch(()=>{});
    return next;
  }
  async function raw(id,reportId){
    if(!validId(reportId))throw Error('报告编号无效');
    const report=JSON.parse(await readFile(join(dir(id),file(reportId)),'utf8'));
    verifyReport(report,id);
    if(report.reportId!==reportId)throw Error('报告编号不匹配');
    return report;
  }
  const indexes=new Map();
  async function legacy(id){
    if(!indexes.has(id)){
      const build=async()=>{
        const reports=[];
        for(const f of await readdir(dir(id))){
          if(!/^[a-f0-9]{64}\.json$/.test(f))continue;
          const r=await raw(id,f.slice(0,-5));
          if(r.mode===mode)reports.push(r);
        }
        return legacyIndex(reports);
      };
      indexes.set(id,build().catch(e=>{indexes.delete(id);throw e;}));
    }
    return indexes.get(id);
  }
  async function get(id,reportId){
    const report=await raw(id,reportId);
    if(report.mode===mode&&report.issues.some(i=>i.events.some(e=>e.state&&!e.method)))bindLegacy(report,await legacy(id));
    // Old snapshots may have presentation overrides baked in. Use only the
    // analysed fields, even for follow-ups. Never rewrite the stored snapshot.
    for(const {coaching} of [...report.issues,...report.bestPractices]){
      if(!coaching)continue;
      delete coaching.cardTitle;
      delete coaching.cardExplanation;
      delete coaching.cardPrompt;
    }
    return report;
  }
  async function marks(id){
    try{
      const saved=JSON.parse(await readFile(join(dir(id),'feedback.json'),'utf8'));
      for(const [code,m] of Object.entries(saved.entries.active||{})){
        if(m.methods||(!m.progress&&!m.draft&&!m.confirmations))continue;
        const versions=(await legacy(id)).versions.get(code);
        // Ambiguous legacy results stay stored, but cannot attest to a new method.
        if(versions?.size===1)m.methods={[versions.values().next().value]:{progress:m.progress,draft:m.draft,confirmations:m.confirmations}};
      }
      return saved;
    }
    catch(e){if(e.code==='ENOENT')return {revision:0,entries:{}};throw e;}
  }
  async function publish(report,signal){
    const id=report.scope.projectId;
    const project=await readSnapshot(projectDir,id);
    verifyReport(report,id);
    const status=statusFor(project,report);
    if(status.stale||status.invalid.length)throw conflict();
    signal?.throwIfAborted();
    await commit(dir(id),file(report.reportId),report);
    indexes.delete(id);
  }
  async function list(id,includeProgress=false,project=null){
    const reports=[],snapshots=new Map();
    function validate(r){
      if(r.mode!==mode)return statusFor(project,r);
      const from=r.scope.from??undefined;
      if(!snapshots.has(from))snapshots.set(from,semanticData(project,from));
      const data=snapshots.get(from);
      return data?checkReview(data,r):{invalid:Object.keys(r.citations)};
    }
    const names=await readdir(dir(id)).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const history=[],records=new Map(),saved=await marks(id);
    for(const name of names.filter(n=>/^[a-f0-9]{64}\.json$/.test(n))){
      const r=await get(id,name.slice(0,-5));
      if(project)reports.push(r);
      history.push({reportId:r.reportId,createdAt:r.createdAt,mode:r.mode,turns:r.coverage.paired});
      if(includeProgress&&r.mode===mode)for(const item of r.issues){
        const mark=markFor(saved.entries.active?.[item.code],item);
        const state=mark.progress||item.events.find(e=>e.state)?.state;
        const draft=!!mark.draft&&mark.draft.type===item.coaching.action;
        if(!draft&&(!state||['wrong','explore','ignore','unhelpful'].includes(mark.verdict)))continue;
        const key=item.code,version=key+methodKey(item),old=records.get(version);
        if(!old||(!old.draft&&draft)||(old.draft===draft&&old.createdAt<r.createdAt))
          records.set(version,{code:key,title:item.coaching.title,reportId:r.reportId,createdAt:r.createdAt,state,draft});
      }
    }
    history.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.reportId.localeCompare(b.reportId));
    const {enabled,latest,consentVersion}=await preference(id);
    return {history,enabled,latest,consentRequired:!consentVersion,version:digest([history,saved.revision,enabled,latest,consentVersion]),
      ...(project?{notes:notebook(reports,saved.entries,validate),revision:saved.revision}:{}),
      ...(includeProgress?{records:[...records.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt))}:{})};
  }
  async function personal(project,body,signal,forAnalysis=false){
    const current=project.meta.id;
    const local=await list(current,body.includeProgress===true,project);
    const dirs=await readdir(join(root,'projects'),{withFileTypes:true}).catch(e=>{
      if(e.code==='ENOENT')return [];
      throw e;
    });
    const projects=[],sources=[],revisions={};
    let skipped=0;
    // Load one saved board at a time. Never start discovery or create settings for an unopened project.
    const add=(meta,data)=>{
      const {id,name}=meta;
      projects.push({id,name,count:data.notes.length});
      revisions[id]=data.revision;
      // Exclude historical manual reviews before joining methods and outcomes
      // across projects. They remain readable in the personal archive.
      if(!body.notebookProject||id===body.notebookProject)
        sources.push({id,name,notes:forAnalysis?data.notes.filter(n=>n.active):data.notes});
    };
    add(project.meta,local);
    for(const d of dirs){
      if(!d.isDirectory()||d.name===current||!/^(?:default|[a-f0-9-]{36})$/.test(d.name))continue;
      signal?.throwIfAborted();
      try{
        if(!(await readdir(dir(d.name))).some(name=>/^[a-f0-9]{64}\.json$/.test(name)))continue;
        if(forAnalysis&&!(await preference(d.name)).enabled)continue;
        const p=await readSnapshot(projectDir,d.name);
        const data=await list(d.name,false,p);
        if(data.notes.length)add(p.meta,data);
      }catch(e){if(e.code!=='ENOENT')skipped++;}
    }
    projects.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id));
    return {...local,notes:personalNotes(sources),projects,revisions,skipped};
  }
  const jobs=new Map();
  // Legacy enabled flags were written automatically and do not establish consent.
  const consentVersion=1;
  async function preference(id){
    let cfg={};
    try{cfg=JSON.parse(await readFile(join(dir(id),'active.json'),'utf8'));}
    catch(e){if(e.code!=='ENOENT')throw e;}
    if(cfg.consentVersion!==consentVersion||!Number.isSafeInteger(cfg.since)||cfg.since<=0)
      return {enabled:false,used:cfg.used,day:cfg.day};
    return {...cfg,enabled:cfg.enabled===true};
  }
  const approvalKey=project=>digest([consentVersion,project.meta.id,project.meta.revision]);
  const metaKey=report=>report.mode===mode?'active':report.reportId;
  const stop=id=>jobs.get(id)?.controller.abort();
  const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  async function check(id,signal,retry){
    if(jobs.has(id))return jobs.get(id).promise;
    const controller=new AbortController();
    const cancel=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
    const promise=run(id,cancel,retry).finally(()=>jobs.delete(id));
    jobs.set(id,{controller,promise});
    return promise;
  }
  async function run(id,signal,retry){
    const cfg=await preference(id);
    if(!cfg.enabled)return {enabled:false};
    const project=await readSnapshot(projectDir,id);
    const data=semanticData(project,cfg.since);
    const result={enabled:true};
    if(!data?.turns.length)return {...result,empty:true};
    const reportId=digest([mode,data.fingerprint]);
    const existing=await get(id,reportId).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(existing){
      if(cfg.latest!==reportId)await serialize(async()=>{
        signal.throwIfAborted();
        await commit(dir(id),'active.json',{...cfg,latest:reportId});
      });
      return {...result,reportId,cached:true};
    }
    const previous=cfg.latest?await get(id,cfg.latest):null;
    const batch=batchFor(data,previous,previous?reportMarks((await marks(id)).entries.active,previous):{},cfg.cleared);
    if(!batch.turns.length)return {...result,empty:true};
    const fresh=needsAnalysis(batch);
    // Keep the existing report (including unread alerts) for receipt-only additions.
    if(!fresh&&batch.turns.some(t=>t.fresh)){
      const current=new Set(data.turns.map(t=>t.hash));
      if(!previous)return {...result,empty:true};
      if(previous.seen?.every(hash=>current.has(hash)))return {...result,reportId:cfg.latest,cached:true};
    }
    async function debit(){
      cfg.used++;
      cfg.attempt=data.fingerprint;
      await serialize(async()=>{
        signal.throwIfAborted();
        if(!(await preference(id)).enabled)throw conflict();
        await commit(dir(id),'active.json',cfg);
      });
    }
    if(fresh){
      if(cfg.day!==today()){cfg.day=today();cfg.used=0;delete cfg.attempt;}
      if(atLimit(cfg))return {...result,limit:true};
      if(!retry&&cfg.attempt===data.fingerprint)return {...result,failed:true};
      if(busy())return {...result,busy:true};
      await debit();
    }
    signal.throwIfAborted();
    if(fresh){
      const view=await personal(project,{},signal,true);
      Object.assign(batch,trackPractices(view.notes,batch.prior));
      batch.practices=batch.practices.filter(p=>!view.projects.some(({name})=>name.length>=2&&
        (p.method.includes(name)||p.criterion.includes(name))));
      signal.throwIfAborted();
    }
    let output=fresh?await infer({text:requestText(batch),schema,signal}):{answer:{findings:[]}};
    if(fresh&&reviewer)output=await screenOutput(data,batch,previous,output,async args=>{
      await debit();
      try{return await reviewer(args);}
      catch(error){
        if(!args.lightReview||signal.aborted)throw error;
        return null; // Unsupported model or failed request. Retry with the regular reviewer.
      }
    },signal,{allowLight:cfg.used+2<=dailyLimit});
    signal.throwIfAborted();
    const report=compileActive(data,batch,previous,output);
    return serialize(async()=>{
      signal.throwIfAborted();
      if(!(await preference(id)).enabled)throw conflict();
      await publish(report,signal);
      if(fresh)cfg.analyzedAt=report.createdAt;
      delete cfg.attempt;
      await commit(dir(id),'active.json',{...cfg,latest:reportId});
      return {...result,reportId,cached:false};
    });
  }
  async function handle(action,b,signal){
    const {id,reportId}=b;
    const project=await readSnapshot(projectDir,id);
    const folder=dir(id);
    if(action==='active-preview'){
      const cfg=await preference(id);
      if(!cfg.consentVersion)return {enabled:false,consentRequired:true,state:'off',
        fingerprint:approvalKey(project),groups:0,analyzedAt:null,since:null,
        coverage:{paired:0,characters:0,images:0,total:0}};
      const data=semanticData(project,cfg.since);
      const previous=cfg.latest?await get(id,cfg.latest):null;
      const batch=data&&batchFor(data,previous,{},cfg.cleared);
      const fresh=batch&&needsAnalysis(batch);
      const state=!cfg.enabled?'paused':jobs.has(id)?'checking':!fresh?'waiting':
        cfg.day===today()&&atLimit(cfg)?'limit':cfg.day===today()&&cfg.attempt===data.fingerprint?'failed':'pending';
      return {fingerprint:data?.fingerprint||digest([]),groups:data?.scope.laneIds.length||0,
        state,enabled:cfg.enabled,analyzedAt:cfg.analyzedAt||null,
        since:cfg.since,coverage:data?batchFor(data,null,{},cfg.cleared).coverage:{paired:0,characters:0,images:0,total:0}};
    }
    if(action==='enable'||action==='pause')return serialize(async()=>{
      const cfg=await preference(id);
      if(action==='enable'){
        const snapshot=await readSnapshot(projectDir,id);
        if(!cfg.consentVersion){
          if(b.consent!==true||b.fingerprint!==approvalKey(snapshot))throw conflict();
          cfg.consentVersion=consentVersion;
          cfg.since=Date.now();
        }else if(b.fingerprint!==(semanticData(snapshot,cfg.since)?.fingerprint||digest([])))throw conflict();
      }else stop(id);
      signal?.throwIfAborted();
      cfg.enabled=action==='enable';
      await commit(folder,'active.json',cfg);
      return {enabled:cfg.enabled};
    });
    if(action==='check')return check(id,signal,b.retry===true);
    if(action==='list'&&b.includeNotebook===true&&b.notebookScope==='personal')return personal(project,b,signal);
    if(action==='list')return list(id,b.includeProgress===true,b.includeNotebook===true?project:null);
    if(action==='clear')return serialize(async()=>{
      if(b.version!==(await list(id)).version)throw conflict();
      signal?.throwIfAborted();
      stop(id);
      const {enabled,used,day,since,consentVersion}=await preference(id);
      // Don't immediately rebuild the report the user just cleared on the next board load.
      const cleared=semanticData(await readSnapshot(projectDir,id),since)?.turns.map(t=>t.hash)||[];
      indexes.delete(id);
      await rm(folder,{recursive:true,force:true});
      await commit(folder,'active.json',{enabled,used,day,since,consentVersion,cleared});
      return {};
    });
    if(action==='preview'||action==='analyze'){
      const {days,laneIds}=b;
      if(!Array.isArray(laneIds)||!laneIds.length||![0,7,30].includes(days))throw Error('请先选择对话和时间范围');
      const from=new Date();from.setHours(0,0,0,0);from.setDate(from.getDate()-days+1);
      const data=reviewScope(project,laneIds,days?{from:from.getTime()}:{});
      if(action==='preview')return {summary:data.summary,fingerprint:data.fingerprint};
      if(!data.summary.paired||b.fingerprint!==data.fingerprint)throw conflict();
      const report=await candidates(data,days,signal);
      return serialize(async()=>{
        signal?.throwIfAborted();
        try{await get(id,report.reportId);return {reportId:report.reportId,cached:true};}
        catch(e){if(e.code!=='ENOENT')throw e;}
        await publish(report,signal);
        return {reportId:report.reportId,cached:false};
      });
    }
    if(action==='read'){
      const report=await get(id,reportId);
      const saved=await marks(id);
      return {report,status:statusFor(project,report),feedback:report.mode===mode?reportMarks(saved.entries.active,report):saved.entries[metaKey(report)]||{},revision:saved.revision};
    }
    if(action==='feedback')return serialize(async()=>{
      const report=await get(id,reportId);
      const {code,value,field}=b;
      const item=sections.flatMap(k=>report[k]).find(x=>x.code===code);
      const active=report.mode===mode;
      const validDraft=active&&field==='draft'&&item?.coaching?.action&&
        (value===null||value?.type===item.coaching.action&&['project','skill','template','check','automation'].includes(value.type)&&
        typeof value.text==='string'&&value.text.trim()&&value.text.length<=8000&&Object.keys(value).length===2);
      const rating=active&&field==='verdict'&&['helpful','unhelpful'].includes(value);
      const event=field==='confirm'&&active&&item&&Number.isInteger(b.index)&&item.events[b.index];
      const confirm=event&&typeof value==='boolean';
      if(b.reason!==undefined&&(!rating||value!=='unhelpful'||!['','misread','known','vague','irrelevant'].includes(b.reason)))
        throw Error('反馈原因无效');
      if(!item||!(confirm||rating||field==='verdict'&&['accurate','wrong','explore','ignore',''].includes(value)||
        field==='saved'&&typeof value==='boolean'||validDraft||
        active&&field==='progress'&&['effective','mastered',''].includes(value)))throw Error('反馈内容无效');
      const saved=await marks(id);
      if(saved.revision!==b.revision)throw conflict();
      const feedback=saved.entries[metaKey(report)]??={};
      const scoped=active&&['progress','draft','confirm'].includes(field);
      const topic=feedback[code]??={};
      const target=scoped?((topic.methods??={})[methodKey(item)]??={}):topic;
      if(confirm){
        const {key,c}=occurrence(report,event);
        const {invalid}=statusFor(project,report);
        if(event.state!=='applied'||event.method!==methodKey(item)||key!==b.key||event.evidence.some(q=>invalid.includes(q.id)))throw conflict();
        const confirmations=target.confirmations??={};
        if(value)confirmations[key]=c.contentHash;
        else delete confirmations[key];
      }else target[field]=value;
      if(field==='verdict'){
        const mark=feedback[code];
        delete mark.reason;delete mark.deferUntil;
        if(value==='unhelpful'){
          if(b.reason)mark.reason=b.reason;
          mark.deferUntil=Date.now()+30*86400000;
        }
      }
      saved.revision++;
      await commit(folder,'feedback.json',saved);
      return {revision:saved.revision,feedback:active?reportMarks(feedback,report):feedback};
    });
    throw Error('未知复盘操作');
  }
  return {handle,busy:()=>jobs.size>0,install:report=>serialize(()=>publish(report)),remove:id=>serialize(async()=>{
    if(typeof id!=='string'||!/^(?:default|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/.test(id))throw Error('工程编号无效');
    stop(id);indexes.delete(id);
    await rm(dir(id),{recursive:true,force:true});
  })};
}
