import {createHash} from 'node:crypto';

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const alias=(prefix,value)=>prefix+digest(value).slice(0,16);
const pending=new Set(['inProgress','running','confirming','queued','waiting','paused']);
const skipped=new Set(['demo','draft','coach','progress']);
const source=l=>l.threadId?'codex:'+l.threadId:l.gptId?'gpt:'+l.gptId:'local:'+l.id;

export function redact(text){
  return text.replace(/(?:https?|file):\/\/[^\s，。]+/gi,'〔链接〕')
    .replace(/(?:^|[\s（("'：])(?:[a-z]:\\|~?\/)[^\n，。；）)]+/gi,'〔路径〕')
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g,'〔邮箱〕')
    .replace(/(?:\+?86[- ]?)?1[3-9]\d{9}\b/g,'〔电话〕')
    .replace(/(?:sk-|ghp_|github_pat_|xox[baprs]-)[\w.-]+|(?:bearer\s+|(?:token|api[_-]?key|password|密钥|令牌)\s*[:：=]\s*)[^\s，。]+/gi,'〔凭据〕')
    .trim();
}
function stripReferences(raw){
  // Unknown quote boundaries are omitted rather than attributed to the current user.
  return raw.trim().replace(/^(?:画布参考(?:图|文件|文本)：[^\n]*\n(?:参考(?:图|文件|文本) \d+：[^\n]*\n)+\s*)+/,'')
    .replace(/^# Files mentioned by the user:[\s\S]*?\n#{1,2} My request:\s*/i,'')
    .replace(/^引用卡片原文[：:][\s\S]*$/,'')
    .replace(/^>.*$/gm,'').trim();
}
function signal(text){
  if(/再来一版|试试|更喜欢|再试/.test(text))return 'exploration';
  if(/为什么|还是|说过|不对|恢复|弄反|别动|不要改|先别|又把|改回来/.test(text))return 'review';
  if(/采用|就按|定稿|选第|继续用/.test(text))return 'approval';
  if(/失败|报错|中断/.test(text))return 'failure';
  return 'context';
}

// Takes a single in-memory snapshot. No path, history, media or network access.
export function prepare({meta,board},{projectId,laneIds,from=-Infinity,to=Infinity}){
  const selected=new Set(laneIds);
  if(!projectId||meta.id!==projectId||!selected.size||!(from<to))throw Error('范围无效');
  const lanes=board.lanes.filter(l=>selected.has(l.id));
  if(lanes.length!==selected.size||new Set(lanes.map(l=>l.id)).size!==selected.size)throw Error('分组无效');
  const counts={excluded:0,running:0,duplicates:0,missingTime:0,outside:0,incomplete:0,missingMedia:0};
  const sessions=new Set(),turns=new Set(),seen=new Set(),tasks=[],index={},active=new Map();
  for(const lane of lanes){
    if(skipped.has(lane.kind)||lane.draft){counts.excluded+=lane.nodes.length;continue;}
    const session=source(lane);
    const open=new Set(lane.nodes.filter(n=>n.turnId&&pending.has(n.status)).map(n=>n.turnId));
    if(pending.has(lane.generation?.status)&&lane.generation.turnId)open.add(lane.generation.turnId);
    const byTurn=new Map(),questions=new Map();
    let fallback;
    for(const [i,n] of lane.nodes.entries()){
      if(Object.hasOwn(board.removedNodes||{},n.id)||skipped.has(n.kind)||n.draft||n.status==='draft'||
        n.phase==='commentary'||n.title==='Codex · 进度'||!['inputText','assistantText'].includes(n.kind)){
        counts.excluded++;continue;
      }
      if(open.has(n.turnId)||pending.has(n.status)){counts.running++;continue;}
      // Imported ChatGPT snapshots can use import time as a substitute for event time.
      const time=!lane.gptId&&Number.isFinite(n.createdAt)&&n.createdAt>0?n.createdAt:null;
      if(time===null)counts.missingTime++;
      if(time===null?(from!==-Infinity||to!==Infinity):(time<from||time>=to)){counts.outside++;continue;}
      const user=n.kind==='inputText',raw=(user?n.prompt:n.reply)||'';
      const qa=n.clarification;
      let body=qa?.questions?.length?qa.questions.map(q=>q.question||q.title).join('\n'):user?stripReferences(raw):raw;
      const answerTo=user&&questions.get(body);
      if(answerTo)body=answerTo.text;
      const text=redact(body);
      if(!text){counts.excluded++;continue;}
      const nodeId=n.id||'local-'+i;
      if(!n.turnId&&(user||!fallback))fallback='local-'+nodeId;
      const turn=n.turnId||fallback;
      // Only map shared ancestors when the caller has an explicit origin for that turn.
      const origin=lane.turnOrigins?.[turn];
      const event=n.eventId||nodeId.split('#').slice(1).join('#')||nodeId;
      const key=[projectId,origin?.session||session,origin?.turn||turn,event];
      const messageId=alias('M',key);
      if(seen.has(messageId)){counts.duplicates++;continue;}
      seen.add(messageId);
      const refs=lane.turnSources?.[turn]??(byTurn.size===0||byTurn.keys().next().value===turn||turn===lane.startTurn?lane.sources:[]);
      const missing=!!n.missing?.length;
      if(missing)counts.missingMedia++;
      if(!n.turnId||!n.id||!n.status||missing)counts.incomplete++;
      const turnId=alias('T',key.slice(0,3));
      const message={messageId,turnId,role:user?'user':'assistant',kind:qa?'question':n.kind,text,
        status:n.status||'unknown',referenceCount:refs?.length||0,hasVisualEvidence:false,
        signal:user?signal(text):n.status==='failed'?'failure':'context'};
      if(answerTo){
        message.kind='answer';
        message.questionId=answerTo.id;
        message.signal='context';
      }
      if(qa?.answers?.length){
        const pairs=qa.questions.flatMap((q,j)=>qa.answers[j]?[[q.question||q.title,qa.answers[j]]]:[]);
        if(pairs.length)questions.set(pairs.map(pair=>pair.join('\n')).join('\n\n'),{
          id:messageId,text:pairs.map(pair=>pair[1]).join('\n')
        });
      }
      if(!byTurn.has(turn))byTurn.set(turn,{messages:[],refs:(refs||[]).map(r=>r.id),uncertain:!n.turnId});
      byTurn.get(turn).messages.push(message);
      index[messageId]={projectId,laneId:lane.id,nodeId,turnId:n.turnId||null,createdAt:time,
        contentHash:digest([raw,qa,n.status,n.missing])};
      turns.add(turnId);
      sessions.add(session);
    }
    let current=active.get(session);
    for(const {messages,refs,uncertain} of byTurn.values()){
      const first=messages.find(m=>m.role==='user');
      const newGoal=/^(另一个任务|新任务|换个项目)/.test(first?.text||'');
      const changedRefs=refs.length&&current?.refs.length&&!refs.some(id=>current.refs.includes(id));
      if(!current||newGoal&&(changedRefs||/海报|页面|图标|视频|照片/.test(first.text))){
        current={taskId:alias('K',[projectId,session,messages[0].turnId]),sessionId:alias('S',[projectId,session]),
          boundary:'inferred',messages:[],refs};
        tasks.push(current);
      }else if(changedRefs||newGoal)current.boundary='uncertain';
      if(uncertain||!first||!messages.some(m=>m.role==='assistant'))current.boundary='uncertain';
      for(const m of messages){
        index[m.messageId].taskId=current.taskId;
        current.messages.push(m);
      }
      active.set(session,current);
    }
  }
  for(const task of tasks)delete task.refs;
  const scope={projectId,laneIds:[...selected].sort(),from:Number.isFinite(from)?from:null,to:Number.isFinite(to)?to:null};
  const preview={...counts,sessions:sessions.size,turns:turns.size,tasks:tasks.length,messages:seen.size,
    characters:tasks.flatMap(t=>t.messages).reduce((n,m)=>n+[...m.text].length,0)};
  return {scope,revision:meta.revision,preview,tasks,index,snapshot:digest([scope,tasks,index,preview])};
}

export function evidenceValid(previous,current,id){
  const a=previous.index[id],b=current.index[id];
  return !!a&&!!b&&a.projectId===b.projectId&&a.laneId===b.laneId&&a.nodeId===b.nodeId&&
    a.turnId===b.turnId&&a.taskId===b.taskId&&a.contentHash===b.contentHash;
}
