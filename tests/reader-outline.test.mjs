import test from 'node:test';
import assert from 'node:assert/strict';
import {renderReply, replyExcerpt} from '../src/components/reply-markdown.js';

const card = text => renderReply(text,{compact:true, renderMessage:html=>html});
const sections = ['## 一、晴日','### 局部细节','## 二、暮色','## 三、清晨','## 四、雨夜']
  .map(h=>h+'\n\n画面内保留必要的景物和说明。').join('\n\n');

test('compact outlines quote only sibling headings, preserving all headings and actions in the reader',()=>{
  const text = sections+'\n\n**我更推荐方案二**，主体清楚。\n\n[参考](https://example.org/)';
  const html = card(text);
  assert.match(html,/<strong>我更推荐方案二<\/strong>/);
  assert.equal(html.match(/class="outline-item numbered"/g).length,3);
  assert.doesNotMatch(html,/局部细节|雨夜/);
  assert.match(html,/查看全文/);
  const full = renderReply(text,{renderMessage:()=>assert.fail('compact renderer used for reading')});
  assert.equal(full,renderReply(text));
  assert.match(full,/<h2>四、雨夜<\/h2>/);
  assert.match(full,/href="https:\/\/example.org\//);
  assert.doesNotMatch(full,/card-outline/);
});

test('conditional, corrected or competing choices never become a standalone recommendation',()=>{
  for(const caveat of ['如果要留白，我推荐方向一。','**推荐方向一**，但仅适合小图。','推荐方向二？',
    '不推荐方向一。','推荐方向一。\n\n更正，改选二。','我推荐方向一。\n\n我推荐方向二。']){
    assert.doesNotMatch(card(sections+'\n\n'+caveat),/<strong>[^<]*推荐/);
  }
});

test('named lists and quote excerpts keep original wording while ordinary prose stays escaped',()=>{
  const text = '已完成两套方案。\n\n1. **日间** 保持景深。\n2. **夜晚** 适当提亮。\n\n'+'其他细节与原版一致。'.repeat(8);
  assert.match(card(text),/已完成两套方案.*日间.*夜晚/);
  assert.equal(replyExcerpt(text),'日间 · 夜晚');
  assert.match(renderReply(text),/<ol>[\s\S]*适当提亮/);
  assert.equal(card('**保留** <b>原稿</b>'),'<strong>保留</strong> &lt;b&gt;原稿&lt;/b&gt;');
  assert.doesNotMatch(card('这是一段没有结构的长回复。'.repeat(30)),/card-outline/);
});
