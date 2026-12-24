import {imageEntryFrame,imageEntryTiming,imageExitStart,imageExitTiming} from './media-tools.js';

const tools=[['draw','标注'],['comment','评论'],['cutout','抠图'],['erase','擦除'],['crop','裁剪'],['expand','扩图'],['upscale','高清化'],['angle','多角度']];
const markModes=new Set(['pointer','draw','label','shape','erase']);
const defaultMarkColor='#df2828';
const markColors=[
  ['黑色','#171717'],['白色','#ffffff'],['灰色','#6c7380'],['棕色','#923e12'],
  ['红色',defaultMarkColor],['橙色','#f97818'],['琥珀色','#f59e0b'],
  ['绿色','#169f4b'],['青绿色','#0e9189'],['青色','#08b5d3'],['蓝色','#2462e3'],
  ['靛蓝色','#5144db'],['紫色','#9335e3'],['玫红色','#dd2674'],
];
const icon=name=>'<img src="assets/editor-'+name+'.svg" alt="" draggable="false">';
function markButton(action,label,path){
  return `<button type="button" data-mark="${action}" aria-label="${label}" title="${label}"${markModes.has(action)?' aria-pressed="false"':''}>
    <svg class="ie-mark-icon" viewBox="0 0 18 18" aria-hidden="true"><path d="${path}"/></svg>
  </button>`;
}
function toolButton([id,label]){
  const art=id==='angle'?'<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round"><path d="m8 1 5 3v6l-5 3-5-3V4zm0 6 5-3M8 7 3 4m5 3v6M2 8c-3 3 1 6.6 8 6.2m2-.4c2.8-1 3.4-2.2 2.8-3.8m-3.7 2.5 1 1.3-1.5 1.2"/></svg>':id==='upscale'?'<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="6.8" cy="6.8" r="5.1"/><path d="M10.6 10.6 14 14M4.7 6.8h4.2M6.8 4.7v4.2"/></svg>':id==='expand'?'<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4"/><rect x="5" y="5" width="6" height="6" rx="1"/></svg>':id==='cutout'?'<span class="ie-cutout-pattern">'+icon('cutout-pattern')+'</span>'+icon('cutout-subject')+icon('cutout-frame'):icon(id);
  return '<button type="button" data-tool="'+id+'"><span class="ie-tool-icon" aria-hidden="true">'+art+'</span>'+label+'</button>';
}
const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('图片导出失败，请缩小尺寸后重试。')),'image/png'));
const validSize=(w,h)=>Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0&&w*h<=32000000&&Math.max(w,h)<=16384;

const expandRatios=['原比例','21:9','16:9','4:3','1:1','3:4','9:16'];
const clampExpand=(n,min,max)=>Math.max(min,Math.min(max,n));

function scaledFrame(rect,sw,sh,factor){
  const width=Math.max(1,Math.floor(rect.width*factor)),height=Math.max(1,Math.floor(rect.height*factor));
  const x=Math.min(width-1,Math.round(rect.x*width/rect.width)),y=Math.min(height-1,Math.round(rect.y*height/rect.height));
  return {width,height,x,y,sourceWidth:Math.max(1,Math.round((rect.x+sw)*width/rect.width)-x),
    sourceHeight:Math.max(1,Math.round((rect.y+sh)*height/rect.height)-y)};
}

function pixelPreservingExpansionPrompt({width,height,x,y,sourceWidth,sourceHeight}){
  const margins=[['左',x],['右',width-x-sourceWidth],['上',y],['下',height-y-sourceHeight]];
  const expand=margins.filter(([,size])=>size>0).map(([side,size])=>side+size+' px').join('、');
  const fixed=margins.filter(([,size])=>size===0).map(([side])=>side).join('、');
  return [
    '请生成一张无缝扩图。第一张图是内容和细节基准，第二张图是构图定位。第二张图中原图的矩形和透明区域分别表示固定位置和待补范围。',
    `目标画幅 ${width} × ${height}，必须优先匹配这个宽高比。使用最接近目标比例的高原生分辨率，避免后续为了凑比例而拉伸。`,
    `原图在目标画幅中位于左起 ${x}、上起 ${y}，占 ${sourceWidth} × ${sourceHeight} px。新增范围为${expand}。`+
      (fixed?`${fixed}侧边界保持贴边。`:''),
    '画布最后会把原图像素原位盖回。保持参考图中的主体大小、相机视角和原图的位置。输出整幅连续图像，原图的透明区域也要补全。保留原图不透明的边框。',
    '把原图四条边当作接续基准。穿过边界的车窗框、楼板、窗沿、帘边、衣褶和地平线，从同一位置、以相同方向和宽度接出去。接缝附近沿用原图边缘已有的结构和材质。',
    '接缝外侧沿用相邻原图的明暗、色温、锐度、纹理颗粒和景深。水纹延续同一尺度和方向，织物和草地延续同样的细节。保持清楚的轮廓和纹理，避免涂抹、羽化带、像素拉伸、双线和重复物件。图中不要出现定位线、棋盘格或留白。',
    '直接返回模型生成的完整底图，画布负责后续合成。请勿先裁切、拉伸或把原图贴到生成图里。'
  ];
}

