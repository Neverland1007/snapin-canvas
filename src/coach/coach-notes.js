// Personal notebook. Only saved, validated reports are read here.
const paths={
 spark:'M10 2Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 2ZM19 1V8M16 4.5H22',
 rise:'M2 18L9 11L13 15L22 5M15 5H22V12',
 warn:'M10 4Q12 1 14 4L22 18Q23 21 20 21H4Q1 21 2 18ZM12 9V13M12 17V17.2',
 agent:'M6 7H18Q21 7 21 10V18Q21 21 18 21H6Q3 21 3 18V10Q3 7 6 7M12 3V7M10 3H14M9 12V15M15 12V15M1 13V16M23 13V16',
 award:'M19 9A7 7 0 1 1 5 9A7 7 0 1 1 19 9M8 15L6 22L12 19L18 22L16 15M9 9L11 11L15 7',
 chat:'M6 4H18Q21 4 21 7V15Q21 18 18 18H9L4 22V7Q4 4 6 4M8 9H16M8 13H13',
};
const actions={
  phrase:['下次可以这样说','复制提示词'],
  example:['可以这样举例','复制示例'],
  template:['下次填空就能用','复制模板','提示词模板','提示词模板.md'],
  check:['交付前这样检查','复制清单','自查清单','自查清单.md'],
  automation:['建议加自动化测试','复制测试要求','测试草稿','回归测试.md'],
  project:['适合长期保留的约定','复制规则','项目规则','AGENTS.md'],
  skill:['可以复用的流程','复制步骤','Skill 草稿','SKILL.md']
};
export function copyAdvice(t){
  return t.audience==='agent'&&t.reason&&t.verify?t.prompt+'\n验收标准　'+t.verify:t.prompt;
}
export function agentLabel(t){
  if(t.incidents>=2)return '在 '+t.incidents+' 个任务中都遇到过';
  return {agent:'执行偏差',agentRisk:'还需验证',agentMethod:'更好的方法',agentStrength:'值得保持'}[t.basis];
}
export function display(t){
  const [label,copy,editor,file]=actions[t.action]||
    (t.audience==='agent'?['可以这样要求 Agent','复制规则']:actions.phrase);
  if(t.audience==='agent'&&t.reason){
    const choice={phrase:'一句话提醒',check:'交付前自查',project:'建议设为项目规则',skill:'建议整理成 Skill'};
    return {label:choice[t.action]||label,copy,editor:t.action==='project'?'规则草稿':editor,file};
  }
  return {label:t.kind==='strength'&&t.action==='phrase'?'这个做法值得保留':label,copy,editor,file};
}

const meta={
 improve:['可以改进','warn','orange'],method:['更好的方法','spark','sky'],
 try:['最近值得注意','warn','orange'],
 repeat:['再次遇到','warn','orange'],attention:['最近值得注意','warn','orange'],
 progress:['正在尝试','rise','mint'],habit:['多次用过','rise','mint'],strength:['值得保持','spark','mint'],
 agent:['Agent 自查','agent','sky'],mastered:['已掌握','check','violet'],
 proven:['在不同任务中有效','award','violet'],effective:['试过有效','award','violet'],
 opportunity:['下次可以试试','spark','sky']
};
const agent=n=>n.coaching.audience==='agent';

