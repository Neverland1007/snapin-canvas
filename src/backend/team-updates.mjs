import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export function busyWriter(writers){
  return [...writers.values()].some(w=>w.active||w.submitting||w.stopping||w.queued.size);
}

// Only a worker forked by the team launcher can activate updates. The browser
// cannot select a feed, an install path, an executable or a process ID.
export function teamUpdates({busy,storedProjects,storageScope,base,port,closeEvents}){
  const version=process.env.CANVAS_TEAM_BUILD;
  if(!version||!process.send||!process.env.BOARD_INSTANCE)return null;
  const trial=JSON.parse(process.env.CANVAS_TEAM_TRIAL||'null');
  let channel=process.env.CANVAS_TEAM_CHANNEL;
  const clients=new Map(),pending=new Map();
  let server,locked=true,drained=false,activeRequests=0,prepared,rollback;
  function listen(){
    server.listen(port,'127.0.0.1',()=>{
      if(locked)process.send({type:'listening',version,scope:storageScope});
    });
  }
  process.on('message',message=>{
    if(message.type==='reply')pending.get(message.id)?.(message);
    if(message.type==='live')locked=false;
    if(message.type==='retire'&&drained)process.exit(0);
    if(message.type==='resume'&&drained){
      rollback=message.attempt;
      drained=false;
      locked=false;
      prepared=null;
      listen();
    }
  });
  function query(action,{manual,version,channel}){
    if(!process.connected)throw Error('更新服务未连接');
    const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('更新请求超时'))},['prepare','prefetch'].includes(action)?150000:15000);
      pending.set(id,reply=>{
        pending.delete(id);clearTimeout(timer);
        if(reply.error)reject(Error(reply.error));
        else resolve(reply.value);
      });
      process.send({type:'update',action,id,manual:manual===true,version,channel});
    });
  }
  function blocked(client){
    if(!clients.has(client))return '正在确认当前画板连接';
    if(clients.size!==1)return '请先保存并关闭其他团队画板标签页';
    if(activeRequests||busy())return '正在等待画板任务完成';
    return '';
  }
  return {
    async start(httpServer){
      server=httpServer;
      const pkg=JSON.parse(await readFile(join(base,'package.json'),'utf8'));
      if(pkg.version!==version)throw Error('安装版本不匹配');
      if(trial){
        const {project}=await storedProjects('read',{id:trial.project});
        if(trial.scope!==storageScope||!Array.isArray(project?.board?.lanes)||project.meta.revision!==trial.revision)
          throw Error('新版无法读取当前工程');
      }
      listen();
    },
    session:()=>({teamUpdates:true,version,channel,rollback,attempt:trial?.attempt}),
    locked:()=>locked,
    track(res){
      // Disconnected POSTs can still be writing, while a GET may be streaming
      // an original asset after its request handler has returned.
      activeRequests++;
      return ()=>{
        if(res.closed||res.writableFinished)activeRequests--;
        else res.once('close',()=>activeRequests--);
      };
    },
    watch(req,res,id){
      if(!/^[a-f0-9-]{36}$/.test(id)||req.headers['sec-fetch-site']!=='same-origin'||
        req.headers.accept!=='text/event-stream'||clients.has(id)){
        res.writeHead(403);res.end();return;
      }
      clients.set(id,res);
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
      res.write('data: ready\n\n');
      const pulse=setInterval(()=>res.write(': alive\n\n'),20000);
      res.once('close',()=>{clearInterval(pulse);clients.delete(id)});
    },
    async handle(action,body,res){
      if(locked)throw Error('画板正在切换版本');
      if(action==='status')return {waiting:blocked(body.client)};
      if(action==='check'||action==='progress')return query(action,body);
      if(action==='skip'||action==='restore'||action==='channel'){
        const result=await query(action,body);
        if(action==='channel')channel=result.channel;
        if(result.skipped||action==='channel')prepared=null;
        for(const [id,stream] of clients){
          if(id!==body.client)stream.write('event: preference\ndata: '+(channel||'changed')+'\n\n');
        }
        return result;
      }
      if(action==='prefetch'){
        if(activeRequests||busy())return {deferred:true};
        return query(action,body);
      }
      if(action==='prepare'){
        const result=await query(action,body);
        prepared=result.version;
        return result;
      }
      if(action!=='apply'||!prepared||body.version!==prepared||!process.connected)throw Error('请先验证新版');
      const {client,project,revision}=body;
      const waiting=blocked(client);
      if(waiting)return {waiting};
      // A signed rollout may have been paused while waiting for other tabs
      // or tasks. Check before locking the worker so it stays usable offline.
      if(channel)await query('authorize',body);
      const saved=await storedProjects('read',{id:project});
      if(!saved.project||saved.project.meta.revision!==revision)throw Error('工程已变更，请先保存并重新检查');
      // Recheck synchronously after the final await. No write may slip between
      // this point and closing the listener, including a new tab's first save.
      const reason=blocked(client);
      if(reason||locked)return {waiting:reason||'正在切换版本'};
      if(prepared!==body.version)throw Error('版本已变化，请重新检查');
      if(res.destroyed)throw Error('已取消更新');
      locked=true;
      const attempt=randomUUID();
      res.once('close',()=>{
        if(!res.writableFinished){locked=false;return;}
        for(const stream of clients.values())stream.end();
        closeEvents();
        server.close(()=>{
          drained=true;
          process.send({type:'drained',attempt,version:body.version,authorized:!!channel,scope:storageScope,project,revision});
        });
      });
      return {attempt};
    }
  };
}
