// Lives outside the transformed canvas, with its own keyboard and focus scope.
export function mountComposerTools({api,draft,canAttach,attach,notice,changed,beforeOpen,closeNested,attachMenuMotion,sliderSpring,advance}){
  const $=id=>document.getElementById(id);
  const add=$('draftAdd'),tools=$('draftTools'),sources=$('draftSources'),plugins=$('draftPlugins');
  const effort=$('modelChoice'),pop=$('effortPop'),range=$('effortRange'),options=$('textEffort');
  const input=$('prompt'),badge=$('draftMode'),dialog=$('draftAction');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const motions=new Map([tools,sources].map(menu=>[menu,attachMenuMotion({
    menu,anchor:add,rowSelector:'.tool-heading,button,#draftPlugins p',radius:'18px',
    opensUp:()=>menu.dataset.direction==='up',hideAtOrigin:()=>true,
    rowViewport:menu,rowTiming:{delay:30,stagger:20}
  })]));
  let panel,anchor,owner,pluginLoad;
  function close(focus=false){
    if(!panel)return;
    if(panel===pop){
      closeNested();endDrag();resetSlider();panel.hidden=true;
    }else motions.get(panel).set(false);
    anchor.setAttribute('aria-expanded','false');
    if(focus)anchor.focus({preventScroll:true});
    panel=anchor=owner=null;
  }
  function position(){
    if(!panel)return;
    const r=anchor.getBoundingClientRect();
    if(owner!==draft()||!r.width||$('composer').hidden)return close();
    const top=r.top-14,bottom=innerHeight-r.bottom-14;
    const up=top>=(panel===pop?98:320)||top>=bottom;
    panel.style.maxHeight=Math.max(0,Math.min(panel===pop?110:320,up?top:bottom))+'px';
    const left=panel===pop?r.left+(r.width-panel.offsetWidth)/2:r.left;
    panel.style.left=Math.max(8,Math.min(left,innerWidth-panel.offsetWidth-8))+'px';
    panel.style.top=(up?r.top-panel.offsetHeight-6:r.bottom+6)+'px';
    panel.dataset.direction=up?'up':'down';
    panel.style.transformOrigin=(panel===pop?'center':'left')+(up?' bottom':' top');
  }
  const model=$('effortModel'),fast=$('effortFast');
  // Keep the actual value discrete. Only the artwork travels between stops.
  const rail=range.parentNode;
  let drag,frame=0,last=0,primed=false;
  function paintSlider(fraction){
    const x=Math.max(-.015,Math.min(1.015,fraction));
    rail.style.setProperty('--fill','calc('+x*100+'% + '+(26-26*x)+'px)');
  }
  function resetSlider(){
    cancelAnimationFrame(frame);
    frame=last=0;primed=false;
  }
  function tick(now){
    advance(sliderSpring,last?Math.min((now-last)/1000,1/30):1/60);
    last=now;
    paintSlider(sliderSpring.value);
    if(sliderSpring.velocity||sliderSpring.value!==sliderSpring.target)frame=requestAnimationFrame(tick);
    else frame=last=0;
  }
  function moveSlider(fraction,immediate=false){
    sliderSpring.target=fraction;
    if(immediate||!primed||reduced.matches){
      resetSlider();primed=true;
      sliderSpring.value=fraction;sliderSpring.velocity=0;
      paintSlider(fraction);
    }else if(!frame&&fraction!==sliderSpring.value)frame=requestAnimationFrame(tick);
  }
  reduced.addEventListener('change',()=>{if(frame&&reduced.matches)moveSlider(sliderSpring.target,true);});
  function syncRange(){
    const count=options.length-1;
    rail.hidden=count<=0;
    const fallback=Array.from(options.options).findIndex(o=>o.value===options.dataset.defaultEffort);
    const index=options.selectedIndex||Math.max(0,fallback);
    const label=options.options[index]?.text||'默认';
    $('effortName').textContent=label;
    pop.toggleAttribute('data-ultra',options.options[index]?.value==='max');
    if(count<=0){endDrag();resetSlider();return;}
    range.max=count;range.value=index||1;
    range.setAttribute('aria-valuetext',label);
    const dots=$('effortDots');
    if(dots.childElementCount!==count)dots.replaceChildren(...Array.from({length:count},()=>document.createElement('b')));
    const fraction=(Number(range.value)-1)/Math.max(1,count-1);
    rail.classList.toggle('unresolved',!index);
    if(!drag?.moved)moveSlider(fraction);
    Array.from(dots.children).forEach((dot,j)=>dot.classList.toggle('past',j<index-1));
  }
  function choose(index){
    if(options.selectedIndex===index)return;
    options.selectedIndex=index;
    options.dispatchEvent(new Event('change',{bubbles:true}));
    syncRange();
  }
  range.oninput=()=>choose(Number(range.value));
  function pointRange(x){
    const fraction=Number(range.max)===1?0:Math.max(0,Math.min(1,(x-drag.left)/drag.width));
    if(drag.moved)moveSlider(fraction,true);
    choose(1+Math.round(fraction*(Number(range.max)-1)));
  }
  range.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||drag)return;
    e.preventDefault();
    range.classList.remove('key-focus');
    range.focus({preventScroll:true});
    range.setPointerCapture(e.pointerId);
    const bounds=range.getBoundingClientRect();
    drag={id:e.pointerId,start:e.clientX,left:bounds.left+14,width:Math.max(1,bounds.width-28)};
    // Preserve the grab point when the pointer lands off-centre on the thumb.
    const offset=e.clientX-drag.left-sliderSpring.value*drag.width;
    if(Math.abs(offset)<14&&!rail.classList.contains('unresolved'))drag.left+=offset;
    rail.classList.add('dragging');
    pointRange(e.clientX);
  };
  range.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    if(!drag.moved&&Math.abs(e.clientX-drag.start)<2)return;
    drag.moved=true;
    pointRange(e.clientX);
  };
  function endDrag(e){
    if(!drag||e&&drag.id!==e.pointerId)return;
    drag=null;
    rail.classList.remove('dragging');
    moveSlider((Number(range.value)-1)/Math.max(1,Number(range.max)-1));
  }
  range.onpointerup=range.onpointercancel=range.onlostpointercapture=endDrag;
  range.onkeydown=e=>{
    if(e.key==='Home'||e.key==='End')choose(e.key==='Home'?1:Number(range.max));
    if(e.key.startsWith('Arrow'))range.classList.add('key-focus');
  };
  $('effortReset').onclick=()=>{
    const d=draft();
    delete d.model;delete d.effort;delete d.fast;
    changed();
  };
  fast.onclick=()=>{
    const d=draft();
    if(d.fast)delete d.fast;
    else{d.fast=true;notice('已开启本轮加速，会增加用量');}
    changed();
  };
  function insert(text){
    input.focus({preventScroll:true});
    const index=input.selectionEnd;
    const gap=index&&!/\s$/.test(input.value.slice(0,index))?' ':'';
    input.setRangeText(gap+text+' ',index,index,'end');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function status(text){
    const p=document.createElement('p');p.textContent=text;plugins.replaceChildren(p);
  }
  async function loadPlugins(){
    if(plugins.querySelector('button'))return;
    if(!pluginLoad)status('正在读取已启用的插件…');
    try{
      const {items}=await (pluginLoad??=api('composer-plugins',{}));
      if(panel!==tools)return;
      if(!items.length){pluginLoad=null;return status('没有已启用的插件');}
      if(plugins.querySelector('button'))return;
      const rows=items.map(item=>{
        const row=document.createElement('button'),icon=document.createElement('i');
        const name=document.createElement('span'),description=document.createElement('small');
        row.type='button';row.setAttribute('role','menuitem');
        name.textContent=item.label;description.textContent=item.description;
        icon.setAttribute('aria-hidden','true');icon.textContent=item.label[0];
        if(/^#[\da-f]{6}$/i.test(item.color))icon.style.backgroundColor=item.color;
        if(item.logo){
          const img=new Image();img.referrerPolicy='no-referrer';img.alt='';
          img.onload=()=>{icon.replaceChildren(img);icon.style.backgroundColor='transparent';};
          img.src=item.logo;
        }
        row.append(icon,name,description);row.title=item.label+' '+item.description;
        row.onclick=()=>{
          close();
          const ref='[@'+item.label+'](plugin://'+item.id+')';
          const d=draft();
          d.pluginRefs=[...(d.pluginRefs||[]).filter(r=>r.id!==item.id),{id:item.id,ref}];
          insert(ref);
        };
        return row;
      });
      plugins.replaceChildren(...rows);
    }catch{pluginLoad=null;if(panel===tools)status('未能读取插件，重新打开可重试');}
    finally{
      if(panel===tools){position();motions.get(tools).refreshRows();}
    }
  }
  function refresh(){
    const d=draft();
    if(!d||$('composer').hidden)return close();
    if(owner&&owner!==d)close();
    const special=d.goal||d.plan;
    badge.hidden=!special;
    if(special)badge.textContent=(d.goal?'目标 · '+d.goal:'计划模式')+'  ×';
    tools.querySelector('[data-action=plan] small').textContent=d.plan?'关闭计划模式':'开启计划模式';
    tools.querySelector('[data-action=goal] small').textContent=d.goal?'编辑目标':'设置要持续追求的目标';
    for(const button of tools.querySelectorAll('button[data-action]')){
      const action=button.dataset.action;
      button.disabled=['record','draw'].includes(action)?!canAttach():['goal','plan'].includes(action)&&
        Boolean(d.guide||d.redo||(action==='plan'?d.goal:d.plan));
    }
    sources.querySelector('[data-action=chooseFiles]').disabled=!canAttach();
    if(panel===pop){
      if(effort.hidden)return close();
      syncRange();
    }
  }
  function open(next,button,keyboard=false){
    if(panel===next)return close(true);
    close();beforeOpen();
    for(const [menu,motion] of motions)if(menu!==next&&!menu.hidden)motion.finish();
    panel=next;anchor=button;owner=draft();
    anchor.setAttribute('aria-expanded','true');
    panel.hidden=false;panel.scrollTop=0;
    refresh();
    if(next===tools)loadPlugins();
    position();
    if(!panel)return;
    if(motions.has(panel))motions.get(panel).set(true);
    else if(!reduced.matches)panel.animate([{opacity:0,transform:'scale(.96)'},{opacity:1,transform:'scale(1)'}],{duration:150,easing:'cubic-bezier(.2,.8,.2,1)'});
    if(panel===pop){range.classList.toggle('key-focus',keyboard);(range.parentNode.hidden?model:range).focus({preventScroll:true});}
    else if(keyboard)panel.querySelector('button:enabled')?.focus({preventScroll:true});
  }
  for(const [button,menu] of [[add,tools],[effort,pop]]){
    button.onclick=e=>open(menu,button,!e.detail);
    button.onkeydown=e=>{
      if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();open(menu,button,true);}
    };
  }
  badge.onclick=()=>{delete draft().goal;delete draft().plan;changed();};
  function outside(e){
    if(panel===pop&&model.getAttribute('aria-expanded')==='true'&&$('composerPicker').contains(e.target))return;
    if(panel&&!panel.contains(e.target)&&!anchor.contains(e.target))close();
  }
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('focusin',outside,true);
  document.addEventListener('keydown',e=>{
    const scope=$('composer').closest('dialog');
    if(!draft()||$('composer').hidden||e.isComposing)return;
    if(scope?e.target.closest?.('dialog')!==scope:document.querySelector('dialog[open]'))return;
    if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='u'&&
      ($('composer').contains(e.target)||panel?.contains(e.target))){
      e.preventDefault();close();if(canAttach())$('draftFiles').click();return;
    }
    if(!panel)return;
    if(panel===pop&&model.getAttribute('aria-expanded')==='true')return;
    if(e.key==='Escape'||panel===pop&&e.target===range&&e.key==='Enter'){
      e.preventDefault();e.stopPropagation();close(true);return;
    }
    if(panel===pop||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const rows=[...panel.querySelectorAll('button:enabled')],i=rows.indexOf(document.activeElement);
    rows[e.key==='Home'?0:e.key==='End'?rows.length-1:(i+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();
  },true);
  $('composer').addEventListener('scroll',position);
  window.addEventListener('resize',position);
  for(const row of document.querySelectorAll('.draft-pop [data-action]')){
    row.type='button';row.setAttribute('role','menuitem');
    row.onclick=async e=>{
      const action=row.dataset.action,d=draft();
      if(action==='files')return open(sources,add,!e.detail);
      close();
      if(action==='chooseFiles')return $('draftFiles').click();
      if(action==='plan'){d.plan=!d.plan;changed();return;}
      if(action==='dia'||action==='chooseFolder'){
        try{
          const {text}=await api(action==='dia'?'composer-dia':'composer-folder',{});
          if(text&&d===draft()&&!$('composer').hidden)insert(text);
        }catch(error){notice(error.message);}
        return;
      }
      showAction(action,d);
    };
  }

  const paper=$('draftPaper'),ctx=paper.getContext('2d'),accept=$('actionAccept'),objective=$('draftObjective');
  let strokes=[],pen,action,actionDraft,recording;
  function repaint(){
    ctx.fillStyle='#fff';ctx.fillRect(0,0,paper.width,paper.height);
    ctx.lineWidth=6;ctx.lineCap=ctx.lineJoin='round';
    for(const stroke of strokes){
      ctx.strokeStyle=stroke.color;ctx.beginPath();
      const [x,y]=stroke.points[0];ctx.moveTo(x-.01,y);
      for(const p of stroke.points)ctx.lineTo(...p);
      ctx.stroke();
    }
    $('undoInk').disabled=$('clearInk').disabled=accept.disabled=!strokes.length;
  }
  function point(e){
    const r=paper.getBoundingClientRect();
    return [(e.clientX-r.left)*paper.width/r.width,(e.clientY-r.top)*paper.height/r.height];
  }
  paper.onpointerdown=e=>{
    if(!e.isPrimary||e.button)return;
    paper.setPointerCapture(e.pointerId);
    pen={color:$('inkColor').value,points:[point(e)]};strokes.push(pen);repaint();
  };
  paper.onpointermove=e=>{
    if(!pen||!e.isPrimary)return;
    ctx.beginPath();ctx.moveTo(...pen.points.at(-1));
    const samples=e.getCoalescedEvents?.();
    for(const sample of samples?.length?samples:[e]){
      const p=point(sample);pen.points.push(p);ctx.lineTo(...p);
    }
    ctx.stroke();
  };
  paper.onlostpointercapture=()=>{pen=null;};
  $('undoInk').onclick=()=>{strokes.pop();repaint();};
  $('clearInk').onclick=()=>{strokes=[];repaint();};
  objective.oninput=()=>{accept.disabled=!objective.value.trim();};
  function showAction(kind,d){
    action=kind;actionDraft=d;
    $('actionName').textContent={draw:'绘制草图',record:'录制技能',goal:'设置目标'}[kind];
    for(const k of ['goal','drawing','record'])$(k+'Fields').hidden=k!==(kind==='draw'?'drawing':kind);
    dialog.returnValue='';accept.disabled=false;
    if(kind==='draw'){strokes=[];repaint();accept.textContent='附加草图';}
    if(kind==='goal'){objective.value=d.goal||'';objective.oninput();accept.textContent='添加到草稿';}
    if(kind==='record'){
      $('recordNote').textContent='选择要录制的窗口。仅录制画面，结束后附加视频和整理技能的提示，确认发送后才交给 Codex。';
      accept.textContent='选择窗口';
    }
    dialog.showModal();
    if(kind==='goal')objective.focus();
  }
  function stopRecording(discard){
    const r=recording;
    if(!r)return;
    if(discard)r.discard=true;
    if(r.recorder.state!=='inactive')r.recorder.stop();
    r.stream.getTracks().forEach(t=>t.stop());
  }
  async function startRecording(d){
    if(!navigator.mediaDevices?.getDisplayMedia||!window.MediaRecorder){
      $('recordNote').textContent='此浏览器不支持录屏，请使用 Chrome 或添加已有录屏。';return;
    }
    accept.disabled=true;
    let stream;
    try{
      stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
      if(!dialog.open||actionDraft!==d||draft()!==d){stream.getTracks().forEach(t=>t.stop());return;}
      const recorder=new MediaRecorder(stream,{videoBitsPerSecond:2500000});
      const r=recording={recorder,stream,parts:[],size:0};
      recorder.onerror=()=>{stopRecording(true);dialog.close();notice('录制失败，请重新选择窗口。');};
      recorder.ondataavailable=e=>{
        r.parts.push(e.data);r.size+=e.data.size;
        if(r.size>120*1024*1024&&recorder.state==='recording')stopRecording(false);
      };
      stream.getVideoTracks()[0].onended=()=>stopRecording(false);
      recorder.onstop=async()=>{
        stream.getTracks().forEach(t=>t.stop());
        if(recording!==r)return;
        recording=null;
        if(!dialog.open||r.discard||draft()!==d)return;
        dialog.close('finished');
        if(!r.size)return notice('未录到画面');
        const type=recorder.mimeType.split(';')[0];
        const file=new File(r.parts,'技能演示.'+(type==='video/mp4'?'mp4':'webm'),{type});
        if(await attach([file])&&draft()===d)insert('请根据所附录屏整理操作步骤，创建一个可复用的 Codex 技能。');
      };
      recorder.start(1000);accept.disabled=false;accept.textContent='停止并附加';
      $('recordNote').textContent='正在录制画面，取消将丢弃本次录屏。接近 120 MB 时自动停止。';
    }catch{
      stream?.getTracks().forEach(t=>t.stop());recording=null;accept.disabled=false;
      $('recordNote').textContent='未开始录制，请检查浏览器和系统的屏幕录制权限。';
    }
  }
  dialog.querySelector('form').onsubmit=e=>{
    if(e.submitter!==accept||action!=='record')return;
    e.preventDefault();
    if(recording){accept.disabled=true;stopRecording(false);}
    else startRecording(actionDraft);
  };
  dialog.onclose=async()=>{
    const d=actionDraft;
    stopRecording(true);
    if(dialog.returnValue!=='ok'||draft()!==d)return;
    if(action==='goal'){d.goal=objective.value.trim();changed();}
    if(action==='draw'){
      const png=await new Promise(resolve=>paper.toBlob(resolve));
      if(png&&d===draft())await attach([new File([png],'草图.png',{type:'image/png'})]);
    }
  };
  window.addEventListener('pagehide',()=>stopRecording(true));
  function finish(){
    close();
    for(const motion of motions.values())motion.finish();
  }
  return {refresh,position,close,finish};
}