const clean=s=>s?.replaceAll('**','')||'';
const used=n=>n.events.filter(e=>e.state==='applied');
const distinct=events=>new Set(events.map(e=>e.task).filter(Boolean)).size;
const confirmed=n=>distinct(used(n).filter(e=>e.confirmed));
const effective=n=>latestAction(n)?.state!=='repeat'&&(n.progress==='effective'||confirmed(n)>0);
const latestAction=n=>n.events.findLast(e=>e.state!=='source');
export function phase(n){
  if(n.progress==='mastered')return 'mastered';
  const change=latestAction(n);
  if(change?.state==='repeat')return 'repeat';
  if(change?.state==='applied')return distinct(used(n))>=3?'habit':'progress';
  if(n.coaching.incidents>=2)return 'repeat';
  if(n.coaching.kind==='strength')return 'strength';
  if(n.coaching.kind==='opportunity'||!n.coaching.basis)return 'opportunity';
  return 'attention';
}
// Match quotations to their source. If a note only has a paraphrase, show it as such.
export function noteComparison(n,category){
  const t=n.coaching,change=latestAction(n);
  const earlier=clean(n.lesson?.before||t.why);
  const sources=n.events.filter(e=>e.state==='source'&&(!n.sourceId||e.sourceId===n.sourceId));
  if(change&&['progress','repeat','habit','effective','proven'].includes(category)){
    const impact=clean(change.change||change.summary);
    return {before:earlier||change.excerpt,impact:impact===earlier?'':impact,event:change};
  }
  const quotes=[...new Set([t.why,earlier].flatMap(line=>Array.from((line||'').matchAll(/[“「]([^”」]{4,60})[”」]/gu),m=>m[1])))];
  for(const quote of quotes){
    const event=sources.find(e=>e.excerpt.includes(quote));
    if(event)return {before:'“'+quote+'”',impact:clean(t.impact||n.lesson?.insight),event};
  }
  const event=sources.at(-1)||n.events.at(-1);
  const before=earlier||event.excerpt;
  const impact=clean(t.impact||n.lesson?.insight);
  return {before,impact:impact===before?'':impact,event};
}
export function recommend(notes,preferred){
  const pool=notes.filter(n=>phase(n)!=='mastered');
  const lead=pool.find(n=>phase(n)==='repeat')||
    pool.find(n=>!agent(n)&&!effective(n)&&phase(n)==='attention'&&n.coaching.basis==='gap')||
    pool.find(n=>!agent(n)&&phase(n)==='progress'&&!n.earlier&&!effective(n))||
    pool.find(n=>n.code===preferred&&!n.earlier&&!effective(n))||
    pool.find(n=>n.preferred&&!effective(n))||
    pool.find(n=>!agent(n)&&!effective(n)&&phase(n)==='attention')||
    pool.find(n=>!effective(n))||pool[0];
  const rows=[],usedCodes=new Set([lead?.code]);
  const pick=(key,fn)=>{
    const n=pool.find(n=>!usedCodes.has(n.code)&&fn(n));
    if(n){usedCodes.add(n.code);rows.push([key,n]);}
  };
  pick('proven',n=>confirmed(n)>=2);
  pick('effective',n=>!rows.length&&effective(n));
  pick('progress',n=>!agent(n)&&['progress','habit'].includes(phase(n)));
  const hasIssue=pool.some(n=>agent(n)&&n.coaching.basis==='agent'&&!usedCodes.has(n.code));
  if(lead&&!agent(lead)){
    const shared=pool.find(n=>agent(n)&&n.projects>1&&!usedCodes.has(n.code));
    pick('agent',n=>shared?n===shared:agent(n)&&(!hasIssue||n.coaching.basis==='agent'));
  }
  for(const k of ['strength','repeat','opportunity','attention']){
    if(rows.length<3)pick(k,n=>!agent(n)&&phase(n)===k);
  }
  const order=['progress','agent','proven','effective','strength','repeat','opportunity','attention'];
  rows.sort(([a],[b])=>order.indexOf(a)-order.indexOf(b));
  return {lead,rows};
}

