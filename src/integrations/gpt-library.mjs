import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// The desktop reader publishes complete snapshots here. Only selected records
// and their own images are served, through the board's authenticated routes.
const userData=process.platform==='darwin'?path.join(os.homedir(),'Library','Application Support')
  :process.env.LOCALAPPDATA||process.env.XDG_DATA_HOME||path.join(os.homedir(),'.local','share');
export const library=process.env.BOARD_GPT_LIBRARY||path.join(userData,'Codex Project Canvas','chatgpt-library');
const json=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const digest=/^[a-f0-9]{64}$/;
const imageKey=/^[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/;
const types={png:'image/png',jpg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif'};

async function catalog(){
  try{return await json(path.join(library,'catalog.json'));}
  catch(e){if(e.code==='ENOENT')return {entries:[],preparedAt:null};throw e;}
}
export async function listGPT(query){
  const {entries,preparedAt}=await catalog();
  const term=String(query??'').trim().toLowerCase();
  return {data:entries.filter(x=>x.name.toLowerCase().includes(term)).map(({id,name})=>({id,name})),next:null,preparedAt};
}
export async function readGPT(id){
  const entry=(await catalog()).entries.find(x=>x.id===id);
  if(!entry||!digest.test(entry.record))throw Error('这条对话还没有准备到本机导入库。');
  return json(path.join(library,entry.record+'.json'));
}
export async function readGPTImage(id,key){
  if(typeof key!=='string'||!imageKey.test(key))throw Error('图片编号无效');
  const record=await readGPT(id);
  if(!record.images.includes(key))throw Error('这张图片不属于所选对话');
  return {data:await fs.readFile(path.join(library,key)),mime:types[path.extname(key).slice(1)]};
}
