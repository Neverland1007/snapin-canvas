// A family links examples for reading. Only an exact method owns feedback and outcomes.
import {digest} from './data.mjs';
export const familyOf=n=>n.coaching.transfer?.family||
  (n.practice?digest([n.coaching.audience,n.practice.method,n.practice.criterion]):undefined);

// A preventive check can be shown without treating it as an observed mistake.
export const canSelfCheck=t=>t.audience==='agent'&&t.action==='check'&&
  ['agentMethod','agentRisk'].includes(t.basis)&&!!t.verify?.trim()&&!!t.practice?.criterion;