// Local Figma layers for the two avatar pairs and section icons.
const glyphs={
  "folder": "agent-folder.svg",
  "search": "agent-search.svg",
  "close": "agent-close.svg",
  "copy": "copy.svg",
  "right": "agent-right.svg",
  "arrow": "agent-arrow.svg",
  "book": "agent-book.svg",
  "bot": "agent-bot.svg",
  "trend": "agent-trend.svg",
  "back": "agent-back.svg",
  "person": "agent-person.svg",
  "forward": "agent-forward.svg",
  "duplicate": "agent-duplicate.svg",
  "find": "agent-find.svg",
  "ink": "agent-underline.svg"
};
const badges={
  alert:`<span style="position:relative;flex:none;width:15px;height:15px"><span style="position:absolute;left:-4px;overflow:clip;width:23px;height:23px;top:-5.5px"><span style="position:absolute;inset:21.39% 16.11% 44.72% 16.11%"><span style="position:absolute;inset:-9.02% -4.51%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/alert-rays.svg" /></span></span><span style="position:absolute;display:contents;inset:38.33% 33.06% 32.5% 33.06%"><span style="position:absolute;inset:38.33% 33.06% 32.5% 33.06%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-alertb.svg" /></span></span><span style="position:absolute;inset:38.33% 33.06% 32.5% 33.06%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-alertc.svg" /></span><span style="position:absolute;inset:-95.83% -104.17% -106.94% -104.17%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-alertd.svg" /></span><span style="position:absolute;inset:65.83% 21.39% 21.39% 21.39%"><span style="position:absolute;inset:-10.87% -2.43%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-alerte.svg" /></span></span><span style="position:absolute;display:contents;inset:65.83% 21.39% 21.39% 21.39%"><span style="position:absolute;inset:65.83% 21.39% 21.39% 21.39%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-alertf.svg" /></span></span><span style="position:absolute;inset:-95.83% -104.17% -106.94% -104.17%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-alertg.svg" /></span></span></span>`,
  like:`<span style="overflow:clip;position:relative;flex:none;width:25.037px;height:25.037px"><span style="position:absolute;display:contents;inset:-99.83% -104.17% -102.95% -104.17%"><span style="position:absolute;inset:42.39% 68.61% 22.61% 18.05%"><span style="position:absolute;inset:-3.97% -10.42%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-likea.svg" /></span></span><span style="position:absolute;display:contents;inset:42.39% 68.61% 22.61% 18.05%"><span style="position:absolute;inset:42.39% 68.61% 22.61% 18.05%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-likeb.svg" /></span></span><span style="position:absolute;inset:-99.83% -104.17% -102.95% -104.17%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-likec.svg" /></span><span style="position:absolute;inset:20% 21.43% 22.6% 33.61%"><span style="position:absolute;inset:-2.42% -3.09%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-liked.svg" /></span></span><span style="position:absolute;display:contents;inset:20% 21.43% 22.6% 33.61%"><span style="position:absolute;inset:20% 21.43% 22.6% 33.61%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-likee.svg" /></span></span><span style="position:absolute;inset:-99.83% -104.17% -102.95% -104.17%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-likef.svg" /></span><span style="position:absolute;inset:20% 21.43% 22.6% 33.61%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-likeg.svg" /></span></span></span>`,
  botbadge:`<span style="overflow:clip;position:relative;flex:none;width:27.04px;height:27.04px"><span style="position:absolute;inset:19.98% 18.06% 16.13% 18.06%"><span style="position:absolute;inset:-2.17%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-botbadgea.svg" /></span></span><span style="position:absolute;display:contents;inset:19.98% 18.06% 16.13% 18.06%"><span style="position:absolute;inset:19.98% 18.06% 16.13% 18.06%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-botbadgeb.svg" /></span></span><span style="position:absolute;inset:-93.91% -104.17% -108.87% -104.17%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-botbadgec.svg" /></span><span style="position:absolute;inset:30.51% 28.59% 26.67% 28.59%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-botbadged.svg" /></span><span style="position:absolute;inset:45.53% 43.61% 41.69% 43.61%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-core.svg" /></span><span style="position:absolute;inset:31.96% 61.07% 59.15% 30.04%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-dot.svg" /></span><span style="position:absolute;inset:31.96% 30.04% 59.15% 61.07%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-dot.svg" /></span></span>`,
  me:`<span style="position:relative;flex:none;width:44px;height:44px"><span style="position:absolute;left:-6.8px;overflow:clip;width:57.6px;height:57.6px;top:-6.8px"><span style="position:absolute;display:contents;inset:18.06%"><span style="position:absolute;display:contents;inset:18.06%"><span style="position:absolute;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;inset:-2.17%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-mea.svg" /></span></span></span></span><span style="position:absolute;inset:18.06% 18.05% 18.06% 18.06%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-meb.svg" /></span></span></span>`,
  agent:`<span style="position:relative;flex:none;width:44px;height:44px"><span style="position:absolute;left:-6.8px;width:57.6px;height:57.6px;top:-6.8px"><span style="position:absolute;display:contents;inset:18.06%"><span style="position:absolute;display:contents;inset:18.06%"><span style="position:absolute;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;inset:-2.17%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-agenta.svg" /></span></span></span></span><span style="position:absolute;left:15.84px;width:25.92px;height:25.92px;top:16.08px"><span style="position:absolute;inset:0.46% 43.75% 74.54% 43.75%"><span style="position:absolute;inset:0 0 -15.62% 0"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-agentb.svg" /></span></span><span style="position:absolute;inset:28.24% 9.37% 14.06% 9.38%"><span style="position:absolute;inset:-8.12% -5.77%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-agentc.svg" /></span></span><span style="position:absolute;background:white;inset:46.76% 59.26% 37.04% 29.17%;border-radius:1.5px" ></span><span style="position:absolute;background:white;inset:46.76% 29.17% 37.04% 59.26%;border-radius:1.5px" ></span></span></span></span>`,
  me2:`<span style="position:relative;flex:none;width:44px;height:44px"><span style="position:absolute;left:-6.8px;overflow:clip;width:57.6px;height:57.6px;top:-6.8px"><span style="position:absolute;display:contents;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;display:contents;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;inset:-2.17%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-mealta.svg" /></span></span></span></span><span style="position:absolute;inset:18.06% 18.05% 18.06% 18.06%"><img alt="" style="position:absolute;display:block;inset:0;max-width:none;width:100%;height:100%" src="assets/coach/agent-meb.svg" /></span></span></span>`,
  agent2:`<span style="position:relative;flex:none;width:44px;height:44px"><span style="position:absolute;left:-6.8px;width:57.6px;height:57.6px;top:-6.8px"><span style="position:absolute;display:contents;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;display:contents;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;inset:18.06% 18.05% 18.06% 18.06%"><span style="position:absolute;inset:-2.17%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-agentalta.svg" /></span></span></span></span><span style="position:absolute;left:15.84px;width:25.92px;height:25.92px;top:16.08px"><span style="position:absolute;inset:0.46% 43.75% 74.54% 43.75%"><span style="position:absolute;inset:0 0 -15.62% 0"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-agentb.svg" /></span></span><span style="position:absolute;inset:28.24% 9.38% 14.06% 9.37%"><span style="position:absolute;inset:-8.12% -5.77%"><img alt="" style="display:block;max-width:none;width:100%;height:100%" src="assets/coach/agent-agentc.svg" /></span></span><span style="position:absolute;background:white;inset:46.76% 59.26% 37.04% 29.17%;border-radius:1.5px" ></span><span style="position:absolute;background:white;inset:46.76% 29.17% 37.04% 59.26%;border-radius:1.5px" ></span></span></span></span>`,
};

