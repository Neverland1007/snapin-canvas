import {mountPlug} from '../components/plug-connect.js';
const $=id=>document.getElementById(id);
const icon=(shape,size=18)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+shape+'</svg>';
const cog=icon('<path d="m9.5 4 .6-2h3.8l.6 2 2.7 1.55 2.1-.45 1.9 3.35-1.45 1.65v3.8l1.45 1.65-1.9 3.35-2.1-.45L14.5 20l-.6 2h-3.8l-.6-2-2.7-1.55-2.1.45-1.9-3.35 1.45-1.65v-3.8L2.8 8.45 4.7 5.1l2.1.45Z"/><circle cx="12" cy="12" r="3.5"/>',19);
// Preserve the user's AI生图.svg path. The button supplies its state color.
const photo='<svg viewBox="0 0 1024 1024" aria-hidden="true" fill="currentColor"><path d="M873.258667 370.944l10.496-24.149333a186.154667 186.154667 0 0 1 94.72-96l32.384-14.464a22.613333 22.613333 0 0 0 0-41.088l-30.592-13.610667a186.282667 186.282667 0 0 1-96.042667-99.242667l-10.794667-26.069333a21.589333 21.589333 0 0 0-40.192 0l-10.794666 26.026667a186.282667 186.282667 0 0 1-96 99.285333l-30.634667 13.653333a22.613333 22.613333 0 0 0 0 41.045334l32.426667 14.421333a186.154667 186.154667 0 0 1 94.677333 96.042667l10.496 24.149333c7.68 17.664 32.128 17.664 39.850667 0zM512 170.666667a341.333333 341.333333 0 0 0-219.093333 603.093333l316.928-316.928a42.666667 42.666667 0 0 1 60.330666 0l165.12 165.12a340.992 340.992 0 0 0 15.701334-150.656l84.693333-10.112c1.962667 16.682667 2.986667 33.664 2.986667 50.816 0 235.648-191.018667 426.666667-426.666667 426.666667S85.333333 747.648 85.333333 512 276.352 85.333333 512 85.333333c36.736 0 72.490667 4.693333 106.581333 13.44L597.333333 181.418667A342.016 342.016 0 0 0 512 170.666667z m-50.645333 678.954666a341.034667 341.034667 0 0 0 333.866666-147.029333L640 547.328l-273.493333 273.493333 0.128 0.128a338.858667 338.858667 0 0 0 94.72 28.672zM469.333333 426.666667a85.333333 85.333333 0 1 1-170.666666 0 85.333333 85.333333 0 0 1 170.666666 0z"/></svg>';