function mountExpansion({stage,sheet,canvas,bar,frame,changed,sourceSize,mountChoice}){
  let sizeMode='scale';
  const scale=bar.querySelector('[data-expand-scale]');
  const smaller=bar.querySelector('[data-expand-smaller]');
  const method=bar.querySelector('[data-expand-method]');
  const refreshChoices=[scale,method].map(select=>mountChoice(select));
  const whole=()=>method.value==='whole';
  const choices=[...bar.querySelectorAll('[data-size-mode]')];
  let rect=null,zoom=1,drag=null;
  let lastScale='1.5';
  let reduced=false;
  const maxFactor=()=>Math.min(1,32768/Math.max(rect.width,rect.height),Math.sqrt(160000000/(rect.width*rect.height)));
  const needsLarge=(w,h)=>Math.max(w,h)>2048||!validSize(w,h);
  smaller.onclick=()=>{reduced=!reduced;paint();changed();};
  method.onchange=()=>{paint();changed();};
  function ratio(){
    if(sizeMode==='原比例')return sourceSize().width/sourceSize().height;
    if(!expandRatios.includes(sizeMode))return 0;
    const [w,h]=sizeMode.split(':').map(Number);
    return w/h;
  }
  function preset(){
    reduced=false;
    const {width:w,height:h}=sourceSize(),r=ratio();
    if(sizeMode!=='custom'||!rect){
      let width=w,height=h;
      if(r&&Math.abs(w/h-r)>1e-6){
        width=Math.max(w,Math.round(h*r));height=Math.max(h,Math.round(w/r));
      }else{
        const factor=r?1.5:Number(lastScale);
        width=Math.ceil(w*factor);height=Math.ceil(h*factor);
      }
      rect={width,height,x:Math.floor((width-w)/2),y:Math.floor((height-h)/2)};
    }
    paint();changed();
  }
  function paint(){
    if(!rect)return;
    const {width,height,x,y}=rect;
    zoom=drag?.zoom||Math.min((stage.clientWidth-24)/width,(stage.clientHeight-20)/height,1);
    sheet.style.width=width*zoom+'px';sheet.style.height=height*zoom+'px';
    if(drag&&drag.edge!=='image'){
      const left=drag.left+(drag.rect.x-x)*zoom;
      const top=drag.top+(drag.rect.y-y)*zoom;
      Object.assign(sheet.style,{position:'absolute',left:left+'px',top:top+'px'});
    }else{
      sheet.style.position=sheet.style.left=sheet.style.top='';
    }
    const source=sourceSize();
    Object.assign(canvas.style,{width:source.width*zoom+'px',height:source.height*zoom+'px',left:x*zoom+'px',top:y*zoom+'px'});
    scale.disabled=sizeMode!=='scale';
    scale.value=lastScale;
    for(const refresh of refreshChoices)refresh();
    for(const choice of choices){
      const selected=choice.dataset.sizeMode===sizeMode;
      choice.setAttribute('aria-pressed',String(selected));
      if(selected)choice.title='再次点击恢复 '+lastScale+'×';
      else choice.removeAttribute('title');
    }
    const factor=whole()?1:maxFactor();
    smaller.hidden=factor===1;
    if(factor<1)smaller.textContent=reduced?'已选可导出尺寸':'缩小到可导出尺寸';
    smaller.setAttribute('aria-pressed',String(reduced));
  }
  function adjust(edge,dx,dy,s){
    reduced=false;
    const source=sourceSize();
    if(edge==='image'){
      rect={...s,x:clampExpand(s.x+dx,0,s.width-source.width),y:clampExpand(s.y+dy,0,s.height-source.height)};
    }else{
      if(sizeMode==='scale')sizeMode='custom';
      const west=edge.includes('w'),north=edge.includes('n');
      const dw=west?-dx:edge.includes('e')?dx:0,dh=north?-dy:edge.includes('s')?dy:0;
      const minWidth=west?s.width-s.x:s.x+source.width,minHeight=north?s.height-s.y:s.y+source.height;
      let width=Math.max(minWidth,s.width+dw),height=Math.max(minHeight,s.height+dh);
      const r=ratio();
      if(r){
        width=Math.max(minWidth,Math.ceil(minHeight*r),s.width+(Math.abs(dw)>=Math.abs(dh*r)?dw:dh*r));
        width=Math.round(width);height=Math.max(minHeight,Math.round(width/r));
      }
      rect={width,height,x:s.x+(west?width-s.width:0),y:s.y+(north?height-s.height:0)};
    }
    paint();changed();
  }
  scale.onchange=()=>{lastScale=scale.value;preset();};
  for(const choice of choices)choice.onclick=()=>{
    sizeMode=sizeMode===choice.dataset.sizeMode?'scale':choice.dataset.sizeMode;
    preset();
  };
  sheet.addEventListener('pointerdown',e=>{
    if(!rect||bar.inert||drag||e.button!==0)return;
    const edge=e.target.dataset.edge||(e.target===canvas?'image':null);
    if(!edge)return;
    const bounds=sheet.getBoundingClientRect(),stageBounds=stage.getBoundingClientRect();
    drag={edge,id:e.pointerId,px:e.clientX,py:e.clientY,rect:{...rect},zoom,left:bounds.left-stageBounds.left,top:bounds.top-stageBounds.top};
    sheet.setPointerCapture(e.pointerId);e.preventDefault();
  });
  sheet.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    adjust(drag.edge,Math.round((e.clientX-drag.px)/drag.zoom),Math.round((e.clientY-drag.py)/drag.zoom),drag.rect);
  });
  sheet.addEventListener('lostpointercapture',()=>{if(drag){drag=null;paint();}});
  frame.onkeydown=e=>{
    const step=e.shiftKey?10:1;
    const delta={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[e.key];
    if(!delta||bar.inert||!e.target.dataset.edge)return;
    e.preventDefault();adjust(e.target.dataset.edge,...delta,rect);
  };
  return {
    enter(){sizeMode='scale';lastScale='1.5';sheet.classList.add('is-expanding');frame.hidden=false;preset();},
    exit(){rect=null;drag=null;frame.hidden=true;sheet.classList.remove('is-expanding');sheet.style.position=sheet.style.left=sheet.style.top='';for(const k of ['width','height','left','top'])canvas.style[k]='';},
    paint,
    valid(){return rect&&(whole()||maxFactor()===1||reduced)&&(rect.width>sourceSize().width||rect.height>sourceSize().height);},
    async request(){
      const {width:w,height:h}=sourceSize();
      const geometry=scaledFrame(rect,w,h,!whole()&&reduced?maxFactor():1);
      const [aspectWidth,aspectHeight]=sizeMode.includes(':')?sizeMode.split(':').map(Number):
        sizeMode==='custom'?[geometry.width,geometry.height]:[w,h];
      if(whole())Object.assign(geometry,{mode:'whole',aspectWidth,aspectHeight});
      const large=needsLarge(rect.width,rect.height);
      const working=large?scaledFrame(geometry,geometry.sourceWidth,geometry.sourceHeight,Math.min(1,2048/Math.max(geometry.width,geometry.height))):geometry;
      const guide=document.createElement('canvas');guide.width=working.width;guide.height=working.height;
      const reference=document.createElement('canvas');
      try{
        const sourceScale=whole()?Math.min(1,2048/Math.max(canvas.width,canvas.height)):null;
        reference.width=whole()?Math.max(1,Math.round(canvas.width*sourceScale)):working.sourceWidth;
        reference.height=whole()?Math.max(1,Math.round(canvas.height*sourceScale)):working.sourceHeight;
        reference.getContext('2d').drawImage(canvas,0,0,reference.width,reference.height);
        guide.getContext('2d').drawImage(reference,working.x,working.y,working.sourceWidth,working.sourceHeight);
        return {geometry:large?{...geometry,working,originalWidth:w,originalHeight:h}:geometry,source:await png(reference),guide:await png(guide)};
      }finally{guide.width=guide.height=reference.width=reference.height=1;}
    }
  };
}


// Compare full files at the same scale. Only the two clipped panes move,
// leaving the divider fixed when the user pans at actual size.
function mountComparison(stage){
  const view=document.createElement('div');
  view.className='ie-compare';view.hidden=true;
  view.innerHTML=`<div><img alt="放大前" draggable="false"></div><div><img alt="高清放大结果" draggable="false"></div>
    <span>原图</span><span></span>
    <div class="ie-split" tabindex="0" role="slider" aria-label="原图占比" aria-valuemin="0" aria-valuemax="100"></div>`;
  stage.append(view);
  const [before,after]=view.querySelectorAll('img'),divider=view.querySelector('.ie-split');
  let split=50,actual=false,dx=0,dy=0,drag;
  function position(value){
    split=Math.max(0,Math.min(100,value));
    view.style.setProperty('--split',split+'%');
    divider.setAttribute('aria-valuenow',Math.round(split));
  }
  function fit(){
    if(view.hidden||!after.naturalWidth)return;
    const w=after.naturalWidth,h=after.naturalHeight;
    const factor=actual?1:Math.min(stage.clientWidth/w,stage.clientHeight/h,1);
    const width=w*factor,height=h*factor;
    const vw=Math.min(width,stage.clientWidth),vh=Math.min(height,stage.clientHeight);
    view.style.width=vw+'px';view.style.height=vh+'px';
    dx=Math.max((vw-width)/2,Math.min(dx,(width-vw)/2));
    dy=Math.max((vh-height)/2,Math.min(dy,(height-vh)/2));
    for(const img of [before,after])Object.assign(img.style,{
      width:width+'px',height:height+'px',left:Math.round((vw-width)/2+dx)+'px',top:Math.round((vh-height)/2+dy)+'px'
    });
    view.classList.toggle('is-actual',actual);
  }
  view.onpointerdown=e=>{
    if(drag||e.button)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx,dy,split,slide:!actual||e.target===divider};
    view.setPointerCapture(e.pointerId);
  };
  view.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(drag.slide)position(drag.split+100*(e.clientX-drag.x)/view.clientWidth);
    else {dx=drag.dx+e.clientX-drag.x;dy=drag.dy+e.clientY-drag.y;fit();}
  };
  view.onlostpointercapture=()=>{drag=null;};
  divider.onkeydown=e=>{
    const value={ArrowLeft:split-5,ArrowRight:split+5,Home:0,End:100}[e.key];
    if(value!==undefined){e.preventDefault();position(value);}
  };
  return {
    fit,
    async show({source,result,scale},signal){
      before.src=source.url;after.src=result.url;
      await Promise.all([before.decode(),after.decode()]);
      signal.throwIfAborted();
      view.querySelector('span:last-of-type').textContent='高清 '+scale+'×';
      actual=false;dx=dy=0;position(50);view.hidden=false;fit();
    },
    zoom(){actual=!actual;fit();return actual;},
    hide(){
      view.hidden=true;drag=null;
      before.removeAttribute('src');after.removeAttribute('src');
    }
  };
}

