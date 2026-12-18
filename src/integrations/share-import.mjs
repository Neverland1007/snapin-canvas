const shareIdPattern=/^\/share\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?$/i;
const messageSelector='[data-conversation-transcript] [data-message-role], [data-message-author-role]';
const mediaHosts=['chatgpt.com','oaistatic.com','oaiusercontent.com','chatgptusercontent.com'];
let active;

function shareId(value){
  let url;
  try{url=new URL(value);}catch{}
  const match=url?.origin==='https://chatgpt.com'&&!url.username&&!url.password&&url.pathname.match(shareIdPattern);
  if(!match)throw Error('请粘贴 ChatGPT「分享 → 复制链接」得到的 /share/ 链接。');
  return match[1].toLowerCase();
}

// Runs in an unsigned browser, on the displayed message only.
function messageText(element){
  const role=element.getAttribute('data-message-role')||element.getAttribute('data-message-author-role');
  const source=element.querySelector('[data-user-message-bubble]')||element.querySelector('[data-assistant-markdown-root]')||element;
  const copy=source.cloneNode(true);
  copy.querySelectorAll('button,svg,img,video,audio,script,style,[hidden],[aria-hidden="true"],[data-message-attribution],[data-cot],[data-assistant-reasoning-summary],[data-message-actions],[data-public-image-viewer],[data-public-image-card],[data-user-file-attachments]').forEach(n=>n.remove());
  for(const link of copy.querySelectorAll('a[href]')){
    if(/^https?:$/.test(link.protocol))link.textContent='['+(link.innerText||link.textContent||link.href)+']('+link.href+')';
  }
  // innerText needs a rendered tree to preserve paragraph breaks.
  copy.style.cssText='position:fixed;top:0;left:-100000px;pointer-events:none';
  document.body.append(copy);
  let text;try{text=copy.innerText.trim();}finally{copy.remove();}
  const missing=[...element.querySelectorAll('[data-user-file-attachments] [role="listitem"]')]
    .filter(n=>!n.querySelector('img')).map(n=>n.innerText.trim()||'附件');
  return {role,text,missing};
}

async function readVisibleImage(img,hosts){
  const deadline=Date.now()+9500;
  while((!img.currentSrc||!img.naturalWidth)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,160));
  if(!img.currentSrc||!img.naturalWidth)return null;
  const url=new URL(img.currentSrc);
  const permitted=url.protocol==='blob:'&&url.origin===location.origin||
    url.protocol==='data:'||url.protocol==='https:'&&hosts.some(h=>url.hostname===h||url.hostname.endsWith('.'+h));
  if(!permitted)return null;
  const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(7000)});
  if(!response.ok)return null;
  const blob=await response.blob();
  if(!blob.size||blob.size>40*1024*1024)return null;
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The public search carousel wraps each reference image in a button.
async function readGallery(row,storeImage){
  const items=await row.locator('button img[src^="https://images.openai.com/"]').evaluateAll(images=>
    images.map(img=>({src:img.src,title:img.alt.trim()||'参考图片'})));
  const unique=[...new Map(items.map(item=>[item.src,item])).values()];
  const results=[];
  for(let i=0;i<unique.length;i+=4){
    results.push(...await Promise.all(unique.slice(i,i+4).map(async({src,title})=>{
      try{
        const url=new URL(src);
        if(url.origin!=='https://images.openai.com'||url.username||url.password)throw Error();
        const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
        if(!response.ok||!response.body)throw Error();
        const chunks=[];let size=0;
        for await(const chunk of response.body){
          size+=chunk.length;
          if(size>40*1024*1024)throw Error();
          chunks.push(chunk);
        }
        return {title,asset:await storeImage(Buffer.concat(chunks))};
      }catch{return {title};}
    })));
  }
  return results;
}

