import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';

export const serverName='snapin_sunburst';
export const toolName='render_image';
export const dispatchNote='本轮画布选择了 API 生图。请先根据当前会话、分支范围和本轮输入理解修改意图，保留用户已确认的细节、原文和参考图顺序。只将出图必要的描述整理为完整提示词。最终出图只调用一次 snapin_sunburst 的 render_image 工具（需要时先搜索该工具），不调用内置生图、其他工具生图或自行访问 API。工具自动附带本轮所有参考图。按用户目标选择宽高比，未指定时沿用主参考图比例，无图默认横版。不要把无关历史、路径或密钥放进提示词。工具失败请告知原因并停止，不要重试或降级。画布会直接显示原图，回复无需再贴图片。此规则只适用于本轮。\n\n';
const tool={name:toolName,description:'Use GPT Image 2.6 Sunburst for one final 4K render. All current image attachments are supplied in order. Choose target width:height, e.g. 16:9, 9:16, 1:1. Do not retry.',
  inputSchema:{type:'object',properties:{prompt:{type:'string',description:'Self-contained generation or editing instructions, including applicable prior decisions.'},aspect_ratio:{type:'string',description:'Target width:height (positive integers).'}},required:['prompt','aspect_ratio'],additionalProperties:false}};

export function dimensions(ratio){
  const match=typeof ratio==='string'&&ratio.trim().match(/^(\d{1,5})\s*[:：x×/]\s*(\d{1,5})$/i);
  if(!match)throw Error('无法识别目标比例，请在提示词中写明宽高比。');
  const w=Number(match[1]),h=Number(match[2]),r=w/h;
  if(!w||!h||r<1/3||r>3)throw Error('Sunburst 支持 1:3 到 3:1 的画幅。');
  const scale=Math.min(3840/Math.max(w,h),Math.sqrt(8294400/(w*h)));
  return [w,h].map(v=>16*Math.floor(v*scale/16+1e-8)).join('x');
}

// One capability per writer. The model controls only the prompt and aspect ratio.
// No project paths, credentials, external URLs or arbitrary file arguments.
export async function openImageTool(render){
  const capability='/'+randomUUID();
  let current,job,closed=false;
  const controller=new AbortController();
  const server=http.createServer(async(req,res)=>{
    const reply=(status,body)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(body?JSON.stringify(body):undefined);};
    if(req.headers.origin||req.url!==capability||req.headers.host!==authority)return reply(403);
    if(req.method!=='POST')return reply(405);
    try{
      const chunks=[];let n=0;
      for await(const chunk of req){if((n+=chunk.length)>256*1024)return reply(413);chunks.push(chunk);}
      const {method,id,params}=JSON.parse(Buffer.concat(chunks).toString());
      if(id==null)return reply(202);
      const result=value=>reply(200,{jsonrpc:'2.0',id,result:value});
      if(method==='initialize')return result({protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:serverName,version:'1.0.0'}});
      if(method==='ping')return result({});
      if(method==='tools/list')return result({tools:[tool]});
      if(method!=='tools/call'||params?.name!==toolName)return reply(200,{jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});
      if(closed||!current)return result({isError:true,content:[{type:'text',text:'此轮次不可用。'}]});
      job??=Promise.resolve().then(()=>render(current,params.arguments,controller.signal))
        .catch(()=>({isError:true,content:[{type:'text',text:'画布未能完成出图，请检查结果，不要重复调用。'}]}));
      result(await job);
    }catch{reply(400);}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const authority='127.0.0.1:'+server.address().port;
  server.unref();
  return {
    // Selecting API mode and pressing Send authorizes only this single-use renderer.
    args:['-c','features.image_generation=false','-c',`mcp_servers.${serverName}={url="http://${authority}${capability}",tool_timeout_sec=660,required=true,tools.render_image.approval_mode="approve"}`],
    bind(turnId){if(!current)current=turnId;},
    close(){if(closed)return;closed=true;controller.abort();server.close();server.closeAllConnections();}
  };
}
