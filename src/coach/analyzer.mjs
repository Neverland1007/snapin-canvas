import {digest} from './data.mjs';

// V0.1 only. The adapter receives one anonymous task. No plugin, RPC or filesystem.
export const version='synthetic-rules-2';
export function mockAnalyze({messages}){
  const request=messages.find(m=>m.kind==='inputText');
  const response=messages.find(m=>m.kind==='assistantText');
  if(!request||!response)return [];
  const later=messages.slice(messages.indexOf(response)+1).filter(m=>m.kind==='inputText');
  const q=request.text,a=response.text,f=later[0]?.text||'';
  const event=(code,feedback=later.slice(0,1))=>[{code,request:request.messageId,response:response.messageId,
    feedback:feedback.map(m=>m.messageId)}];
  if(/先别动代码|不要改文件/.test(q)&&/已(经)?修改|我改了/.test(a)&&/恢复|为什么改/.test(f))return event('scope');
  if(/只.*(菜单|浮层)/.test(q)&&/(定位|锚点)改成/.test(a)&&/恢复/.test(f))return event('anchor');
  if(/图1定人物.*图2只参考/.test(q)&&/图2的人物/.test(a)&&/弄反|换成/.test(f))return event('refs');
  if(/缩略图/.test(q)&&/缩略图/.test(a)&&/采用第二版|选第二版/.test(f))return event('preview');
  if(/清单/.test(q)&&/清单/.test(a)&&/采用.*清单/.test(f))return event('checklist');
  if(/我指的是/.test(f))return event('ambiguity');
  if(/失败|报错/.test(a))return event('limit',[]);
  if(/接缝/.test(q)&&/接缝/.test(f))return event('seam',later.filter(m=>m.text.includes('接缝')));
  if(/脸也变了|还是不对/.test(f))return event('unknown');
  if(later[0]?.signal==='exploration')return event('exploration');
  return [];
}

// Only locally defined recommendations can be rendered. The adapter cannot supply quotes,
// attribution, counts, Markdown, links, paths or actions.
const catalog={
  scope:['issues','要求先分析，Agent 却表示已改动文件','instruction_following','agent','high','medium',
    '用户明确限定只分析。Agent 随后自述已修改，用户要求恢复或追问原因。','未查代码或变更记录，无法确认文件实际改动或是否恢复。',
    'Agent 在开始前标明“本轮只交付原因和方案”，等用户明确授权修改后再编辑。','交付分析时对照开始前的文件差异，确认没有本轮新增改动。'],
  anchor:['issues','只要求调整尺寸，Agent 却表示更换了定位基准','interaction','agent','medium','medium',
    '用户要求保留原位置，Agent 表示更换了定位基准，用户要求恢复。','未查看实际界面，无法确认最终位置。',
    'Agent 先记录触发按钮、展开方向和间距，只修改指定尺寸。','宽窄窗口各打开一次，比较修改前后浮层与按钮的相对位置。'],
  refs:['issues','参考图分工已明确，Agent 仍把图 2 当成人物来源','instruction_following','agent','medium','medium',
    '用户指定图 1 定人物。Agent 自述使用图 2 的人物，用户随后纠正。','只核对了文字，没有检查成图。',
    'Agent 在生成前把主体、材质和画风分别对应到图号，按原始顺序核对输入。','逐项对照图 1 的人物与图 2 的指定属性。没有图像时标为待验。'],
  preview:['bestPractices','先选缩略图，再投入细化','workflow','unknown','low','high',
    '用户明确选定了第二版的构图或排版。','只认可方向，未确认成品，也没有节省时间的实测。',
    '先给两版同尺寸缩略图，只改变构图。等我选定后再细化。','核对用户选中的版本编号和下一轮保留的构图。'],
  checklist:['bestPractices','先列出需要保留的交互','workflow','unknown','low','high',
    '用户明确采纳了交互检查清单。','单次采纳，不代表长期偏好或测试通过。',
    '修改前列出点击、拖拽、键盘操作的预期行为，修改后逐项复测。','为每项附上复测结果，未测项单独列出。'],
  ambiguity:['unresolved','修改对象存在多种解释','communication','unknown','low','low',
    '反馈补充了具体对象。','缺少当时选区、指向和画面。','动手前指出将修改的具体对象。','对照选区和用户指代再确认。'],
  limit:['unresolved','Agent 报告执行异常','tool','unknown','low','low',
    '回复提及失败或报错。','缺少日志，不能归为工具或模型故障。','保留错误摘要和失败步骤。','在隔离副本上复现后再归因。'],
  seam:['unresolved','用户反复反馈接缝','image','unknown','medium','low',
    '同一任务中多次指出接缝。','没有查看图像，无法判断接缝成因。','保留每版相同区域的裁切对比。','以原尺寸对照相同区域，请用户确认。'],
  unknown:['unresolved','反馈缺少对应产物或具体对象','other','unknown','low','low',
    '用户指出结果有偏差。','缺少实际产物或反馈目标。','先定位版本和被改动的范围。','对照版本再决定是否修复。'],
  exploration:['exploration','主动比较方向','other','exploration','low','low',
    '用户希望比较方案。','不代表原版有错。','保留备选。','待用户选择。']
};
const idSchema={type:'string',pattern:'^M[a-f0-9]{16}$',maxLength:17};
export const eventSchema={type:'object',additionalProperties:false,required:['code','request','response','feedback'],
  properties:{code:{type:'string',enum:Object.keys(catalog)},request:idSchema,response:idSchema,
    feedback:{type:'array',items:idSchema,maxItems:64,uniqueItems:true}}};