const date=t=>new Date(t).toLocaleDateString('zh-CN',{month:'long',day:'numeric'});
const origin=(n,e)=>n.variants?.[e.sourceId]||n;
const archived=n=>n.coaching.retired||phase(n)==='mastered';
const projectsFor=n=>[...new Set(n.events.map(e=>e.projectName))].join('、');
const guide=n=>n.coaching.transfer?.scope==='portable'?n.coaching.transfer:null;
const titleFor=n=>clean(guide(n)?.title||n.lesson?.title||n.coaching.title);
const provenRule=n=>agent(n)&&effective(n)&&confirmed(n)>=2&&n.practice;
export function promptFor(n){
  // Only the selected method's check has supporting results, not its siblings.
  const rule=provenRule(n);
  if(rule)return '请'+rule.method+'。交付前确认'+rule.criterion+'。未通过时请指出具体差异。';
  return guide(n)?.use||guide(n)?.prompt||copyAdvice(n.coaching);
}
const methodHeading=n=>!agent(n)?'下次可以这样说':provenRule(n)?'可复用的 Agent 规则':'让 Agent 这样做';
const bodyFor=n=>{
  const t=n.coaching;
  if(guide(n))return guide(n).why;
  const why=clean(t.why),impact=clean(t.impact||n.lesson?.insight);
  return why+(impact&&!why.includes(impact)?impact:'');
};
const categories=['全部','给我的建议','改进 Agent','最近的变化','已验证有效','已归档'];

// Group for navigation only. Search, citations and confirmation target a single method.
const family=n=>guide(n)?.family?n.coaching.audience+':'+guide(n).family:n;
export function families(notes){
  const map=new Map();
  for(const n of notes){
    const key=family(n);
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(n);
  }
  return [...map.values()];
}
const recent=e=>!!e&&(!e.time||e.time>=Date.now()-30*86400000);
const recentChange=n=>recent(latestAction(n));
export function statusForNote(n){
  if(archived(n))return '已归档';
  if(latestAction(n)?.state==='repeat')return '再次遇到';
  if(confirmed(n)>=2)return confirmed(n)+' 个任务已确认有效';
  if(effective(n))return '已确认有效';
  if(distinct(used(n))>=2)return distinct(used(n))+' 个任务已尝试';
  return used(n).length?'已尝试':'';
}
export function changeText(n){
  const event=latestAction(n);
  if(!event)return '';
  const actor=agent(n)?'Agent':'你';
  const text=clean(guide(n)?.changes?.[event.key]||event.change||event.summary);
  const subject=/^(你|我|Agent|助手|用户)/i.test(text)?'':actor+(agent(n)?' ':'');
  return (event.state==='repeat'?'再次遇到 · ':'')+subject+text;
}
const byChange=(a,b)=>(latestAction(b)?.time||0)-(latestAction(a)?.time||0);
const heading=n=>!recent(n.events.at(-1))?'回顾一下':effective(n)?'试过有效':phase(n)==='repeat'?'再次遇到':
  latestAction(n)?'最近的变化':n.coaching.kind==='strength'?'值得保持':
  ['method','agentMethod'].includes(n.coaching.basis)?'可以试试':
  ['risk','agentRisk'].includes(n.coaching.basis)?'潜在风险':'最近值得注意';

