import assert from 'node:assert/strict';
import test from 'node:test';
import {renderReply,replyAssetResolver,replySvgAssetResolver} from '../src/components/reply-markdown.js';

test('an attachment with escaped spaces and literal Chinese characters renders in the card and detail',()=>{
  const ref='/fixture/outputs/Snapin%20Canvas-Markdown节点预览.png';
  const asset={url:'/uploads/preview.png'};
  const resolveAsset=replyAssetResolver([{assets:[],attachments:[{ref,asset}]}]);
  const reply='前文\n\n![Markdown 节点展示预览]('+ref+')\n\n后文';
  const detail=renderReply(reply,{resolveAsset});
  const detailImage=detail.indexOf('<img class="reply-inline-image"');
  assert.ok(detailImage>detail.indexOf('前文'));
  assert.ok(detailImage<detail.indexOf('后文'));
  for(const html of [detail,renderReply(reply,{compact:true,resolveAsset})]){
    assert.ok(html.includes('src="'+asset.url+'" alt="Markdown 节点展示预览"'));
  }
});

test('an SVG label copies its own stored attachment, including an inline filename',()=>{
  const ref='/fixture/output/钢琴 键.svg';
  const asset={url:'/artifacts/'+ 'a'.repeat(64)+'.svg'};
  const resolveSvgAsset=replySvgAssetResolver({attachments:[{ref,asset}]});
  const reply='可用文件：\x60钢琴 键.svg\x60 或 [钢琴 键.svg]('+ref+')。';
  for(const compact of [true,false]){
    const html=renderReply(reply,{compact,resolveSvgAsset});
    assert.equal(html.split('data-reply-svg-url="'+asset.url+'"').length-1,2);
    assert.ok(!html.includes('data-reply-svg-code'));
  }
});

test('an SVG filename can copy a single complete source in the reply',()=>{
  const intro='可以把下面的源码保存为 \x60钢琴键.svg\x60。';
  const svg='<svg xmlns="http://www.w3.org/2000/svg"><svg><path d="M0 0"/></svg></svg>';
  const fenced=renderReply(intro+'\n\n\x60\x60\x60svg\n'+svg+'\n\x60\x60\x60',{compact:true});
  assert.ok(fenced.includes('class="reply-code-label"'));
  assert.equal(fenced.split('data-reply-svg-code').length-1,2);
  assert.ok(renderReply(intro+'\n\n'+svg,{compact:true}).includes('data-reply-svg-code='));
  assert.ok(!renderReply(intro+'\n\n'+svg+'\n\n'+svg,{compact:true}).includes('data-reply-svg-code='));
  assert.ok(!renderReply(intro+'\n\n\x60\x60\x60svg\n<svg><path/>\n\x60\x60\x60',{compact:true}).includes('data-reply-svg-code='));
});
