(async () => {
  for (let attempt = 0; attempt < 300 && !window.__agcfPdf?.ready; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  const viewer = window.__agcfPdf;
  if (!viewer?.ready) return;
  const app = window.PDFViewerApplication;
  let lastJump = Date.now(),
    jumpChecking = false;
  const jumpTimer = setInterval(async () => {
    if (jumpChecking) return;
    jumpChecking = true;
    try {
      const { event } = await request("/api/synctex/jump_poll", {
        since: lastJump,
      });
      if (event) {
        lastJump = event.ts;
        await viewer.jump(event);
      }
    } catch {
    } finally {
      jumpChecking = false;
    }
  }, 1200);
  window.addEventListener("pagehide", () => clearInterval(jumpTimer), {
    once: true,
  });
  const activityTimer = setInterval(
    () =>
      void request("/api/review/activity", { dirty: viewer.isDirty() }).catch(
        () => {},
      ),
    2500,
  );
  window.addEventListener("pagehide", () => clearInterval(activityTimer), {
    once: true,
  });
  const toolbar = document.getElementById('agcf-pdf-tools');
  const actions = document.getElementById('agcf-reader-actions');
  const container = app.pdfViewer.container;
  const viewId = new URLSearchParams(location.search).get('viewId') || 'main';
  const resumeKey = JSON.stringify(['agcf-reader-annotations', viewer.path, viewId]);

  function say(message) {
    document.getElementById('agcf-pdf-state').textContent = message;
  }

  function button(label, action, path) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    if (path) {
      node.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="' + path + '"/></svg>';
      node.title = label;
      node.setAttribute('aria-label', label);
    }
    node.onclick = async () => {
      try { await action(); } catch (error) { say(error.message); }
    };
    return node;
  }

  async function request(route, data = {}) {
    const response = await window.__agcfResearchFetch(route, {
      method: 'POST',
      body: JSON.stringify({ ...data, id: viewer.session, pdfPath: viewer.path }),
    });
    const result = await response.json();
    if (!response.ok || result.error) throw Error(result.error || '操作失败');
    return result;
  }

  async function savePendingMarks() {
    if (viewer.isDirty() && !(await viewer.save())) throw Error('请先保存当前标注，再重试。');
  }

  const more = document.createElement('details');
  more.id = 'agcf-research-menu';
  const summary = document.createElement('summary');
  summary.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="M5 10h.01m5 0h.01m5 0h.01" stroke-width="2.8"/></svg>';
  summary.textContent = '文件';
  summary.title = 'PDF 文件操作';
  summary.setAttribute('aria-label', summary.title);
  const commands = document.createElement('div');
  commands.id = 'agcf-research-actions';
  more.append(summary, commands);
  const annotationMenu = document.createElement('details');
  annotationMenu.id = 'agcf-annotation-menu';
  const annotationSummary = document.createElement('summary');
  annotationSummary.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><circle cx="4" cy="10" r="1"/><circle cx="10" cy="10" r="1"/><circle cx="16" cy="10" r="1"/></svg>';
  annotationSummary.title = '更多标注：下划线、删除线、框选批注';
  annotationSummary.setAttribute('aria-label', '更多标注');
  const annotationCommands = document.createElement('div');
  annotationCommands.id = 'agcf-annotation-actions';
  annotationMenu.append(annotationSummary, annotationCommands);
  actions.append(annotationMenu, more);
  more.hidden = true;
  annotationCommands.addEventListener('click', event => {
    if (event.target.closest('button')) annotationMenu.open = false;
  });
  annotationMenu.addEventListener('toggle', () => {
    if (!annotationMenu.open) return;
    requestAnimationFrame(() => {
      const anchor = annotationSummary.getBoundingClientRect();
      const width = annotationCommands.offsetWidth;
      const height = annotationCommands.offsetHeight;
      annotationCommands.style.left = Math.max(6, Math.min(anchor.left, innerWidth - width - 6)) + 'px';
      annotationCommands.style.top = (anchor.bottom + height + 6 <= innerHeight ? anchor.bottom + 4 : Math.max(6, anchor.top - height - 4)) + 'px';
    });
  });
  document.addEventListener('pointerdown', event => {
    if (annotationMenu.open && !annotationMenu.contains(event.target)) annotationMenu.open = false;
  });
  toolbar.addEventListener('pointerdown', (event) => {
    if (event.target.closest('#agcf-reader-actions button, #agcf-reader-actions summary')) event.preventDefault();
  });
  let menuSelection;
  summary.addEventListener('pointerdown', () => { menuSelection = currentSelection() || null; });
  summary.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') menuSelection = currentSelection() || null;
  });
  document.addEventListener('pointerdown', (event) => {
    if (!more.contains(event.target)) menuSelection = null;
    if (more.open && !more.contains(event.target)) more.open = false;
  });
  commands.addEventListener('click', (event) => {
    if (event.target.closest('button')) {
      more.open = false;
      menuSelection = null;
      if (commands.contains(document.activeElement)) summary.focus({ preventScroll: true });
    }
  });

  function command(label, run, id) {
    const node = button(label, run);
    if (id) node.id = id;
    commands.append(node);
    return node;
  }

  const aiPane = document.createElement('aside');
  aiPane.id = 'ai-chat-pane';
  aiPane.className = 'ai-chat-pane';
  aiPane.style.display = 'none';
  aiPane.setAttribute('aria-label', '本文问答');
  const splitter = document.createElement('div');
  splitter.id = 'ai-chat-splitter';
  splitter.style.display = 'none';
  const review = document.createElement('aside');
  review.id = 'agcf-review';
  review.hidden = true;
  review.setAttribute('aria-labelledby', 'agcf-review-title');
  document.body.append(aiPane, splitter, review);
  const translation = document.getElementById('agcf-pdf-translation');
  const closeTranslation = document.getElementById('agcf-pdf-translation-close');
  let activePanel = '';
  let lastWidth = container.clientWidth;
  let lastHeight = container.clientHeight;
  const layout = new ResizeObserver(() => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height || (width === lastWidth && height === lastHeight)) return;
    lastWidth = width;
    lastHeight = height;
    app.eventBus.dispatch('resize', { source: window });
    if (activePanel === 'review' && draft) showTarget(draft.annotation);
  });
  layout.observe(container);
  window.addEventListener('pagehide', () => layout.disconnect(), { once: true });

  function showPanel(panel) {
    activePanel = panel;
    document.body.dataset.readerPanel = panel;
    review.hidden = panel !== 'review';
    reviewButton.setAttribute('aria-expanded', String(panel === 'review'));
    if (panel !== 'ai' && window.pdfAiChat?.getState().open) void window.pdfAiChat.close();
    if (panel !== 'translation' && !translation.hidden) closeTranslation.click();
    paintTarget();
  }

  window.__agcfPdfPaneChanged = (open) => {
    if (open) showPanel('ai');
    else {
      if (cropMode === 'ai') setCropMode('');
      if (activePanel === 'ai') showPanel('');
    }
  };
  window.addEventListener('agcf-translation-open', () => showPanel('translation'));
  window.addEventListener('agcf-translation-close', () => {
    if (activePanel === 'translation') showPanel('');
  });

  const header = document.createElement('header');
  header.className = 'agcf-panel-header';
  const reviewTitle = document.createElement('strong');
  reviewTitle.id = 'agcf-review-title';
  const reviewClose = button('收起批注面板', () => {
    showPanel('');
    reviewButton.focus({ preventScroll: true });
  }, 'M5 5l10 10m0-10L5 15');
  header.append(reviewTitle, reviewClose);
  const list = document.createElement('div');
  list.className = 'agcf-review-list';
  const feedback = document.createElement('p');
  feedback.className = 'agcf-review-feedback';
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  const form = document.createElement('form');
  form.id = 'agcf-comment-form';
  form.hidden = true;
  const target = document.createElement('div');
  target.className = 'agcf-comment-target';
  const input = document.createElement('textarea');
  input.rows = 3;
  input.placeholder = '写下你的批注…';
  input.setAttribute('aria-label', '批注内容');
  input.required = true;
  const formActions = document.createElement('footer');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = '保存批注';
  const cancel = button('取消编辑', () => {
    if (input.value.trim() !== (draft?.original || '') && !confirm('放弃这条未保存的批注？')) return;
    finishDraft();
    void loadComments();
  });
  formActions.append(cancel, submit);
  form.append(target, input, formActions);
  review.append(header, form, feedback, list);

  let revision;
  let draft;
  let marked;
  let revealPending;
  let pending = false;
  let listRequest = 0;
  window.__agcfPdfHasCommentDraft = () => !!draft && input.value.trim() !== draft.original;

  function setFeedback(message) {
    feedback.textContent = message;
    feedback.hidden = !message;
  }

  function rectOnPage(annotation) {
    return annotation.textRects?.length ? annotation.textRects : annotation.rect ? [annotation.rect] : [];
  }

  function paintTarget() {
    document.querySelectorAll('.agcf-annotation-target').forEach((node) => node.remove());
    const annotation = draft?.annotation || marked;
    if (!annotation || activePanel !== 'review') return;
    const view = app.pdfViewer.getPageView(annotation.page - 1);
    if (!view?.pdfPage) return;
    const [x, y, right, top] = view.pdfPage.view;
    for (const rect of rectOnPage(annotation)) {
      const left = x + rect.xRatio * (right - x);
      const upper = top - rect.yRatio * (top - y);
      const a = view.viewport.convertToViewportPoint(left, upper);
      const b = view.viewport.convertToViewportPoint(left + rect.wRatio * (right - x), upper - rect.hRatio * (top - y));
      const marker = document.createElement('div');
      marker.className = 'agcf-annotation-target';
      Object.assign(marker.style, {
        left: Math.min(a[0], b[0]) + 'px', top: Math.min(a[1], b[1]) + 'px',
        width: Math.abs(b[0] - a[0]) + 'px', height: Math.abs(b[1] - a[1]) + 'px',
      });
      view.div.append(marker);
    }
  }

  function showTarget(annotation) {
    paintTarget();
    const view = app.pdfViewer.getPageView(annotation.page - 1);
    const marker = view?.div.querySelector('.agcf-annotation-target');
    if (!marker) {
      if (rectOnPage(annotation).length) revealPending = annotation;
      if (app.page !== annotation.page) app.page = annotation.page;
      return;
    }
    revealPending = undefined;
    const box = marker.getBoundingClientRect();
    const visible = container.getBoundingClientRect();
    if (box.top >= visible.top + 4 && box.bottom <= visible.bottom - 4 &&
        box.left >= visible.left && box.right <= visible.right) return;
    container.scrollBy({
      top: box.top - visible.top - Math.max(12, (visible.height - box.height) / 2),
      left: box.left < visible.left || box.right > visible.right ? box.left - visible.left - 12 : 0,
    });
  }
  app.eventBus.on('pagerendered', ({ pageNumber }) => {
    if (activePanel !== 'review') return;
    if (revealPending?.page === pageNumber && revealPending === (draft?.annotation || marked)) {
      showTarget(revealPending);
    } else if (draft || marked) {
      paintTarget();
    }
  });

  function openDraft(annotation, { image, original = '', id } = {}) {
    if (pending) return;
    if (draft && input.value.trim() !== draft.original) {
      showPanel('review');
      setFeedback('请先保存或取消正在编辑的批注。');
      input.focus({ preventScroll: true });
      return;
    }
    draft = { annotation, original, id, revision };
    setFeedback('');
    reviewTitle.textContent = id ? '编辑批注' : '写批注';
    target.replaceChildren();
    const link = button('第 ' + annotation.page + ' 页 · 定位原文', () => showTarget(annotation));
    target.append(link);
    if (annotation.selectedText) {
      const excerpt = document.createElement('details');
      const label = document.createElement('summary');
      label.textContent = '原文摘录';
      const quote = document.createElement('blockquote');
      quote.textContent = annotation.selectedText;
      excerpt.append(label, quote);
      excerpt.open = true;
      target.append(excerpt);
    }
    if (image) {
      image.alt = '当前框选的 PDF 区域';
      target.append(image);
    }
    input.value = original;
    list.hidden = true;
    form.hidden = false;
    showPanel('review');
    getSelection()?.removeAllRanges();
    input.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (activePanel === 'review' && draft?.annotation === annotation) showTarget(annotation);
    });
  }

  function finishDraft() {
    draft = revealPending = undefined;
    input.value = '';
    form.hidden = true;
    list.hidden = false;
    reviewTitle.textContent = '批注列表';
    setFeedback('');
    paintTarget();
  }

  function reloadAnnotations() {
    if (activePanel === 'review') sessionStorage.setItem(resumeKey, '1');
    viewer.reload();
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    const comment = input.value.trim();
    if (!draft || !comment || pending) return;
    pending = true;
    form.querySelector('textarea').readOnly = true;
    submit.disabled = cancel.disabled = true;
    setFeedback('正在保存批注…');
    try {
      await savePendingMarks();
      if (draft.id) {
        await request('/api/comments/modify', { revision: draft.revision, commentId: draft.id, updates: { comment } });
      } else {
        await request('/api/comments/add', { annotation: { ...draft.annotation, comment } });
      }
      finishDraft();
      reloadAnnotations();
    } catch (error) {
      setFeedback('保存失败。批注草稿已保留。' + error.message);
    } finally {
      pending = false;
      input.readOnly = false;
      submit.disabled = cancel.disabled = false;
    }
  };

  async function changeComment(action, details = {}) {
    if (pending) return;
    pending = true;
    setFeedback('正在更新批注…');
    try {
      await savePendingMarks();
      await request('/api/comments/' + action, { revision, ...details });
      reloadAnnotations();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      pending = false;
    }
  }

  const annotationLabels = {
    text: '文字批注', note: '批注', area: '区域标注', highlight: '高亮',
    underline: '下划线', strikethrough: '删除线', strike: '删除线',
  };
  function renderComments(items, backup = false) {
    list.querySelectorAll('article, .agcf-review-empty').forEach((node) => node.remove());
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'agcf-review-empty';
      empty.textContent = '还没有批注。选中正文或框选图表后即可添加。';
      list.append(empty);
    }
    for (const item of items) {
      const article = document.createElement('article');
      const location = document.createElement('div');
      location.className = 'agcf-review-location';
      location.append(button('第 ' + item.page + ' 页 · ' + (annotationLabels[item.type] || '标注'), () => {
        marked = item;
        showTarget(item);
      }));
      if (item.status === 'resolved') location.append('已处理');
      article.append(location);
      if (item.selectedText) {
        const quote = document.createElement('blockquote');
        quote.textContent = item.selectedText;
        article.append(quote);
      }
      if (item.comment) {
        const comment = document.createElement('p');
        comment.textContent = item.comment;
        article.append(comment);
      }
      const row = document.createElement('footer');
      if (backup) {
        row.append(button('恢复到当前 PDF', () => changeComment('add', { annotation: item })));
      } else {
        row.append(button('编辑', () => openDraft(item, { id: item.id, original: item.comment || '' })));
        row.append(button(item.status === 'resolved' ? '重新打开' : '标记已处理', () => changeComment('modify', {
          commentId: item.id, updates: { status: item.status === 'resolved' ? 'open' : 'resolved' },
        })));
        row.append(button('删除', () => {
          if (confirm('删除这条批注？')) return changeComment('delete', { commentId: item.id });
        }));
      }
      article.append(row);
      list.append(article);
    }
  }

  async function loadComments() {
    const attempt = ++listRequest;
    list.replaceChildren();
    setFeedback('正在读取批注…');
    try {
      const state = await request('/api/comments/list');
      if (attempt !== listRequest || draft) return;
      revision = state.revision;
      setFeedback(viewer.isDirty() ? '有尚未写入 PDF 的标注。保存后重新打开列表即可查看。' : '');
      const tools = document.createElement('div');
      tools.className = 'agcf-review-tools';
      for (const [label, action, available] of [['撤销', 'undo', state.canUndo], ['重做', 'redo', state.canRedo]]) {
        if (available) tools.append(button(label, () => changeComment(action)));
      }
      list.append(tools);
      renderComments(state.comments);
      const currentIds = new Set(state.comments.map(item => item.id));
      const oldComments = state.backup.filter(item => !currentIds.has(item.id));
      if (oldComments.length) {
        const recovery = button('恢复旧版批注', () => {
          const restore = recovery.textContent === '恢复旧版批注';
          recovery.textContent = restore ? '查看当前批注' : '恢复旧版批注';
          renderComments(restore ? oldComments : state.comments, restore);
        });
        tools.append(recovery);
      }
    } catch (error) {
      if (attempt !== listRequest || draft) return;
      setFeedback(error.message);
      list.append(button('重新读取批注', loadComments));
    }
  }

  const reviewButton = button('批注列表', () => {
    if (activePanel === 'review') return showPanel('');
    showPanel('review');
    if (draft) {
      requestAnimationFrame(() => {
        if (activePanel === 'review' && draft) showTarget(draft.annotation);
      });
    } else {
      reviewTitle.textContent = '批注列表';
      void loadComments();
    }
  }, 'M4 5h12M4 10h12m-12 5h8');
  reviewButton.id = 'agcf-review-toggle';
  reviewButton.setAttribute('aria-controls', review.id);
  reviewButton.setAttribute('aria-expanded', 'false');

  function currentSelection() {
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const layer = range.startContainer.parentElement?.closest('.textLayer');
    const end = range.endContainer.parentElement?.closest('.textLayer');
    const text = selection.toString().trim();
    if (!layer || end !== layer || !text || app.pdfViewer.annotationEditorMode !== 0) return null;
    return { page: Number(layer.closest('.page').dataset.pageNumber), text, range };
  }

  function normalizedRect(view, a, b) {
    const [left, bottom, right, top] = view.pdfPage.view;
    const clamp = (value) => Math.max(0, Math.min(1, value));
    const x = clamp((Math.min(a[0], b[0]) - left) / (right - left));
    const y = clamp((top - Math.max(a[1], b[1])) / (top - bottom));
    return {
      xRatio: x, yRatio: y,
      wRatio: clamp((Math.max(a[0], b[0]) - left) / (right - left)) - x,
      hRatio: clamp((top - Math.min(a[1], b[1])) / (top - bottom)) - y,
    };
  }

  function annotationForSelection(type) {
    const selected = currentSelection();
    if (!selected) throw Error('请先选中同一页内的 PDF 正文。');
    const view = app.pdfViewer.getPageView(selected.page - 1);
    const box = view.div.getBoundingClientRect();
    const textRects = [...selected.range.getClientRects()]
      .filter((rect) => rect.width && rect.height)
      .map((rect) => normalizedRect(view,
        view.viewport.convertToPdfPoint(rect.left - box.left - view.div.clientLeft, rect.top - box.top - view.div.clientTop),
        view.viewport.convertToPdfPoint(rect.right - box.left - view.div.clientLeft, rect.bottom - box.top - view.div.clientTop)))
      .filter((rect) => rect.wRatio > 0 && rect.hRatio > 0);
    if (!textRects.length) throw Error('无法定位选中文字，请重新划词。');
    return { type, page: selected.page, selectedText: selected.text, textRects };
  }

  const write = button('写批注', () => openDraft(annotationForSelection('text')),
    'M3 4h14v10H9l-4 3v-3H3zM7 8h6');
  write.id = 'agcf-write-comment';
  const highlighter = actions.querySelector('[data-agcf-pdf-mode="9"]');
  const highlightMode = highlighter.onclick;
  highlighter.setAttribute('aria-label', '高亮');
  highlighter.lastChild.remove();
  highlighter.onclick = () => {
    if (currentSelection()) app.pdfViewer._layerProperties.annotationEditorUIManager.highlightSelection('core_fixes_selection');
    else highlightMode();
  };
  const translate = document.getElementById('agcf-pdf-translate');
  const translateSelection = translate.onclick;
  translate.onclick = () => {
    const selected = currentSelection();
    if (selected) void window.__agcfTranslateSelection(selected.text);
    else translateSelection();
  };

  const aiButton = button('问本文', () => {});
  aiButton.id = 'ai-toggle-btn';
  aiButton.disabled = true;
  aiButton.setAttribute('aria-controls', aiPane.id);
  aiButton.setAttribute('aria-expanded', 'false');
  aiButton.title = '针对当前 PDF 提问';
  const aiLabel = document.createElement('span');
  aiLabel.textContent = aiButton.textContent;
  aiButton.replaceChildren(aiLabel);
  actions.prepend(reviewButton, write);
  actions.insertBefore(aiButton, annotationMenu);
  const saveButton = document.getElementById('agcf-pdf-save');
  saveButton.textContent = '保存标注';
  actions.insertBefore(saveButton, annotationMenu);

  const selectionMenu = document.createElement('div');
  selectionMenu.id = 'agcf-selection-menu';
  selectionMenu.setAttribute('role', 'toolbar');
  selectionMenu.setAttribute('aria-label', '选中文字操作');
  selectionMenu.hidden = true;
  document.body.append(selectionMenu);
  let selectedSnapshot = null;
  const selectionAction = (label, action) => {
    const item = button(label, async () => {
      const selected = selectedSnapshot;
      if (!selected) return;
      selectionMenu.hidden = true;
      await action(selected);
    });
    selectionMenu.append(item);
  };
  selectionAction('翻译', selected => window.__agcfTranslateSelection(selected.text));
  selectionAction('发送给 Agent', async selected => {
    const payload = { path: viewer.path, page: selected.page, selectedText: selected.text };
    try {
      await window.__agcfSendToAgent(payload);
      window.__agcfDeliveryNotice('选区已加入主对话草稿，尚未发送', payload, false, { transient: true });
    } catch (error) { window.__agcfDeliveryNotice(error.message, payload, true); }
  });
  selectionAction('追加评论', async selected => {
    const comment = await window.__agcfAskComment(selected.text);
    if (!comment) return;
    const payload = { path: viewer.path, page: selected.page, selectedText: selected.text + '\n附注：' + comment };
    try {
      await window.__agcfSendToAgent(payload);
      window.__agcfDeliveryNotice('引用和评论已加入主对话草稿，尚未发送', payload, false, { transient: true });
    } catch (error) { window.__agcfDeliveryNotice(error.message, payload, true); }
  });
  selectionAction('问这段', async selected => {
    if (!window.pdfAiChat?.attachFromSelection) throw Error('PDF 问答尚未加载，请稍后重试。');
    await window.pdfAiChat.attachFromSelection({ kind: 'selection', page: selected.page, text: selected.text });
  });
  selectionMenu.addEventListener('pointerdown', event => { if (event.target.closest('button')) event.preventDefault(); });
  document.addEventListener('pointerdown', event => {
    if (!selectionMenu.contains(event.target) && !event.target.closest('.textLayer')) selectionMenu.hidden = true;
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') selectionMenu.hidden = true; });
  container.addEventListener('scroll', () => { selectionMenu.hidden = true; }, { passive: true });
  function showSelectionMenu(selected) {
    const rects = [...selected.range.getClientRects()].filter(rect => rect.width > 1 && rect.height > 1);
    const rect = rects.at(-1) || selected.range.getBoundingClientRect();
    if (!rect || !rect.width) return;
    selectedSnapshot = { page: selected.page, text: selected.text };
    selectionMenu.hidden = false;
    const width = selectionMenu.offsetWidth, height = selectionMenu.offsetHeight;
    selectionMenu.style.left = Math.max(6, Math.min(rect.left, innerWidth - width - 6)) + 'px';
    selectionMenu.style.top = (rect.bottom + height + 8 < innerHeight ? rect.bottom + 6 : Math.max(6, rect.top - height - 6)) + 'px';
  }
  function syncSelection() {
    const selected = currentSelection();
    write.hidden = !selected;
    reviewButton.hidden = Boolean(selected);
    aiLabel.textContent = selected ? '问这段' : '问本文';
    aiButton.setAttribute('aria-label', aiLabel.textContent);
    if (selected) showSelectionMenu(selected);
    else selectionMenu.hidden = true;
  }
  document.addEventListener('selectionchange', syncSelection);
  document.addEventListener('mouseup', event => { if (event.target.closest('.textLayer')) setTimeout(syncSelection, 0); });
  app.eventBus.on('annotationeditormodechanged', syncSelection);
  syncSelection();

  window.__agcfPdfAskSelection = () => {
    const selected = currentSelection();
    if (!selected) return false;
    void window.pdfAiChat.attachFromSelection({ kind: 'selection', page: selected.page, text: selected.text }).catch(error => say(error.message));
    getSelection()?.removeAllRanges();
    return true;
  };
  window.appState = { sourcePdf: viewer.path, currentTarget: viewer.path };
  window.scrollToPdfPage = (page) => { app.page = page; };
  const pageInput = document.createElement('input');
  pageInput.id = 'page-num-input';
  pageInput.type = 'hidden';
  pageInput.value = app.page;
  document.body.append(pageInput);
  app.eventBus.on('pagechanging', () => { pageInput.value = app.page; });
  const aiScript = document.createElement('script');
  aiScript.src = '/research-ai.js';
  aiScript.onload = () => { aiButton.disabled = false; };
  aiScript.onerror = () => say('问答面板加载失败，请刷新阅读器。');
  document.body.append(aiScript);

  for (const [id, label] of [['agcf-pdf-locate', '在目录树中定位文件'], ['agcf-pdf-export', '下载带标注 PDF 副本']]) {
    const item = document.getElementById(id);
    item.title = label;
    item.setAttribute('aria-label', label);
    if (id === 'agcf-pdf-export') item.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="M10 2v11m-4-4 4 4 4-4M3 16h14"/></svg>';
    actions.append(item);
  }
  const exitMode = actions.querySelector('[data-agcf-pdf-mode="0"]');
  for (const mode of [0, 3, 15]) actions.insertBefore(document.querySelector('[data-agcf-pdf-mode="' + mode + '"]'), annotationMenu);
  exitMode.textContent = '阅读';
  for (const [label, type] of [['下划线', 'underline'], ['删除线', 'strikethrough']]) {
    const item = command(label, async () => {
      const annotation = annotationForSelection(type);
      await savePendingMarks();
      await request('/api/comments/add', { annotation });
      reloadAnnotations();
    });
    annotationCommands.append(item);
  }
  const compactHighlight = command('高亮', () => highlighter.click());
  const compactTranslate = command('翻译选区', () => translate.click());
  compactHighlight.className = compactTranslate.className = 'agcf-compact-command';
  new MutationObserver(() => {
    compactTranslate.hidden = translate.hidden;
  }).observe(translate, { attributes: true, attributeFilter: ['hidden'] });
  compactTranslate.hidden = translate.hidden;
  for (const [id, label] of [['agcf-zoom-out', '缩小'], ['agcf-zoom-in', '放大']]) {
    command(label, () => document.getElementById(id).click()).className = 'agcf-compact-command';
  }
  const refreshPdf = command('刷新 PDF 预览', () => {
    if (viewer.isDirty()) throw Error('请先保存 PDF 标注，再刷新。');
    reloadAnnotations();
  });
  refreshPdf.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="M16 6V2l-3 3a7 7 0 1 0 3 6"/><path d="M16 2v4h-4"/></svg>';
  refreshPdf.title = '刷新 PDF 预览';
  refreshPdf.setAttribute('aria-label', refreshPdf.title);
  actions.append(refreshPdf);
  const detachButton=document.createElement('button');detachButton.type='button';detachButton.id='agcf-pdf-detach';
  const detached=new URLSearchParams(parent.location.search).get('detached')==='1';
  detachButton.textContent=detached?'放回原位':'移出 PDF';detachButton.title=detached?'将当前 PDF 放回插件':'在独立插件窗口中阅读当前 PDF';
  detachButton.onclick=async()=>{
    if(viewer.isDirty()){say('请先保存批注，再移动 PDF。');return;}
    detachButton.disabled=true;
    try{window.flushReadingStateNow?.();if(detached)await parent.__agcfDockWorkbench();else await parent.__agcfOpenPdfWindow({path:viewer.path,viewId:new URL(location.href).searchParams.get('viewId')||'a',page:app.page,scale:app.pdfViewer.currentScaleValue,top:app.pdfViewer.container.scrollTop,left:app.pdfViewer.container.scrollLeft});}catch(error){say(error.message);}finally{detachButton.disabled=false;}
  };
  const modes=document.createElement('div');modes.className='agcf-reader-modes';modes.setAttribute('role','group');modes.setAttribute('aria-label','窗口操作');
  const native=document.getElementById('agcf-pdf-native');native.textContent='原生';detachButton.textContent=detached?'放回':'移出';
  modes.append(native,detachButton);document.getElementById('agcf-pdf-tools').append(modes);
  if(parent.__agcfWindowActions)modes.hidden=true;
  else if(parent.__agcfInstallReaderWindowActions){const release=parent.__agcfInstallReaderWindowActions(native,detachButton);modes.remove();window.addEventListener('pagehide',release,{once:true});}
  if (!modes.hidden && modes.isConnected) {
    actions.append(native, detachButton);
    modes.remove();
  }

  let locating = false;
  let cropMode = '';
  let stopDrag;
  const locate = command('TeX', async () => {
    const info = await request('/api/synctex/info');
    if (!info.hasCli) throw Error('未找到 SyncTeX 程序，请在设置中配置 TeX 工具路径。');
    if (!info.available) throw Error('当前 PDF 缺少同名 .synctex.gz；请用 -synctex=1 重新编译 TeX。');
    locating = !locating;
    locate.setAttribute('aria-pressed', String(locating));
    if (locating) say('点击 PDF 正文定位 TeX 源码。');
  });
  locate.id = 'agcf-pdf-tex-locate';
  locate.title = 'PDF → TeX：点击后再点正文定位源码';
  locate.setAttribute('aria-label', '定位 TeX 源码');
  document.getElementById('agcf-reader-navigation').prepend(locate);
  void request('/api/synctex/info').then(info => {
    locate.dataset.available = String(Boolean(info.available && info.hasCli));
    locate.title = info.available && info.hasCli ? 'PDF → TeX：点击后再点正文定位源码' : 'PDF → TeX：需要 SyncTeX 程序与同名同步文件';
  }).catch(() => {});

  function setCropMode(mode) {
    stopDrag?.();
    cropMode = mode;
    document.body.classList.toggle('agcf-area-select', !!mode);
    aiPane.querySelector('[data-ai-act="crop-page"]')?.setAttribute('aria-pressed', String(mode === 'ai'));
    if (mode) say('拖动框选图表区域，按 Esc 取消。');
  }
  annotationCommands.append(command('框选区域写批注', () => setCropMode(cropMode === 'review' ? '' : 'review')));
  window.__agcfPdfCrop = () => setCropMode(cropMode === 'ai' ? '' : 'ai');
  document.addEventListener(
    "click",
    async (event) => {
      if (!locating) return;
      const page = event.target.closest(".page");
      if (!page) return;
      locating = false;
      locate.setAttribute("aria-pressed", "false");
      event.preventDefault();
      try {
        const number = Number(page.dataset.pageNumber),
          view = app.pdfViewer.getPageView(number - 1),
          box = page.getBoundingClientRect();
        const point = view.viewport.convertToPdfPoint(
            event.clientX - box.left,
            event.clientY - box.top,
          ),
          bounds = view.pdfPage.view;
        const out = await request("/api/synctex/inverse", {
          page: number,
          x: point[0] - bounds[0],
          y: bounds[3] - point[1],
        });
        if (!out.ok) throw Error(out.reason);
        await clean();
        parent.postMessage(
          { type: "agcf-source-location", path: out.texFile, line: out.line },
          location.origin,
        );
        if (parent.__agcfOpenResearchFile)
          await parent.__agcfOpenResearchFile(out.texFile, out.line);
        else if (parent.__agcfWorkbench) {
          const url = new URL("/workbench", parent.location.href);
          url.search = parent.location.search;
          url.searchParams.set("source", out.texFile);
          url.searchParams.set("line", out.line);
          parent.location.href = url.href;
        }
        say(out.texFile + " · 第 " + out.line + " 行");
      } catch (error) {
        say(error.message);
      }
    },
    true,
  );
  container.addEventListener('pointerdown', (event) => {
    if (!cropMode || event.button !== 0) return;
    const page = event.target.closest('.page');
    const canvas = page?.querySelector('canvas');
    if (!canvas) return;
    event.preventDefault();
    event.stopPropagation();
    const box = canvas.getBoundingClientRect();
    const point = (pointer) => [
      Math.max(0, Math.min(box.width, pointer.clientX - box.left)),
      Math.max(0, Math.min(box.height, pointer.clientY - box.top)),
    ];
    const start = point(event);
    let end = start;
    const mode = cropMode;
    const overlay = document.createElement('div');
    overlay.className = 'agcf-crop';
    page.append(overlay);
    const controller = new AbortController();
    stopDrag = () => {
      controller.abort();
      overlay.remove();
      stopDrag = undefined;
    };
    function move(pointer) {
      end = point(pointer);
      Object.assign(overlay.style, {
        left: Math.min(start[0], end[0]) + 'px', top: Math.min(start[1], end[1]) + 'px',
        width: Math.abs(end[0] - start[0]) + 'px', height: Math.abs(end[1] - start[1]) + 'px',
      });
    }
    function finish(pointer) {
      move(pointer);
      setCropMode('');
      const width = Math.abs(end[0] - start[0]);
      const height = Math.abs(end[1] - start[1]);
      if (width < 3 || height < 3) return;
      try {
        const number = Number(page.dataset.pageNumber);
        const view = app.pdfViewer.getPageView(number - 1);
        const scale = Math.min(canvas.width / box.width, 1600 / Math.max(width, height));
        const output = document.createElement('canvas');
        output.width = Math.max(1, Math.round(width * scale));
        output.height = Math.max(1, Math.round(height * scale));
        output.getContext('2d').drawImage(canvas,
          Math.min(start[0], end[0]) * canvas.width / box.width, Math.min(start[1], end[1]) * canvas.height / box.height,
          width * canvas.width / box.width, height * canvas.height / box.height,
          0, 0, output.width, output.height);
        const image = output.toDataURL('image/png');
        if (mode === 'ai') {
          void window.pdfAiChat.attachFromSelection({ kind: 'image', page: number, imageB64: image, note: 'PDF 图表区域' })
            .catch(error => say(error.message));
        } else {
          const a = view.viewport.convertToPdfPoint(...start);
          const b = view.viewport.convertToPdfPoint(...end);
          const preview = document.createElement('img');
          preview.src = image;
          openDraft({ type: 'area', page: number, rect: normalizedRect(view, a, b) }, { image: preview });
        }
      } catch (error) {
        say(error.message);
      }
    }
    const options = { capture: true, signal: controller.signal };
    document.addEventListener('pointermove', move, options);
    document.addEventListener('pointerup', finish, options);
    document.addEventListener('pointercancel', () => setCropMode(''), options);
  }, true);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (more.open) { more.open = false; summary.focus(); }
      else if (cropMode) setCropMode('');
      else if (locating) { locating = false; locate.setAttribute('aria-pressed', 'false'); }
      else if (activePanel) {
        const opener = activePanel === 'ai' ? aiButton : activePanel === 'translation' ? translate : reviewButton;
        showPanel('');
        (opener.hidden || !opener.getClientRects().length ? summary : opener).focus({ preventScroll: true });
      }
      else return;
      event.preventDefault();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l' && currentSelection()) {
      event.preventDefault();
      addToAgent.click();
    }
  });

  if (sessionStorage.getItem(resumeKey)) {
    sessionStorage.removeItem(resumeKey);
    reviewButton.click();
  }
})();
