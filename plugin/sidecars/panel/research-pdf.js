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
  const filename = viewer.path.split(/[\\/]/).at(-1);
  const file = document.createElement('button');
  file.type = 'button';
  file.id = 'agcf-pdf-sibling-files';
  file.textContent = filename;
  file.title = filename + ' · 打开同目录文件';
  file.setAttribute('aria-label','同目录文件 · '+filename);
  const openFolder=parent.__agcfOpenFolderNavigator||parent.__agcfTogglePdfFolder;
  if (typeof openFolder === 'function') {
    file.onclick = () => openFolder(viewId);
    document.getElementById('agcf-reader-sidebar').prepend(file);
  }

  function bookmarkDestination(link) {
    const raw=link.getAttribute('href');
    if(!raw)return {};
    try{
      const url=new URL(raw,location.href);
      if(url.origin!==location.origin||url.pathname!==location.pathname||!url.hash)return {};
      const dest=unescape(url.hash.slice(1));
      let ref=dest;
      if(dest.startsWith('[')){
        try{ref=JSON.parse(dest);}catch{}
      }
      const fragment=typeof ref==='string'?'#nameddest='+encodeURIComponent(ref):url.hash;
      return {ref,fragment};
    }catch{return {};}
  }
  async function bookmarkPage(ref) {
    if(!ref)return undefined;
    const explicit=typeof ref==='string'?await app.pdfDocument.getDestination(ref):ref;
    const pageRef=explicit?.[0];
    if(Number.isInteger(pageRef))return pageRef+1;
    if(pageRef)return (await app.pdfDocument.getPageIndex(pageRef))+1;
  }
  const outlines=document.getElementById('outlinesView');
  function bindOutlineLinks(){
    for(const link of outlines.querySelectorAll('.treeItem > a:not([data-agcf-reference])')){
      const {ref,fragment}=bookmarkDestination(link);
      const reference={path:viewer.path,label:link.textContent.trim(),fragment};
      link.dataset.agcfReference='';
      void bookmarkPage(ref).then(page=>{reference.page=page;}).catch(()=>{});
      window.__agcfBindNavigationDrag?.(link,reference);
    }
  }
  const thumbnails=document.getElementById('thumbnailsView');
  function bindThumbnail(element){
    if(!element.matches?.('.thumbnail[page-number]')||element.querySelector('.agcf-nav-reference'))return;
    const page=Number(element.getAttribute('page-number'));
    const item=element.querySelector('.thumbnailImageContainer');
    if(item&&page)window.__agcfBindNavigationReference?.(element,item,{path:viewer.path,page,label:'第 '+page+' 页'});
  }
  app.eventBus.on('outlineloaded',bindOutlineLinks);
  bindOutlineLinks();
  for(const element of thumbnails.children)bindThumbnail(element);
  const thumbnailObserver=new MutationObserver(records=>{
    for(const record of records)for(const element of record.addedNodes)bindThumbnail(element);
  });
  thumbnailObserver.observe(thumbnails,{childList:true});
  window.addEventListener('pagehide',()=>thumbnailObserver.disconnect(),{once:true});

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

  const utilities = document.getElementById('agcf-reader-utilities');
  const assist = document.getElementById('agcf-reader-assist');
  toolbar.addEventListener('pointerdown', (event) => {
    if (event.target.closest('#agcf-reader-actions button')) event.preventDefault();
  });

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
  const find = document.createElement('aside');
  find.id = 'agcf-pdf-find-pane';
  find.hidden = true;
  find.setAttribute('aria-label', '文件内查找');
  const findHeader = document.createElement('header');
  findHeader.className = 'agcf-panel-header';
  const findTitle = document.createElement('strong');
  findTitle.textContent = '查找';
  const findToggle = document.getElementById('agcf-pdf-find');
  findToggle.setAttribute('aria-controls',find.id);
  findToggle.setAttribute('aria-expanded','false');
  const findClose = button('关闭查找', () => {
    app.findBar.close();
    findToggle.focus({ preventScroll: true });
  }, 'M5 5l10 10m0-10L5 15');
  findHeader.append(findTitle, findClose);
  find.append(findHeader, app.findBar.bar);
  document.body.append(find);
  function showFind() {
    showPanel('find');
    app.findBar.open();
  }
  findToggle.onclick = () => app.findBar.opened ? findClose.click() : showFind();
  const findState = new MutationObserver(() => {
    if (app.findBar.opened && activePanel !== 'find') {
      showPanel('find');
      app.findBar.findField.focus();
    }
  });
  findState.observe(app.findBar.toggleButton,{ attributes:true,attributeFilter:['aria-expanded'] });
  app.eventBus.on('findbarclose', () => { if(activePanel === 'find') showPanel(''); });
  window.addEventListener('pagehide',()=>findState.disconnect(),{once:true});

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
    find.hidden = panel !== 'find';
    findToggle.setAttribute('aria-expanded',String(panel === 'find'));
    if (panel !== 'find' && app.findBar.opened) app.findBar.close();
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
  assist.append(aiButton);
  const saveButton = document.getElementById('agcf-pdf-save');
  saveButton.setAttribute('aria-label','保存标注');
  saveButton.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 3h12l2 2v12H3zM6 3v5h8V3M6 17v-5h8v5"/></svg>';
  actions.append(saveButton);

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
    utilities.append(item);
  }
  const modeControls = ['退出标注模式','添加文字','手绘'];
  for (const [index, mode] of [0, 3, 15].entries()) {
    const control = actions.querySelector('[data-agcf-pdf-mode="' + mode + '"]');
    control.setAttribute('aria-label',modeControls[index]);
    control.lastChild.remove();
  }
  for (const [label, type, icon] of [
    ['下划线', 'underline', 'M6 3v6a4 4 0 0 0 8 0V3M4 17h12'],
    ['删除线', 'strikethrough', 'M14 6c-1-4-9-4-8 0 .3 1 1 2 2 2m4 4c1 0 2 1 2 2 0 3-8 4-9 0M3 10h14'],
  ]) {
    actions.append(button(label, async () => {
      const annotation = annotationForSelection(type);
      await savePendingMarks();
      await request('/api/comments/add', { annotation });
      reloadAnnotations();
    }, icon));
  }
  const refreshPdf = button('刷新 PDF 预览', () => {
    if (viewer.isDirty()) throw Error('请先保存 PDF 标注，再刷新。');
    reloadAnnotations();
  }, 'M16 6V2l-3 3a7 7 0 1 0 3 6M16 2v4h-4');
  utilities.append(refreshPdf, button('用系统默认应用打开', () => request('/api/wf/open-default', { path: viewer.path }),
    'M10 3h7v7m0-7-8 8m-2-7H3v13h13v-4'));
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
  let jumpingToSource = false;
  let cropMode = '';
  let stopDrag;
  const locate = button('定位源码', async () => {
    if (locating) {
      setLocating(false);
      say('已取消定位。');
      return;
    }
    if(app.pdfViewer.annotationEditorMode>0){
      app.eventBus.dispatch('switchannotationeditormode',{source:locate,mode:0});
    }
    const selected = currentSelection();
    const rect = selected && [...selected.range.getClientRects()].find(box => box.width && box.height);
    if (rect) {
      await jumpToSource(selected.page, rect.left + rect.width / 2, rect.top + rect.height / 2);
    } else {
      setCropMode('');
      setLocating(true);
      say('请在 PDF 正文中点一下要定位的位置。');
    }
  });
  locate.id = 'agcf-pdf-tex-locate';
  locate.title = '从所选文字或点击位置跳到 LaTeX 源码';
  locate.setAttribute('aria-label', '定位 LaTeX 源码');
  locate.setAttribute('aria-pressed', 'false');
  locate.disabled = true;
  locate.addEventListener('pointerdown', event => event.preventDefault());
  assist.insertBefore(locate,assist.firstChild);
  async function syncQuery(route,data={}){
    let roots=parent.__agcfWorkspaceRoots?.();
    if(!roots)try{ roots=await Promise.race([
      parent.sidecar?.getWorkspaceUris?.(),new Promise(resolve=>setTimeout(()=>resolve([]),1500)),
    ]); }catch{}
    return window.__agcfSyncRequest(route,{...data,workspaceUris:roots||[],id:viewer.session,pdfPath:viewer.path});
  }
  async function checkSync(){
    try{
      const info=await syncQuery('/api/synctex/info');
      locate.disabled=!(info.available && info.hasCli);
      locate.title=locate.disabled ? info.reason : '从所选文字或点击位置跳到 LaTeX 源码';
    }catch(error){locate.disabled=true;locate.title=error.message;}
    locate.dataset.available=String(!locate.disabled);
  }
  void checkSync();
  locate.addEventListener('pointerenter',()=>{if(locate.disabled&&!jumpingToSource)void checkSync();});

  function setLocating(value) {
    locating = value;
    locate.textContent = value ? '点击正文' : '定位源码';
    locate.setAttribute('aria-pressed', String(value));
    document.body.classList.toggle('agcf-source-locating', value);
  }

  async function jumpToSource(pageNumber, clientX, clientY) {
    if (jumpingToSource) return;
    jumpingToSource = true;
    locate.disabled = true;
    setLocating(false);
    say('正在查找对应的 LaTeX 源码…');
    try {
      const view = app.pdfViewer.getPageView(pageNumber - 1);
      const box = view.div.getBoundingClientRect();
      const [x, y] = view.viewport.convertToPdfPoint(
        clientX - box.left - view.div.clientLeft,
        clientY - box.top - view.div.clientTop,
      );
      const [left, , , top] = view.pdfPage.view;
      const source = await syncQuery('/api/synctex/inverse', { page: pageNumber, x: x - left, y: top - y });
      if (!source.ok) throw Error(source.reason);
      if (parent.__agcfOpenSyncTarget) {
        const pane=window.frameElement?.closest('.wf-pane')?.dataset.pane;
        await parent.__agcfOpenSyncTarget(source.texFile,source.line,pane);
      } else {
        if (viewer.isDirty() || window.__agcfPdfHasCommentDraft?.()) {
          throw Error('请先保存 PDF 批注，再从独立阅读器打开源码。');
        }
        window.flushReadingStateNow?.();
        const workbench = new URL('/workbench', parent.location.href);
        workbench.search = parent.location.search;
        workbench.searchParams.set('syncPdf',viewer.path);
        if(parent.__agcfReaderRequest)workbench.searchParams.set('handled',parent.__agcfReaderRequest);
        workbench.searchParams.set('source', source.texFile);
        workbench.searchParams.set('line', source.line);
        parent.location.href = workbench.href;
        return;
      }
      say('已定位到 '+source.relFile+' · 第 '+source.line+' 行');
    } finally {
      locate.disabled = false;
      jumpingToSource = false;
    }
  }

  function setCropMode(mode) {
    stopDrag?.();
    cropMode = mode;
    document.body.classList.toggle('agcf-area-select', !!mode);
    aiPane.querySelector('[data-ai-act="crop-page"]')?.setAttribute('aria-pressed', String(mode === 'ai'));
    cropReview.setAttribute('aria-pressed',String(mode === 'review'));
    if (mode) {
      setLocating(false);
      say('拖动框选图表区域，按 Esc 取消。');
    }
  }
  const cropReview=button('框选区域写批注', () => setCropMode(cropMode === 'review' ? '' : 'review'),
    'M7 3H3v4m10-4h4v4m0 6v4h-4m-6 0H3v-4M7 10h6m-3-3v6');
  cropReview.setAttribute('aria-pressed','false');
  actions.append(cropReview);
  window.__agcfPdfCrop = () => setCropMode(cropMode === 'ai' ? '' : 'ai');
  container.addEventListener('click', event => {
    if (!locating) return;
    const page = event.target.closest('.page');
    if (!page) return;
    event.preventDefault();
    event.stopPropagation();
    void jumpToSource(Number(page.dataset.pageNumber), event.clientX, event.clientY).catch(error => say(error.message));
  }, true);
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
      if (activePanel === 'find') findClose.click();
      else if (cropMode) setCropMode('');
      else if (locating) { setLocating(false); say('已取消定位。'); }
      else if (activePanel) {
        const opener = activePanel === 'ai' ? aiButton : activePanel === 'translation' ? translate : reviewButton;
        showPanel('');
        (opener.hidden || !opener.getClientRects().length ? findToggle : opener).focus({ preventScroll: true });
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
