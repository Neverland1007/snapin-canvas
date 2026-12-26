// Reading positions belong to this tab only, never to a project or a prompt.
const positions = new Map();

export function mountReaderNavigation(dialog, prose, key, text) {
  const view = prose.closest('.detail-scroll');
  const head = dialog.querySelector('.dialog-head');
  const close = head.querySelector('#close');
  const controller = new AbortController();
  const {signal} = controller;
  const progress = document.createElement('progress');
  progress.className = 'reader-progress';
  progress.max = 1;
  progress.setAttribute('aria-label', '阅读进度');
  head.append(progress);

  const gallery = prose.querySelector('.reply-gallery');
  const endLabel = view.querySelector('.choice-files') ? '查看附件' : '查看末尾';
  const jumpButton = document.createElement('button');
  if (gallery) {
    jumpButton.type = 'button';
    jumpButton.className = 'gallery-jump';
    jumpButton.addEventListener('click', () => {
      const atEnd = view.scrollHeight - view.clientHeight - view.scrollTop < 20;
      view.scrollTo({top:atEnd ? 0 : view.scrollHeight, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    }, {signal});
    (dialog.querySelector('.node-actions .detail-primary') || close).before(jumpButton);
  }

  const headings = [...prose.querySelectorAll(':scope > :is(h1,h2,h3,h4,h5,h6)')]
    .filter(h => h.textContent.trim());
  const toggle = document.createElement('button');
  const toc = document.createElement('nav');
  toggle.className = 'reader-toc-toggle';
  toggle.type = 'button';
  toggle.textContent = '目录';
  toggle.setAttribute('aria-controls', 'reader-toc');
  toggle.setAttribute('aria-expanded', 'false');
  toc.id = 'reader-toc';
  toc.className = 'reader-toc';
  toc.setAttribute('aria-label', '回复目录');
  toc.hidden = true;

  function dismiss(restoreFocus = false) {
    toc.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus({preventScroll:true});
  }
  function jump(heading) {
    dismiss(true);
    view.scrollTop = heading ? view.scrollTop + heading.getBoundingClientRect().top -
      view.getBoundingClientRect().top - 6 : 0;
  }
  function buildContents() {
    const level = Math.min(...headings.map(h => Number(h.tagName[1])));
    const buttons = [null, ...headings].map(heading => {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = heading ? heading.textContent.trim() : '回到开头';
      if (heading) item.style.paddingInlineStart = 12 + Math.min(3,Number(heading.tagName[1])-level)*14 + 'px';
      item.addEventListener('click', () => jump(heading), {signal});
      toc.append(item);
      return item;
    });
    toggle.addEventListener('click', () => {
      if (!toc.hidden) return dismiss();
      const top = view.getBoundingClientRect().top + 12;
      const index = headings.findLastIndex(h => h.getBoundingClientRect().top <= top) + 1;
      toc.querySelector('[aria-current]')?.removeAttribute('aria-current');
      const current = buttons[index];
      current.setAttribute('aria-current','location');
      toggle.setAttribute('aria-expanded','true');
      toc.hidden = false;
      toc.scrollTop = current.offsetTop - (toc.clientHeight-current.offsetHeight)/2;
      current.focus({preventScroll:true});
    }, {signal});
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || toc.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
    }, {signal});
    const outside = event => {
      if (!toc.hidden && !toc.contains(event.target) && !toggle.contains(event.target)) dismiss();
    };
    dialog.addEventListener('pointerdown', outside, {signal});
    dialog.addEventListener('focusin', outside, {signal});
    close.before(toggle, toc);
  }

  const saved = positions.get(key);
  positions.delete(key);
  let pending = saved?.text === text ? saved.top : 0;
  function update() {
    const max = view.scrollHeight - view.clientHeight;
    progress.value = max > 0 ? view.scrollTop / max : 0;
    if (gallery) {
      jumpButton.hidden = max < 30;
      const label = max - view.scrollTop < 20 ? '回到开头' : endLabel;
      if (jumpButton.textContent !== label) jumpButton.textContent = label;
    }
    if (max > 0 && !pending && dialog.open) {
      positions.set(key, {text, top:view.scrollTop});
      if (positions.size > 50) positions.delete(positions.keys().next().value);
    }
  }
  function measure() {
    if (!dialog.open) return;
    const max = view.scrollHeight - view.clientHeight;
    progress.hidden = max < view.clientHeight * .5;
    toggle.hidden = progress.hidden || headings.length < 2;
    if (toggle.hidden) dismiss();
    else if (!toggle.isConnected) buildContents();
    // Images and web fonts can change the available range after opening.
    if (pending) {
      view.scrollTop = pending;
      if (pending <= max + 1) pending = 0;
    }
    update();
  }
  const observer = new ResizeObserver(measure);
  observer.observe(view);
  observer.observe(prose);
  view.addEventListener('scroll', () => {
    if (view.scrollTop + view.clientHeight < view.scrollHeight - 1) pending = 0;
    dismiss();
    update();
  }, {signal, passive:true});
  measure();
  return () => {
    update();
    controller.abort();
    observer.disconnect();
    jumpButton.remove();
    toggle.remove();
    toc.remove();
    progress.remove();
  };
}