// Keep a short, complete clause together when drawing the accent on a live title.
export function accentFor(title){
  const parts=title.split(/[，。！？：、；,!?：:]/u).map(s=>s.trim()).filter(Boolean);
  const last=parts.at(-1);
  if(!last)return '';
  const clause=parts.slice().reverse().find(p=>p.length>=4&&p.length<=12);
  if(clause)return clause;
  // Prefer the actionable part, keeping quoted text and word boundaries intact.
  const tail=last.match(/(?:放在|放进|保留|避免|确认|先看|先说|说清|检查|列出|核对|明确|指出|分清|看出|改成|需要|不要|别|让|更|才能|就能)(.{3,10})$/u);
  return tail?.[0]||last;
}
export function notebookGroups(notes){
  const visible=notes.filter(n=>!archived(n));
  const usedFamilies=new Set();
  function take(list,max){
    const out=[];
    for(const n of list){
      if(usedFamilies.has(family(n)))continue;
      out.push(n);usedFamilies.add(family(n));
      if(out.length===max)break;
    }
    return out;
  }
  // A useful reference can be found in the library without becoming a warning.
  const actionable=visible.filter(n=>!n.coaching.reference&&(!n.coaching.selfCheck||latestAction(n)));
  const pending=actionable.filter(n=>!n.earlier&&!effective(n)&&latestAction(n)?.state!=='applied');
  const fresh=pending.filter(n=>!n.events.length||recent(n.events.at(-1)));
  const pool=fresh.length?fresh:pending;
  const me=pool.filter(n=>!agent(n));
  const applied=actionable.filter(n=>!n.earlier&&recentChange(n)&&latestAction(n).state==='applied'&&
    ['agent','gap'].includes(n.coaching.basis)&&n.events.some(e=>e.state==='source'&&e.time<latestAction(n).time))
    .sort((a,b)=>used(b).length-used(a).length||byChange(a,b));
  const lead=pool.find(n=>phase(n)==='repeat')||me.find(n=>n.coaching.basis==='gap')||
    applied[0]||pool.find(n=>n.coaching.basis==='agent')||me.find(n=>n.coaching.basis==='method')||
    me[0]||pool[0]||actionable.find(effective)||actionable[0];
  if(lead)usedFamilies.add(family(lead));
  const changes=take(actionable.filter(recentChange).sort(byChange),3);
  const priority=n=>Number(recent(n.events.at(-1)))*4+Number(n.projects>1)*2+Number(n.coaching.basis==='agent');
  const agents=take(pending.filter(agent).sort((a,b)=>priority(b)-priority(a)),3);
  return {visible,lead,changes,agents};
}

