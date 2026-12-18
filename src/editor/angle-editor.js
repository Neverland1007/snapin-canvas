const presets=[
  ['左上',315,30],['上方',0,30],['右上',45,30],
  ['左侧',270,0],['正面',0,0],['右侧',90,0],
  ['左下',315,-30],['下方',0,-30],['右下',45,-30]
];
const axes=[
  ['yaw','水平',0,360],
  ['pitch','垂直',-30,60],
  ['distance','景别缩放',-100,100]
];
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const wrap=a=>(a%360+360)%360;
const rad=Math.PI/180;

export function anglePrompt({yaw,pitch,distance},width,height){
  const a=wrap(yaw),offset=Math.min(a,360-a),side=a<180?'右':'左';
  const horizontal=a===0?'保持原相机水平方位':a===180?'绕到原机位的正对面，呈现背向原相机的一面':
    '向画面'+side+'侧绕行 '+offset+'°，从主体的'+side+(offset<90?'前方':offset===90?'侧面':'后方')+'拍摄';
  const vertical=pitch===0?'与主体等高平视':pitch>0?'从上往下俯拍 '+pitch+'°，让顶部清晰可见':'从下往上仰拍 '+(-pitch)+'°，表现低机位透视';
  const framing=distance===0?'标准景别，保持主体在画面中的占比':
    (distance<0?'拉近镜头，突出主体细节':'拉远镜头，适当展示更多环境')+'，主体在画面中的线性尺寸约为原来的 '+Math.round(100*1.6**(-distance/100))+'%';
  return [
    '多角度编辑 · 水平 '+yaw+'°，垂直 '+pitch+'°，'+framing+'。',
    '请直接用图像生成工具，基于所附素材生成一张新的单幅图片。原相机的位置是水平 0°，左右以原图观看者为准。相机始终指向主体中心，'+horizontal+'；'+vertical+'。',
    '锁定同一瞬间，主体的身份、姿势、动作、朝向、衣饰、材质、配色与环境保持不变。只移动相机，根据新机位重建透视、可见面、遮挡和投影，合理推断原图看不到的部分。不要让主体转身或转头追随镜头。',
    '保留原有画风、光线和画幅比例（'+width+' × '+height+'）。禁止简单翻转、旋转或拉伸原图，不要拼图、角度标注、相机图标或界面。'
  ].join('\n');
}

function rangeRow([key,label,min,max]){
  return `<div class="angle-axis">
    <label for="angle-${key}">${label}</label><output for="angle-${key}" aria-hidden="true"></output>
    <div class="angle-track"><input type="range" id="angle-${key}" min="${min}" max="${max}" step="1"></div>
  </div>`;
}

function directionButton([label,yaw,pitch]){
  return `<button type="button" data-yaw="${yaw}" data-pitch="${pitch}">${label}</button>`;
}

