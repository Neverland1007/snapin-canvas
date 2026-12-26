import {test} from 'node:test';
import assert from 'node:assert/strict';
import {threadTitle,displayedTitles} from '../src/components/thread-title.mjs';

test('同一扩图模板按画幅、方向、尺寸或比例区分',()=>{
  const prefix='请生成一张无缝扩图。第一张图是内容和细节基准，第二张图是构图定位。第二张图中原图的矩形和透明区域分别表示固定位置和待补范围。';
  assert.equal(threadTitle(prefix+'\n目标画幅 1200 × 1600，新增范围为左100 px、右100 px、上200 px、下200 px。'),'竖版四向扩图 · 1200 × 1600');
  assert.equal(threadTitle(prefix+'\n目标画幅 1600 × 1200，新增范围为右100 px。'),'横版向右扩图 · 1600 × 1200');
  assert.equal(threadTitle('请生成一张扩图。\n最终画幅 2520 × 1080，原图 1920 × 1080 位于左起 252、上起 0 像素处。'),'横版左右扩图 · 2520 × 1080');
  assert.equal(threadTitle('请用内置生图工具直接生成一张完整扩图。\n目标宽高比 9:16。'),'竖版整体扩图 · 9:16');
});

test('短标题突出文案、编辑意图和分支类型',()=>{
  assert.equal(threadTitle('保持字体设计风格，文案改成“春日集市”'),'字体设计 · 春日集市');
  assert.equal(threadTitle('请使用图像生成工具，根据第一张原图和第二张编辑参考图完成修改，输出成图。\n手绘标注指示需要修改的位置，成图中去掉标记。\n去掉右上角的云','redo'),'去掉右上角的云 · 重做分支');
  assert.equal(threadTitle('参考图1，调整一下灯光','branch'),'调整灯光 · 分支');
  assert.equal(threadTitle('春日海报\n\n图片标注评论：\n参考图 1，评论 1：修改'),'春日海报');
  assert.equal([...threadTitle('🍊'.repeat(64))].length,24);
});

test('旧标题仅作显示转换，分支带来源，手动标题与原始数据保持原样',()=>{
  const child={kind:'real',code:'B',parent:'base',title:'画布分支 · 帮我调整灯光',nodes:[{kind:'inputText',prompt:'帮我调整灯光'}]};
  const lanes=[{kind:'real',title:'节日海报',nodes:[{id:'base'}]},child,{...child,code:'C'},
    {...child,title:'画布分支 · 我自己起的名字'}, {...child,startTurn:'other'}];
  const before=structuredClone(lanes);
  assert.deepEqual([...displayedTitles(lanes).values()],['节日海报','调整灯光 · 分支自 节日海报 · B','调整灯光 · 分支自 节日海报 · C','画布分支 · 我自己起的名字',child.title]);
  assert.deepEqual(lanes,before);
});
