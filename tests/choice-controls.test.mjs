import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';

test('画布模板中的 select 仅保存选项，不直接显示系统菜单',async()=>{
  const root=new URL('../src/',import.meta.url);
  const templates=(await readdir(root,{recursive:true})).filter(name=>/\.(html|[jt]sx?)$/.test(name));
  assert.ok(templates.includes('frontend/index.html')&&templates.includes('frontend/app.js'));
  const visible=[];
  for(const name of templates){
    const source=await readFile(new URL(name,root),'utf8');
    for(const match of source.matchAll(/<select\b[^>]*>/gi)){
      if(!/\shidden(?=[\s>])/.test(match[0])){
        visible.push(name+':'+source.slice(0,match.index).split('\n').length+' '+match[0]);
      }
    }
  }
  assert.deepEqual(visible,[],'请隐藏原生 select 并复用 mountChoice 或 bindChoice');
});
