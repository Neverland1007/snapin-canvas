import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({html:false, linkify:true});
md.linkify.set({fuzzyLink:false, fuzzyEmail:false});
const escape = md.utils.escapeHtml;

// Earlier replies sometimes contain a bare local file path with spaces inside a Markdown link.
const parseDestination = md.helpers.parseLinkDestination;
md.helpers = {...md.helpers, parseLinkDestination(source, start, end) {
  const normal = parseDestination(source, start, end);
  if (normal.ok && /[ \t]/.test(source[normal.pos]) && /^(?:\/|\.\.?\/)/.test(normal.str)) {
    const suffix = source.slice(normal.pos, end).match(/^[ \t]+[^()<>"'\r\n]*?\.(?:png|jpe?g|gif|webp|md|markdown|mp4|zip|svg)(?=\))/i);
    if (suffix) return {ok:true, str:normal.str + suffix[0], pos:normal.pos + suffix[0].length};
  }
  return normal;
}};

function decodeAssetRef(ref) {
  try { return decodeURIComponent(ref); } catch { return ref; }
}
export function replyAssetResolver(nodes,fallback) {
  const knownAssets=nodes.flatMap(node=>node.assets);
  // Stored links may contain literal Unicode alongside escaped spaces.
  const attachments=nodes.flatMap(node=>node.attachments||[]).map(({ref,asset})=>({ref,asset,path:decodeAssetRef(ref)}));
  return (path,href)=>attachments.find(a=>a.ref===href||a.ref===path||a.path===path)?.asset||
    knownAssets.find(a=>path===a.url||a.key?.includes('/')&&path.endsWith('/'+a.key))||fallback?.(path,href);
}
const svgFilename = /\.svg$/i;
export function replySvgAssetResolver(node) {
  const attachments = (node.attachments || []).filter(({asset}) => svgFilename.test(asset.url));
  if (!attachments.length) return;
  const files = attachments.map(({ref,asset}) => ({path:decodeAssetRef(ref),ref,asset}));
  return href => {
    const path = decodeAssetRef(href);
    const exact = files.find(file => file.path === path || file.ref === href);
    if (exact) return exact.asset;
    if (/[\\/]/.test(path)) return;
    const names = new Map(files.filter(file => file.path.split('/').at(-1) === path)
      .map(file => [file.asset.url,file.asset]));
    if (names.size === 1) return names.values().next().value;
  };
}
function boardAsset(href, env) {
  const path = decodeAssetRef(href);
  const asset = env.resolveAsset?.(path, href);
  return asset && /^(?:\/(?:uploads|media|artifacts)\/|\/?assets\/)/.test(asset.url)?{url:asset.url,path}:null;
}
function destination(href, env) {
  if (env.compact) return [];
  if (/^https?:\/\//i.test(href)) return [['class','reply-link'],['href',href],['target','_blank'],['rel','noopener noreferrer']];
  const asset=boardAsset(href,env);
  return asset?[['class','detail-file'],['href',asset.url],['download',asset.path.split('/').pop()]]:[];
}

function inlineSvgSource(tokens, text) {
  const svgBlocks = tokens.filter(token => token.type === 'fence' || token.type === 'code_block')
    .map(token => token.content)
    .filter(content => /^(?:\s|<\?xml[^>]*\?>|<!--[\s\S]*?-->)*<svg(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*(?:\/>|>[\s\S]*<\/svg\s*>)\s*$/i.test(content));
  if (svgBlocks.length) return svgBlocks.length === 1 ? svgBlocks[0] : null;
  const roots = [];
  let start = 0, depth = 0;
  for (const match of text.matchAll(/<!--[\s\S]*?-->|<svg(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>|<\/svg\s*>/gi)) {
    const tag = match[0];
    if (tag.startsWith('<!--')) continue;
    if (tag.startsWith('</')) {
      if (!depth) continue;
      depth--;
    } else {
      if (!depth) start = match.index;
      if (!tag.endsWith('/>')) depth++;
    }
    if (!depth) {
      const declaration = text.slice(0,start).match(/<\?xml[^>]*\?>\s*$/i)?.[0] || '';
      roots.push(declaration + text.slice(start,match.index + tag.length));
    }
  }
  return !depth && roots.length === 1 ? roots[0] : null;
}

function svgCopyAttrs(name, href, env) {
  const asset = env.resolveSvgAsset?.(href);
  const local = typeof asset?.url === 'string' && /^(?:\/artifacts\/|\/?assets\/)[^?#]+\.svg$/i.test(asset.url);
  if (!local && !env.inlineSvg) return null;
  const attrs = [['type','button'],['class','reply-svg-copy'],['aria-label','复制 '+name+' 的 SVG 源码'],['title','复制 SVG 源码']];
  if (local) return [...attrs,['data-reply-svg-url',asset.url]];
  if (!env.inlineSvgFilename) env.inlineSvgFilename = name;
  return [...attrs,['data-reply-svg-code',env.inlineSvg]];
}

// Keep file links tied to known board assets and show remote images as links.
md.core.ruler.push('board_links', state => {
  const {env} = state;
  if (/\.svg/i.test(state.src)) {
    const names = new Set(state.tokens.flatMap(block => (block.children || []).flatMap(token => {
      const ref = token.type === 'code_inline' ? token.content.trim() : token.type === 'link_open' ? token.attrGet('href') : '';
      return svgFilename.test(ref) && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref) ? [decodeAssetRef(ref).split('/').at(-1)] : [];
    })));
    if (names.size === 1) env.inlineSvg = inlineSvgSource(state.tokens, state.src);
  }
  for (const block of state.tokens) {
    const children = block.children || [];
    let linkTag = null;
    for (const [index,token] of children.entries()) {
      if (token.type === 'link_open') {
        const href = token.attrGet('href');
        const name = children[index+1]?.content?.trim();
        const copy = name && svgFilename.test(name) && svgFilename.test(href) && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href) &&
          svgCopyAttrs(name,href,env);
        token.attrs = copy || destination(href, env);
        token.tag = linkTag = copy ? 'button' : token.attrs.length ? 'a' : 'span';
      } else if (token.type === 'link_close') {
        token.tag = linkTag || 'span';
        linkTag = null;
      } else if (!linkTag && token.type === 'code_inline' && svgFilename.test(token.content.trim())) {
        const attrs = svgCopyAttrs(token.content.trim(),token.content.trim(),env);
        if (attrs) token.meta = {svgCopy:attrs};
      }
    }
  }
});
const renderInlineCode = md.renderer.rules.code_inline;
md.renderer.rules.code_inline = (tokens,index,options,env,renderer) => {
  const token = tokens[index], code = renderInlineCode(tokens,index,options,env,renderer);
  if (!token.meta?.svgCopy) return code;
  return '<button'+renderer.renderAttrs({attrs:token.meta.svgCopy})+'>'+code+'</button>';
};
function imageLabel(token,options,env,renderer){
  return renderer.renderInlineAsText(token.children||[],options,env)||token.attrGet('src').split('/').pop()||'图片';
}
function renderBoardImage(token,options,env,renderer){
  const asset=boardAsset(token.attrGet('src'),env);
  if(!asset||!/\.(?:png|jpe?g|gif|webp)$/i.test(asset.url))return '';
  const url=escape(asset.url);
  const img='<img class="reply-inline-image" src="'+url+'" alt="'+escape(imageLabel(token,options,env,renderer))+'" loading="lazy" draggable="false">';
  return env.compact?img:'<a class="reply-image-link" href="'+url+'" target="_blank" rel="noopener noreferrer">'+img+'</a>';
}
md.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const token = tokens[index], href = token.attrGet('src');
  const image=renderBoardImage(token,options,env,renderer);
  if(image)return image;
  const label=escape(imageLabel(token,options,env,renderer));
  const attrs = destination(href, env);
  if (!attrs.length) return label;
  token.attrs = attrs;
  return '<a' + renderer.renderAttrs(token) + '>' + label + '</a>';
};
const codeIcons = {
  code: '<path d="m8 6-5 6 5 6m8-12 5 6-5 6m-3-13-2 14"/>',
  wrap: '<path d="M4 6h16M4 11h12a3 3 0 0 1 0 6h-3m3-3-3 3 3 3M4 17h4"/>',
  copy: '<rect x="4" y="8" width="12" height="12" rx="2"/><path d="M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2"/>'
};
const codeIcon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+codeIcons[name]+'</svg>';
function renderCodePanel(token,compact=false,env={}) {
  const language = token.info.trim().split(/\s+/)[0];
  const label = !language||/^(?:plain(?:text)?|text|txt)$/i.test(language)?'纯文本':/^(?:md|markdown)$/i.test(language)?'Markdown':language;
  const filename = compact && env.inlineSvgFilename && token.content === env.inlineSvg ? env.inlineSvgFilename : null;
  const heading = filename
    ? '<button'+md.renderer.renderAttrs({attrs:svgCopyAttrs(filename,filename,env)})+'>'+escape(filename)+'</button>'
    : '<span>'+escape(label)+'</span>';
  return '<div class="reply-code"><div class="reply-code-head"><span class="reply-code-label">'+codeIcon('code')+
    heading+'</span><div class="reply-code-tools"><span class="reply-code-status" role="status"></span>'+
    (compact?'':'<button type="button" data-reply-wrap aria-label="自动换行" aria-pressed="false" title="自动换行">'+codeIcon('wrap')+'</button>')+
    '<button type="button" data-reply-copy aria-label="复制内容" title="复制内容">'+codeIcon('copy')+'</button></div></div>'+
    '<pre'+(compact?'':' tabindex="0" aria-label="'+escape(label)+'内容"')+'><code>'+escape(token.content)+'</code></pre></div>\n';
}
for (const type of ['fence','code_block']) {
  const renderCode = md.renderer.rules[type];
  md.renderer.rules[type] = (tokens, index, options, env, renderer) => env.codeActions
    ?renderCodePanel(tokens[index]):renderCode(tokens, index, options, env, renderer);
}
export function renderReply(text, env = {}) {
  env = {...env};
  if (!env.compact) return md.render(text || '', env);
  const tokens = md.parse(text || '', env);
  const firstCode = tokens.findIndex(t=>t.type==='fence'||t.type==='code_block');
  let image='';
  if(env.resolveAsset){
    for(const token of tokens.flatMap(t=>t.children||[])){
      if(token.type==='image'&&(image=renderBoardImage(token,md.options,env,md.renderer)))break;
    }
  }
  if (firstCode===-1&&!image) return md.renderer.render(tokens, md.options, env);
  const intro = (firstCode===-1?tokens:tokens.slice(0,firstCode)).filter(t=>t.type==='inline')
    .map(t=>md.renderer.renderInline(image?t.children.filter(child=>child.type!=='image'):t.children, md.options, env)).join(' ').trim();
  return '<div class="reply-card-preview">'+(intro?'<div class="reply-card-intro">'+intro+'</div>':'')+
    (firstCode===-1?'':renderCodePanel(tokens[firstCode],true,env))+image+'</div>';
}