export function openImageEditor({asset,title,openingImage,sourceImage=()=>openingImage,sourceSize,comments=[],cutout,saveCopy,upscale,mountChoice,mountComposer,loadImage,loadPreview,sendEdits}){
  if(document.querySelector('.image-editor'))return;
  const dialog=document.createElement('dialog');
  dialog.className='image-editor';dialog.setAttribute('aria-label','图片编辑 · '+title);
  dialog.innerHTML=`<div class="ie-stage" role="group" aria-label="图片预览" tabindex="-1" autofocus>
      <div class="ie-sheet"><canvas aria-label="可编辑图片"></canvas><div class="ie-pins"></div><div class="ie-shape-preview" hidden></div>
        <div class="ie-expand-frame" hidden>${Object.entries({nw:'左上',n:'上',ne:'右上',e:'右',se:'右下',s:'下',sw:'左下',w:'左'}).map(([edge,label])=>`<button type="button" data-edge="${edge}" aria-label="调整${label}边界"></button>`).join('')}</div>
      </div>
      <form class="ie-label-form" aria-label="添加标注文字" hidden>
        <input aria-label="标注文字" placeholder="输入文字…" maxlength="200">
        <button type="submit" aria-label="确认标注文字">✓</button>
      </form>
      <form class="ie-comment" aria-label="标记点评论" hidden>
        <textarea aria-label="图片评论" placeholder="添加评论…" maxlength="2000" rows="1"></textarea>
        <button type="button" data-delete-note aria-label="删除评论" hidden>删除</button>
        <button type="submit" data-note aria-label="保存评论" title="保存评论" hidden>↑</button>
      </form>
    </div>
    <div class="ie-dock">
      <nav class="ie-toolbar" aria-label="图片工具">
        <button type="button" class="ie-grip" aria-label="移动图片工具栏" title="拖动图片工具栏">${icon('grip')}</button>
        <div class="ie-primary-tools">${tools.map(toolButton).join('')}</div>
        <div class="ie-mark-tools" hidden>
          ${markButton('pointer','指针','M4.3 3.7 14 8.2a.6.6 0 0 1-.1 1.1l-4.1 1.1-2 3.6a.6.6 0 0 1-1.1-.1L3.5 4.4a.6.6 0 0 1 .8-.7Z')}
          ${markButton('draw','画笔','m3.2 10.6 6.4-6.5c1.65-1.55 3.05-.23 1.65 1.56l-4.7 6.05c-1.2 1.6-.1 2.6 1.3 1.47l4.36-3.6c1.33-1.11 2.48-.08 1.56 1.3l-.88 1.29c-.7 1 .1 1.85 1.06 1.16l.87-.66')}
          ${markButton('label','文字','M4.8 5.7V4.5h8.4v1.2M9 4.5v9m-1.5 0h3')}
          ${markButton('shape','矩形','M6.9 10.8A4.2 4.2 0 1 1 11 6.7M8.6 6.7h4.8a1.7 1.7 0 0 1 1.7 1.7v4.8a1.7 1.7 0 0 1-1.7 1.7H8.6a1.7 1.7 0 0 1-1.7-1.7V8.4a1.7 1.7 0 0 1 1.7-1.7Z')}
          <button type="button" class="ie-mark-swatch" aria-label="标注颜色" title="标注颜色" aria-expanded="false" aria-controls="ie-mark-palette" style="--mark-color:${defaultMarkColor}"></button>
          <div id="ie-mark-palette" class="ie-mark-palette" role="group" aria-label="预设标注颜色" hidden>
            ${markColors.map(([name,value])=>`<button type="button" data-mark-color="${value}" aria-label="${name}" title="${name}" aria-pressed="${value===defaultMarkColor}" style="--mark-color:${value}"></button>`).join('')}
          </div>
          ${markButton('erase','橡皮擦','m2.8 9.7 6.8-6.8a1.7 1.7 0 0 1 2.4 0l3.1 3.1a1.7 1.7 0 0 1 0 2.4l-6.8 6.8a1.7 1.7 0 0 1-2.4 0l-3.1-3.1a1.7 1.7 0 0 1 0-2.4Zm2.4-2.4 5.5 5.5')}
          <i class="ie-mark-divider" aria-hidden="true"></i>
          ${markButton('undo','撤销标注','m6.4 3.2-3.6 3.6 3.6 3.5M2.8 6.8h8.4a4 4 0 0 1 0 8H8.5')}
          ${markButton('redo','重做标注','m11.6 3.2 3.6 3.6-3.6 3.5m3.6-3.5H6.8a4 4 0 0 0 0 8h2.7')}
          <i class="ie-mark-divider" aria-hidden="true"></i>
          ${markButton('exit','退出标注','m3.8 3.8 10.4 10.4m0-10.4L3.8 14.2')}
          <label class="ie-mark-size" hidden><span>笔刷</span><input type="range" aria-label="笔刷大小" min="1" max="160"><output></output></label>
        </div>
        <div class="ie-crop-tools" hidden>
          <output aria-label="裁剪尺寸" aria-live="off"></output>
          <button type="button" data-crop-apply>应用裁剪</button>
          <button type="button" data-crop-cancel>取消</button>
        </div>
        <div class="ie-upscale-tools ie-crop-tools" hidden>
          <button type="button" data-scale="2">2×</button>
          <button type="button" data-scale="4">4×</button>
          <output aria-label="放大后尺寸"></output>
          <button type="button" data-upscale-zoom hidden>100%</button>
          <button type="button" data-upscale-run>开始放大</button>
          <button type="button" data-upscale-cancel>退出</button>
        </div>
        <div class="ie-expand-tools" hidden>
          <div class="ie-expand-options" role="group" aria-label="扩图倍率与比例">
            <select hidden data-expand-scale aria-label="扩图倍率"><option value="1.5">1.5×</option><option value="2">2×</option></select>
            ${expandRatios.map(r=>`<button type="button" data-size-mode="${r}">${r}</button>`).join('')}
            <button type="button" data-size-mode="custom">自定义</button>
          </div>
          <select hidden data-expand-method aria-label="扩图生成方式" title="整体生成允许轻微重绘原图内容，使用模型输出的整张成图"><option value="preserve">保留原图像素</option><option value="whole">整体生成</option></select>
          <button type="button" data-expand-smaller hidden></button><button type="button" data-expand-cancel>退出扩图</button>
        </div>
      </nav>
      <div class="ie-actions" hidden><button type="button" data-undo>撤销</button><button type="button" data-save>保存副本</button></div>
      <div class="ie-send"></div>
      <div class="ie-status" role="status"></div>
    </div>
    <dialog class="ie-discard" aria-labelledby="ie-discard-title">
      <h2 id="ie-discard-title">放弃本次图片修改？</h2>
      <form method="dialog">
        <button value="keep" autofocus>继续编辑</button>
        <button value="discard">放弃修改</button>
      </form>
    </dialog>`;
  document.body.append(dialog);
  const el=s=>dialog.querySelector(s);
  const composer=mountComposer({dialog,host:el('.ie-send'),close,submit:submitEdits,onInput:refreshComposer});
  const {instruction}=composer;
  const sheet=el('.ie-sheet'),stage=el('.ie-stage'),canvas=el('canvas'),ctx=canvas.getContext('2d');
  const dock=el('.ie-dock'),toolbar=el('.ie-toolbar'),grip=el('.ie-grip');
  let toolbarX=0,toolbarY=0,gripDrag=null;
  function moveToolbar(dx,dy){
    const bounds=dialog.getBoundingClientRect(),bar=toolbar.getBoundingClientRect();
    const inset=8,clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
    toolbarX+=clamp(dx,bounds.left+inset-bar.left,bounds.right-inset-bar.right);
    toolbarY+=clamp(dy,bounds.top+inset-bar.top,bounds.bottom-inset-bar.bottom);
    toolbar.style.translate=toolbarX+'px '+toolbarY+'px';
  }
  grip.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    gripDrag={x:e.clientX,y:e.clientY};grip.setPointerCapture(e.pointerId);
  };
  grip.onpointermove=e=>{
    if(!gripDrag||!grip.hasPointerCapture(e.pointerId))return;
    moveToolbar(e.clientX-gripDrag.x,e.clientY-gripDrag.y);
    gripDrag={x:e.clientX,y:e.clientY};
  };
  grip.onlostpointercapture=()=>{gripDrag=null;};
  grip.onkeydown=e=>{
    const offset={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];
    if(!offset)return;
    e.preventDefault();moveToolbar(...offset);
  };
  const pins=el('.ie-pins'),status=el('.ie-status');
  const comment=el('.ie-comment'),commentText=el('.ie-comment textarea');
  const labelForm=el('.ie-label-form'),labelInput=labelForm.querySelector('input'),shapePreview=el('.ie-shape-preview');
  const primaryTools=el('.ie-primary-tools'),markTools=el('.ie-mark-tools'),markSize=el('.ie-mark-size');
  const markSwatch=el('.ie-mark-swatch'),markPalette=el('.ie-mark-palette');
  const cropTools=el('.ie-crop-tools'),cropSize=cropTools.querySelector('output');
  const cropApply=el('[data-crop-apply]'),cropCancel=el('[data-crop-cancel]');
  const original=new Image(),ops=[],undone=[];
  const animatedGif=/\.gif(?:$|[?#])/i.test(asset.url);
  if(animatedGif){original.className='ie-animated-original';original.alt='';original.draggable=false;canvas.after(original);}
  let mode='',annotating=false,color=defaultMarkColor,brush=6,eraser=30,stroke=null,pointer=null,busy=true,ready=false,labelPoint=null;
  let notes=comments.map(n=>({...n})),draft=null,dirtyComment=false;
  const setStatus=text=>{status.textContent=text;};
  const expandTools=el('.ie-expand-tools');
  let proxyInfo=null;
  const expansion=mountExpansion({stage,sheet,canvas,bar:expandTools,frame:el('.ie-expand-frame'),changed:controls,sourceSize:()=>proxyInfo||canvas,mountChoice});
  const upscaleTools=el('.ie-upscale-tools'),comparison=mountComparison(stage);
  const runUpscale=el('[data-upscale-run]'),cancelUpscale=el('[data-upscale-cancel]'),zoom=el('[data-upscale-zoom]');
  const cachedScales=new Map();
  let factor=2,processing=null,compared=null;
  function updateUpscale(){
    const {width,height}=proxyInfo||canvas;
    const tooLarge=width*height*factor*factor>160000000||Math.max(width,height)*factor>32768;
    for(const button of upscaleTools.querySelectorAll('[data-scale]')){
      button.setAttribute('aria-pressed',String(+button.dataset.scale===factor));
      button.disabled=busy;
    }
    upscaleTools.querySelector('output').value=width*factor+' × '+height*factor+' px';
    zoom.hidden=!compared;zoom.disabled=busy;
    runUpscale.disabled=busy||tooLarge;
    runUpscale.textContent=busy?(processing?'放大中…':'保存中…'):compared?'添加到画布':cachedScales.has(factor)?'查看对比':'开始放大';
    cancelUpscale.disabled=busy&&!processing;
    cancelUpscale.textContent=processing?'取消放大':'退出';
    if(tooLarge)setStatus(factor===4?'超出导出上限，请选择 2× 或先裁剪。':'超出导出上限，请先裁剪图片。');
  }
  function resetComparison(){
    compared=null;comparison.hide();sheet.hidden=false;
    zoom.textContent='100%';setStatus('');fit();
  }
  function exitUpscale(){
    if(processing){processing.abort();return;}
    if(busy)return;
    cachedScales.clear();resetComparison();
    mode='';showSettings();fit();el('[data-tool=upscale]').focus({preventScroll:true});
  }
  cancelUpscale.onclick=exitUpscale;
  zoom.onclick=()=>{zoom.textContent=comparison.zoom()?'适应窗口':'100%';};
  for(const button of upscaleTools.querySelectorAll('[data-scale]'))button.onclick=()=>{
    if(busy||factor===+button.dataset.scale)return;
    factor=+button.dataset.scale;resetComparison();updateUpscale();
    if(cachedScales.has(factor))runUpscale.click();
  };
  runUpscale.onclick=async()=>{
    if(busy)return;
    if(compared){
      busy=true;controls();setStatus('');
      try{await saveCopy(null,notes,compared);dialog.close();}
      catch(error){busy=false;controls();setStatus(error.message);}
      return;
    }
    processing=new AbortController();
    const {signal}=processing;
    busy=true;controls();
    const start=Date.now();
    const elapsed=()=>setStatus('正在本机放大 · '+Math.floor((Date.now()-start)/1000)+' 秒');
    elapsed();const timer=setInterval(elapsed,1000);
    try{
      if(!cachedScales.has(factor)){
        const blob=ops.some(op=>op.kind!=='notes')?await png(canvas):null;
        signal.throwIfAborted();
        const pair=await upscale(blob,factor,signal);
        cachedScales.set(factor,{...pair,scale:factor});
      }
      clearInterval(timer);setStatus('正在打开对比…');
      const pair=cachedScales.get(factor);
      await comparison.show(pair,signal);
      compared=pair;sheet.hidden=true;setStatus('');
    }catch(error){
      resetComparison();
      if(!signal.aborted)setStatus(error.name==='EncodingError'?'无法打开高清预览，请降低倍率后重试。':error.message);
    }finally{
      clearInterval(timer);processing=null;busy=false;controls();
    }
  };
  function refreshComposer(){
    const expanding=mode==='expand';
    composer.refresh({
      busy,locked:ready&&busy,hidden:mode==='upscale',
      canSend:expanding?expansion.valid():Boolean(ops.length||dirtyComment||instruction.value.trim()||labelInput.value.trim()),
      guideImage:expanding||ops.some(op=>op.kind!=='notes'),
      placeholder:expanding?'描述希望向外延续的内容（可选）…':'补充编辑要求（可选）…',
      sendLabel:expanding?'生成扩图':'发送'
    });
  }
  function controls(){
    if(mode==='upscale')updateUpscale();
    if(animatedGif){
      const playing=ready&&(!mode||mode==='comment')&&!ops.some(op=>op.kind!=='notes');
      original.hidden=!playing;canvas.style.opacity=playing?'0':'';
    }
    for(const b of dialog.querySelectorAll('[data-tool]')){
      b.disabled=busy||(animatedGif&&b.dataset.tool==='upscale')||(proxyInfo&&!validSize(proxyInfo.width,proxyInfo.height)&&!['expand','upscale','angle'].includes(b.dataset.tool));
      b.setAttribute('aria-pressed',String(b.dataset.tool===mode));
    }
    el('[data-undo]').disabled=busy||!ops.length;
    el('[data-save]').disabled=busy||(!ops.length&&!dirtyComment);
    el('.ie-actions').hidden=annotating||mode==='crop'||mode==='expand'||mode==='upscale'||(!ops.length&&!dirtyComment);
    expandTools.inert=busy;el('.ie-expand-frame').inert=busy;
    refreshComposer();
    cropApply.disabled=cropCancel.disabled=busy;
    pins.inert=busy;comment.inert=busy;markTools.inert=busy;labelForm.inert=busy;
    for(const b of markTools.querySelectorAll('[data-mark][aria-pressed]'))b.setAttribute('aria-pressed',String(b.dataset.mark===mode));
    el('[data-mark=undo]').disabled=busy||!ops.length;
    el('[data-mark=redo]').disabled=busy||!undone.length;
    if(ready)canvas.setAttribute('aria-label','可编辑图片，'+canvas.width+' × '+canvas.height+' px');
  }
  let openingSize;
  function fit(){
    if(!ready&&!openingSize)return;
    if(compared){comparison.fit();return;}
    if(mode==='expand'){expansion.paint();return;}
    const {width,height}=ready?canvas:openingSize;
    const ratio=Math.min(stage.clientWidth/width,stage.clientHeight/height,1);
    sheet.style.width=width*ratio+'px';sheet.style.height=height*ratio+'px';
    if(toolbarX||toolbarY)moveToolbar(0,0);
    positionComment();
    if(labelPoint)positionLabel();
  }
  function positionComment(){
    if(!draft||comment.hidden)return;
    const bounds=stage.getBoundingClientRect(),image=sheet.getBoundingClientRect();
    const x=image.left-bounds.left+image.width*draft.x,y=image.top-bounds.top+image.height*draft.y;
    const inset=8,gap=21,width=Math.min(284,bounds.width-inset*2);
    const left=x-gap-inset,right=bounds.width-x-gap-inset;
    const onRight=right>=width||right>=left;
    const room=onRight?right:left;
    const beside=room>=Math.min(156,width);
    const w=beside?Math.min(width,room):width;
    comment.style.width=w+'px';
    const height=comment.offsetHeight;
    const top=beside?y-height/2:y+gap+height<=bounds.height-inset?y+gap:y-gap-height;
    const clamp=(value,max)=>Math.max(inset,Math.min(value,max-inset));
    comment.style.left=clamp(beside?(onRight?x+gap:x-gap-w):x-w/2,bounds.width-w)+'px';
    comment.style.top=clamp(top,bounds.height-height)+'px';
  }
  function drawPins(){
    pins.replaceChildren();
    notes.forEach((n,i)=>{
      const b=document.createElement('button');b.className='ie-pin';b.textContent=i+1;
      b.dataset.noteId=n.id;b.classList.toggle('ie-pin-active',draft?.id===n.id);
      b.setAttribute('aria-expanded',String(draft?.id===n.id));
      b.style.left=n.x*100+'%';b.style.top=n.y*100+'%';b.title=n.text;
      b.setAttribute('aria-label','评论 '+(i+1)+'：'+n.text);
      b.onclick=()=>editComment({...n});pins.append(b);
    });
    if(draft&&!notes.some(n=>n.id===draft.id)){
      const marker=document.createElement('span');marker.className='ie-pin ie-pin-active';marker.textContent=notes.length+1;
      marker.setAttribute('aria-hidden','true');
      marker.style.left=draft.x*100+'%';marker.style.top=draft.y*100+'%';pins.append(marker);
    }
  }
  function segment(op,a,b){
    ctx.save();ctx.globalCompositeOperation=op.kind==='erase'?'destination-out':'source-over';
    ctx.fillStyle=ctx.strokeStyle=op.color;ctx.lineWidth=op.width;ctx.lineCap='round';
    ctx.beginPath();
    if(a===b){ctx.arc(a.x,a.y,op.width/2,0,Math.PI*2);ctx.fill();}
    else{ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
    ctx.restore();
  }
  function shapeBounds(op){
    return {x:Math.min(op.from.x,op.to.x),y:Math.min(op.from.y,op.to.y),
      w:Math.abs(op.from.x-op.to.x),h:Math.abs(op.from.y-op.to.y)};
  }
  function apply(op){
    if(op.kind==='crop'){
      const pixels=ctx.getImageData(op.x,op.y,op.w,op.h);
      notes=notes.map(n=>({...n,x:(n.x*canvas.width-op.x)/op.w,y:(n.y*canvas.height-op.y)/op.h}))
        .filter(n=>n.x>=0&&n.x<=1&&n.y>=0&&n.y<=1);
      canvas.width=op.w;canvas.height=op.h;ctx.putImageData(pixels,0,0);return;
    }
    if(op.kind==='notes'){notes=op.notes;return;}
    if(op.kind==='cutout'){ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(op.image,0,0,canvas.width,canvas.height);return;}
    if(op.kind==='shape'||op.kind==='label'){
      ctx.save();ctx.strokeStyle=ctx.fillStyle=op.color;
      if(op.kind==='shape'){
        const {x,y,w,h}=shapeBounds(op);
        ctx.lineWidth=op.width;ctx.strokeRect(x,y,w,h);
      }else{
        ctx.font=op.size+'px sans-serif';ctx.textBaseline='top';ctx.fillText(op.text,op.point.x,op.point.y);
      }
      ctx.restore();return;
    }
    op.points.forEach((p,i)=>segment(op,op.points[Math.max(0,i-1)],p));
  }
  function remember(op){ops.push(op);undone.length=0;}
  function replay(){
    canvas.width=original.naturalWidth;canvas.height=original.naturalHeight;
    ctx.drawImage(original,0,0);notes=comments.map(n=>({...n}));ops.forEach(apply);
    fit();drawPins();controls();
  }
  function finishNote(save,restoreFocus=false){
    if(!draft)return;
    const id=draft.id,text=commentText.value.trim(),existing=notes.find(n=>n.id===id);
    if(save&&text&&text!==existing?.text){
      const note={...draft,text};
      const next=existing?notes.map(n=>n.id===id?note:n):[...notes,note];
      const op={kind:'notes',notes:next};remember(op);apply(op);
    }
    draft=null;dirtyComment=false;comment.hidden=true;
    drawPins();controls();
    if(restoreFocus){
      const pin=[...pins.children].find(b=>b.dataset.noteId===id);
      (pin||el('[data-tool=comment]')).focus({preventScroll:true});
    }
  }
  function editComment(note){
    if(busy)return;
    finishLabel(true);finishNote(true);
    mode='comment';draft=notes.find(n=>n.id===note.id)||note;
    showSettings();
    commentText.value=draft.text;
    el('[data-delete-note]').hidden=!notes.some(n=>n.id===draft.id);
    el('[data-note]').hidden=!commentText.value.trim();
    comment.hidden=false;positionComment();
    commentText.focus({preventScroll:true});
  }
  function positionLabel(){
    const image=sheet.getBoundingClientRect(),bounds=stage.getBoundingClientRect();
    const x=image.left-bounds.left+labelPoint.x*image.width/canvas.width;
    const y=image.top-bounds.top+labelPoint.y*image.height/canvas.height;
    labelForm.style.left=Math.max(8,Math.min(x,bounds.width-labelForm.offsetWidth-8))+'px';
    labelForm.style.top=Math.max(8,Math.min(y,bounds.height-labelForm.offsetHeight-8))+'px';
  }
  function finishLabel(save){
    if(!labelPoint)return;
    const text=labelInput.value.trim();
    if(save&&text){
      const size=Math.max(12,Math.round(18*canvas.width/canvas.getBoundingClientRect().width));
      const op={kind:'label',text,point:labelPoint,color,size};
      apply(op);remember(op);
    }
    labelPoint=null;labelInput.value='';labelForm.hidden=true;
    controls();
  }
  labelForm.onsubmit=e=>{e.preventDefault();if(!busy)finishLabel(true);};
  labelInput.oninput=controls;
  function chooseMark(modeName){
    const toggleSize=modeName===mode&&(modeName==='draw'||modeName==='erase');
    const showSize=toggleSize&&markSize.hidden;
    finishLabel(true);mode=modeName;showSettings();
    markSize.hidden=!showSize;
  }
  function closeMarkPalette(restoreFocus=false){
    if(markPalette.hidden)return;
    markPalette.hidden=true;
    markSwatch.setAttribute('aria-expanded','false');
    if(restoreFocus)markSwatch.focus({preventScroll:true});
  }
  markSwatch.onclick=()=>{
    if(busy||stroke)return;
    if(!markPalette.hidden){closeMarkPalette();return;}
    markSize.hidden=true;
    markPalette.hidden=false;
    const roomAbove=toolbar.getBoundingClientRect().top-dialog.getBoundingClientRect().top;
    markPalette.classList.toggle('opens-below',roomAbove<markPalette.offsetHeight+12);
    markSwatch.setAttribute('aria-expanded','true');
  };
  markPalette.onclick=e=>{
    const choice=e.target.closest('[data-mark-color]');
    if(!choice||busy||stroke)return;
    color=choice.dataset.markColor;
    markSwatch.style.setProperty('--mark-color',color);
    markPalette.querySelector('[aria-pressed=true]').setAttribute('aria-pressed','false');
    choice.setAttribute('aria-pressed','true');
    closeMarkPalette(true);
  };
  function dismissMarkPalette(e){
    if(!markSwatch.contains(e.target)&&!markPalette.contains(e.target))closeMarkPalette();
  }
  dialog.addEventListener('pointerdown',dismissMarkPalette,true);
  dialog.addEventListener('focusin',dismissMarkPalette);
  function showSettings(){
    sheet.querySelector('.crop-area')?.remove();
    annotating=markModes.has(mode);
    const cropping=mode==='crop';
    closeMarkPalette();
    const expanding=mode==='expand',upscaling=mode==='upscale';
    upscaleTools.hidden=!upscaling;el('.ie-send').hidden=upscaling;
    if(upscaling)factor=2;
    primaryTools.hidden=annotating||cropping||expanding||upscaling;markTools.hidden=!annotating;markSize.hidden=true;
    grip.hidden=cropping||expanding||upscaling;cropTools.hidden=!cropping;expandTools.hidden=!expanding;
    pins.hidden=expanding||upscaling;
    toolbar.classList.toggle('is-annotating',annotating);
    toolbar.classList.toggle('is-cropping',cropping||upscaling);
    toolbar.classList.toggle('is-expanding',expanding);
    toolbar.setAttribute('aria-label',upscaling?'高清化':expanding?'扩图工具':cropping?'裁剪工具':annotating?'标注工具':'图片工具');
    if(toolbarX||toolbarY)moveToolbar(0,0);
    setStatus('');drawPins();controls();
    canvas.style.cursor=mode==='label'?'text':['draw','shape','erase','comment'].includes(mode)?'crosshair':'default';
    if(expanding){
      expansion.enter();canvas.style.cursor='move';
    }else if(mode==='draw'||mode==='erase'){
      const range=markSize.querySelector('input'),output=markSize.querySelector('output');
      range.value=mode==='draw'?brush:eraser;
      const size=()=>{output.value=range.value+' px';if(mode==='draw')brush=+range.value;else eraser=+range.value;};
      range.oninput=size;size();
    }else if(cropping){
      fit();
      const area=document.createElement('div');area.className='crop-area';
      area.innerHTML='<div class="crop-box">'+['nw','ne','sw','se'].map(c=>'<i data-corner="'+c+'"></i>').join('')+'</div>';
      sheet.append(area);
      const box=area.firstChild;
      let rect={l:0.1,t:0.1,r:0.9,b:0.9},drag;
      const pixels=()=>{
        const x=Math.min(canvas.width-1,Math.round(rect.l*canvas.width)),y=Math.min(canvas.height-1,Math.round(rect.t*canvas.height));
        return {kind:'crop',x,y,w:Math.max(1,Math.round(rect.r*canvas.width)-x),h:Math.max(1,Math.round(rect.b*canvas.height)-y)};
      };
      const paint=()=>{
        Object.assign(box.style,{left:rect.l*100+'%',top:rect.t*100+'%',width:(rect.r-rect.l)*100+'%',height:(rect.b-rect.t)*100+'%'});
        const {w,h}=pixels();cropSize.value=w+' × '+h+' px';
      };
      const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
      const at=e=>{const b=area.getBoundingClientRect();return {x:clamp((e.clientX-b.left)/b.width,0,1),y:clamp((e.clientY-b.top)/b.height,0,1)};};
      area.onpointerdown=e=>{
        if(e.button||drag)return;
        drag={...at(e),rect:{...rect},corner:e.target.dataset.corner,move:e.target===box,id:e.pointerId};
        area.setPointerCapture(e.pointerId);e.preventDefault();
      };
      area.onpointermove=e=>{
        if(!drag||drag.id!==e.pointerId)return;
        const {x,y}=at(e),s=drag.rect,c=drag.corner;
        if(c){
          if(c.endsWith('w'))rect.l=clamp(x,0,s.r-1/canvas.width);else rect.r=clamp(x,s.l+1/canvas.width,1);
          if(c.startsWith('n'))rect.t=clamp(y,0,s.b-1/canvas.height);else rect.b=clamp(y,s.t+1/canvas.height,1);
        }else if(drag.move){
          const dx=clamp(x-drag.x,-s.l,1-s.r),dy=clamp(y-drag.y,-s.t,1-s.b);
          rect={l:s.l+dx,r:s.r+dx,t:s.t+dy,b:s.b+dy};
        }else rect={l:Math.min(x,drag.x),r:Math.max(x,drag.x),t:Math.min(y,drag.y),b:Math.max(y,drag.y)};
        paint();
      };
      area.onlostpointercapture=()=>{drag=null;};
      cropApply.onclick=()=>{const op=pixels();apply(op);remember(op);exitCrop();};
      paint();
    }
  }
  function exitCrop(){
    if(busy)return;
    mode='';cropApply.onclick=null;
    showSettings();fit();el('[data-tool=crop]').focus({preventScroll:true});
  }
  cropCancel.onclick=exitCrop;
  function exitExpand(){
    if(busy)return;
    expansion.exit();mode='';showSettings();fit();el('[data-tool=expand]').focus({preventScroll:true});
  }
  el('[data-expand-cancel]').onclick=exitExpand;
  function point(e){
    const r=canvas.getBoundingClientRect();
    return {x:Math.max(0,Math.min(canvas.width,(e.clientX-r.left)*canvas.width/r.width)),
      y:Math.max(0,Math.min(canvas.height,(e.clientY-r.top)*canvas.height/r.height))};
  }
  canvas.onpointerdown=e=>{
    if(busy||pointer!==null||e.button!==0)return;
    markSize.hidden=true;
    const p=point(e);
    if(mode==='comment'){
      e.preventDefault();editComment({id:crypto.randomUUID(),x:p.x/canvas.width,y:p.y/canvas.height,text:''});return;
    }
    if(mode==='label'){
      finishLabel(true);labelPoint=p;labelForm.hidden=false;positionLabel();labelInput.focus({preventScroll:true});
      return;
    }
    if(mode!=='erase'&&mode!=='draw'&&mode!=='shape')return;
    pointer=e.pointerId;canvas.setPointerCapture(pointer);
    if(mode==='shape'){
      stroke={kind:'shape',color,width:brush,from:p,to:p};
      shapePreview.hidden=true;
    }else{
      stroke={kind:mode,color,width:mode==='draw'?brush:eraser,points:[p]};segment(stroke,p,p);
    }
  };
  canvas.onpointermove=e=>{
    if(!stroke||e.pointerId!==pointer)return;
    const p=point(e);
    if(stroke.kind==='shape'){
      stroke.to=p;
      const {x,y,w,h}=shapeBounds(stroke);
      Object.assign(shapePreview.style,{left:x/canvas.width*100+'%',top:y/canvas.height*100+'%',
        width:w/canvas.width*100+'%',height:h/canvas.height*100+'%',borderColor:stroke.color,
        borderWidth:Math.max(1,stroke.width*canvas.clientWidth/canvas.width)+'px'});
      shapePreview.hidden=false;
    }else{segment(stroke,stroke.points.at(-1),p);stroke.points.push(p);}
  };
  canvas.onpointerup=e=>{
    if(!stroke||e.pointerId!==pointer)return;
    if(stroke.kind==='shape'){
      stroke.to=point(e);
      const {w,h}=shapeBounds(stroke);
      if(w>0&&h>0){apply(stroke);remember(stroke);}
    }else remember(stroke);
    shapePreview.hidden=true;stroke=null;pointer=null;controls();
  };
  canvas.onpointercancel=e=>{if(e.pointerId===pointer){stroke=null;pointer=null;shapePreview.hidden=true;replay();}};
  async function runCutout(){
    busy=true;controls();setStatus('正在本机识别主体…');
    let url;
    try{
      const image=new Image();url=URL.createObjectURL(await cutout(await png(canvas)));
      image.src=url;await image.decode();
      const op={kind:'cutout',image};apply(op);remember(op);setStatus('背景已移除');
    }catch(e){setStatus(e.message);}finally{if(url)URL.revokeObjectURL(url);busy=false;controls();}
  }
  commentText.oninput=()=>{
    dirtyComment=commentText.value.trim()!==draft.text.trim();
    el('[data-note]').hidden=!commentText.value.trim();
    controls();
  };
  commentText.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229){if(e.key==='Escape')e.preventDefault();return;}
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();finishNote(true,true);}
  };
  comment.onsubmit=e=>{e.preventDefault();if(!busy)finishNote(true,true);};
  el('[data-delete-note]').onclick=()=>{
    if(!draft||busy)return;
    const op={kind:'notes',notes:notes.filter(n=>n.id!==draft.id)};remember(op);apply(op);
    finishNote(false,true);
  };
  for(const b of dialog.querySelectorAll('[data-tool]'))b.onclick=async()=>{
    if(stroke)return;
    entry?.cancel();
    if(proxyInfo&&!['expand','upscale','angle'].includes(b.dataset.tool)){
      busy=true;controls();setStatus('正在读取原尺寸图片…');
      const previous=original.src;
      try{original.src=sourceURL||asset.url;await original.decode();proxyInfo=null;replay();}
      catch{original.src=previous;setStatus('原图读取失败，请重试。');return;}
      finally{busy=false;controls();}
    }
    finishNote(true);
    if(b.dataset.tool==='angle'){
      busy=true;controls();
      try{
        const {openAngleEditor,anglePrompt}=await import('./angle-editor.js');
        if(!dialog.open)return;
        const {width,height}=proxyInfo||canvas;
        openAngleEditor({parent:dialog,source:canvas,generate:async values=>{
          const edited=ops.some(op=>op.kind!=='notes');
          const prompt=[anglePrompt(values,width,height),
            edited?'第一张为原始素材，以第二张当前编辑后的画面为准。':'',
            ...notes.map((n,i)=>'原图评论 '+(i+1)+'（左起 '+Math.round(n.x*100)+'%，上起 '+Math.round(n.y*100)+'%）'+n.text),
            instruction.value.trim()].filter(Boolean).join('\n');
          await sendEdits(edited?await png(canvas):null,prompt);
        }});
      }catch(e){setStatus('无法打开多角度编辑，请刷新画布重试。');}
      finally{busy=false;controls();}
      return;
    }
    chooseMark(b.dataset.tool);
    if(annotating)el('[data-mark='+mode+']').focus({preventScroll:true});
    if(mode==='upscale')el('[data-scale="2"]').focus({preventScroll:true});
    if(mode==='crop')cropCancel.focus({preventScroll:true});
    if(mode==='cutout')void runCutout();
  };
  function undo(){
    if(busy||stroke||!ops.length)return;
    finishLabel(false);finishNote(false);
    undone.push(ops.pop());replay();showSettings();
  }
  function redo(){
    if(busy||stroke||!undone.length)return;
    finishLabel(false);finishNote(false);
    ops.push(undone.pop());replay();showSettings();
  }
  function exitAnnotation(){
    if(busy||stroke)return;
    finishLabel(true);mode='';showSettings();
    el('[data-tool=draw]').focus({preventScroll:true});
  }
  markTools.onclick=e=>{
    const action=e.target.closest('[data-mark]')?.dataset.mark;
    if(!action||stroke||busy)return;
    if(action==='undo')undo();
    else if(action==='redo')redo();
    else if(action==='exit')exitAnnotation();
    else chooseMark(action);
  };
  el('[data-undo]').onclick=undo;
  el('[data-save]').onclick=async()=>{
    if(stroke)return;
    finishLabel(true);finishNote(true);
    busy=true;controls();setStatus('正在保存…');
    try{await saveCopy(await png(canvas),notes);dialog.close();}
    catch(e){setStatus(e.message);busy=false;controls();}
  };
  async function submitEdits(){
    if(busy||stroke)return;
    finishLabel(true);finishNote(true);
    if(mode==='expand'){
      if(!expansion.valid())return;
      busy=true;controls();setStatus('正在提交扩图…');
      try{
        const {guide,source,geometry}=await expansion.request();
        const whole=geometry.mode==='whole';
        const prompt=(whole?[
          '请用内置生图工具直接生成一张完整扩图。第一张提供内容和细节，第二张指定目标画幅及原内容的位置和占比。',
          `目标宽高比 ${geometry.aspectWidth}:${geometry.aspectHeight}。使用工具当前支持且最接近目标比例的最高原生分辨率和高画质。`,
          '整幅在同一次生成中处理。延续原图的透视、光线、纹理密度和锐度，保持人物、表情、物品、文字、标识及相对位置。完整填满画幅，避免画框、分界线、重影和留白。',
          '直接返回图像模型生成的完整图片。请勿在成图上再贴回原图，也不要通过软件插值放大。'
        ]:pixelPreservingExpansionPrompt(geometry)).concat(instruction.value.trim()).filter(Boolean).join('\n');
        const editedSource=!whole&&geometry.working&&ops.some(op=>op.kind!=='notes')?await png(canvas):null;
        await sendEdits(guide,prompt,{source,geometry,editedSource});
        dialog.close();
      }catch(error){busy=false;controls();setStatus(error.message);}
      return;
    }
    const editedPixels=ops.some(op=>op.kind!=='notes');
    const steps=editedPixels?['请使用图像生成工具，根据第一张原图和第二张编辑参考图完成修改，输出成图。']:[];
    const has=kind=>ops.some(op=>op.kind===kind);
    if(has('draw'))steps.push('手绘标注指示需要修改的位置，成图中去掉标记。');
    if(has('shape')||has('label'))steps.push('矩形和文字标注用于说明修改位置，成图中去掉标记。');
    if(has('erase'))steps.push('移除擦除位置原有的内容。');
    if(has('cutout'))steps.push('移除背景，保留主体和透明背景。');
    if(has('crop'))steps.push('按第二张参考图的裁剪范围构图。');
    notes.forEach((n,i)=>steps.push('评论 '+(i+1)+'（左起 '+(n.x*100).toFixed(1)+'%，上起 '+(n.y*100).toFixed(1)+'%）：'+n.text));
    steps.push(instruction.value.trim());
    busy=true;controls();setStatus('正在发送到 Codex…');
    try{await sendEdits(editedPixels?await png(canvas):null,steps.filter(Boolean).join('\n')||'请根据所附原图生成图片。');dialog.close();}
    catch(e){busy=false;controls();setStatus(e.message);}
  }
  const discard=el('.ie-discard');
  let closing=false;
  discard.onclose=()=>{if(discard.returnValue==='discard')returnToSource();};
  function close(){
    if(closing||ready&&busy)return;
    if(mode==='upscale'){exitUpscale();return;}
    if(ops.length||dirtyComment||labelInput.value.trim()){
      discard.returnValue='';discard.showModal();
    }else returnToSource();
  }
  const isBackdrop=target=>target===dialog||target===stage||target===dock;
  let backdropPress=null;
  dialog.addEventListener('pointerdown',e=>{
    backdropPress=e.isPrimary&&e.button===0&&isBackdrop(e.target)?{x:e.clientX,y:e.clientY}:null;
  });
  dialog.addEventListener('click',e=>{
    const start=backdropPress;
    backdropPress=null;
    if(start&&isBackdrop(e.target)&&isBackdrop(document.elementFromPoint(e.clientX,e.clientY))&&
      Math.hypot(e.clientX-start.x,e.clientY-start.y)<=6)close();
  });
  dialog.oncancel=e=>{
    e.preventDefault();
    if(closing)return;
    if(!markPalette.hidden)closeMarkPalette(true);
    else if(labelPoint)finishLabel(false);
    else if(draft)finishNote(false,true);
    else if(annotating)exitAnnotation();
    else if(mode==='crop')exitCrop();
    else if(mode==='expand')exitExpand();
    else if(mode==='upscale')exitUpscale();
    else close();
  };
  dialog.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.target.closest('dialog')!==dialog)return;
    if(e.key==='Escape'&&draft&&!e.isComposing){e.preventDefault();finishNote(false,true);}
    if(annotating&&!e.isComposing&&(e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&!e.target.matches('input,textarea,select')){
      e.preventDefault();if(e.shiftKey)redo();else undo();
    }
  });
  const observer=new ResizeObserver(fit);observer.observe(stage);
  let sourceURL,entry;
  const visibility=openingImage?.style.visibility;
  function revealImage(){
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const {left,top,width,height}=sheet.getBoundingClientRect();
    const start=imageEntryFrame(openingImage,width,height,left+width/2,top+height/2);
    if(start.transform)openingImage.style.visibility='hidden';
    else Object.assign(start,{opacity:.8,transform:'scale(.96)'});
    // Animate the sheet once, independent of when replay() replaces the pixels.
    entry=sheet.animate([start,start.clipPath?{clipPath:'inset(0px)'}:{}],imageEntryTiming);
  }
  function clearEntry(){
    entry?.cancel();
    if(openingImage)openingImage.style.visibility=visibility;
  }
  async function returnToSource(){
    if(closing||!dialog.open)return;
    closing=true;
    clearTimeout(loadingTimer);
    observer.disconnect();
    const thumb=sourceImage();
    const previousVisibility=thumb?.style.visibility;
    try{
      if(sheet.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
      // In expand mode only the original image, not its extension frame, travels back.
      const target=mode==='expand'?canvas:sheet;
      const from=imageExitStart(target);
      entry?.cancel();
      const {left,top,width,height}=target.getBoundingClientRect();
      const end=imageEntryFrame(thumb,width,height,left+width/2,top+height/2);
      if(end.transform)thumb.style.visibility='hidden';
      dialog.inert=true;
      dialog.classList.add('is-closing');
      const shrink=target.animate([from,{...from,opacity:1,...end}],imageExitTiming);
      const dim=dialog.animate([{opacity:1},{opacity:0}],{...imageExitTiming,pseudoElement:'::backdrop'});
      await Promise.allSettled([shrink.finished,dim.finished]);
    }finally{
      if(thumb)thumb.style.visibility=previousVisibility;
      clearEntry();
      dialog.close();
    }
  }
  dialog.onclose=()=>{
    clearEntry();clearTimeout(loadingTimer);
    processing?.abort();
    if(sourceURL)URL.revokeObjectURL(sourceURL);
    observer.disconnect();composer.dispose();dialog.remove();canvas.width=canvas.height=1;ops.length=undone.length=0;
  };
  // Match the server's preview limit. Never infer the original size from a thumbnail.
  const previewEdge=2048;
  const needsPreview=loadImage||asset.previewUrl||!sourceSize||Math.max(sourceSize.width,sourceSize.height)>previewEdge;
  function previewSize(width,height){
    const ratio=Math.min(1,previewEdge/Math.max(width,height));
    return {width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio))};
  }
  dialog.showModal();controls();
  if(openingImage){
    // Paint only while locked. replay() resets the bitmap before editing or export.
    const bitmap=previewSize(openingImage.naturalWidth,openingImage.naturalHeight);
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    ctx.drawImage(openingImage,0,0,canvas.width,canvas.height);
    openingSize=sourceSize?previewSize(sourceSize.width,sourceSize.height):bitmap;
    fit();revealImage();
  }else sheet.hidden=true;
  const loadingTimer=setTimeout(()=>{
    status.classList.add('is-opening');setStatus('正在打开图片…');
  },700);
  function finishOpening(){
    clearTimeout(loadingTimer);status.classList.remove('is-opening');
    openingSize=null;sheet.hidden=false;
  }
  async function decodeOriginal(){
    if(loadImage){
      const blob=await loadImage();
      if(closing||!dialog.open)return;
      sourceURL=URL.createObjectURL(blob);
    }
    const info=needsPreview&&loadPreview?await loadPreview().catch(()=>null):null;
    if(closing||!dialog.open)return;
    if(info?.preview&&(!animatedGif||!validSize(info.width,info.height)))proxyInfo=info;
    original.src=proxyInfo?.preview.url||sourceURL||asset.url;
    await original.decode();
    if(closing||!dialog.open)return;
    if(!validSize(original.naturalWidth,original.naturalHeight))throw Error('未能建立大图预览，请检查本机图片服务。');
    finishOpening();ready=true;busy=false;setStatus('');replay();
    if(!openingImage)revealImage();
  }
  void decodeOriginal().catch(()=>{
    if(closing||!dialog.open)return;
    clearEntry();finishOpening();sheet.hidden=true;
    setStatus('无法打开此图，请检查原图是否可读且尺寸在编辑范围内。');
  });
}
