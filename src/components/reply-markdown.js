import MarkdownIt from 'markdown-it';
export {mountReaderNavigation} from './reader-navigation.js';
export {mountReplyGalleries} from './reply-gallery.js';
export {threadTitle,displayedTitles} from './thread-title.mjs';
export {parseUserContext,contextExcerpt,contextImages,numberedCaptions} from './message-context.js';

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
        if(linkTag==='span'&&!env.compact&&/^(?:\/|\.\.?\/)[^?#]+\.(?:png|jpe?g|webp|gif|zip|mp4|md|markdown|pdf)$/i.test(href)){
          token.attrs=[['class','reply-unavailable'],['title','此附件未关联到画布，无法预览或下载']];
        }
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
// Preserve paragraph gaps and the author's list numbering without the extra
// margins and indentation of the full Markdown transcript.
function conversationText(tokens, styled=false) {
  const lines=[];
  let end=0,marker='';
  for(const [i,token] of tokens.entries()){
    if(token.type==='list_item_open')marker=token.info?token.info+token.markup+' ':'• ';
    if(token.type!=='inline')continue;
    if(lines.length&&token.map&&token.map[0]>end)lines.push('');
    const line=token.children.map(child=>{
      if(child.type==='softbreak'||child.type==='hardbreak')return '\n';
      if(styled&&child.type==='strong_open')return '<strong>';
      if(styled&&child.type==='strong_close')return '</strong>';
      return styled?escape(child.content):child.content;
    }).join('');
    lines.push(marker+(styled&&tokens[i-1]?.type==='heading_open'?'<strong>'+line+'</strong>':line));
    marker='';
    if(token.map)end=token.map[1];
  }
  return lines.join('\n').trim();
}

// Card-only excerpts. These are unescaped source strings, never replacements for the reply.
function replyOutline(tokens) {
  const short = s => s && s.length <= 34 && /[\p{L}\p{N}]/u.test(s) &&
    !/[?？\r\n<>]|https?:|www\.|(?:^|\s)\/\S/i.test(s);
  const plain = children => children.every(c => /^(?:text|(?:strong|em)_(?:open|close))$/.test(c.type))
    ? children.map(c => c.content).join('').trim() : '';
  const headings = [], lists = [];
  let lead = '', mentions = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.level === 0 && (t.type === 'ordered_list_open' || t.type === 'bullet_list_open')) lists.push([]);
    if (t.type !== 'inline') continue;
    const parts = t.children.filter(c => c.type !== 'text' || c.content.trim());
    const text = plain(t.children);
    const prev = tokens[i-1];
    mentions += (t.content.match(/推荐/g) || []).length;
    if (t.level === 1 && prev.type === 'heading_open' && short(text) && !/推荐/.test(text)) {
      headings.push({text, rank:Number(prev.tag.slice(1)), first:i === 1});
    }
    // Only sibling, top-level items with explicit bold labels form one group.
    if (t.level === 3 && tokens[i-2]?.type === 'list_item_open' && lists.length) {
      const label = parts[0]?.type === 'strong_open' && parts[1]?.type === 'text' &&
        parts[2]?.type === 'strong_close' && parts[1].content.trim();
      lists.at(-1).push(short(label) && !/[?？]|推荐/.test(t.content) ? label : null);
    }
    if (t.level !== 1 || prev.type !== 'paragraph_open' || !text.includes('推荐')) continue;
    // Don't turn a conditional, negative or disputed choice into an unconditional one.
    const sentence = text.split('。')[0];
    if (/[?？]|如果|除非|仅[当限]|前提|但|不过|不建议|并非|不推荐|暂缓|改为|撤回|更正|不再|取决于|仅适用|只适合/.test(text)) continue;
    let choice = sentence.replace(/^(?:做了|已完成)[一二三四五六七八九十\d ]+版设计稿，/,'');
    if (parts[2]?.type === 'strong_close' && /^，/.test(parts[3]?.content || '')) choice = parts[1].content;
    if (parts[3]?.type === 'strong_close' && /^，/.test(parts[4]?.content || '')) choice = sentence.split('，')[0];
    if (/^(?:我个人|个人|我)?(?:更|最|优先)?推荐[：:\s]*(?:方向|方案|第|[A-Z0-9])/.test(choice) &&
        short(choice) && !/[，,；;]/.test(choice)) lead = choice;
  }
  if (mentions !== 1 || tokens.some(t=>t.type==='inline' && /撤回|更正|改选|收回.{0,4}建议/.test(t.content))) lead = '';
  const first = headings[0];
  if (!lead && first?.first && headings.slice(1).every(h => h.rank > first.rank)) {
    lead = first.text;
    headings.shift();
  }
  const rank = headings.reduce((min,h) => Math.min(min,h.rank),Infinity);
  const sections = headings.filter(h => h.rank === rank).map(h => h.text);
  const list = lists.find(group => group.length >= 2 && group.slice(0,3).every(Boolean));
  const items = (sections.length >= 2 ? sections : list || []).slice(0,3);
  return lead || items.length ? {lead, items} : null;
}