// A paid choice belongs to this open draft only. Never restore it from imported project JSON.
export function mountSunburst({api,attachMenuMotion,context,changed,bindChoice,notice,storageScope,closePicker,openPicker}){
  const dialog=$('config'),field=$('fill'),mode=$('imageMode'),select=$('imageProvider');
  const group=$('imageQuality'),options=[...group.querySelectorAll('button')];
  const apiOption=select.querySelector('[value="sunburst"]'),apiNote=apiOption.dataset.note;
  const preference='snapin.sunburst.quality.'+storageScope;
  let quality='auto';
  try{
    const saved=localStorage.getItem(preference);
    if(options.some(b=>b.value===saved))quality=saved;
  }catch{}
  function showQuality(){
    for(const b of options)b.setAttribute('aria-pressed',String(b.value===quality));
    const label=options.find(b=>b.value===quality).firstChild.textContent;
    $('imageBilling').textContent='API · '+label;
  }
  showQuality();
  for(const button of options)button.onclick=()=>{
    quality=button.value;
    try{localStorage.setItem(preference,quality)}catch{}
    showQuality();
    updateLabel();
  };
  group.onkeydown=e=>{
    e.stopPropagation();
    if(e.key==='Escape'||e.key==='Tab'&&e.shiftKey&&e.target===options[0]){
      e.preventDefault();closePicker();mode.focus();
    }
  };
  let selected=new WeakSet();
  let info={},pending=false,stage='edit',target=null,epoch=0;
  $('gear').innerHTML=cog;
  mode.innerHTML=photo;
  bindChoice(mode,()=>select,{preferAbove:true,detail:{panel:group,value:'sunburst'}});
  // Warm only the configuration flag. Key material stays in the Keychain,
  // and the server still reads it before authorizing each render.
  let configured,reading;
  function readSettings(){
    if(!reading){
      reading=api('sunburst-key',{action:'get'}).then(state=>{
        configured=state.configured;
        return state;
      }).finally(()=>{reading=null});
    }
    return reading;
  }
  function warm(){
    if(configured===undefined&&!reading)readSettings().catch(()=>{});
  }
  mode.addEventListener('pointerenter',warm);
  mode.addEventListener('focus',warm);
  window.addEventListener('focus',()=>{configured=undefined});
  function updateLabel(){
    mode.setAttribute('aria-label','生图方式，当前为'+select.selectedOptions[0].text+(select.value==='sunburst'?'，画质 '+quality:''));
  }
  function render(draft,hidden,busy){
    const checking=Boolean(target&&target===draft&&!dialog.open);
    const active=selected.has(draft)||checking;
    mode.hidden=hidden;
    mode.disabled=busy;
    select.value=active?'sunburst':'codex';
    mode.classList.toggle('active',active);
    mode.title=active?'API 生图 · GPT Image 2.6 Sunburst · 4K':'默认生图 · Codex';
    updateLabel();
    $('imageBilling').hidden=hidden||!active;
    apiOption.dataset.note=checking?'正在读取本机设置…':apiNote;
  }
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let returnTimer,keyShake;
  function clearMissingKey(){
    keyShake?.cancel();
    keyShake=null;
    field.removeAttribute('aria-invalid');
  }
  function promptForKey(){
    clearMissingKey();
    field.setAttribute('aria-invalid','true');
    field.focus();
    if(!reducedMotion.matches){
      keyShake=$('keybox').animate(
        [0,-5,4,-3,2,0].map(x=>({transform:'translateX('+x+'px)',easing:'ease-in-out'})),
        {duration:310}
      );
    }
  }
  const connect=$('confirm'),eye=$('eye'),offLabel=connect.querySelector('.plug-label span');
  const setPlug=mountPlug(connect,submit);
  function paint(error='',instant=false){
    const saved=stage==='saved',loading=stage==='loading';
    const connected=saved&&!pending,checking=pending&&!saved;
    field.readOnly=loading||pending;
    dialog.toggleAttribute('data-reading',loading);
    field.disabled=saved||loading;
    const revealed=field.type==='text';
    // The server returns only the suffix. Never put a masked key in the input value.
    field.placeholder=saved&&revealed&&info.suffix?'sk-••••••••'+info.suffix:'sk-...';
    eye.setAttribute('aria-pressed',String(revealed));
    eye.setAttribute('aria-label',(revealed?'隐藏':'显示')+(saved?'密钥末四位':'密钥'));
    $('note').textContent=error;
    connect.disabled=pending||loading;
    connect.classList.toggle('empty',!saved&&!field.value.trim());
    connect.setAttribute('aria-busy',String(pending||loading));
    // Disconnect immediately on the same button, reversing only if the request fails.
    if(!connected||instant)offLabel.textContent=loading?'Loading…':checking?'Checking…':'Connect';
    connect.setAttribute('aria-label',connected?'Connected, disconnect and remove saved API key':
      saved?'Disconnecting…':offLabel.textContent);
    setPlug(connected?'on':checking?'busy':'off',instant);
    $('cross').disabled=pending;
    eye.disabled=field.readOnly;
  }
  function choose(draft,active){
    if(!draft||context().draft!==draft)return;
    if(active)selected.add(draft);else selected.delete(draft);
    changed();
  }
  let returnDraft=null,entered=false;
  function focusKey(){
    if(stage==='edit'&&document.activeElement===$('cross'))field.focus({preventScroll:true});
  }
  const motion=attachMenuMotion({
    menu:dialog,anchor:()=>target?mode:$('gear'),modal:true,animateModalClose:true,radius:'20px',
    // Keep all rows on one spring timeline, independent of the keychain read.
    rowSelector:'.line,.intro,#getKey,#keybox,.actions',rowTiming:{delay:80,stagger:38},
    onFinish(open){
      entered=open;
      if(open){focusKey();return}
      dialog.inert=false;
      dialog.close();
      const draft=returnDraft;
      returnDraft=null;
      if(draft&&draft===context().draft)openPicker(mode);
    }
  });
  function showSettings(){
    if(!dialog.open)dialog.showModal();
    if(stage==='edit')field.focus({preventScroll:true});
    motion.set(true);
  }
  function closeSettings(draft=null){
    if(pending||!motion.isOpen)return;
    ++epoch;
    clearTimeout(returnTimer);
    returnDraft=draft;
    dialog.inert=true;
    motion.set(false);
  }
  async function open(draft){
    const current=++epoch;
    if(draft&&configured===true){
      target=null;choose(draft,true);return;
    }
    target=draft;info={};stage='loading';field.value='';paint('',true);
    if(!draft)showSettings();
    else if(configured===undefined)changed();
    try{
      const state=draft&&configured===false?{configured:false}:await readSettings();
      if(current!==epoch||draft&&context().draft!==draft)return;
      if(draft&&state.configured){target=null;choose(draft,true);return}
      info=state;stage=state.configured?'saved':'edit';
      field.type='password';paint('',true);
      if(!dialog.open){closePicker();showSettings();changed()}
      else if(entered)focusKey();
    }catch(e){if(current===epoch){target=null;closeSettings();if(draft)changed();notice(e.message)}}
    finally{if(current===epoch&&!dialog.open)target=null}
  }
  $('gear').onclick=()=>open(null);
  select.onchange=()=>{
    const draft=context().draft;
    if(select.value==='codex'){epoch++;target=null;choose(draft,false)}
    else if(!selected.has(draft)&&target!==draft)open(draft);
  };
  dialog.addEventListener('cancel',e=>{e.preventDefault();closeSettings()});
  dialog.onclose=()=>{
    if(dialog.open)return;
    clearMissingKey();
    clearTimeout(returnTimer);
    epoch++;target=null;field.value='';field.type='password';
    setPlug('off',true);
  };
  dialog.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.key==='Enter'&&e.target===field&&!e.isComposing){
      e.preventDefault();
      if(stage==='edit')connect.click();
    }
  });
  for(const event of ['paste','copy','cut','drop'])dialog.addEventListener(event,e=>e.stopPropagation());
  $('cross').onclick=()=>closeSettings();
  eye.onclick=()=>{field.type=field.type==='password'?'text':'password';paint()};
  field.oninput=()=>{
    if(stage!=='edit'||pending)return;
    clearMissingKey();
    if(!field.value)field.type='password';
    paint();
  };
  async function submit(){
    if(pending||connect.disabled)return;
    const remove=stage==='saved',key=field.value.trim();
    if(!remove&&!key)return promptForKey();
    // A second click before the connection animation latches must not delete a new key.
    if(remove&&connect.getAttribute('aria-pressed')!=='true')return;
    clearTimeout(returnTimer);
    pending=true;paint();
    try{
      info=await api('sunburst-key',remove?{action:'remove'}:{action:'save',key});
    }catch(e){pending=false;paint(e.message,remove);return}
    pending=false;
    configured=info.configured;
    field.value='';field.type='password';
    stage=remove?'edit':'saved';
    paint();
    if(remove){
      selected=new WeakSet();choose(context().draft,false);
      field.focus();
    }else if(target){
      const draft=target,current=epoch;
      choose(draft,true);
      // Let the user see the successful connection before returning to quality options.
      returnTimer=setTimeout(()=>{
        if(!dialog.open||epoch!==current||stage!=='saved')return;
        closeSettings(draft);
      },reducedMotion.matches?0:950);
    }
  }
  return {render,quality:()=>quality,active:draft=>selected.has(draft),checking:draft=>Boolean(draft&&target===draft)};
}
