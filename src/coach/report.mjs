import {cases,laneName} from './fixtures.mjs';

const pairs=n=>n*(n-1)/2;
export function evaluate(report,data){
  const expected=new Map(cases.map(([code],i)=>[laneName(i),code]));
  const actual=new Map(),mismatches=[],unattributed=[];
  const labels=['scope','anchor','refs'];
  let resolved=0,total=0,correctPairs=0,merged=0,detected=0,falseAlarms=0;
  const messages=new Map(data.tasks.flatMap(t=>t.messages.map(m=>[m.messageId,m])));
  for(const item of [...report.issues,...report.bestPractices,...report.unresolved,...report.exploration]){
    const counts=new Map();
    for(const row of item.evidence){
      const lane=report.citations[row.requestIds[0]].laneId;
      actual.set(lane,item.code);
      counts.set(expected.get(lane),(counts.get(expected.get(lane))||0)+1);
      if(item.section==='unresolved')unattributed.push(lane);
      if(item.section==='issues'&&expected.get(lane)==='exploration')falseAlarms++;
      for(const id of [...row.requestIds,...row.responseIds,...row.feedbackIds]){
        total++;
        const c=report.citations[id];
        if(c.taskId===row.taskId&&c.contentHash===data.index[id]?.contentHash&&
          c.nodeId===data.index[id]?.nodeId&&messages.get(id)?.text===c.text)resolved++;
      }
    }
    if(item.section==='issues'){
      merged+=pairs(item.events);
      for(const n of counts.values())correctPairs+=pairs(n);
    }
  }
  for(const [lane,code] of expected){
    const result=actual.get(lane)||'neutral';
    if(code!==result)mismatches.push({lane,expected:code,result});
    else if(labels.includes(code))detected++;
  }
  return {samples:cases.length,resolved:[resolved,total],merged:[correctPairs,merged],
    detected:[detected,cases.filter(([c])=>labels.includes(c)).length],
    falseAlarms:[falseAlarms,cases.filter(([c])=>c==='exploration').length],mismatches,unattributed,
    humanReview:null};
}

// Render historical content only as code spans. Keep delimiters and controls out.
const literal=s=>'` '+String(s).replace(/`/g,'ˋ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ')+' `';
const ratio=([a,b])=>b?a+' / '+b:'样本不足';
export function reviewSheet(data){
  const lines=['# 合成案例 · 独立复核表',
    '建议先读对话，独立填写后再对照报告。所有案例均为合成文本，未提供图片、文件和日志。',
    '可选分类包括指令偏差、正常探索、歧义、工具或模型限制待核实、有效做法、证据不足、无明确结论。请区分用户反馈、Agent 自述和独立验证，列出能够支持判断的节点号。'];
  for(const task of data.tasks){
    lines.push('## '+literal(data.index[task.messages[0].messageId].laneId),
      task.messages.map(m=>'- '+(m.role==='user'?'用户':'Agent')+'　'+literal(m.text)+'　'+literal(data.index[m.messageId].nodeId)).join('\n'),
      '分类 ____　证据编号 ____　归因 ____　同类案例 ____　纠正次数 ____　缺少的证据 ____');
  }
  return lines.join('\n\n')+'\n';
}
export function markdown(r){
  const {preview:p,quality:q}=r;
  const lines=['# 创作洞察 · V0.1 合成复盘',
    '> 本地规则模拟 · 无真实对话 · 未调用真实模型 · 未查看图片、文件或运行日志',
    '## 这次可以试什么',
    r.issues.length?'最常见的偏差是「'+r.issues[0].title+'」。'+r.issues[0].suggestion.action:'没有足够证据列出正式问题。',
    '合成工程全时段，共 '+p.sessions+' 个会话、'+p.turns+' 轮、'+p.tasks+' 个任务。完成 '+(p.tasks-r.skipped.length)+' 个，跳过 '+r.skipped.length+' 个。'+
    '以下次数仅描述测试样本，不能推断你的使用习惯。'];
  const ref=id=>{
    const c=r.citations[id];
    return literal(c.text)+'　'+literal(c.nodeId);
  };
  function quote(row){
    return ['需求　'+row.requestIds.map(ref).join(' '),'回复　'+row.responseIds.map(ref).join(' '),
      '反馈　'+(row.feedbackIds.map(ref).join('\n  - ')||'无后续反馈，结果未知')].map(s=>'- '+s).join('\n');
  }
  for(const [i,item] of r.issues.slice(0,3).entries()){
    lines.push('## '+(i+1)+' · '+item.title,
      '**Agent 执行偏差 · 可信度中**　'+item.tasks+' 个任务，'+item.events+' 个事件，'+item.corrections+' 次纠正。涉及 '+item.evidence.map(e=>literal(r.citations[e.requestIds[0]].laneId)).join('、')+'。',
      item.observation+item.uncertainty,quote(item.evidence[0]),
      '**下次做法**　'+item.suggestion.action,'**验收**　'+item.suggestion.check);
  }
  lines.push('## 可以复用的做法');
  for(const item of r.bestPractices)lines.push('### '+item.title+' · '+item.tasks+' 个任务',
    item.observation+item.uncertainty,quote(item.evidence[0]),'**可复制**　'+item.suggestion.action,'**验收**　'+item.suggestion.check);
  lines.push('## 待核实 · 不计入执行偏差');
  for(const item of r.unresolved)lines.push('**'+item.title+'**　'+item.tasks+' 个任务'+
    (item.corrections?'，'+item.events+' 个事件，'+item.corrections+' 次反馈':'')+'。'+item.uncertainty+item.suggestion.action,
    quote(item.evidence[0]));
  lines.push('## 覆盖与局限',
    '按消息节点计，纳入 '+p.messages+' 条、脱敏正文 '+p.characters+' 字符。排除 '+p.excluded+' 条非分析内容、'+p.running+' 条运行中记录、'+p.duplicates+' 条重复记录。缺时间 '+p.missingTime+' 条，不完整 '+p.incomplete+' 条（含缺附件 '+p.missingMedia+' 条）。',
    '另有 '+r.exploration.reduce((n,x)=>n+x.tasks,0)+' 个探索任务，'+r.ordinary.length+' 个未发现可靠信号的任务。未回复、进度询问和 Agent 自述测试通过均不视为满意。',
    '每句引文后的编号对应合成节点。在 [结构化报告](./report.json) 或 [标准化样本](./sample.json) 中搜索节点编号可核对原文。');
  for(const s of r.skipped)lines.push(literal(s.taskId)+'　'+s.reason);
  if(q)lines.push('## 测试说明',
    '以下为 '+q.samples+' 个自编样例与预设答案的机械比对，样例也用于设计规则。缺少独立人工标注，无法据此确认语义证据有效率、虚构案例数或真实模型质量。',
    '| 指标 | 命中 / 分母 |\n|---|---:|\n'+
      [['引用可定位且正文一致',q.resolved],['正确归并的问题事件对',q.merged],['识别明确偏差',q.detected],['探索误判为偏差',q.falseAlarms]]
      .map(([name,count])=>'| '+name+' | '+ratio(count)+' |').join('\n'),
    '误判或漏判　'+(q.mismatches.length?literal(JSON.stringify(q.mismatches)):'预设标签中未发现')+'。未归因　'+q.unattributed.join('、')+'。');
  return lines.join('\n\n')+'\n';
}