export function openAngleEditor({parent,source,generate}){
  const dialog=document.createElement('dialog');
  dialog.className='angle-editor';dialog.setAttribute('aria-label','多角度编辑');
  dialog.innerHTML=`<header><h2>多角度</h2>
    <button type="button" data-angle-reset aria-label="重置参数" title="重置参数"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2v4h4M2.4 6a5.8 5.8 0 1 1 .1 4.2"/></svg></button></header>
    <div class="angle-content">
      <div class="angle-stage"><canvas tabindex="0" aria-label="相机方位示意，拖动或使用方向键调整视角" title="拖动调整视角，方向键微调，按住 Shift 每次调整 15°"></canvas>
        ${['上移','右移','下移','左移'].map((name,i)=>`<button type="button" data-orbit-step="${i}" style="--rotation:${i*90}deg" aria-label="相机${name} 15°"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 10 4-4 4 4"/></svg></button>`).join('')}
      </div>
      <details class="angle-directions">
        <summary>摄像机方位<span></span><img src="assets/project-chevron.svg" alt=""></summary>
        <div class="angle-presets" role="group" aria-label="摄像机方位">${presets.map(directionButton).join('')}</div>
      </details>
      ${axes.map(rangeRow).join('')}
      <div role="status"></div>
      <footer><button type="button" data-angle-close>取消</button>
        <button type="button" data-angle-generate>生成</button></footer>
    </div>`;
  parent.append(dialog);
  const el=s=>dialog.querySelector(s),canvas=el('canvas'),submit=el('[data-angle-generate]');
  const directions=el('.angle-directions'),summary=el('summary'),selection=el('summary span');
  const buttons=[...dialog.querySelectorAll('.angle-presets button')];
  const inputs=axes.map(([key])=>el('#angle-'+key));
  const outputs=dialog.querySelectorAll('.angle-axis output');
  const state={yaw:315,pitch:30,distance:0};
  let busy=false,drag=null,frame=0;
  function draw(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;drawOrbit(canvas,source,state);});
  }
  function update(values){
    if(busy)return;
    Object.assign(state,values);
    const preset=buttons.find(b=>+b.dataset.yaw===wrap(state.yaw)&&+b.dataset.pitch===state.pitch);
    selection.textContent=preset?.textContent||'自定义';
    for(const b of buttons)b.setAttribute('aria-pressed',String(b===preset));
    axes.forEach(([key,,min,max],i)=>{
      const input=inputs[i],track=input.parentElement,value=state[key];
      input.value=value;
      const text=key==='distance'?(value===0?'标准':(value<0?'近':'远')+Math.abs(value)+'%'):value+'°';
      input.setAttribute('aria-valuetext',text);
      track.style.setProperty('--progress',(value-min)/(max-min)*100+'%');
      outputs[i].textContent=text;
    });
    draw();
  }
  buttons.forEach(b=>b.onclick=()=>{
    update({yaw:+b.dataset.yaw,pitch:+b.dataset.pitch});
    directions.open=false;
    summary.focus({preventScroll:true});
  });
  inputs.forEach((input,i)=>input.oninput=()=>update({[axes[i][0]]:+input.value}));
  el('[data-angle-reset]').onclick=()=>update({yaw:0,pitch:0,distance:0});
  function nudge(dx,dy){
    update({yaw:dx?wrap(state.yaw+dx):state.yaw,pitch:clamp(state.pitch+dy,-30,60)});
  }
  for(const b of dialog.querySelectorAll('[data-orbit-step]')){
    b.onclick=()=>nudge(...[[0,15],[15,0],[0,-15],[-15,0]][b.dataset.orbitStep]);
  }
  canvas.onpointerdown=e=>{
    if(busy||drag||e.button)return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,...state};
  };
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const unit=360/Math.min(canvas.clientWidth,canvas.clientHeight);
    update({yaw:wrap(drag.yaw+Math.round((e.clientX-drag.x)*unit)),
      pitch:clamp(drag.pitch-Math.round((e.clientY-drag.y)*unit/2),-30,60)});
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  canvas.onkeydown=e=>{
    const step=e.shiftKey?15:1;
    const delta={ArrowUp:[0,step],ArrowDown:[0,-step],ArrowLeft:[-step,0],ArrowRight:[step,0]}[e.key];
    if(delta){e.preventDefault();nudge(...delta);}
  };
  submit.onclick=async()=>{
    if(busy)return;
    busy=true;el('.angle-content').inert=true;el('header').inert=true;
    submit.textContent='提交中…';el('[role=status]').textContent='';
    try{
      await generate({...state});
      dialog.close();parent.close();
    }catch(error){
      busy=false;el('.angle-content').inert=false;el('header').inert=false;
      submit.textContent='生成';el('[role=status]').textContent=error.message;submit.focus();
    }
  };
  el('[data-angle-close]').onclick=()=>dialog.close();
  dialog.oncancel=e=>{e.stopPropagation();if(busy)e.preventDefault();};
  let outside=false;
  dialog.onpointerdown=e=>{
    const b=dialog.getBoundingClientRect();
    outside=e.target===dialog&&(e.clientX<b.left||e.clientY<b.top||e.clientX>b.right||e.clientY>b.bottom);
  };
  dialog.onclick=e=>{if(outside&&e.target===dialog&&!busy)dialog.close();outside=false;};
  const observer=new ResizeObserver(draw);
  dialog.onclose=()=>{
    observer.disconnect();cancelAnimationFrame(frame);dialog.remove();
    if(parent.open)parent.querySelector('[data-tool=angle]').focus({preventScroll:true});
  };
  dialog.showModal();observer.observe(canvas);update({});
}

// Orthographic wireframe. Draw the far half first, with a more subdued stroke.
function drawOrbit(canvas,source,{yaw,pitch,distance}){
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=window.devicePixelRatio||1;
  if(!w||!h)return;
  canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  const c=canvas.getContext('2d'),unit=Math.min(w,h)/366;
  c.setTransform(dpr*unit,0,0,dpr*unit,canvas.width/2,canvas.height/2);
  const r=126;
  const project=(u,v)=>{
    const x=Math.cos(v)*Math.sin(u),y=Math.sin(v),z=Math.cos(v)*Math.cos(u);
    return [x*r,(.5*z-.8660254*y)*r,.8660254*z+.5*y];
  };
  for(const front of [false,true]){
    c.beginPath();
    function curve(fn){
      let connect=false;
      for(let i=0;i<=180;i++){
        const [x,y,z]=fn(i*2*rad);
        if((z>=0)!==front){connect=false;continue;}
        if(connect)c.lineTo(x,y);else c.moveTo(x,y);
        connect=true;
      }
    }
    for(let j=0;j<6;j++)curve(v=>project((j*30+15)*rad,v));
    for(let j=-2;j<=2;j++)curve(u=>project(u,j*30*rad));
    c.lineWidth=.7;c.strokeStyle=front?'#555':'#393939';c.stroke();
  }
  c.beginPath();c.arc(0,0,r,0,2*Math.PI);c.stroke();
  const imageScale=101/Math.max(source.width,source.height)*1.6**(-distance/100);
  const iw=source.width*imageScale,ih=source.height*imageScale;
  c.save();c.beginPath();c.roundRect(-iw/2,-ih/2,iw,ih,6);
  c.shadowBlur=12*dpr;c.shadowColor='#0004';c.fillStyle='#292929';c.fill();c.shadowBlur=0;
  c.clip();c.drawImage(source,-iw/2,-ih/2,iw,ih);c.restore();
  // Offset the level camera toward the visible side of the equator.
  // Taper the offset for elevated shots so the upper presets stay distinct.
  const a=yaw*rad,v=pitch*rad,depth=Math.cos(v)*Math.cos(a);
  const orbit=r*(1.07+distance*.0008);
  const x=orbit*Math.cos(v)*Math.sin(a);
  const tilt=.5*depth*clamp(1-pitch*Math.sign(depth)/30,0,1);
  const y=orbit*(tilt-Math.sin(v));
  const length=Math.hypot(x,y),angle=Math.atan2(y,x);
  c.save();c.rotate(angle);
  const glow=c.createLinearGradient(length-10,0,0,0);
  glow.addColorStop(0,'#ffffff45');glow.addColorStop(1,'#ffffff00');
  c.fillStyle=glow;c.beginPath();c.moveTo(length-15,0);c.lineTo(-12,-45);c.lineTo(-12,45);c.fill();
  if(depth<-.01)c.setLineDash([3,3]);
  c.beginPath();c.moveTo(length-12,0);c.lineTo(0,0);c.strokeStyle='#fff6';c.lineWidth=1.5;c.stroke();
  c.restore();
  drawCamera(c,source,x,y,depth);
}

function drawCamera(c,source,x,y,depth){
  c.save();c.translate(x,y);
  const dir=Math.atan2(-y,-x);
  c.rotate(dir);
  c.strokeStyle='#777';c.lineWidth=.55;
  c.fillStyle='#444';c.beginPath();c.roundRect(7,-7,15,14,3);c.fill();c.stroke();
  c.fillStyle='#555';c.beginPath();c.ellipse(21,0,2,7,0,0,Math.PI*2);c.fill();c.stroke();
  c.fillStyle='#353535';c.beginPath();c.roundRect(-16,-16,30,32,2);c.fill();c.stroke();
  c.strokeStyle='#555';c.strokeRect(0,-13,11,26);
  c.translate(-11,0);
  c.rotate(-dir);
  const slope=clamp(-x/180,-.5,.5);
  c.transform(.85,-.12,-slope,.78,0,0);
  c.fillStyle='#424242';c.strokeStyle='#969696';c.fillRect(-16,-18,32,36);c.strokeRect(-16,-18,32,36);
  c.fillStyle='#1b1b1c';c.fillRect(-13,-15,26,29);
  const scale=Math.max(26/source.width,29/source.height);
  c.beginPath();c.rect(-13,-15,26,29);c.clip();
  c.globalAlpha=depth<0 ? .65 : .95;
  c.drawImage(source,-source.width*scale/2,-source.height*scale/2,source.width*scale,source.height*scale);
  c.restore();
}
