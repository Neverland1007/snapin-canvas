import test from 'node:test';
import assert from 'node:assert/strict';
import {anglePrompt} from '../src/editor/angle-editor.js';

const view=(yaw,pitch=0,distance=0)=>anglePrompt({yaw,pitch,distance},1200,900);

test('水平角以原观察者为基准，区分左右、背面和一整圈',()=>{
  for(const [angle,side] of [[45,'右前方'],[90,'右侧面'],[135,'右后方'],[225,'左后方'],[270,'左侧面'],[315,'左前方']]){
    assert.ok(view(angle).includes(side));
  }
  assert.match(view(180),/背向原相机/);
  for(const angle of [0,360])assert.match(view(angle),/保持原相机水平方位/);
});

test('左上预设与连续角度传入生成要求，保留画幅和主体',()=>{
  const prompt=view(315,30);
  assert.match(prompt,/左侧绕行 45°/);
  assert.match(prompt,/俯拍 30°/);
  assert.match(prompt,/1200 × 900/);
  assert.match(prompt,/保持不变/);
  assert.match(view(302,-23),/左侧绕行 58°.*仰拍 23°/);
  assert.match(view(0,60),/俯拍 60°/);
});

test('拉近和拉远按相反方向改变占比，标准景别保持不变',()=>{
  assert.match(view(0,0,-100),/拉近.*160%/);
  assert.match(view(0,0,100),/拉远.*63%/);
  assert.match(view(0),/标准景别/);
});