export function createNotes({coachPortrait,esc,icon,mountChoice,closePicker,loadNotes,readEvent,confirmEvent,openReport,onDismiss}){
  // Keep the shared suggestion components in the canvas sidebar.
  const svg=name=>paths[name]?`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${paths[name]}"/></svg>`:icon(name);
  const label=(k,text)=>`<span class="cn-label ${meta[k][2]}">${svg(meta[k][1])}${esc(text||meta[k][0])}</span>`;
  const promptLabel=text=>`<span class="cn-label">${svg('chat')}${esc(text)}</span>`;
  const explanation=t=>esc(clean(t.why))+(t.impact?'<strong class="cn-impact">'+esc(clean(t.impact))+'</strong>':'');
  const advice=t=>(t.reason?'<span class="cn-reason">'+esc(t.reason)+'</span>':'')+
    '<blockquote>'+esc(t.prompt)+'</blockquote>'+
    (t.reason&&t.verify?'<span class="cn-pass"><b>验收</b>'+esc(t.verify)+'</span>':'');

  const dialog=document.createElement('dialog'),frame=document.createElement('div');
  dialog.id='coachNotes';dialog.setAttribute('aria-label','教练笔记');
  frame.className='window';dialog.append(frame);document.body.append(dialog);
  const $=s=>frame.querySelector(s);
  const pic=k=>`<img class="asset" alt="" src="assets/coach/${glyphs[k]}">`;
  const btn=(act,inner,cl='',attrs='')=>`<button type="button" class="${cl}" data-act="${act}" ${attrs}>${inner}</button>`;
  const pressed=v=>'aria-pressed="'+v+'"';
  const openButton=(n,inner,cl)=>btn('open',inner,cl,'data-id="'+esc(n.id)+'"');
  const copyButton=(n,hero=false)=>btn('copy',pic(hero?'copy':'duplicate')+(agent(n)?'复制规则':'复制提示词'),hero?'primary':'ghost','data-id="'+esc(n.id)+'"');
  let notes=[],projects=[],scope='',skipped=0,tab=0,cat=0,word='',current=null,scrollY=0;
  let generation=0,writing=false;
  const focus=el=>el?.focus({preventScroll:true});

  function header(){
    const names=projects.map(p=>`<option value="${esc(p.id)}" ${scope===p.id?'selected':''}>${esc(p.name)}</option>`).join('');
    const tools=current?'':`<select hidden aria-label="按项目筛选笔记"><option value="">全部项目</option>${names}</select>
      ${tab?'':btn('search',pic('search'),'icon','aria-label="搜索笔记"')}<span class="divider"></span>`;
    return `<div class="top"><img width="42" height="42" src="${coachPortrait}" alt="蕉你做事"><h1>教练笔记</h1>
      <div class="tools">${tools}${btn('close',pic('close'),'icon clear','aria-label="关闭教练笔记"')}</div></div>`;
  }
  function related(n){
    return notes.filter(other=>archived(n)===archived(other)&&family(other)===family(n));
  }
  function home({lead,changes,agents,visible}){
    if(!lead)return '<p class="empty">'+(visible.length?'暂时没有需要提醒的变化。可在「全部笔记」查看备用方法。':notes.length?'笔记已归档，可在「全部笔记」中查看。':'还没有可回顾的笔记。')+'</p>';
    const title=latestAction(lead)&&!effective(lead)?changeText(lead):guide(lead)?.focus||titleFor(lead);
    const accent=accentFor(title),i=title.lastIndexOf(accent);
    const marked=accent?esc(title.slice(0,i))+`<span class="mark${accent.length>12?' long':''}">${esc(accent)}<span class="ink" aria-hidden="true"></span></span>`+esc(title.slice(i+accent.length)):esc(title);
    const deck=(list,heading,kind,badge,text)=>list.length?`<article class="deck ${kind}"><h2>${badge}${heading}</h2>
      ${list.map(n=>openButton(n,'<strong>'+esc(text(n))+'</strong>'+pic('arrow'),'noteRow')).join('')}</article>`:'';
    const changed=latestAction(lead)?.state==='applied';
    const decks=deck(changes,changed?'其他变化':'最近的变化','m',badges.like,changeText)+deck(agents,'让 Agent 做得更好','l',badges.botbadge,titleFor);
    // Anchor one case in its consequence. Other cases belong in the method detail.
    const before=latestAction(lead)&&!effective(lead)&&lead.lesson?.before;
    const context=before?'之前 · '+clean(before):bodyFor(lead);
    return `<div class="scroll digest"><article class="hero"><div>
      <div class="state">${changed?badges.like:badges.alert}${esc(heading(lead))}</div>
      <h2>${marked}</h2><p>${esc(context)}</p><p class="hint">${esc(promptFor(lead))}</p>
      <div class="inline">${copyButton(lead,true)}${openButton(lead,'查看方法和原话'+pic('right'),'text')}</div>
      </div></article>${decks?'<div class="tiles">'+decks+'</div>':''}
      ${visible.some(effective)?btn('category','已验证有效'+pic('right'),'text','data-index="4"'):''}</div>`;
  }
  const matches=(e,term)=>[e.summary,e.excerpt,e.change].some(value=>value?.toLowerCase().includes(term));
  function results(){
    const term=word.trim().toLowerCase();
    const selected=notes.filter(n=>cat===5?archived(n):!archived(n)&&[true,!agent(n),agent(n),recentChange(n),effective(n)][cat]);
    if(cat===3)selected.sort(byChange);
    const shown=selected.filter(n=>!term||[titleFor(n),promptFor(n),bodyFor(n),projectsFor(n),guide(n)?.example,
      n.coaching.title,n.coaching.prompt,n.lesson?.before,n.practice?.criterion].some(s=>s?.toLowerCase().includes(term))||n.events.some(e=>matches(e,term)));
    if(!shown.length)return '<p class="empty">'+(term?'没有找到相关笔记':cat===4?'还没有确认有效的做法':cat===3?'近 30 天没有新的尝试或再次遇到的问题':'这里还没有笔记')+'</p>';
    return families(shown).map(group=>{
      const n=group[0],changed=latestAction(n);
      const [color,k]=changed?['mint','trend']:agent(n)?['','bot']:['sky','book'];
      const meta=[group.length>1?group.length+' 种用法':projectsFor(n),group.length===1?statusForNote(n):cat===4?'已确认有效':''].filter(Boolean).join(' · ');
      return openButton(n,`<span class="tile ${color}">${pic(k)}</span><span><strong>${esc(cat===3?changeText(n):titleFor(n))}</strong><small>${esc(meta)}</small></span><time>${date(cat===3?changed.time:n.events.at(-1).time)}</time>${pic('arrow')}`,'smallcard');
    }).join('');
  }

  function library(){
    return `<div class="scroll catalog"><div class="filters">
      ${categories.map((t,i)=>btn('category',t,'chip',pressed(i===cat)+' data-index="'+i+'"')).join('')}
      <label class="search">${pic('find')}<input type="search" placeholder="搜索标题、项目或原话" aria-label="搜索笔记" value="${esc(word)}"></label>
      </div><div class="results">${results()}</div></div>`;
  }
  function detail(n){
    const siblings=related(n);
    const examples=guide(n)?'<section class="uses"><h3>换个场景怎么用</h3>'+siblings.map(s=>{
      const text='<span>'+esc(guide(s).example)+'</span>'+(siblings.length>1&&statusForNote(s)?'<small>'+esc(statusForNote(s))+'</small>':'');
      return siblings.length===1?'<p>'+text+'</p>':btn('scenario',text+pic('right'),'scenario',pressed(n===s)+' data-id="'+esc(s.id)+'"');
    }).join('')+'</section>':'';
    const change=latestAction(n),before=clean(n.lesson?.before||n.coaching.why),after=clean(guide(n)?.changes?.[change?.key]||change?.change||change?.summary);
    const comparison=change&&before&&after&&before!==after&&n.events.some(e=>e.state==='source'&&e.time<change.time)?`<div class="pair"><div><small>之前</small><p>${esc(before)}</p></div>${pic('forward')}<div><small>${change.state==='repeat'?'再次遇到':'后来'}</small><p>${esc(after)}</p></div></div>`:'';
    const term=word.trim().toLowerCase();
    const events=n.events.map((event,index)=>({event,index}));
    if(term)events.sort((a,b)=>Number(matches(b.event,term))-Number(matches(a.event,term)));
    const rows=events.map(({event:e,index})=>`<details class="snippet" data-index="${index}">
      <summary><small>${date(e.time)} · ${esc(e.projectName)}</small><span>${esc(e.summary)}</span>${icon('down')}</summary>
      <div class="excerptBody"></div></details>`).join('');
    return `<div class="detailHead">${btn('back',pic('back')+(tab?'全部笔记':'成长回顾'),'text')}<small>#${esc(projectsFor(n))}</small></div>
      <div class="reading scroll"><div class="proof">${pic(agent(n)?'bot':'person')}${agent(n)?'改进 Agent':'给我的建议'}${statusForNote(n)?' · '+statusForNote(n):''}</div>
      <h2>${esc(titleFor(n))}</h2><p>${esc(bodyFor(n))}</p>${examples}${comparison}
      <div class="method"><div class="bar"><strong>${methodHeading(n)}</strong>${copyButton(n)}</div>
      <p>${esc(promptFor(n))}</p></div>
      ${guide(n)&&n.practice?'<p class="criterion"'+(provenRule(n)?' hidden':'')+'>本例检查项　'+esc(n.practice.criterion)+'</p>':''}<section class="excerpts"><h3>原话节选</h3>${rows}</section></div>`;
  }
  async function expand(row){
    const box=row.querySelector('.excerptBody'),n=current,e=n.events[Number(row.dataset.index)];
    if(!row.open||box.childElementCount)return;
    box.innerHTML='<p role="status">正在读取原话…</p>';
    try{
      const {lane,messages}=await readEvent(origin(n,e),e);
      if(!row.isConnected||n!==current)return;
      const chats=messages.map(m=>{
        const head=badges[(m.robot?'agent':'me')+(latestAction(n)?'2':'')];
        return `<div class="chat ${m.robot?'robot':'user'}">${head}<p><span class="sr">${m.robot?'Agent':'你'} </span>${esc(m.text)}</p></div>`;
      }).join('');
      const canConfirm=origin(n,e).active&&e.state==='applied';
      box.innerHTML=`<div class="chats"><div class="origin">
        ${btn('source',svg('chat')+'<span>'+esc(lane)+'</span>','lane','title="在画布中查看原话"')}
        <span class="nodes">${date(e.time)}</span></div>${chats}</div>
        <div class="confirm">${canConfirm?btn('confirm',icon('check')+(e.confirmed?'已确认有效 · 撤销':'这次确实有效'),'ghost',pressed(!!e.confirmed)):''}
        ${btn('full','查看完整建议'+pic('right'),'text')}</div>`;
    }catch(error){
      if(row.isConnected)box.innerHTML='<p role="alert">'+esc(error.message||'无法读取原话')+'</p>'+btn('retryExcerpt','重试','text');
    }
  }
  function draw(){
    const groups=notebookGroups(notes);
    const tabs=`<nav class="tabline" aria-label="教练笔记">${btn('home','成长回顾','',pressed(!tab))}${btn('library','全部笔记<small>'+families(groups.visible).length+'</small>','',pressed(!!tab))}</nav>`;
    const warning=skipped?'<small class="warning">有 '+skipped+' 个项目暂时无法读取</small>':'';
    frame.innerHTML=header()+'<div class="layout">'+(current?detail(current):tabs+warning+(tab?library():home(groups)))+'</div>';
    const select=$('select');
    if(select){
      mountChoice(select)();
      select.onchange=()=>{scope=select.value;cat=0;word='';void refresh();};
    }
    const input=$('input');
    if(input)input.oninput=()=>{
      word=input.value;$('.results').innerHTML=results();$('.scroll').scrollTop=0;
    };
  }
  async function refresh(target){
    const ticket=++generation;
    frame.innerHTML='<div class="empty" role="status">正在读取笔记…</div>';
    try{
      const data=await loadNotes(scope);
      if(ticket!==generation||!dialog.open)return;
      if(scope&&!data.projects.some(p=>p.id===scope)){scope='';return refresh();}
      ({notes,projects,skipped}=data);
      current=notes.find(n=>n.id===target?.id)||null;
      draw();
      if(current){
        const opened=target.expanded||[target.key];
        for(const row of frame.querySelectorAll('.snippet'))row.open=opened.includes(current.events[row.dataset.index].key);
        focus($('[data-act=back]'));
        $('.scroll').scrollTop=target.detailScroll||0;
        const index=current.events.findIndex(e=>e.key===target.key);
        const row=$('.snippet[data-index="'+index+'"]');
        row?.scrollIntoView({block:'nearest'});focus(row?.querySelector('summary'));
      }else focus($('.tabline [aria-pressed=true]')||$('[data-act=close]'));
    }catch(error){
      if(ticket===generation)frame.innerHTML='<div class="empty" role="alert"><p>'+esc(error.message)+'</p>'+btn('retry','重试','ghost')+btn('close','关闭','text')+'</div>';
    }
  }
  function show(target={}){
    tab=target.tab===1?1:0;cat=target.category||0;scope=target.scope||'';word=target.query||'';
    current=null;scrollY=target.scroll||0;
    if(!dialog.open)dialog.showModal();
    return refresh(target);
  }
  function hide(){
    generation++;closePicker();dialog.close();frame.replaceChildren();
    notes=[];projects=[];current=null;word='';
  }
  function dismiss(){hide();onDismiss();}
  function back(){
    if(!current)return dismiss();
    const id=current.id;current=null;draw();
    const list=$('.scroll');
    if(list)list.scrollTop=scrollY;
    focus([...frame.querySelectorAll('[data-act=open]')].find(b=>b.dataset.id===id)||$('.tabline [aria-pressed=true]'));
  }
  async function act(b){
    const {act:action,id,index}=b.dataset;
    if(action==='close')return dismiss();
    if(action==='back')return back();
    if(action==='retry')return refresh();
    if(action==='home'||action==='library'||action==='search'){
      tab=action==='home'?0:1;cat=0;word='';draw();
      return focus(action==='search'?$('input'):$('.tabline [aria-pressed=true]'));
    }
    if(action==='category'){
      cat=Number(index);tab=1;draw();return focus($('.chip[aria-pressed=true]'));
    }
    if(action==='scenario'){
      const next=related(current).find(n=>n.id===id);
      if(!next||next===current)return;
      const y=$('.scroll').scrollTop;
      current=next;draw();$('.scroll').scrollTop=y;focus($('.scenario[aria-pressed=true]'));return;
    }
    if(action==='open'){
      scrollY=$('.scroll').scrollTop;current=notes.find(n=>n.id===id);draw();return focus($('[data-act=back]'));
    }
    if(action==='copy'){
      const n=notes.find(n=>n.id===id),old=b.innerHTML;
      b.disabled=true;
      try{await navigator.clipboard.writeText(promptFor(n));b.textContent='已复制';}
      catch{b.textContent='请手动复制';}
      setTimeout(()=>{b.innerHTML=old;b.disabled=false;},1300);
      return;
    }
    const row=b.closest('.snippet');
    if(!row||!current)return;
    if(action==='retryExcerpt'){row.querySelector('.excerptBody').replaceChildren();return expand(row);}
    const e=current.events[row.dataset.index],source=origin(current,e);
    if(action==='source'||action==='full'){
      b.disabled=true;
      try{
        const expanded=[...frame.querySelectorAll('.snippet[open]')].map(r=>current.events[r.dataset.index].key);
        await openReport(source,action==='source'?e:null,{id:current.id,key:e.key,expanded,tab,category:cat,
          query:word,scroll:scrollY,detailScroll:$('.scroll').scrollTop,scope});
      }finally{b.disabled=false;}
    }
    if(action==='confirm'&&!writing){
      writing=true;b.disabled=true;
      try{
        await confirmEvent(source,e,!e.confirmed);e.confirmed=!e.confirmed;
        b.setAttribute('aria-pressed',String(e.confirmed));
        b.innerHTML=icon('check')+(e.confirmed?'已确认有效 · 撤销':'这次确实有效');
        if(row.isConnected&&current){
          const proof=$('.proof');
          proof.innerHTML=pic(agent(current)?'bot':'person')+(agent(current)?'改进 Agent':'给我的建议')+' · '+statusForNote(current);
          const badge=$('.scenario[aria-pressed=true] small');
          if(badge)badge.textContent=statusForNote(current);
          $('.method strong').textContent=methodHeading(current);
          $('.method p').textContent=promptFor(current);
          const criterion=$('.criterion');
          if(criterion)criterion.hidden=!!provenRule(current);
        }
      }finally{writing=false;b.disabled=false;}
    }
  }
  frame.addEventListener('toggle',e=>{if(e.target.matches('details.snippet')&&e.target.open)void expand(e.target);},true);
  frame.onclick=e=>{
    const b=e.target.closest('[data-act]');
    if(b)act(b).catch(error=>{
      if(!b.isConnected)return;
      const old=b.innerHTML;b.textContent=error.message||'请重试';
      setTimeout(()=>{b.innerHTML=old;},2200);
    });
  };
  dialog.oncancel=e=>{e.preventDefault();back();};
  dialog.onclick=e=>{if(e.target===dialog)dismiss();};
  return {show,hide,label,promptLabel,explanation,advice,get open(){return dialog.open;}};
}
