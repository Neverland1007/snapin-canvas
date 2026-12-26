// Enhance only complete groups of resolved board images. Work on a detached
// copy so a single unsupported row leaves the entire Markdown block intact.
function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function choiceId(code) {
  if (/^[A-H]$/.test(code)) return code;
  const number = '一二三四五六七八'.indexOf(code) + 1;
  return String(number || code).padStart(2, '0');
}

function readChoice(row, headers, index) {
  const cell = headers ? row.cells[0] : row;
  const preview = cell?.querySelector('a.detail-file[download]');
  const pair = preview?.closest('.reply-file-pair');
  const save = pair?.querySelector('a.reply-download[download]');
  if (!save || cell.querySelectorAll('a').length !== 2 || row.querySelectorAll('.reply-file-pair').length !== 1 ||
      row.querySelector('img,button,ul,ol,table,pre') ||
      preview.origin !== location.origin || !/^\/(?:media|uploads|artifacts|assets)\/.+\.(?:png|jpe?g|webp|gif)$/i.test(preview.pathname)) return;
  const label = preview.textContent.trim();
  if (!label) return;
  const prefix = label.match(/^(?:方案\s*)?([一二三四五六七八]|0?[1-8]|[A-H])(?:\s*[·、.：:｜|—-]\s*|\s+)(?=\S)/);
  const id = choiceId(prefix?.[1] || String(index + 1));
  const title = label.slice(prefix?.[0].length || 0);
  const details = element('div', 'choice-description');
  if (headers) {
    if (row.cells.length !== headers.length || cell.textContent.trim() !== label) return;
    for (const field of [...row.cells].slice(1)) {
      const name = headers[field.cellIndex].textContent.trim();
      const line = element('div', 'choice-field');
      if (name && (headers.length > 2 || !/^(设计思路|说明|描述)$/.test(name))) {
        line.append(element('span', 'choice-key', name));
      }
      line.append(...field.childNodes);
      details.append(line);
    }
  } else {
    const content = cell.children.length === 1 && cell.firstElementChild.matches('p') ? cell.firstElementChild : cell;
    const first = content.firstChild;
    if (!first?.contains(pair) || (first !== pair && (!first.matches('strong,em') || first.textContent.trim() !== label))) return;
    first.remove();
    if (content.firstChild?.nodeType === Node.TEXT_NODE) {
      content.firstChild.data = content.firstChild.data.replace(/^\s*[—–:：]\s*/, '');
    }
    details.append(...content.childNodes);
  }
  return {preview, save, label, title, id, details};
}

function recommendedId(prose) {
  const text = [...prose.querySelectorAll(':scope > p')].map(p => p.textContent).join('\n');
  const matches = [...text.matchAll(/(?:^|[。！\n，,；])\s*(?:我|个人)?(?:最|更|优先)?推荐\s*(?:(?:方案|第)\s*)?([一二三四五六七八]|0?[1-8]|[A-H])(?:\s*(?:版|个方案))?(?=[\s「，。！,.]|$)/g)];
  if (matches.length !== 1) return;
  return choiceId(matches[0][1]);
}

function createChoice({preview, save, label, title, id, details}, recommended) {
  const item = element('div', 'reply-choice');
  item.setAttribute('role', 'listitem');
  const photo = element('span', 'choice-photo');
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.addEventListener('error', () => photo.replaceChildren('图片暂不可用'), {once:true});
  img.src = preview.getAttribute('href');
  photo.append(img);
  const heading = element('span', 'choice-title');
  heading.append(element('span', 'choice-number', id), element('span', 'choice-name', title));
  if (id === recommended) {
    const star = element('span', 'choice-star', '✦');
    star.title = '回复中推荐的方案';
    heading.append(star);
  }
  preview.setAttribute('aria-label', '预览 ' + label + (id === recommended ? '，推荐方案' : ''));
  preview.replaceChildren(photo, heading);
  item.append(preview, save, details);
  return item;
}

function readGroup(source) {
  if (!source.querySelector('.reply-file-pair') || source.matches('ol[start]:not([start="1"])')) return;
  const block = source.cloneNode(true);
  const table = block.matches('table');
  const headers = table ? block.tHead?.rows[0]?.cells : null;
  if (table && (!headers?.length || block.tHead.querySelector('a,button,img') || headers.length > 3 ||
      !/^(方案|版本|图片|预览|作品|设计稿)(名称|预览|链接)?$/.test(headers[0].textContent.trim()))) return;
  const rows = table ? block.tBodies[0]?.rows : block.children;
  if (!rows || rows.length < 2 || rows.length > 8) return;
  const choices = [...rows].map((row, i) => readChoice(row, headers, i));
  if (choices.some(c => !c) || new Set(choices.map(c => c.preview.pathname)).size !== choices.length ||
      new Set(choices.map(c => c.id)).size !== choices.length) return;
  return {source, choices};
}

// Keep mixed quotes and contextual links where the author put them. Only
// standalone file actions and a trailing prompt can share the references row.
function compactExtras(prose, gallery) {
  const quote = prose.parentElement.querySelector(':scope > .detail-quote');
  const simple = quote?.querySelector('.quote-images') && !quote.querySelector('.detail-copy,.quote-text,.quote-file');
  const extras = element('div', 'choice-extras');
  if (simple) extras.append(quote);
  const files = element('div', 'choice-files reply-prose');
  for (let p = gallery.nextElementSibling; p?.matches('p');) {
    const next = p.nextElementSibling;
    const pairs = [...p.querySelectorAll(':scope > .reply-file-pair')];
    const contents = [...p.childNodes].filter(n => !pairs.includes(n));
    const standalone = contents.every(n => n.nodeType === Node.TEXT_NODE && /^[\s·|]*$/.test(n.textContent));
    const prompt = pairs.length === 1 && pairs[0] === p.lastChild && /提示词/.test(pairs[0].textContent) &&
      /[。！]\s*$/.test(pairs[0].previousSibling?.textContent || '');
    if ((standalone || prompt) && pairs.length && pairs.every(pair => /\.(?:md|markdown|zip)$/i.test(pair.querySelector('a').pathname))) {
      files.append(...pairs);
      if (standalone) p.remove();
    }
    if (/尺寸|imagegen|像素|[0-9]\s*×\s*[0-9]/i.test(p.textContent) && !p.querySelector('strong,a')) p.classList.add('choice-meta');
    p = next;
  }
  if (files.childElementCount) extras.append(files);
  if (extras.childElementCount) prose.after(extras);
}

export function mountReplyGalleries(dialog, prose) {
  const groups = [...prose.querySelectorAll(':scope > :is(ul,ol,table)')].map(readGroup).filter(Boolean);
  if (!groups.length) return;
  const recommended = groups.length === 1 ? recommendedId(prose) : null;
  dialog.classList.add('gallery-reader');
  for (const {source, choices} of groups) {
    const gallery = element('div', 'reply-gallery');
    gallery.dataset.count = choices.length;
    gallery.setAttribute('role', 'list');
    gallery.setAttribute('aria-label', '方案对比');
    gallery.append(...choices.map(choice => createChoice(choice, recommended)));
    source.replaceWith(gallery);
    if (groups.length === 1) compactExtras(prose, gallery);
  }
}
