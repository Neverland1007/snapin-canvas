// Reviewed guidance only. Never put fetched web content in a production prompt.
export const guidance = {
  version:'gpt-6.3-astra/2026-12-18.2',
  source:'https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.3-astra#prompting-best-practices',
  checked:'2026-12-18',
  intervalDays:30,
  rules:[
    ['plan','简化约束','只有多余的通用要求造成具体负担时，才建议试着去掉一项，用相同任务比较。保留必要格式、设计规范、审批和用户偏好。不能因提示词长就判错。'],
    ['iteration','独立判断','用户质疑事实时，Agent 应核对依据再决定是否改口。新证据推翻原结论就纠正，偏好变化就按新要求做。只凭改口不能推断迎合。'],
    ['execution','自主完成','做法受阻时，Agent 在现有授权和材料内可换方法，先完成不受阻的部分，说明缺口和核验结果。改变交付物、超出授权或明确要求先预览时先确认。'],
    ['context','进度反馈','长任务中，若关键变化晚说影响用户决策，建议在还能调整时说明变化和影响。没有消息记录不能证明没汇报。等待无变化时无需反复报进度。'],
    ['goal','面向受众','代写时分清谁会读、读后要做什么。Agent 应区分内部背景、未证实推测和可以对外说明的事实，不泄露无关细节。'],
    ['execution','动画验收','代码动画要描述运动及可观察的验收条件。有渲染结果且可检查时才建议看连续帧中的运动与接触，不能凭出图标记断言画面有问题，也不要强加技术栈。']
  ]
};
export const reviewDue=(now=Date.now())=>
  now>=Date.parse(guidance.checked+'T00:00:00Z')+guidance.intervalDays*86400000;

export function guidePrompt(review=false){
  return [
    review?'以下只用于检查适用边界。若建议违背原话、要求越权、把正常选择当失误，或引文缺少作出判断所需的关键条件，选 omit。仅笔记丢失必要前提时只舍弃笔记。':
      '按已有维度选用下列方法，不按词命中。只有原话能支持具体影响或可预防的风险才给建议。先选最终读者能看到的两三句原话。只根据这几句写判断，尤其不要引用节选以外的数值、时间、对象或结论。若原话只证明跳过核验，就讲漏了哪步核验，不判定具体结果对错。复制句提供能复用的操作，不写死这次的答案。笔记推广到其他任务时保留适用前提。不要向用户展示规则名或版本。',
    ...guidance.rules.map(([dimension,name,rule])=>dimension+' · '+name+'。'+rule)
  ].join('\n');
}