function previewOutline(tokens,outline){
  const intro=tokens[0]?.type==='paragraph_open'&&tokens[1].type==='inline'?
    conversationText([tokens[1]]).replace(/。$/,''):'';
  const lead=outline.lead||(intro.length<=30&&!/[。！？\n]/.test(intro)?intro:'');
  const numbered=/^(?:\d+[.、)）]|[一二三四五六七八九十]+、|[（(][一二三四五六七八九十\d]+[）)])/;
  return '<span class="card-outline">'+(lead?'<strong>'+escape(lead)+'</strong>':'')+
    outline.items.map(s=>'<span class="outline-item'+(numbered.test(s)?' numbered':'')+'"><span>'+escape(s)+'</span></span>').join('')+
    '<span class="outline-more">按空格查看全文</span></span>';
}

// For source buttons only. Never use this excerpt as quoted content or in a prompt.
export function replyExcerpt(text) {
  const tokens=md.parse((text||'').slice(0,1200),{compact:true});
  const outline=replyOutline(tokens);
  if(outline?.items.length)return [outline.lead,...outline.items].filter(Boolean).join(' · ');
  return (conversationText(tokens)||tokens.find(t=>t.type==='fence'||t.type==='code_block')?.content||'')
    .replace(/\s+/g,' ').trim().slice(0,160);
}

export function renderReply(text, env = {}) {
  env = {...env};
  // Only canvas thumbnails use a shortened rendering. Reading surfaces keep the full structure.
  if (!env.compact) return md.render(text || '', env);
  const tokens = md.parse(text || '', env);
  const firstCode = tokens.findIndex(t=>t.type==='fence'||t.type==='code_block');
  const hasAction=tokens.some(t=>t.children?.some(c=>c.tag==='button'||c.meta?.svgCopy));
  const hasTable=tokens.some(t=>t.type==='table_open');
  let image='';
  if(env.resolveAsset){
    for(const token of tokens.flatMap(t=>t.children||[])){
      if(token.type==='image'&&(image=renderBoardImage(token,md.options,env,md.renderer)))break;
    }
  }
  const rich=env.renderRich||(html=>html);
  if (firstCode===-1&&!image) {
    const outline=env.renderMessage&&text.length>=90?replyOutline(tokens):null;
    if(outline?.items.length&&!hasAction&&(!hasTable||text.length>600)){
      return env.renderMessage(previewOutline(tokens,outline));
    }
    if(env.renderMessage&&!hasTable&&!hasAction){
      const body=conversationText(tokens,true);
      if(body)return env.renderMessage(body);
    }
    if(outline?.lead&&hasTable&&!hasAction){
      return rich('<p class="outline-lead">'+escape(outline.lead)+'</p>'+md.renderer.render(tokens, md.options, env));
    }
    return rich(md.renderer.render(tokens, md.options, env));
  }
  const intro = (firstCode===-1?tokens:tokens.slice(0,firstCode)).filter(t=>t.type==='inline')
    .map(t=>md.renderer.renderInline(image?t.children.filter(child=>child.type!=='image'):t.children, md.options, env)).join(' ').trim();
  return rich('<div class="reply-card-preview">'+(intro?'<div class="reply-card-intro">'+intro+'</div>':'')+
    (firstCode===-1?'':renderCodePanel(tokens[firstCode],true,env))+image+'</div>');
}
