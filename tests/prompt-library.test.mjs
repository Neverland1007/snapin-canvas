import test from 'node:test';
import assert from 'node:assert/strict';
import {promptPickerLayout} from '../src/frontend/prompt-library.js';

const form = {top:480,bottom:655,right:570,width:456};
const trigger = {top:620,bottom:643,left:233};

test('Prompts 跟随输入框显示宽度，保留标准尺寸和窄屏可读性',()=>{
  for(const [width,expected] of [[570,440],[513,396],[456,352],[366,352],[296,296]]){
    const panel=promptPickerLayout({...form,width},trigger,661,668);
    assert.equal(panel.width,expected);
    assert.equal(panel.scale,Math.max(expected,352)/496);
    assert.ok(panel.left+panel.width<=661-8);
    assert.ok(panel.up);
    assert.equal(panel.top+panel.height,trigger.top-8);
  }
});

test('图片编辑与画布均贴近提示词按钮，靠近顶部时向下展开',()=>{
  const editor={top:677,bottom:820,width:491,right:640};
  const panel=promptPickerLayout(editor,{left:275,top:778,bottom:806},790,841);
  assert.equal(Math.round(panel.width),379);
  assert.equal(panel.left,275);
  assert.equal(panel.top+panel.height,778-8);
  const down=promptPickerLayout({...form,top:12,bottom:187},{left:400,top:149,bottom:171},661,668);
  assert.equal(down.up,false);
  assert.equal(down.top,171+8);
});

test('上方能显示紧凑列表时，即使下方更宽敞也从图标向上展开',()=>{
  const panel=promptPickerLayout(form,{left:193,top:300,bottom:323},607,800);
  assert.ok(panel.up);
  assert.equal(panel.left,193);
  assert.equal(panel.top+panel.height,292);
});

test('短窗口和长草稿保留视口边距及提示词按钮',()=>{
  const panel=promptPickerLayout({top:12,bottom:348,width:456,right:635},
    {top:305,bottom:330,left:460},640,360);
  assert.ok(panel.compact);
  assert.ok(panel.top>=8 && panel.top+panel.height<=305-8);
  assert.ok(panel.left>=8 && panel.left+panel.width<=640-8);
});