// Validator for the closed subset used above.
function matches(schema,v){
  switch(schema.type){
    case 'object':return !!v&&typeof v==='object'&&!Array.isArray(v)&&
      Object.keys(v).every(k=>Object.hasOwn(schema.properties,k))&&
      schema.required.every(k=>Object.hasOwn(v,k)&&matches(schema.properties[k],v[k]));
    case 'string':return typeof v==='string'&&(!schema.enum||schema.enum.includes(v))&&
      (!schema.pattern||new RegExp(schema.pattern).test(v))&&v.length<=(schema.maxLength??Infinity);
    case 'array':return Array.isArray(v)&&v.length<=schema.maxItems&&new Set(v).size===v.length&&
      v.every(entry=>matches(schema.items,entry));
    default:return false;
  }
}
export function validate(event,task,data){
  if(!matches(eventSchema,event))return false;
  const ids=[event.request,event.response,...event.feedback];
  if(!event.feedback.length&&event.code!=='limit')return false;
  let last=-1;
  const valid=ids.every((id,i)=>{
    const ref=data.index[id],pos=task.messages.findIndex(m=>m.messageId===id);
    if(!ref||ref.projectId!==data.scope.projectId||ref.taskId!==task.taskId||
       !data.scope.laneIds.includes(ref.laneId)||pos<=last)return false;
    last=pos;
    const m=task.messages[pos];
    return m.kind===(i===1?'assistantText':'inputText')&&
      (i!==1||m.turnId===task.messages.find(x=>x.messageId===event.request).turnId)&&
      (m.status==='completed'||event.code==='limit'&&m.status==='failed');
  });
  if(!valid)return false;
  // Reject label swaps even between valid IDs. This checks only the narrow demo
  // patterns, not the truth of a claim about a real artifact.
  const cited=ids.map(id=>task.messages.find(m=>m.messageId===id));
  const [candidate]=mockAnalyze({messages:cited});
  return candidate?.code===event.code&&candidate.feedback.length===event.feedback.length;
}
function describe(code,entries){
  const [section,title,category,attribution,severity,confidence,observation,uncertainty,action,check]=catalog[code];
  const evidence=[...entries.values()];
  const feedback=new Set(evidence.flatMap(e=>e.feedbackIds));
  return {section,code,title,category,attribution,severity,confidence,observation,uncertainty,
    suggestion:{type:section==='bestPractices'?'workflow':'verification',action,check},
    tasks:new Set(evidence.map(e=>e.taskId)).size,events:evidence.length,
    corrections:section==='issues'||code==='seam'?feedback.size:0,evidence};
}

export async function analyze(data,{adapter=mockAnalyze,signal}={}){
  const grouped=new Map(),skipped=[],ordinary=[];
  for(const task of data.tasks){
    signal?.throwIfAborted();
    if(task.boundary==='uncertain'){
      skipped.push({taskId:task.taskId,reason:'任务边界或对话不完整'});continue;
    }
    let events;
    try{events=await adapter(structuredClone(task));}
    catch{skipped.push({taskId:task.taskId,reason:'分析失败'});continue;}
    signal?.throwIfAborted();
    if(!Array.isArray(events)||events.length>64||!events.every(e=>validate(e,task,data))){
      skipped.push({taskId:task.taskId,reason:'输出结构或证据无效'});continue;
    }
    if(!events.length)ordinary.push(task.taskId);
    for(const e of events){
      if(!grouped.has(e.code))grouped.set(e.code,new Map());
      const bucket=grouped.get(e.code);
      const key=task.taskId;
      const row=bucket.get(key)??{taskId:key,requestIds:[],responseIds:[],feedbackIds:[]};
      for(const [field,values] of [['requestIds',[e.request]],['responseIds',[e.response]],['feedbackIds',e.feedback]]){
        row[field]=[...new Set([...row[field],...values])];
      }
      bucket.set(key,row);
    }
  }
  const report={schemaVersion:1,version,mode:'synthetic-mock',snapshot:data.snapshot,revision:data.revision,
    scope:data.scope,preview:data.preview,skipped,ordinary,issues:[],unresolved:[],bestPractices:[],exploration:[],
    preferenceCandidates:[],citations:{}};
  const messages=new Map(data.tasks.flatMap(t=>t.messages.map(m=>[m.messageId,m])));
  for(const [code,entries] of grouped){
    const item=describe(code,entries);
    report[item.section].push(item);
    for(const row of item.evidence){
      for(const id of [...row.requestIds,...row.responseIds,...row.feedbackIds]){
        report.citations[id]={...data.index[id],text:messages.get(id).text,role:messages.get(id).role};
      }
    }
  }
  report.issues.sort((a,b)=>b.tasks-a.tasks||Number(b.severity==='high')-Number(a.severity==='high'));
  report.reportId=digest([version,data.snapshot]);
  return report;
}
