import {createInterface} from 'node:readline';
import {openBoard,version as buildVersion} from './launch-board.mjs';

const mcpTool={
  name:'open_board',title:'打开项目画布',
  description:'启动或复用当前 Mac 上的团队版画布，在用户要求打开画布时使用。',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{title:'打开项目画布',readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}
};
const versions=new Set(['2024-11-05','2025-03-26','2025-06-18','2025-11-25']);
const resultText=text=>({content:[{type:'text',text}]});
const emit=message=>process.stdout.write(JSON.stringify(message)+'\n');
const dispatch=async request=>{
  const {id,method,params}=request??{};
  if(!Object.hasOwn(request??{},'id'))return;
  let result;
  if(method==='initialize'){
    const version=params?.protocolVersion;
    result={protocolVersion:versions.has(version)?version:'2025-11-25',capabilities:{tools:{}},
      serverInfo:{name:'project-canvas',version:buildVersion}};
  }else if(method==='ping')result={};
  else if(method==='tools/list')result={tools:[mcpTool]};
  else if(method==='tools/call'&&params?.name===mcpTool.name){
    try{result=resultText('[打开项目画布]('+await openBoard()+'/)');}
    catch(error){result={...resultText(error.message),isError:true};}
  }else{
    emit({jsonrpc:'2.0',id,error:{code:-32601,message:'Unsupported MCP method or tool'}});
    return;
  }
  emit({jsonrpc:'2.0',id,result});
};
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  if(!line.trim())continue;
  try{await dispatch(JSON.parse(line));}
  catch{emit({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid MCP request'}});}
}
