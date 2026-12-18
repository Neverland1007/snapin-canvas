import {personalCategory,promptCategoryOf} from '../components/prompt-data.mjs';
const titleOf = entry => entry.title || Array.from(entry.text.trim().split('\n')[0]).slice(0, 48).join('');

function promptButton(className, label, secondary, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  const title = document.createElement('span');
  title.textContent = label;
  button.append(title);
  if (secondary !== undefined) {
    const description = document.createElement('small');
    description.textContent = secondary;
    button.append(description);
  }
  button.onclick = action;
  return button;
}

function emptyMessage(text) {
  const message = document.createElement('p');
  message.className = 'prompt-empty';
  message.textContent = text;
  return message;
}

export function renderPromptCategoryChips(container, categories, selected, select) {
  const names = ['', ...categories];
  if (names.length !== container.children.length ||
      names.some((name, index) => container.children[index].dataset.category !== name)) {
    container.replaceChildren(...names.map(name => {
      const button = promptButton('prompt-category-chip', name || '全部', undefined, () => select(name));
      button.dataset.category = name;
      return button;
    }));
  }
  for (const chip of container.children) chip.setAttribute('aria-pressed', String(chip.dataset.category === selected));
}

export function bindPromptCategoryDrag(container) {
  let press = null;
  let dragged = false;

  container.addEventListener('pointerdown', event => {
    if (press || !event.isPrimary) return;
    dragged = false;
    if (event.pointerType !== 'mouse' || event.button !== 0 || container.scrollWidth <= container.clientWidth) return;
    const listeners = new AbortController();
    press = {id: event.pointerId, x: event.clientX, scrollLeft: container.scrollLeft, listeners};
    const options = {capture: true, signal: listeners.signal};
    window.addEventListener('pointermove', moveDrag, options);
    window.addEventListener('pointerup', endPointer, options);
    window.addEventListener('pointercancel', endPointer, options);
    window.addEventListener('blur', endDrag, {signal: listeners.signal});
    container.addEventListener('lostpointercapture', endPointer, options);
  });

  function endDrag() {
    press.listeners.abort();
    press = null;
    container.classList.remove('is-dragging');
  }

  function endPointer(event) {
    if (press?.id === event.pointerId) endDrag();
  }

  function moveDrag(event) {
    if (press?.id !== event.pointerId) return;
    if (!(event.buttons & 1)) { endDrag(); return; }
    const distance = event.clientX - press.x;
    if (!dragged) {
      if (Math.abs(distance) < 5) return;
      dragged = true;
      container.setPointerCapture(event.pointerId);
      container.classList.add('is-dragging');
    }
    container.scrollLeft = press.scrollLeft - distance;
  }

  container.addEventListener('click', event => {
    if (!dragged || event.detail === 0) return;
    dragged = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

function filtered(entries, category, query) {
  const term = query.trim().toLowerCase();
  return entries.filter(entry => (!category || promptCategoryOf(entry) === category) &&
    (!term || [titleOf(entry), entry.text, promptCategoryOf(entry)].some(value => value.toLowerCase().includes(term))));
}

// All geometry here is in viewport pixels, including the canvas form's transform.
export function promptPickerLayout(form, anchor, viewportWidth, viewportHeight) {
  const gutter = 8, minWidth = 352;
  const naturalWidth = Math.max(minWidth, Math.min(440, form.width * 440 / 570));
  const width = Math.min(naturalWidth, form.width, viewportWidth - 2 * gutter);
  // On phones let the text wrap rather than shrinking it below 12px.
  const scale = Math.max(minWidth, width) / 496;
  const preferred = 627 * scale;
  // The form sets the size. Only the trigger determines where the panel opens.
  const above = anchor.top - 2 * gutter;
  const below = viewportHeight - anchor.bottom - 2 * gutter;
  const up = above >= 320 * scale || above >= below;
  const height = Math.min(preferred, viewportHeight - 2 * gutter, Math.max(254 * scale, up ? above : below));
  const left = Math.max(gutter, Math.min(anchor.left, viewportWidth - width - gutter));
  const y = up ? anchor.top - height - gutter : anchor.bottom + gutter;
  const top = Math.max(gutter, Math.min(y, viewportHeight - height - gutter));
  return {width, height, scale, left, top, up, compact: height < 440 * scale};
}

export function mountPromptLibrary({motion, beforeOpen, bindChoice, springPath, positionMenu, read, write}) {
  const $ = id => document.getElementById(id);
  const picker = $('promptLibraryPicker'), pickerSearch = $('promptPickerSearch');
  const pickerHome = picker.parentElement;
  const chips = $('promptPickerCategories'), pickerResults = $('promptPickerResults');
  const pickerNew = $('promptPickerNew'), pickerManage = $('promptPickerManage');
  const dialog = $('promptLibraryDialog'), search = $('promptManagerSearch');
  const categoryList = $('promptManagerCategories'), results = $('promptManagerResults');
  const categoryForm = $('promptCategoryForm'), categoryName = $('promptCategoryName');
  const categorySave = $('promptCategorySave'), categoryNew = $('promptCategoryNew'), categoryOptions = $('promptCategoryOptions');
  const confirm = $('promptCategoryConfirm'), confirmText = $('promptCategoryConfirmText');
  const confirmStatus = $('promptCategoryConfirmStatus'), keepCategory = $('promptCategoryKeep');
  const editor = $('promptEditor'), title = $('promptTitle'), categoryField = $('promptCategory'), content = $('promptContent');
  const refreshCategoryChoice = bindChoice($('promptCategoryChoice'), () => categoryField, {dialog});
  const message = $('promptManagerMessage'), remove = $('promptDelete');
  let pickerCategory = '', managerCategory = '';
  let editing = null, initial = null, writing = false;
  let categoryMenu = null, renameCategory = '', deletingCategory = null;
  let pickerRequest = 0, loadingPicker = false, pickerError = '';
  let categoryDrag = null, suppressCategoryClick = false;
  let categoryLanding = null, categoryShiftPath;
  const categoryMoves = new Map();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let owner = null, managerTrigger = null;

  function canInsert({trigger, input, dialog}) {
    return trigger.isConnected && !trigger.closest('[hidden]') && !input.disabled && (!dialog || dialog.open);
  }

  function library() {
    const {entries, categories} = read();
    const ordered = entries.filter(entry => typeof entry?.text === 'string' && entry.text.trim())
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return {entries: ordered, categories};
  }

  function position() {
    if (picker.hidden || !owner) return;
    if (!canInsert(owner)) { close(); return; }
    const {width, height, scale, left, top, up, compact} = promptPickerLayout(
      owner.trigger.form.getBoundingClientRect(), owner.trigger.getBoundingClientRect(), innerWidth, innerHeight);
    picker.dataset.direction = up ? 'up' : 'down';
    picker.classList.toggle('is-compact', compact);
    picker.style.setProperty('--prompt-picker-scale', scale);
    picker.style.width = width + 'px';
    picker.style.height = height + 'px';
    picker.style.left = left + 'px';
    picker.style.top = top + 'px';
  }

  function drawPickerResults() {
    const {entries} = library();
    if (loadingPicker || pickerError) {
      pickerResults.replaceChildren(emptyMessage(pickerError || '正在读取提示词库…'));
      motion.refreshRows();
      return;
    }
    const matches = filtered(entries, pickerCategory, pickerSearch.value);
    pickerResults.replaceChildren(...matches.map(entry => {
      const button = promptButton('prompt-picker-entry', entry.title || entry.text, entry.title ? entry.text : undefined, () => {
        if (!owner || !canInsert(owner)) { close(); return; }
        const {input} = owner;
        close();
        input.focus({preventScroll: true});
        input.setRangeText(entry.text, input.selectionStart, input.selectionEnd, 'end');
        input.dispatchEvent(new Event('input', {bubbles: true}));
      });
      button.classList.toggle('prompt-entry-untitled', !entry.title);
      return button;
    }));
    if (!matches.length) pickerResults.append(emptyMessage(entries.length ? '没有匹配的提示词' : '还没有提示词'));
    pickerResults.scrollTop = 0;
    motion.refreshRows();
  }

  function drawPickerCategories() {
    const {categories} = library();
    renderPromptCategoryChips(chips, categories, pickerCategory, selectPickerCategory);
  }

  function selectPickerCategory(category) {
    pickerCategory = category;
    drawPickerCategories();
    drawPickerResults();
  }

  function close(restoreFocus = false) {
    if (!motion.isOpen) return;
    const {trigger} = owner;
    trigger.setAttribute('aria-expanded', 'false');
    motion.set(false);
    if (restoreFocus) trigger.focus({preventScroll: true});
  }

  async function open(binding) {
    if (motion.isOpen) {
      const same = owner === binding;
      close();
      if (same) return;
    }
    if (!canInsert(binding)) return;
    if (owner) motion.finish();
    owner = binding;
    const {trigger} = binding;
    const host = binding.dialog || trigger.closest('dialog');
    const home = host || pickerHome;
    if (picker.parentElement !== home) home.append(picker);
    const request = ++pickerRequest;
    const refresh = beforeOpen();
    trigger.focus({preventScroll: true});
    pickerSearch.value = '';
    pickerCategory = '';
    pickerError = '';
    loadingPicker = pickerNew.disabled = pickerManage.disabled = true;
    drawPickerCategories();
    drawPickerResults();
    picker.hidden = false;
    position();
    chips.scrollLeft = 0;
    trigger.setAttribute('aria-expanded', 'true');
    motion.set(true);
    try {
      await refresh;
    } catch (error) {
      if (request === pickerRequest) pickerError = '读取提示词库失败。' + error.message;
    } finally {
      if (request === pickerRequest) {
        loadingPicker = false;
        pickerNew.disabled = pickerManage.disabled = Boolean(pickerError);
        if (motion.isOpen) {
          drawPickerCategories();
          drawPickerResults();
        }
      }
    }
  }

  function finishMotion(open) {
    if (open) return;
    owner = null;
    if (picker.parentElement !== pickerHome) pickerHome.append(picker);
  }

  function bind(trigger, input, dialog = null) {
    const binding = {trigger, input, dialog};
    trigger.onclick = () => open(binding);
    trigger.addEventListener('keydown', pickerKeys);
    dialog?.addEventListener('scroll', position);
    dialog?.addEventListener('close', () => {
      if (owner !== binding) return;
      close();
      motion.finish();
    });
  }

  pickerSearch.oninput = drawPickerResults;
  function pickerKeys(event) {
    if (!motion.isOpen || event.isComposing) return;
    const {trigger} = owner;
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.target === trigger && (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey))) {
      event.preventDefault();
      pickerSearch.focus({preventScroll: true});
    } else if (event.target === pickerSearch && event.key === 'Tab' && event.shiftKey) {
      event.preventDefault();
      trigger.focus({preventScroll: true});
    }
  }
  picker.addEventListener('keydown', pickerKeys);
  document.addEventListener('pointerdown', event => {
    if (owner && !picker.contains(event.target) && !owner.trigger.contains(event.target)) close();
  }, true);
  document.addEventListener('focusin', event => {
    if (owner && !picker.contains(event.target) && !owner.trigger.contains(event.target)) close();
  });
  window.addEventListener('resize', position);

  function showMessage(text = '') {
    message.textContent = text;
    message.hidden = !text;
  }

  function values() {
    return {title: title.value, category: categoryField.value, text: content.value};
  }

  function canLeaveEditor() {
    return !writing && (!initial || Object.entries(values()).every(([key, value]) => initial[key] === value) ||
      window.confirm('放弃尚未保存的提示词修改？'));
  }

  function updateCategoryOptions(value) {
    categoryField.replaceChildren(...library().categories.map(category => new Option(category, category)));
    categoryField.value = value;
    refreshCategoryChoice();
  }

  categoryField.onchange = refreshCategoryChoice;

  function loadEditor(entry, create = false) {
    editing = entry;
    editor.hidden = !entry && !create;
    $('promptManagerEmpty').hidden = !editor.hidden;
    remove.hidden = !entry;
    showMessage();
    if (editor.hidden) { initial = null; return; }
    title.setCustomValidity('');
    content.setCustomValidity('');
    title.value = entry ? titleOf(entry) : '';
    content.value = entry?.text || '';
    updateCategoryOptions(entry ? promptCategoryOf(entry) : managerCategory || personalCategory);
    initial = values();
  }

  function drawManagerCategories() {
    clearCategoryLanding();
    for (const animation of categoryMoves.values()) animation.cancel();
    categoryMoves.clear();
    closeCategoryOptions();
    const {entries, categories} = library();
    const counts = new Map();
    for (const entry of entries) counts.set(promptCategoryOf(entry), (counts.get(promptCategoryOf(entry)) || 0) + 1);
    categoryList.replaceChildren(...['', ...categories].map(category => {
      const row = document.createElement('div');
      row.className = 'prompt-category-item';
      row.dataset.category = category;
      const button = promptButton('prompt-category-row', category || '全部', category ? counts.get(category) || 0 : entries.length, () => {
        if (managerCategory === category || !canLeaveEditor()) return;
        managerCategory = category;
        loadEditor(filtered(entries, category, search.value)[0] || null);
        markManagerCategory();
        drawManagerResults();
      });
      row.append(button);
      if (category) {
        const grip = document.createElement('button');
        grip.type = 'button';
        grip.className = 'prompt-category-grip';
        grip.setAttribute('aria-label', '移动' + category);
        grip.setAttribute('aria-description', '按住拖动，或使用上下方向键调整位置');
        grip.title = '按住拖动排序';
        grip.addEventListener('keydown', event => {
          if (writing || categoryDrag || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
          const next = [...read().categories];
          const index = next.indexOf(category);
          const destination = index + (event.key === 'ArrowUp' ? -1 : 1);
          event.preventDefault();
          if (destination < 0 || destination >= next.length) return;
          [next[destination], next[index]] = [next[index], next[destination]];
          void saveCategoryOrder(next, category, true);
        });
        row.append(grip);
      }
      if (category && category !== personalCategory) {
        const more = promptButton('project-entry-more', '⋯', undefined, () => openCategoryOptions(category, more));
        more.setAttribute('aria-label', category + '的更多操作');
        more.setAttribute('aria-haspopup', 'menu');
        more.setAttribute('aria-controls', categoryOptions.id);
        more.setAttribute('aria-expanded', 'false');
        row.append(more);
      }
      return row;
    }));
    markManagerCategory();
    if (renameCategory) categoryRow(renameCategory)?.append(categoryForm);
  }

  function markManagerCategory() {
    for (const row of categoryList.children) row.firstElementChild.setAttribute('aria-pressed', String(row.dataset.category === managerCategory));
  }

  function categoryRow(name) {
    return [...categoryList.children].find(row => row.dataset.category === name);
  }

  function isEditing(entry) {
    return editing?.id === entry.id;
  }

  async function saveCategoryOrder(next, name, restoreFocus = false) {
    const {entries, categories} = read();
    if (next.every((category, index) => category === categories[index])) return;
    const saved = await commit(entries, next);
    if (!saved || restoreFocus) drawManagerCategories();
    if (restoreFocus) categoryRow(name)?.querySelector('.prompt-category-grip')?.focus({preventScroll: true});
    if (saved) showMessage('已保存分类顺序');
  }

  function placeDraggedCategory(drag, listBounds) {
    const rows = [...categoryList.children];
    const top = listBounds.top + categoryList.clientTop - categoryList.scrollTop;
    const center = drag.y - drag.grabOffset + drag.height / 2;
    const before = rows.find(row => {
      if (row === drag.row || !row.dataset.category) return false;
      const resistance = row.offsetTop > drag.row.offsetTop ? 4 : -4;
      return center < top + row.offsetTop + row.offsetHeight / 2 + resistance;
    }) || null;
    if (drag.row.nextElementSibling === before) return;
    const previous = reducedMotion.matches ? [] : rows.filter(row => row !== drag.row && row.dataset.category).map(row => ({
      row, offset: row.offsetTop, visibleTop: row.getBoundingClientRect().top
    }));
    categoryList.insertBefore(drag.row, before);
    const displaced = previous.filter(({row, offset}) => row.offsetTop !== offset).map(({row, visibleTop}) => ({
      row, shift: visibleTop - top - row.offsetTop
    }));
    for (const {row, shift} of displaced) {
      categoryMoves.get(row)?.cancel();
      const animation = animateCategoryShift(row, shift, 360);
      categoryMoves.set(row, animation);
      animation.onfinish = () => { if (categoryMoves.get(row) === animation) categoryMoves.delete(row); };
    }
  }

  function animateCategoryShift(element, distance, duration) {
    categoryShiftPath ??= springPath(1, 0, 0, 380, 24);
    return element.animate(categoryShiftPath.map(progress => ({translate: '0 ' + distance * progress + 'px'})), {duration});
  }

  function clearCategoryLanding() {
    if (!categoryLanding) return;
    const {lift, row, animation} = categoryLanding;
    categoryLanding = null;
    animation.cancel();
    lift.remove();
    row.classList.remove('is-reordering');
  }

  function liftCategory(drag) {
    const bounds = drag.row.getBoundingClientRect();
    categoryMoves.get(drag.row)?.cancel();
    categoryMoves.delete(drag.row);
    const lift = drag.row.cloneNode(true);
    lift.classList.add('prompt-category-lift');
    lift.inert = true;
    lift.setAttribute('aria-hidden', 'true');
    delete lift.dataset.category;
    Object.assign(lift.style, {left: bounds.left + 'px', top: bounds.top + 'px', width: bounds.width + 'px'});
    dialog.append(lift);
    Object.assign(drag, {lift, homeTop: bounds.top, visualTop: bounds.top, height: bounds.height, grabOffset: drag.startY - bounds.top});
  }

  function paintCategoryDrag() {
    const drag = categoryDrag;
    if (!drag.row.isConnected || !dialog.open) {
      finishCategoryDrag(false);
      return;
    }
    const rect = categoryList.getBoundingClientRect(), margin = 26;
    const speed = drag.y < rect.top + margin ? -6 : drag.y > rect.bottom - margin ? 6 : 0;
    if (drag.moved) {
      if (speed) categoryList.scrollTop += speed;
      drag.visualTop = Math.max(rect.top, Math.min(drag.y - drag.grabOffset, rect.bottom - drag.height));
      drag.lift.style.translate = '0 ' + (drag.visualTop - drag.homeTop) + 'px';
      placeDraggedCategory(drag, rect);
    }
    drag.frame = requestAnimationFrame(paintCategoryDrag);
  }

  function landCategory(drag) {
    const {lift, row, visualTop} = drag;
    if (reducedMotion.matches || !dialog.open) {
      lift.remove();
      row.classList.remove('is-reordering');
      return;
    }
    const target = row.getBoundingClientRect().top;
    lift.style.top = target + 'px';
    lift.style.translate = '';
    lift.classList.add('is-landing');
    const animation = animateCategoryShift(lift, visualTop - target, 250);
    categoryLanding = {lift, row, animation};
    animation.onfinish = () => { if (categoryLanding?.animation === animation) clearCategoryLanding(); };
  }

  function finishCategoryDrag(save) {
    const drag = categoryDrag;
    if (!drag) return;
    categoryDrag = null;
    clearTimeout(drag.timer);
    cancelAnimationFrame(drag.frame);
    drag.listeners.abort();
    if (categoryList.hasPointerCapture(drag.id)) categoryList.releasePointerCapture(drag.id);
    if (!drag.active) return;
    categoryList.classList.remove('is-reordering');
    if (save) {
      landCategory(drag);
      void saveCategoryOrder([...categoryList.children].map(row => row.dataset.category).filter(Boolean), drag.row.dataset.category);
    } else {
      drag.lift.remove();
      drawManagerCategories();
    }
  }

  categoryList.addEventListener('pointerdown', event => {
    if (categoryDrag || !event.isPrimary || event.button !== 0) return;
    suppressCategoryClick = false;
    const row = event.target.closest('.prompt-category-item');
    const grip = event.target.closest('.prompt-category-grip');
    if (writing || !row?.dataset.category || !(grip || (event.pointerType === 'mouse' && event.target.closest('.prompt-category-row')))) return;
    clearCategoryLanding();
    const listeners = new AbortController();
    const drag = categoryDrag = {id: event.pointerId, row, x: event.clientX, y: event.clientY, startY: event.clientY, listeners, active: false, frame: 0};
    const options = {capture: true, signal: listeners.signal};
    function startDrag() {
      if (writing || !row.isConnected) { finishCategoryDrag(false); return; }
      clearTimeout(drag.timer);
      closeCategoryOptions();
      drag.active = suppressCategoryClick = true;
      if (!categoryList.hasPointerCapture(drag.id)) categoryList.setPointerCapture(drag.id);
      liftCategory(drag);
      row.classList.add('is-reordering');
      categoryList.classList.add('is-reordering');
      drag.frame = requestAnimationFrame(paintCategoryDrag);
    }
    if (grip) categoryList.setPointerCapture(drag.id);
    drag.timer = setTimeout(startDrag, 320);
    window.addEventListener('pointermove', move => {
      if (move.pointerId !== drag.id) return;
      if (!drag.active) {
        const dx = move.clientX - drag.x, dy = move.clientY - drag.startY;
        if (grip && Math.abs(dy) >= 4) startDrag();
        else if (!grip && Math.hypot(dx, dy) > 7) finishCategoryDrag(false);
        if (categoryDrag !== drag) return;
      }
      drag.y = move.clientY;
      if (drag.active) drag.moved = true;
    }, options);
    window.addEventListener('pointerup', up => {
      if (up.pointerId !== drag.id) return;
      if (drag.active && drag.moved) {
        drag.y = up.clientY;
        cancelAnimationFrame(drag.frame);
        paintCategoryDrag();
      }
      finishCategoryDrag(true);
    }, options);
    window.addEventListener('pointercancel', cancel => {
      if (cancel.pointerId === drag.id) finishCategoryDrag(false);
    }, options);
    categoryList.addEventListener('lostpointercapture', cancel => {
      if (cancel.target === categoryList && cancel.pointerId === drag.id) finishCategoryDrag(false);
    }, options);
    window.addEventListener('blur', () => finishCategoryDrag(false), {signal: listeners.signal});
  });
  categoryList.addEventListener('click', event => {
    if (!suppressCategoryClick || event.detail === 0) return;
    suppressCategoryClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  dialog.addEventListener('keydown', event => {
    if (!categoryDrag || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finishCategoryDrag(false);
  }, true);

  function closeCategoryOptions(restoreFocus = false) {
    if (!categoryMenu) return;
    const {button} = categoryMenu;
    categoryOptions.hidden = true;
    categoryMenu = null;
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus({preventScroll: true});
  }

  function openCategoryOptions(name, button) {
    if (writing) return;
    if (categoryMenu?.button === button) { closeCategoryOptions(true); return; }
    closeCategoryOptions();
    categoryMenu = {name, button};
    button.setAttribute('aria-expanded', 'true');
    categoryOptions.hidden = false;
    positionMenu(categoryOptions, button);
    categoryOptions.firstElementChild.focus({preventScroll: true});
  }

  categoryOptions.addEventListener('keydown', event => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      closeCategoryOptions(true);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      (event.target === categoryOptions.firstElementChild ? categoryOptions.lastElementChild : categoryOptions.firstElementChild).focus();
    }
  });
  dialog.addEventListener('pointerdown', event => {
    if (!categoryOptions.contains(event.target) && !categoryMenu?.button.contains(event.target)) closeCategoryOptions();
  }, true);
  categoryList.addEventListener('scroll', () => closeCategoryOptions());
  window.addEventListener('resize', () => closeCategoryOptions());

  function drawManagerResults() {
    const matches = filtered(library().entries, managerCategory, search.value);
    results.replaceChildren(...matches.map(entry => {
      const button = promptButton('prompt-manager-entry', titleOf(entry), promptCategoryOf(entry), () => {
        if (isEditing(entry) || !canLeaveEditor()) return;
        loadEditor(entry);
        for (const row of results.children) row.setAttribute('aria-pressed', String(row === button));
      });
      button.setAttribute('aria-pressed', String(isEditing(entry)));
      return button;
    }));
    if (!matches.length) results.append(emptyMessage(search.value.trim() ? '没有匹配的提示词' : '暂无提示词'));
  }

  function openManager(create, draft) {
    if (!motion.isOpen && !draft) return;
    managerTrigger = draft?.trigger || owner.trigger;
    managerCategory = draft ? personalCategory : pickerCategory;
    search.value = create ? '' : pickerSearch.value;
    hideCategoryForm(false);
    loadEditor(create ? null : filtered(library().entries, managerCategory, search.value)[0] || null, create);
    if (draft) {
      title.value = draft.title.slice(0, 120);
      content.value = draft.text;
      showMessage('保存后，本机所有项目都能使用这条提示词。请先核对内容。');
    }
    drawManagerCategories();
    drawManagerResults();
    close();
    dialog.showModal();
    (create ? title : search).focus({preventScroll: true});
  }

  async function commit(entries, categories, report = showMessage) {
    const focused = document.activeElement;
    writing = true;
    editor.inert = categoryForm.inert = true;
    dialog.setAttribute('aria-busy', 'true');
    report('正在保存…');
    try {
      await write({entries, categories});
      return true;
    } catch (error) {
      report('保存失败。' + error.message);
      return false;
    } finally {
      writing = false;
      editor.inert = categoryForm.inert = false;
      dialog.removeAttribute('aria-busy');
      if (dialog.contains(focused)) focused.focus({preventScroll: true});
    }
  }

  pickerNew.onclick = () => openManager(true);
  pickerManage.onclick = () => openManager(false);
  $('promptManagerNew').onclick = () => {
    if (!canLeaveEditor()) return;
    loadEditor(null, true);
    drawManagerResults();
    title.focus({preventScroll: true});
  };
  $('promptManagerClose').onclick = () => { if (canLeaveEditor()) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (!canLeaveEditor()) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    finishCategoryDrag(false);
    clearCategoryLanding();
    closeCategoryOptions();
    hideCategoryForm(false);
    managerTrigger?.focus({preventScroll: true});
    managerTrigger = null;
  });
  search.oninput = drawManagerResults;

  function hideCategoryForm(restoreFocus = true) {
    const previous = renameCategory;
    renameCategory = '';
    categoryForm.hidden = true;
    categoryForm.removeAttribute('data-mode');
    categoryList.before(categoryForm);
    if (restoreFocus) (categoryRow(previous)?.querySelector('.project-entry-more') || categoryNew).focus({preventScroll: true});
  }

  function showCategoryForm(name = '') {
    hideCategoryForm(false);
    renameCategory = name;
    categorySave.setAttribute('aria-label', name ? '保存分类名称' : '添加');
    if (name) {
      categoryForm.dataset.mode = 'rename';
      categoryRow(name).append(categoryForm);
    }
    categoryName.setCustomValidity('');
    categoryName.value = name;
    categoryForm.hidden = false;
    categoryName.focus({preventScroll: true});
    categoryName.select();
  }

  categoryNew.onclick = () => {
    if (writing) return;
    closeCategoryOptions();
    showCategoryForm();
  };
  $('promptCategoryRename').onclick = () => {
    const name = categoryMenu?.name;
    closeCategoryOptions();
    if (name && !writing) showCategoryForm(name);
  };
  $('promptCategoryCancel').onclick = () => hideCategoryForm();
  categoryForm.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || writing) return;
    event.preventDefault();
    event.stopPropagation();
    hideCategoryForm();
  });

  async function changeCategory(previous, replacement, categories, report) {
    const {entries} = read();
    const next = entries.map(entry => promptCategoryOf(entry) === previous ? {...entry, category: replacement} : entry);
    const nextEditing = next.find(isEditing) || editing;
    if (!await commit(next, categories, report)) return false;
    editing = nextEditing;
    if (!editor.hidden) {
      const value = categoryField.value;
      updateCategoryOptions(value === previous ? replacement : value);
      if (initial.category === previous) initial.category = replacement;
    }
    return true;
  }

  categoryName.oninput = () => categoryName.setCustomValidity('');
  categoryForm.onsubmit = async event => {
    event.preventDefault();
    if (writing) return;
    const name = categoryName.value.trim();
    const previous = renameCategory;
    if (previous && previous === name) { hideCategoryForm(); return; }
    const {entries, categories} = read();
    if (!name || name === '全部' || categories.includes(name)) {
      categoryName.setCustomValidity(name ? '分类名称已存在。' : '请输入分类名称。');
      categoryName.reportValidity();
      return;
    }
    if (previous) {
      if (!await changeCategory(previous, name, categories.map(item => item === previous ? name : item))) return;
      if (managerCategory === previous) managerCategory = name;
    } else {
      if (!await commit(entries, [...categories, name])) return;
      if (!editor.hidden) updateCategoryOptions(categoryField.value);
    }
    hideCategoryForm(false);
    drawManagerCategories();
    if (previous) drawManagerResults();
    (previous ? categoryRow(name).querySelector('.project-entry-more') : categoryNew).focus({preventScroll: true});
    showMessage(previous ? '已重命名分类' : '已添加分类');
  };

  function reportDelete(text) {
    confirmStatus.textContent = text;
    confirmStatus.hidden = !text;
  }

  $('promptCategoryDelete').onclick = () => {
    if (writing || !categoryMenu) return;
    deletingCategory = categoryMenu;
    closeCategoryOptions();
    const {name} = deletingCategory;
    const count = library().entries.filter(entry => promptCategoryOf(entry) === name).length;
    confirmText.textContent = '删除「' + name + '」？';
    if (count) confirmText.append(document.createElement('br'), '其中 ' + count + ' 条提示词将移至「' + personalCategory + '」。');
    reportDelete('');
    confirm.showModal();
  };
  keepCategory.onclick = () => { if (!writing) confirm.close(); };
  confirm.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
  confirm.addEventListener('close', () => {
    deletingCategory?.button.focus({preventScroll: true});
    deletingCategory = null;
  });
  $('promptCategoryDeleteForm').onsubmit = async event => {
    event.preventDefault();
    if (writing || !deletingCategory) return;
    const {name} = deletingCategory;
    const {entries, categories} = read();
    const hasEntries = entries.some(entry => promptCategoryOf(entry) === name);
    keepCategory.disabled = event.submitter.disabled = true;
    const saved = await changeCategory(name, personalCategory, categories.filter(category => category !== name), reportDelete);
    keepCategory.disabled = event.submitter.disabled = false;
    if (!saved) { event.submitter.focus(); return; }
    deletingCategory = null;
    confirm.close();
    if (managerCategory === name) managerCategory = hasEntries ? personalCategory : '';
    if (renameCategory === name) hideCategoryForm(false);
    drawManagerCategories();
    drawManagerResults();
    categoryRow(managerCategory)?.firstElementChild.focus({preventScroll: true});
    showMessage('已删除分类');
  };

  title.oninput = () => title.setCustomValidity('');
  content.oninput = () => content.setCustomValidity('');
  editor.onsubmit = async event => {
    event.preventDefault();
    if (writing) return;
    const value = values();
    for (const [field, label] of [[title, '标题'], [content, '提示词内容']]) {
      if (field.value.trim()) continue;
      field.setCustomValidity('请输入' + label + '。');
      field.reportValidity();
      return;
    }
    const {entries, categories} = read();
    const entry = {id: crypto.randomUUID(), createdAt: Date.now(), ...editing, ...value, title: value.title.trim()};
    const next = editing ? entries.map(item => isEditing(item) ? entry : item) : [...entries, entry];
    if (!await commit(next, categories)) return;
    if (managerCategory) managerCategory = entry.category;
    search.value = '';
    loadEditor(entry);
    drawManagerCategories();
    drawManagerResults();
    showMessage('已保存');
  };

  remove.onclick = async () => {
    if (writing || !editing || !window.confirm('删除「' + titleOf(editing) + '」？')) return;
    const {entries, categories} = read();
    if (!await commit(entries.filter(entry => !isEditing(entry)), categories)) return;
    loadEditor(filtered(library().entries, managerCategory, search.value)[0] || null);
    drawManagerCategories();
    drawManagerResults();
    showMessage('已删除提示词');
    (results.querySelector('button') || $('promptManagerNew')).focus({preventScroll: true});
  };

  return {
    bind, position, finishMotion,
    createDraft: draft => openManager(true, draft),
    anchor: () => owner?.trigger,
    closeFor(trigger, immediate = false) {
      if (owner?.trigger !== trigger) return;
      close();
      if (immediate) motion.finish();
    }
  };
}
