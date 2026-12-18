// Runs inside the dedicated Pinterest browsing session.
(() => {
  if(!/(^|\.)pinterest\.com$/i.test(location.hostname))return;
  // Google authorization belongs in a normal browser with its address bar.
  globalThis.snapinGoogleLogin=element=>{
    if(element?.closest('[data-test-id="google-connect-button"]'))return true;
    const control=element?.closest('button,[role="button"],iframe');
    if(!control)return false;
    return control.matches('[data-test-id*="google-button"],iframe[src^="https://accounts.google.com/gsi/"]')||
      /google/i.test([control.title,control.getAttribute('aria-label'),control.innerText].join(' '));
  };
  const sidebarStyle=document.createElement('style');
  sidebarStyle.textContent=`
    [data-test-id="qr-code-banner"] > :has([data-test-id="qr-code-image"]){flex-direction:column!important;align-items:center!important}
    [data-test-id="qr-code-banner"] :has(> [data-test-id="qr-code-image"]){background:white!important;padding:22px!important;width:fit-content!important;height:auto!important;box-sizing:content-box!important}
    [data-test-id="qr-code-image"]{width:min(245px,64vw)!important;height:auto!important;aspect-ratio:1;display:block;shape-rendering:crispEdges}
    [data-test-id="login-modal-redesign"]{max-width:100vw!important;box-sizing:border-box}
    [data-grid-item] :is([data-test-id="PinBetterSaveButton"],[data-test-id="board-selection-placeholder"],div[data-test-id="pinrep-source-link"],[data-test-id="share-icon-button"]){
      zoom:var(--snapin-pin-action-zoom,1)
    }
  `;
  function mountStyle(){document.head?.append(sidebarStyle);}
  if(document.head)mountStyle();else document.addEventListener('DOMContentLoaded',mountStyle,{once:true});
  function pinId(value){
    if(!value)return '';
    const url=new URL(value,location.href);
    if(!/(^|\.)pinterest\.com$/i.test(url.hostname))return '';
    return url.pathname.match(/^\/pin\/(?:[^/]*--)?(\d+|e1_[A-Za-z0-9_-]{8,160})\/?$/)?.[1]||'';
  }
  function media(value){
    try{
      const url=new URL(value);
      return url.protocol==='https:'&&url.hostname.endsWith('.pinimg.com')?url.href:'';
    }catch{return '';}
  }
  function pagePin(doc,id){
    // Only use metadata attached to this exact Pin. Recommendations can occur
    // in the same document and may have completely different media.
    for(const script of doc.querySelectorAll('script[type="application/json"]')){
      const raw=script.textContent;
      if(raw.length>8000000||!raw.includes(id))continue;
      let data;try{data=JSON.parse(raw);}catch{continue;}
      const stack=[data];
      while(stack.length){
        const obj=stack.pop();
        if(!obj||typeof obj!=='object')continue;
        if(String(obj.id)===id&&(obj.images||obj.videos||obj.story_pin_data||obj.video_list))return obj;
        for(const child of Object.values(obj))if(child&&typeof child==='object')stack.push(child);
      }
    }
  }
  const closeup='[data-test-id="pin-closeup"],[data-test-id="pin-closeup-image"],[data-test-id="closeup-body"]';
  const videoURL=value=>{
    const url=media(value);
    return /\.(mp4|webm|m3u8)(?:[?#]|$)/i.test(url)?url:'';
  };
  function videoSources(data){
    const sources=[];
    const stack=[data?.videos,data?.video_list,data?.story_pin_data];
    while(stack.length){
      const entry=stack.pop();
      if(typeof entry==='string'){
        const url=videoURL(entry);if(url)sources.push(url);
      }else if(entry&&typeof entry==='object')stack.push(...Object.values(entry));
    }
    return sources;
  }
  function readPin(tile,doc=document,href=location.href){
    const id=pinId(tile?.url||href);
    if(!id&&!tile)throw Error('请先打开一条 Pin');
    const meta=name=>doc.querySelector('meta[property="'+name+'"],meta[name="'+name+'"]')?.content;
    const canonical=meta('og:url')||doc.querySelector('link[rel="canonical"]')?.href;
    const matchesPage=!tile&&(!canonical||pinId(canonical)===id);
    const root=tile?.root||doc.querySelector(closeup);
    const photo=root?.matches('img')?root:root?.querySelector('img');
    const video=root?.matches('video')?root:root?.querySelector('video');
    const record=id?pagePin(doc,id):null;
    const sources=[...videoSources(record),videoURL(video?.currentSrc),videoURL(video?.src),
      videoURL(video?.querySelector('source')?.src)];
    if(matchesPage)sources.push(videoURL(meta('og:video:secure_url')),videoURL(meta('og:video')),
      videoURL(doc.querySelector('meta[itemprop="contentUrl"]')?.content));
    if(!tile&&video&&doc===document&&doc.querySelectorAll('video').length===1){
      // MSE players use a blob URL. Recover the manifest actually requested
      // by the single player on this Pin, excluding segments and other hosts.
      sources.push(...performance.getEntriesByType('resource').map(e=>videoURL(e.name)).filter(Boolean).slice(-8));
    }
    const movie=sources.find(url=>/\.(mp4|webm)(?:[?#]|$)/i.test(url))||sources.find(Boolean);
    const poster=media(video?.poster)||media(record?.images?.orig?.url)||
      media(photo?.currentSrc)||media(photo?.src)||(matchesPage&&media(meta('og:image')))||'';
    const isVideo=Boolean(movie||video||record?.videos||(matchesPage&&meta('og:type')?.includes('video')));
    const source=id?'https://www.pinterest.com/pin/'+id+'/':movie||poster;
    if(!source)throw Error('这张素材还未加载');
    return {source,title:record?.grid_title||record?.title||photo?.alt||tile?.label||(matchesPage&&meta('og:title'))||(!tile&&doc.title)||'Pinterest',
      type:isVideo?'video':'image',url:(isVideo?movie:poster)||'',poster:isVideo?poster:''};
  }
  globalThis.snapinReadPin=()=>readPin();
  globalThis.snapinResolvePin=async pin=>{
    if(!pin.source.startsWith('https://www.pinterest.com/pin/')||(pin.type==='video'&&pin.url))return pin;
    try{
      const response=await fetch(pin.source,{signal:AbortSignal.timeout(6000)});
      if(!response.ok||pinId(response.url)!==pinId(pin.source))return pin;
      const doc=new DOMParser().parseFromString(await response.text(),'text/html');
      const resolved=readPin(null,doc,pin.source);
      if(resolved.type==='video')return {...resolved,poster:resolved.poster||pin.poster||pin.url};
      return pin;
    }catch{return pin;}
  };
  let tile;
  let actionTile;
  function updateActionScale(){
    if(!actionTile?.isConnected)return;
    const transform=getComputedStyle(actionTile).transform;
    const cardScale=transform==='none'?1:new DOMMatrixReadOnly(transform).a;
    // Pinterest scales an entire masonry tile to fit its column. Undo only
    // the enlargement of its controls, leaving the image and links intact.
    const zoom=String(1/Math.max(1,cardScale));
    if(actionTile.style.getPropertyValue('--snapin-pin-action-zoom')!==zoom){
      actionTile.style.setProperty('--snapin-pin-action-zoom',zoom);
    }
  }
  const actionResize=new MutationObserver(updateActionScale);
  function keepActionsSized(target){
    const gridItem=target.closest?.('[data-grid-item]');
    if(gridItem===actionTile)return;
    actionResize.disconnect();
    actionTile?.style.removeProperty('--snapin-pin-action-zoom');
    actionTile=gridItem;
    if(!actionTile)return;
    updateActionScale();
    actionResize.observe(actionTile,{attributes:true,attributeFilter:['style']});
  }
  const button=document.createElement('button');
  button.textContent='＋ 加入画布';button.type='button';button.hidden=true;
  button.style.cssText='position:fixed;transform:translate(-50%,-50%);z-index:2147483647;border:none;border-radius:18px;padding:8px 12px;background:#202020;color:white;font:600 13px system-ui;box-shadow:0 2px 10px #0004;cursor:pointer';
  if(document.body)document.body.append(button);
  else document.addEventListener('DOMContentLoaded',()=>document.body.append(button),{once:true});
  function hide(){tile=null;if(!button.hidden)button.hidden=true;}
  document.addEventListener('pointerover',event=>{
    if(event.target===button)return;
    keepActionsSized(event.target);
    const card=event.target.closest?.('[data-test-id="pin"],[data-grid-item],article');
    const anchor=event.target.closest?.('a[href*="/pin/"]')||card?.querySelector('a[href*="/pin/"]');
    const detail=pinId(location.href)&&event.target.closest?.(closeup);
    const root=detail||card||anchor;
    const visual=root?.querySelector('video,img');
    if(!visual||(!detail&&!pinId(anchor?.href)&&!media(visual.currentSrc||visual.poster))){hide();return;}
    const rect=visual.getBoundingClientRect();
    const left=Math.max(0,rect.left),right=Math.min(innerWidth,rect.right);
    const top=Math.max(0,rect.top),bottom=Math.min(innerHeight,rect.bottom);
    if(right-left<55||bottom-top<45){hide();return;}
    tile={url:detail?location.href:anchor?.href||location.href,label:anchor?.getAttribute('aria-label'),root,detail};
    button.hidden=false;
    if(right-left<button.offsetWidth){hide();return;}
    button.style.left=(left+right)/2+'px';
    button.style.top=(top+bottom)/2+'px';
  },true);
  document.addEventListener('focusin',event=>keepActionsSized(event.target));
  document.addEventListener('transitionend',event=>{
    if(event.target===actionTile&&event.propertyName==='transform')updateActionScale();
  });
  window.addEventListener('resize',()=>requestAnimationFrame(updateActionScale));
  document.addEventListener('scroll',hide,true);
  window.addEventListener('blur',hide);
  let collected=null;
  globalThis.snapinTakePin=()=>{const pin=collected;collected=null;return pin;};
  button.addEventListener('click',event=>{
    if(!event.isTrusted||!tile)return;
    event.preventDefault();event.stopPropagation();
    collected=readPin(tile.detail?null:tile);
  });
})();