async function readPublicFile({href,ext,hosts}){
  const url=new URL(href);
  if(url.protocol!=='https:'||url.port||url.username||url.password||!hosts.some(h=>url.hostname===h||url.hostname.endsWith('.'+h)))return null;
  const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok||response.headers.get('content-type')?.includes('text/html'))return null;
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  while(true){
    const {done,value}=await reader.read();if(done)break;
    size+=value.length;if(size>128*1024*1024){await reader.cancel();return null;}
    chunks.push(value);
  }
  return new Promise((resolve,reject)=>{
    const file=new FileReader();file.onload=()=>resolve(file.result.split(',')[1]);file.onerror=()=>reject(file.error);
    file.readAsDataURL(new Blob(chunks));
  });
}
async function readShare(id,storeImage,storeArtifact){
  const url='https://chatgpt.com/share/'+id;
  const {chromium}=await import('playwright-core').catch(()=>{throw Error('画布缺少分享页读取组件，请安装项目依赖。');});
  const browser=await chromium.launch({channel:'chrome',timeout:12000}).catch(()=>{throw Error('无法启动 Chrome。请先在本机安装 Google Chrome 再导入。');});
  const deadline=setTimeout(()=>browser.close().catch(()=>{}),90000);
  try{
    const context=await browser.newContext({locale:'zh-CN',acceptDownloads:false,serviceWorkers:'block'});
    const page=await context.newPage();
    await context.route('**/*',route=>{
      const req=route.request(),target=new URL(req.url());
      if(target.protocol!=='https:'||target.port||!mediaHosts.some(h=>target.hostname===h||target.hostname.endsWith('.'+h)))return route.abort();
      if(req.isNavigationRequest()&&req.frame()===page.mainFrame()&&target.href.split(/[?#]/)[0]!==url)return route.abort();
      return route.continue();
    });
    const res=await page.goto(url,{waitUntil:'domcontentloaded',timeout:22000}).catch(()=>{throw Error('分享页未能打开，请检查网络，以及链接是否允许未登录访问。');});
    if(!res?.ok())throw Error('分享页无法访问（HTTP '+(res?.status()||0)+'），请检查链接是否有效。');
    await page.locator(messageSelector).first().waitFor({state:'attached',timeout:9000}).catch(()=>{throw Error('分享页没有显示可导入的消息。请确认分享范围、链接有效性，以及是否需要登录。');});
    const rows=page.locator(messageSelector);
    const rounds=[],storedAssets={};
    let turn=0,missingCount=0;
    for(const [i,row] of (await rows.all()).entries()){
      // Some layouts put both the newer and older role markers on nested elements.
      if(await row.evaluate((e,selector)=>!!e.parentElement.closest(selector),messageSelector))continue;
      const {role,text,missing}=await row.evaluate(messageText);
      if(!['user','assistant'].includes(role))continue;
      const user=role==='user';
      if(user||!turn)turn++;
      const sourceTurn='turn-'+turn,images=row.locator('img:not(button img, [data-message-attribution] img, [data-message-actions] img, [aria-hidden="true"] img)');
      const imageRounds=[];
      for(const [j,img] of (await images.all()).entries()){
        await img.scrollIntoViewIfNeeded({timeout:1500}).catch(()=>{});
        const encoded=await img.evaluate(readVisibleImage,mediaHosts).catch(()=>null);
        if(!encoded){missing.push('图片');continue;}
        const asset=await storeImage(Buffer.from(encoded,'base64'));
        storedAssets[asset.key]=asset;
        imageRounds.push({turnId:'message-'+i+'-image-'+j,sourceTurn,kind:user?'inputImage':'generatedImage',title:user?'参考图':'ChatGPT 生成图',prompt:'',reply:'',assets:[asset.key],missing:[]});
      }
      const gallery=await readGallery(row,storeImage);
      for(const [j,{title,asset}] of gallery.entries()){
        if(!asset){missing.push(title);continue;}
        storedAssets[asset.key]=asset;
        imageRounds.push({turnId:'message-'+i+'-gallery-'+j,sourceTurn,kind:user?'inputImage':'generatedImage',title,prompt:'',reply:'',assets:[asset.key],missing:[]});
      }
      const links=await row.locator('a[href],video[src],video source[src]').evaluateAll(elements=>elements.map(el=>{
        const href=el.href||el.src;
        const name=[el.download,el.textContent.trim(),new URL(href,location.href).pathname.split('/').pop()]
          .find(value=>/\.(md|markdown|mp4|zip)$/i.test(value||''));
        return {href,name};
      }).filter(link=>link.name));
      const fileRounds=[];
      for(const {href,name} of new Map(links.map(link=>[link.href,link])).values()){
        const ext=name.split('.').pop().toLowerCase();
        const encoded=await page.evaluate(readPublicFile,{href,ext,hosts:mediaHosts}).catch(()=>null);
        const asset=encoded==null?null:await storeArtifact(Buffer.from(encoded,'base64'),ext).catch(()=>null);
        if(!asset){missing.push(name);continue;}
        fileRounds.push({turnId:'message-'+i+'-file-'+fileRounds.length,sourceTurn,kind:'artifact',title:name,prompt:'',reply:name,assets:[],missing:[],file:{...asset,name,role}});
      }
      if(text||missing.length){
        const body=text||'分享页未提供可读取的附件';
        rounds.push({turnId:'message-'+i,sourceTurn,kind:user?'inputText':'assistantText',prompt:user?body:'',reply:user?'':body,assets:[],missing});
      }
      rounds.push(...imageRounds,...fileRounds);missingCount+=missing.length;
    }
    if(!rounds.length)throw Error('分享页没有可保存的文字或图片。');
    return {shareId:id,title:(await page.title()).replace(/^ChatGPT\s*[-–—]\s*/,'').trim()||'ChatGPT 分享对话',rounds,storedAssets,missingCount};
  }finally{clearTimeout(deadline);await browser.close().catch(()=>{});}
}

export function importShare(value,storeImage,storeArtifact){
  const id=shareId(value);
  if(active?.id===id)return active.work;
  if(active)throw Error('另一条分享对话正在导入，请稍后重试。');
  const work=readShare(id,storeImage,storeArtifact).finally(()=>{active=null;});
  active={id,work};return work;
}
