// Draw in the avatar's 100-unit face space. Project the tips, bridge and
// reflections together so the glasses wrap around the head during a turn.
export function coachShades(ctx,eyes,light,pass,project){
  const shadow=pass==='shadow';
  const opacity=eyes.map(eye=>Math.min(1,Math.max(0,(eye.z-0.18)*3.2)));
  ctx.save();
  if(shadow)ctx.translate(-light.lx,1.8-light.ly);
  ctx.lineCap='round';
  ctx.lineJoin='round';
  ctx.globalAlpha=Math.min(...opacity)*(shadow?0.28:1);
  ctx.beginPath();
  ctx.moveTo(...project(-5,2));
  ctx.quadraticCurveTo(...project(0,1),...project(5,2));
  ctx.strokeStyle='#090a08';
  ctx.lineWidth=3.6;
  ctx.stroke();
  if(!shadow){
    ctx.beginPath();
    ctx.moveTo(...project(-3,0.9));
    ctx.lineTo(...project(3,0.9));
    ctx.strokeStyle='#51544f';
    ctx.lineWidth=0.65;
    ctx.stroke();
  }
  for(const [index,side] of [[0,-1],[1,1]]){
    if(!opacity[index])continue;
    const point=(x,y)=>project(side*x,y);
    ctx.globalAlpha=opacity[index]*(shadow?0.3:1);
    ctx.beginPath();
    ctx.moveTo(...point(3.3,1));
    ctx.bezierCurveTo(...point(6,-3.6),...point(18,-5.8),...point(36,-9.6));
    ctx.bezierCurveTo(...point(28,1),...point(21,10),...point(14,10));
    ctx.bezierCurveTo(...point(9,10),...point(3,5.8),...point(3.3,1));
    ctx.closePath();
    ctx.lineWidth=1.5;
    ctx.strokeStyle='#070806';
    ctx.fillStyle='#08090a';
    ctx.fill();
    if(shadow)continue;
    ctx.stroke();

    const glare=ctx.createLinearGradient(...point(20,-5),...point(20,6));
    glare.addColorStop(0,'#797b79');
    glare.addColorStop(1,'#141416');
    ctx.fillStyle=glare;
    ctx.beginPath();
    ctx.moveTo(...point(16,-2));
    ctx.lineTo(...point(28,-5.2));
    ctx.lineTo(...point(23,side<0?4:0));
    ctx.lineTo(...point(12,5));
    ctx.closePath();
    ctx.fill();

    const rim=ctx.createLinearGradient(...point(6,0),...point(35,-9));
    rim.addColorStop(0,'#132107');
    rim.addColorStop(0.52,'#dcff94');
    rim.addColorStop(1,'#5ba600');
    ctx.strokeStyle=rim;
    ctx.lineWidth=0.95;
    ctx.beginPath();
    ctx.moveTo(...point(5,0));
    ctx.quadraticCurveTo(...point(10,-4),...point(35,-9));
    ctx.stroke();
  }
  ctx.restore();
}
