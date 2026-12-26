// Local, deterministic titles. Never change the prompt sent to the model.
function shorten(text, limit = 24) {
  const chars = Array.from(text);
  return chars.length <= limit ? text : chars.slice(0,limit-1).join('') + '…';
}

function expansionTitle(text) {
  const target = text.match(/(?:目标画幅|最终画幅|目标宽高比)\s*(\d+)\s*([×x:：])\s*(\d+)/);
  if (!target || !/扩图/.test(text.slice(0,60))) return '';
  const [,w,separator,h] = target;
  const shape = +w > +h ? '横版' : +w < +h ? '竖版' : '方形';
  if (/[:：]/.test(separator)) return shape+'整体扩图 · '+w+':'+h;
  const margins = text.match(/新增范围为([^。\n]+)/);
  let sides = margins?.[1].match(/[左右上下](?=\d+\s*px)/g)?.join('');
  const old = text.match(/原图 (\d+) × (\d+) 位于左起 (\d+)、上起 (\d+)/);
  if (!sides && old) {
    const [,width,height,x,y] = old.map(Number);
    sides = [x,w-x-width,y,h-y-height].map((n,i)=>n>0?'左右上下'[i]:'').join('');
  }
  const direction = sides?.length===4 ? '四向' : sides?.length===1 ? '向'+sides : sides || '';
  return shape+direction+'扩图 · '+w+' × '+h;
}

function topic(prompt) {
  const text = prompt.trim().slice(0,4096).split('\n\n图片标注评论：')[0];
  const expansion = expansionTitle(text);
  if (expansion) return expansion;
  const edit = text.startsWith('请使用图像生成工具，根据第一张原图和第二张编辑参考图完成修改');
  const lines = text.split('\n').filter(line=>!edit || !/^(请使用图像生成工具，|手绘标注指示|矩形和文字标注用于)/.test(line));
  const cleaned = lines.join(' ').replace(/\s+/g,' ').replace(/评论 \d+（左起 [^）]+）：/g,'')
    .replace(/第\s*(\d+)\s*张参考图\s*/g,'图$1').trim();
  const copy = cleaned.match(/(?:文案|文字|标题)(?:改成|换成|替换为|改为|为)\s*[“「『"]([^”」』"]+)[”」』"]/);
  if (copy) return shorten((/字体|字形/.test(cleaned)?'字体设计':'文案替换')+' · '+copy[1]);
  // Skip leading reference/setup clauses only when there is an actionable request.
  const clauses = cleaned.split(/[，,。！？；]/).map(part=>part.trim()).filter(Boolean);
  const first = clauses.findIndex(part=>/^(?:请|帮我|你帮我)?(?:调整|修改|替换|去掉|移除|改成|整理|分析|生成|设计|优化|把)/.test(part));
  const start = first>0 && clauses.slice(0,first).every(part=>/^(?:图\d+|参考|请参考|基于|按照|保持)/.test(part)) ? first : 0;
  const main = clauses.slice(start,start+2).join('，')
    .replace(/^(?:我需要你|请你|请|你帮我|帮我|麻烦你|我要做一个|我想要)+\s*/,'')
    .replace(/^(调整|分析|修改|设计|优化|整理)一下/,'$1')
    .replace(/^(?:和谐|自然)[地得]?融入(?:一点|一些)?(.+?)进去$/,'融入$1')
    .replace(/^(?:生成|绘制)(?:一张|一个|一幅)/,'')
    .replace(/^(?:把|将)?(?:这个|这张)?([^，图]{1,12})图\d+[^，]{0,20}?(?:融入|融合到)到?图\d+(?:的设计)?中?/,'$1融合')
    .replace(/，(?:给我)?(?:输出|生成)(\d+)[版个种]方案$/,' · $1 版')
    .replace(/(?:帮我)?生成(\d+)(?:版|个|种)(?:不同的)?变体(?:，.*)?$/,' · $1 版变体');
  return shorten(main || (edit?'图片修改':cleaned) || '新对话');
}

export function threadTitle(prompt, kind='new') {
  return topic(prompt) + (kind==='branch'?' · 分支':kind==='redo'?' · 重做分支':'');
}

// Only reinterpret a legacy name when it exactly reproduces the old generator.
// The persisted name (and the rename form) remain untouched.
export function displayedTitles(lanes) {
  const titles = new Map(), counts = new Map(), automatic = new Set();
  for (const lane of lanes) {
    let title = lane.title;
    if (lane.kind==='real' && title && (lane.startTurn || /^((画布|重做)分支|画布) · /.test(title))) {
      const prefix = /^(画布分支|画布|重做分支) · /.exec(title);
      const node = lane.nodes.find(n=>n.kind==='inputText' && (!lane.startTurn || n.turnId===lane.startTurn));
      const prompt = node?.prompt || '';
      if (prompt) {
        const kind = prefix?.[1]==='重做分支' || title.endsWith(' · 重做分支') ? 'redo' :
          prefix?.[1]==='画布分支' || lane.parent || title.endsWith(' · 分支') ? 'branch' : 'new';
        const generated = threadTitle(prompt,kind);
        const legacy = !prefix ? '' : kind==='redo' ? prompt.slice(0,32) :
          Array.from(prompt.trim().replace(/\s+/g,' ')).slice(0,48).join('');
        if (title===generated || (prefix && title===prefix[0]+legacy)) {
          automatic.add(lane);
          title=generated;
        }
      }
    }
    titles.set(lane,title);
  }
  const parents = new Map([...automatic].filter(l=>l.parent).map(l=>[l.parent,null]));
  if (parents.size) for (const lane of lanes) {
    for (const node of lane.nodes) if (parents.has(node.id)) parents.set(node.id,lane);
  }
  for (const lane of lanes) {
    const parent = parents.get(lane.parent);
    let title = titles.get(lane);
    if (automatic.has(lane) && parent && title.endsWith(' · 分支')) {
      title += '自 '+shorten(titles.get(parent).split(' · 分支')[0],12);
      titles.set(lane,title);
    }
    counts.set(title,(counts.get(title)||0)+1);
  }
  for (const lane of automatic) {
    const title = titles.get(lane);
    if (counts.get(title)>1 && lane.code) titles.set(lane,title+' · '+lane.code);
  }
  return titles;
}
