// Place a classic scrollbar in the menu's inset without shortening its rows.
export function alignPickerRows(scroller){
  const width=Math.max(0,scroller.offsetWidth-scroller.clientWidth-2*scroller.clientLeft);
  scroller.style.setProperty('--picker-scrollbar-width',width+'px');
}

// Keep the editor's caret and selection in the textarea while navigating suggestions.
export function attachSkillPicker({input,menu,choices,motion,getContext,load,onPick}){
  let session=null, matches=[], active=-1, composing=false;

  function token(){
    const caret=input.selectionStart;
    if(caret!==input.selectionEnd)return null;
    const prefix=input.value.slice(0,caret);
    const match=prefix.match(/(?:^|[^\w$\\])([$@])([\p{L}\p{N}_:.\-]*)$/u);
    if(!match)return null;
    const suffix=input.value.slice(caret).match(/^[\p{L}\p{N}_:.\-]*/u)[0];
    return {start:caret-match[2].length-1,end:caret+suffix.length,query:match[2].toLowerCase(),trigger:match[1]};
  }
  function close(){
    session=null;matches=[];active=-1;motion.set(false);
    input.removeAttribute('aria-activedescendant');
  }
  function position(){
    if(menu.hidden)return;
    const rect=input.getBoundingClientRect(),gap=6,edge=8;
    const above=rect.top-edge-gap,below=innerHeight-rect.bottom-edge-gap;
    const height=choices.scrollHeight+menu.offsetHeight-choices.clientHeight;
    const up=above>=Math.min(280,height)||above>below;
    menu.dataset.direction=up?'up':'down';
    menu.style.width=Math.min(innerWidth-2*edge,rect.width)+'px';
    menu.style.maxHeight=Math.max(0,Math.min(280,up?above:below))+'px';
    alignPickerRows(choices);
    menu.style.left=Math.min(Math.max(edge,rect.left),innerWidth-menu.offsetWidth-edge)+'px';
    menu.style.top=(up?rect.top-gap-menu.offsetHeight:rect.bottom+gap)+'px';
  }
  function highlight(index,scroll){
    if(!matches.length)return;
    choices.children[active]?.setAttribute('aria-selected','false');
    active=index;
    const row=choices.children[index];row.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',row.id);
    if(scroll)row.scrollIntoView({block:'nearest'});
  }
  function draw(query){
    matches=(session.rows||[]).filter(s=>!query||[s.name,s.label,s.description,s.source].some(v=>v?.toLowerCase().includes(query)));
    active=-1;input.removeAttribute('aria-activedescendant');
    const previous=new Map([...choices.children].map(row=>[row.suggestion,row]));
    if(!matches.length){
      const message=previous.get(undefined)||document.createElement('div');message.className='skill-status';
      previous.delete(undefined);
      message.textContent=session.error||(!session.rows?'正在读取…':'没有匹配项');
      if(!message.isConnected)choices.append(message);
    }
    matches.forEach((s,index)=>{
      const row=previous.get(s)||document.createElement('div');row.className='skill-option';row.id='skill-option-'+index;
      row.setAttribute('role','option');row.setAttribute('aria-selected','false');row.dataset.index=index;
      if(!previous.delete(s)){
        row.suggestion=s;
        if(s.image){const thumb=new Image();thumb.src=s.image;thumb.alt='';row.append(thumb);}
        for(const [tag,value] of [['strong',s.label],['span',s.description],['small',s.source]]){
          const el=document.createElement(tag);el.textContent=value;row.append(el);
        }
        row.title=s.name+' · '+s.description;
      }
      if(choices.children[index]!==row)choices.insertBefore(row,choices.children[index]||null);
    });
    for(const row of previous.values())row.remove();
    menu.hidden=false;choices.scrollTop=0;highlight(0,false);position();
    if(!motion.isOpen)motion.set(true);
    else motion.refreshRows();
  }
  function update(){
    const t=token(), ctx=t&&getContext(t.trigger);
    if(!t||!ctx||composing||input!==document.activeElement){close();return;}
    if(!session||ctx.key!==session.key){
      const pending=session={key:ctx.key};
      menu.dataset.trigger=t.trigger;
      menu.setAttribute('aria-label',t.trigger==='@'?'参考素材':'本机技能');
      load(ctx).then(rows=>{pending.rows=rows;}).catch(()=>{pending.error='列表读取失败，请重试';}).finally(()=>{
        if(session===pending)update();
      });
    }
    draw(t.query);
  }
  function choose(index){
    const t=token(),skill=matches[index];
    if(!skill||!t)return;
    const adjacent=t.trigger==='@'&&/(?:^|[^\w$\\])@[\p{L}\p{N}_:.\-]+ $/u.test(input.value.slice(0,t.start));
    const gap=adjacent?'  ':'';
    const insert=gap+t.trigger+skill.name+' ';
    if(input.maxLength>=0&&input.value.length-t.end+t.start+insert.length>input.maxLength)return;
    input.setRangeText(insert,t.start,t.end,'end');
    close();onPick(skill,t.trigger,t.start+gap.length);input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  input.addEventListener('input',update);
  input.addEventListener('click',update);
  input.addEventListener('blur',close);
  input.addEventListener('compositionstart',()=>{composing=true;close();});
  input.addEventListener('compositionend',()=>{composing=false;update();});
  input.addEventListener('keyup',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key))update();});
  input.addEventListener('keydown',e=>{
    if(!motion.isOpen||e.isComposing||composing||e.metaKey||e.ctrlKey||e.altKey)return;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return;}
    if(!matches.length)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();highlight((active+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length,true);
    }else if(e.key==='Enter'||(e.key==='Tab'&&!e.shiftKey)){
      e.preventDefault();choose(active);
    }
  });
  menu.addEventListener('pointerdown',e=>{if(e.target.closest('[role=option]'))e.preventDefault();});
  menu.addEventListener('click',e=>{const row=e.target.closest('[role=option]');if(row)choose(Number(row.dataset.index));});
  return {close,position};
}

export function mentionsSkill(text,name){
  for(let at=text.indexOf('$'+name);at>=0;at=text.indexOf('$'+name,at+1)){
    if(!/[\w$\\]/.test(text[at-1]||'')&&!/[\w:.\-]/.test(text[at+name.length+1]||''))return true;
  }
  return false;
}
