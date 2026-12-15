(function () {
  'use strict';

  const toggleBtn = document.getElementById('ai-toggle-btn');
  const msgCountEl = document.getElementById('ai-msg-count');
  const splitterEl = document.getElementById('ai-chat-splitter');
  const paneEl = document.getElementById('ai-chat-pane');
  if (!paneEl || !toggleBtn) return;
  const inPdfReader = typeof window.__agcfPdfPaneChanged === 'function';
  const inDocumentReader = Boolean(window.appState?.isGeneric);
  const inReaderPanel = inPdfReader || inDocumentReader;
  const documentDrafts = new Map();
  let documentDraftText = '';

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const ICON_PLUS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
  const ICON_DOWNLOAD = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>';
  const ICON_GEAR = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const ICON_TRASH = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
  const ICON_CLOSE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const ICON_BACK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>';
  const ICON_EDIT = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const ICON_CLEAR = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z"/><line x1="18" x2="12" y1="9" y2="15"/><line x1="12" x2="18" y1="9" y2="15"/></svg>';
  const ICON_QUOTE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>';
  const ICON_REFRESH = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>';
  const ICON_COPY = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';

  const TOOL_LABELS = {
    read_pdf_pages: '按页读取原文',
    search_pdf_text: '全文检索原文',
    search_literature: '学术文献检索',
    render_pdf_page: '高清渲染 PDF 页',
    run_python_analysis: 'Python 定量分析',
  };

  function isHostedByWorkbench() {
    try {
      return window.parent && window.parent !== window && window.parent.location?.origin === window.location.origin;
    } catch {
      return false;
    }
  }

  const imageUrls=new Map();
  function appendUrlToken(url){
   if(!url||!url.startsWith('/api/ai/asset'))return url;
   if(imageUrls.has(url))return imageUrls.get(url);
   imageUrls.set(url,'');
   window.__agcfResearchFetch(url).then(response=>response.blob()).then(blob=>{
    const value=URL.createObjectURL(blob);imageUrls.set(url,value);
    for(const image of paneEl.querySelectorAll('img[data-asset]'))if(image.dataset.asset===url)image.src=value;
   }).catch(()=>imageUrls.delete(url));
   return '';
  }
  window.addEventListener('pagehide',()=>{for(const value of imageUrls.values())if(value)URL.revokeObjectURL(value);},{once:true});

  async function aiRequest(endpoint, method = 'GET', body = null) {
    try {
      const params = new URLSearchParams();
      const pageToken = new URLSearchParams(window.location.search).get('token');
      if (pageToken) params.set('token', pageToken);
      const delim = endpoint.includes('?') ? '&' : '?';
      const url = params.toString() ? `${endpoint}${delim}${params.toString()}` : endpoint;
      const opts = { method, headers: {} };
      if (body && method !== 'GET') {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      const fetchFn=window.__agcfResearchFetch||window.fetch;
      const res = await fetchFn(url, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, status: res.status, error: data?.error || `HTTP ${res.status}`, ...data };
      }
      return data;
    } catch (err) {
      return { ok: false, error: err?.message || '网络请求失败' };
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    if (!msg) return;
    let el = paneEl.querySelector('[data-ai-el="toast"]');
    if (!el) {
      el = document.createElement('div');
      el.className = 'ai-toast';
      el.setAttribute('data-ai-el', 'toast');
      el.setAttribute('role', 'status');
      paneEl.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('is-visible');
    }, 2400);
  }

  let katexPromise = null;
  function ensureKatex() {
    if (window.katex?.renderToString) return Promise.resolve(true);
    if (katexPromise) return katexPromise;
    katexPromise = new Promise((resolve) => {
      if (!document.querySelector('link[href*="/lib/katex/katex.min.css"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = appendUrlToken('/lib/katex/katex.min.css');
        document.head.appendChild(link);
      }
      const script = document.createElement('script');
      script.src = appendUrlToken('/lib/katex/katex.min.js');
      script.onload = () => resolve(Boolean(window.katex?.renderToString));
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    return katexPromise;
  }

  function renderMathExpr(expr, displayMode) {
    if (window.katex?.renderToString) {
      try {
        return window.katex.renderToString(expr.trim(), { displayMode, throwOnError: false, strict: false });
      } catch {}
    }
    return `<code>${esc(expr.trim())}</code>`;
  }

  function formatInlineMd(raw) {
    const mathPlaceholders = [];
    let s = String(raw || '').replace(/\\\((.+?)\\\)|\$\$([^$\n]+?)\$\$|\$([^$\n]+?)\$/g, (_m, a, b, c) => {
      const expr = a !== undefined ? a : (b !== undefined ? b : c);
      const isDisplay = b !== undefined;
      const idx = mathPlaceholders.length;
      mathPlaceholders.push(renderMathExpr(expr, isDisplay));
      return `\u0000M${idx}\u0000`;
    });

    const codePlaceholders = [];
    s = s.replace(/`([^`\n]+)`/g, (_m, code) => {
      const idx = codePlaceholders.length;
      codePlaceholders.push(`<code>${esc(code)}</code>`);
      return `\u0000C${idx}\u0000`;
    });

    s = esc(s);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[\s(>（【])\*([^*\n]+?)\*(?=$|[\s.,;:!?。，；：！？)）】])/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/(?:\b[Pp]\.?\s*(\d{1,4})\b|第\s*(\d{1,4})\s*页)/g, (full, p1, p2) => {
      const num = p1 || p2;
      return `<button type="button" class="ai-page-jump" data-ai-page="${num}" title="跳转到第 ${num} 页">${esc(full)}</button>`;
    });

    s = s.replace(/\u0000C(\d+)\u0000/g, (_m, i) => codePlaceholders[Number(i)] || '');
    s = s.replace(/\u0000M(\d+)\u0000/g, (_m, i) => mathPlaceholders[Number(i)] || '');
    return s;
  }

  function renderMarkdownSafe(md) {
    try {
      const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
      const out = [];
      let i = 0;

      while (i < lines.length) {
        const prevI = i;
        const line = lines[i];

        // Fenced code blocks
        const fence = line.match(/^```([^\s`]*)/);
        if (fence) {
          const buf = [];
          i += 1;
          while (i < lines.length && !/^```\s*$/.test(lines[i])) {
            buf.push(lines[i]);
            i += 1;
          }
          i += 1;
          out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`);
          continue;
        }

        // Block math $$...$$ or \[...\] (single-line, multi-line, with content on delimiter lines or trailing text)
        const openMath = line.match(/^\s*(\$\$|\\\[)(.*)$/);
        if (openMath) {
          const delim = openMath[1];
          const closeRe = delim === '$$' ? /^(.*?)\$\$(.*)$/ : /^(.*?)\\\](.*)$/;
          const restFirst = openMath[2];
          const firstClose = restFirst.match(closeRe);
          if (firstClose) {
            out.push(`<div class="ai-math-block">${renderMathExpr(firstClose[1], true)}</div>`);
            if (firstClose[2].trim()) out.push(`<p>${formatInlineMd(firstClose[2].trim())}</p>`);
            i += 1;
            continue;
          }
          const buf = [];
          if (restFirst.trim()) buf.push(restFirst);
          i += 1;
          let trailingAfterMath = '';
          while (i < lines.length) {
            const cur = lines[i];
            const cm = cur.match(closeRe);
            if (cm) {
              if (cm[1].trim()) buf.push(cm[1]);
              trailingAfterMath = cm[2].trim();
              i += 1;
              break;
            }
            buf.push(cur);
            i += 1;
          }
          out.push(`<div class="ai-math-block">${renderMathExpr(buf.join('\n'), true)}</div>`);
          if (trailingAfterMath) out.push(`<p>${formatInlineMd(trailingAfterMath)}</p>`);
          continue;
        }

        // Headings (also gracefully advance on bare mid-stream prefixes like "### ")
        const hm = line.match(/^(#{1,6})\s+(.*)$/);
        if (hm) {
          const headingText = hm[2].trim();
          if (headingText) {
            const lvl = Math.min(4, hm[1].length);
            out.push(`<h${lvl}>${formatInlineMd(headingText)}</h${lvl}>`);
          }
          i += 1;
          continue;
        }

        // Table
        if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*[:\-| ]+\s*$/.test(lines[i + 1])) {
          const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
          const headers = splitRow(line);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
            rows.push(splitRow(lines[i]));
            i += 1;
          }
          const thHtml = headers.map((h) => `<th>${formatInlineMd(h)}</th>`).join('');
          const bodyHtml = rows
            .map((r) => `<tr>${headers.map((_h, ci) => `<td>${formatInlineMd(r[ci] || '')}</td>`).join('')}</tr>`)
            .join('');
          out.push(`<table><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`);
          continue;
        }

        // Blockquote
        if (/^\s*>\s?/.test(line)) {
          const buf = [];
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            buf.push(lines[i].replace(/^\s*>\s?/, ''));
            i += 1;
          }
          out.push(`<blockquote>${buf.map(formatInlineMd).join('<br>')}</blockquote>`);
          continue;
        }

        // Lists
        if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
          const ordered = /^\s*\d+\.\s+/.test(line);
          const tag = ordered ? 'ol' : 'ul';
          const items = [];
          while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
            items.push(`<li>${formatInlineMd(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''))}</li>`);
            i += 1;
          }
          out.push(`<${tag}>${items.join('')}</${tag}>`);
          continue;
        }

        if (!line.trim()) {
          i += 1;
          continue;
        }

        // Horizontal rule
        if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
          out.push('<hr />');
          i += 1;
          continue;
        }

        const para = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(lines[i]) &&
          !/^(#{1,6}\s|```|\s*\$\$|\s*\\\[|\s*>\s?|\s*([-*+]|\d+\.)\s)/.test(lines[i])
        ) {
          para.push(lines[i]);
          i += 1;
        }
        if (para.length === 0) {
          para.push(lines[i]);
          i += 1;
        }
        out.push(`<p>${para.map(formatInlineMd).join('<br>')}</p>`);
        if (i <= prevI) i = prevI + 1;
      }

      return out.join('');
    } catch {
      return `<p>${esc(md).replace(/\n/g, '<br>')}</p>`;
    }
  }

  const modelCatalogs=new Map(),modelCatalogSignatures=new Map();
  const modelServiceSignature=profile=>JSON.stringify([profile.protocol,profile.apiBase,profile.apiKey]);
  let modelCatalogLoading='',modelCatalogError='';
  const aiState = {
    open: false,
    view: 'chat', // 'chat' | 'settings'
    pdfPath: '',
    totalPages: 0,
    fileSize: 0,
    oversizedDefault: false,
    pdfChanged: false,
    pdfChangedDismissed: false,
    store: null,
    config: null,
    draftAttachments: [],
    activeJob: null,
    pollTimer: null,
    pollFailCount: 0,
    thinkingOpenMap: new Map(),
    thinkingUserToggled: new Set(),
    lastLiveRenderKey: '',
    inlineAction: null,
    editingProfileId: '',
    testResult: null,
    mineruTestResult: null,
    parseStatus: null,
    mineruPollTimer: null,
    editingAdvanced: false,
    turnRailRaf: 0,
    turnRailActiveRaf: 0,
    turnRailRO: null,
    lastTurnRailSig: '',
    pendingChatQuote: null,
    editingMsgId: '',
    historyReqSeq: 0,
  };

  function getActivePdfPath() {
    return window.appState?.sourcePdf || window.appState?.currentTarget || '';
  }

  function getCurrentPageNum() {
    const input = document.getElementById('page-num-input');
    return Math.max(1, Math.round(Number(input?.value || 1) || 1));
  }

  function getActiveSession() {
    const s = aiState.store?.sessions || [];
    return s.find((x) => x.id === aiState.store?.activeSessionId) || s[0] || null;
  }

  function updateToggleCount() {
    const sess = getActiveSession();
    const count = Array.isArray(sess?.messages) ? sess.messages.length : 0;
    if (msgCountEl) {
      msgCountEl.textContent = String(count);
      msgCountEl.style.display = count > 0 ? 'inline-flex' : 'none';
    }
    toggleBtn.classList.toggle('active', aiState.open);
    toggleBtn.setAttribute(inPdfReader ? 'aria-expanded' : 'aria-pressed', String(aiState.open));
  }

  function applyPaneWidth(w) {
    const clamped = Math.min(640, Math.max(260, Math.round(Number(w) || 380)));
    document.documentElement.style.setProperty('--ai-pane-w', `${clamped}px`);
  }

  async function ensureConfigLoaded() {
    if (aiState.config) return aiState.config;
    const res = await aiRequest('/api/ai/config', 'GET');
    if (res?.ok && res.config) {
      aiState.config = res.config;
      applyPaneWidth(res.config.ui?.paneWidth || 380);
    }
    return aiState.config;
  }

  function stopMineruStatusPolling() {
    clearTimeout(aiState.mineruPollTimer);
    aiState.mineruPollTimer = null;
  }

  function startMineruStatusPolling(pdfPath) {
    stopMineruStatusPolling();
    if (!pdfPath) return;
    const tick = async () => {
      if (aiState.pdfPath !== pdfPath) return;
      const res = await aiRequest(`/api/ai/mineru/status?pdfPath=${encodeURIComponent(pdfPath)}`, 'GET');
      if (!res?.ok) return;
      aiState.parseStatus = res;
      if (aiState.open && aiState.view === 'chat') {
        const btn = paneEl.querySelector('[data-ai-act="mineru-parse"]');
        if (btn) {
          const isBusyM = res.status === 'uploading' || res.status === 'parsing' || res.status === 'downloading';
          const isReadyM = res.status === 'cached' || res.status === 'done';
          btn.disabled = isBusyM;
          btn.classList.toggle('is-busy', isBusyM);
          btn.classList.toggle('is-ready', isReadyM);
          btn.textContent = isBusyM ? 'MinerU 解析中…' : (isReadyM ? 'MinerU ✓' : 'MinerU 解析');
          btn.title = res.progressText || (isReadyM ? `${res.sourceLabel || 'MinerU'} 已缓存（${res.pageCount || res.totalPages || '?'} 页），点击重新解析` : '调用 MinerU v4 VLM 高精度解析公式与表格');
        }
      }
      if (res.status === 'uploading' || res.status === 'parsing' || res.status === 'downloading') {
        aiState.mineruPollTimer = setTimeout(tick, 1500);
      } else {
        stopMineruStatusPolling();
        if (res.status === 'error' && res.error) {
          showToast(`MinerU 解析失败：${res.error}`);
        } else if (res.status === 'cached' || res.status === 'done') {
          showToast('MinerU 解析已完成并缓存');
        }
      }
    };
    aiState.mineruPollTimer = setTimeout(tick, 1200);
  }

  async function loadHistoryForPdf(pdfPath) {
    const clean = String(pdfPath || '').trim();
    const prevPdf = aiState.pdfPath;
    const switchedPdf = clean !== prevPdf;
    const reqSeq = ++aiState.historyReqSeq;
    if (inDocumentReader && switchedPdf) {
      const input = paneEl.querySelector('[data-ai-el="input"]');
      if (prevPdf) {
        const text = input?.value ?? documentDraftText;
        const attachments = aiState.draftAttachments;
        if (text || attachments.length) documentDrafts.set(prevPdf, { text, attachments });
        else documentDrafts.delete(prevPdf);
      }
      const draft = documentDrafts.get(clean);
      documentDraftText = draft?.text || '';
      if (input) input.value = documentDraftText;
      aiState.draftAttachments = draft?.attachments || [];
      aiState.store = null;
      aiState.totalPages = 0;
      aiState.parseStatus = null;
      aiState.pdfChanged = false;
      aiState.pendingChatQuote = null;
    }
    aiState.pdfPath = clean;
    aiState.pdfChangedDismissed = false;
    stopMineruStatusPolling();
    if (switchedPdf || !clean) {
      stopJobPolling();
      aiState.activeJob = null;
      aiState.editingMsgId = '';
      if (inDocumentReader && aiState.open && clean) renderPane();
    }
    if (!clean) {
      aiState.store = null;
      aiState.parseStatus = null;
      updateToggleCount();
      if (aiState.open) renderPane();
      return;
    }
    const res = await aiRequest(`/api/ai/history?pdfPath=${encodeURIComponent(clean)}`, 'GET');
    if (reqSeq !== aiState.historyReqSeq || aiState.pdfPath !== clean) return;
    if (res?.ok && res.store) {
      aiState.store = res.store;
      aiState.totalPages = Number(res.totalPages || 0);
      aiState.fileSize = Number(res.fileSize || 0);
      aiState.oversizedDefault = Boolean(res.oversizedDefault);
      aiState.pdfChanged = Boolean(res.pdfChanged);
      aiState.parseStatus = res.parseStatus || null;
      if (
        res.parseStatus?.status === 'uploading' ||
        res.parseStatus?.status === 'parsing' ||
        res.parseStatus?.status === 'downloading'
      ) {
        startMineruStatusPolling(clean);
      }
      if (res.activeJob && (res.activeJob.status === 'running' || res.activeJob.status === 'awaiting_approval')) {
        aiState.activeJob = {
          ...res.activeJob,
          id: res.activeJob.jobId || res.activeJob.id,
          pdfPath: clean,
          generatedImages: Array.isArray(res.activeJob.generatedImages) && res.activeJob.generatedImages.length
            ? res.activeJob.generatedImages
            : collectImagesFromTools(res.activeJob.toolEvents),
        };
        aiState.lastLiveRenderKey = '';
        startJobPolling(aiState.activeJob.id, clean);
      } else if (
        aiState.activeJob &&
        (aiState.activeJob.pdfPath !== clean || aiState.activeJob.sessionId !== res.store?.activeSessionId)
      ) {
        stopJobPolling();
        aiState.activeJob = null;
      } else if (aiState.activeJob && !aiState.activeJob.finalMessage) {
        // Keep finished error/cancelled job visible if it wasn't persisted separately
      }
    }
    updateToggleCount();
    if (aiState.open) renderPane();
  }

  async function setPaneOpen(open) {
    aiState.open = Boolean(open);
    updateToggleCount();
    if (splitterEl) splitterEl.style.display = aiState.open ? 'block' : 'none';
    paneEl.style.display = aiState.open ? 'flex' : 'none';
    window.__agcfPdfPaneChanged?.(aiState.open);
    window.__agcfDocumentPaneChanged?.(aiState.open);
    if (aiState.open) {
      if (window.innerWidth < 760) {
        const sb = document.getElementById('pdf-sidebar');
        if (sb && sb.style.display !== 'none') {
          document.getElementById('sidebar-toggle-btn')?.click();
        }
      }
      await ensureConfigLoaded();
      if (!aiState.open) return;
      const cur = getActivePdfPath();
      if (cur && cur !== aiState.pdfPath) {
        await loadHistoryForPdf(cur);
      } else if (!aiState.store && cur) {
        await loadHistoryForPdf(cur);
      }
      void ensureKatex().then((loaded) => {
        if (loaded && aiState.open && aiState.view === 'chat') renderMessagesArea();
      });
      renderPane();
    } else {
      updateToggleCount();
    }
    updateToggleCount();
  }

  function renderToolCardHtml(te) {
    const label = TOOL_LABELS[te.name] || te.name;
    const statusLabel = te.status === 'running'
      ? '执行中…'
      : (te.status === 'error' ? '失败' : `完成${te.durationMs ? ` · ${(te.durationMs / 1000).toFixed(1)}s` : ''}`);
    let detailHtml = '';
    if (te.name === 'read_pdf_pages' && te.args?.startPage !== undefined) {
      const sp = te.args.startPage;
      const ep = te.args.endPage && te.args.endPage !== sp ? `–P.${esc(te.args.endPage)}` : '';
      const src = te.details?.sourceLabel ? ` · ${esc(te.details.sourceLabel)}` : '';
      detailHtml = `<div class="ai-muted">读取 P.${esc(sp)}${ep}${src}</div>`;
    } else if (te.name === 'search_pdf_text' && te.args?.query) {
      detailHtml = `<div class="ai-muted">检索词：<code>${esc(te.args.query)}</code>${te.details?.totalHits !== undefined ? ` · 命中 ${te.details.totalHits} 处` : ''}</div>`;
    } else if (te.name === 'run_python_analysis' && te.args?.code) {
      detailHtml = `<details><summary class="ai-tool-code-toggle">查看脚本${te.args.description ? `：${esc(te.args.description)}` : ''}</summary><pre class="ai-tool-code">${esc(te.args.code)}</pre></details>`;
    } else if (te.name === 'search_literature' && te.args?.query) {
      detailHtml = `<div class="ai-muted">检索词：<code>${esc(te.args.query)}</code>${te.details?.academicCount !== undefined ? ` · 命中 ${te.details.academicCount} 篇` : ''}</div>`;
    } else if (te.name === 'render_pdf_page' && te.args?.page) {
      detailHtml = `<div class="ai-muted">渲染第 ${esc(te.args.page)} 页（${esc(te.args.dpi || 180)} DPI）</div>`;
    }
    return `
      <div class="ai-tool-card">
        <div class="ai-tool-hdr">
          <span class="ai-tool-name">${esc(label)}</span>
          <span class="ai-tool-status">${esc(statusLabel)}</span>
        </div>
        ${detailHtml}
      </div>`;
  }

  function renderImagesGalleryHtml(images = []) {
    if (!Array.isArray(images) || images.length === 0) return '';
    return `<div class="ai-plot-gallery">${images
      .map(
        (img) => `
      <div class="ai-plot-card">
        <img data-asset="${esc(img.url)}" src="${esc(appendUrlToken(img.url))}" alt="${esc(img.name || '分析图像')}" data-ai-zoom="1" />
        <div class="ai-plot-cap">${esc(img.name || '输出图像（点击放大）')}</div>
      </div>`
      )
      .join('')}</div>`;
  }

  function formatUsageHtml(u, modelName, msg = null) {
    const parts = [];
    if (modelName) parts.push(modelName);
    if (u && (u.input || u.output)) {
      const cachePct = u.input > 0 && u.cacheRead > 0 ? Math.round((u.cacheRead / u.input) * 100) : 0;
      const cacheTag = cachePct > 0 ? `（缓存 ${cachePct}%）` : '';
      parts.push(`输入 ${u.input}${cacheTag} · 输出 ${u.output}`);
    }
    const msgId = msg?.id || '';
    const hasBusyJob = Boolean(
      aiState.activeJob && (aiState.activeJob.status === 'running' || aiState.activeJob.status === 'awaiting_approval')
    );
    const actionsHtml = msgId
      ? `<span class="ai-msg-actions">
          ${msg?.text ? `<button type="button" class="ai-msg-act-btn" data-ai-copy-msg="${esc(msgId)}" title="复制回答 Markdown">${ICON_COPY}<span>复制</span></button>` : ''}
          <button type="button" class="ai-msg-act-btn" data-ai-regen-msg="${esc(msgId)}" title="重新生成此条回答（将替换此条及之后的对话）"${hasBusyJob ? ' disabled' : ''}>${ICON_REFRESH}<span>重新生成</span></button>
        </span>`
      : '';
    if (!parts.length && !actionsHtml) return '';
    return `<div class="ai-msg-meta"><span>${esc(parts.join(' · '))}</span>${actionsHtml}</div>`;
  }

  function resolveThinkingOpen(thinkKey, msg, isLive) {
    if (thinkKey && aiState.thinkingUserToggled.has(thinkKey)) {
      return Boolean(aiState.thinkingOpenMap.get(thinkKey));
    }
    if (isLive) {
      return !msg.text;
    }
    return false;
  }

  function buildAssistantMsgHtml(msg, isLive = false) {
    const thinkKey = isLive
      ? `live:${msg.jobId || msg.id || 'cur'}`
      : `msg:${msg.id || ''}`;
    const thinkOpen = msg.reasoning ? resolveThinkingOpen(thinkKey, msg, isLive) : false;
    const thinkHtml = msg.reasoning
      ? `
        <div class="ai-thinking-box${thinkOpen ? ' is-open' : ''}" data-think-key="${esc(thinkKey)}">
          <button type="button" class="ai-thinking-toggle" data-ai-toggle-think="${esc(thinkKey)}" aria-expanded="${thinkOpen ? 'true' : 'false'}">
            <span class="ai-thinking-caret" aria-hidden="true">${thinkOpen ? '▾' : '▸'}</span>
            <span class="ai-thinking-title">思考过程${isLive && !msg.text ? '…' : ''}</span>
            <span class="ai-thinking-meta">${msg.reasoning.length} 字 · ${thinkOpen ? '点击收起' : '点击展开'}</span>
          </button>
          <div class="ai-thinking-body"${thinkOpen ? '' : ' hidden'}>${esc(msg.reasoning)}</div>
        </div>`
      : '';
    const toolsHtml = (msg.toolEvents || []).map(renderToolCardHtml).join('');
    let approvalHtml = '';
    if (isLive && msg.pendingApproval) {
      const apr = msg.pendingApproval;
      approvalHtml = `
        <div class="ai-tool-card">
          <div class="ai-tool-hdr">
            <span class="ai-tool-name">等待确认执行 Python 脚本</span>
            <span class="ai-tool-status">需要审批</span>
          </div>
          ${apr.description ? `<div class="ai-muted">${esc(apr.description)}</div>` : ''}
          <pre class="ai-tool-code">${esc(apr.code)}</pre>
          <div class="ai-approval-bar">
            <button type="button" class="ai-btn" data-ai-approve="0" data-apr-id="${esc(apr.id)}">拒绝</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-approve="1" data-apr-id="${esc(apr.id)}">允许运行</button>
          </div>
        </div>`;
    }
    const bodyHtml = msg.text
      ? `<div class="ai-md-content">${renderMarkdownSafe(msg.text)}</div>`
      : (isLive && !msg.pendingApproval ? `<div class="ai-md-content ai-muted">${esc(msg.statusNote || '正在思考并读取 PDF…')}</div>` : '');
    const galleryHtml = renderImagesGalleryHtml(msg.images || []);
    const truncHtml = !isLive && msg.stopReason === 'length' && msg.text
      ? `<div class="ai-trunc-bar"><span>输出达到 Max Tokens 上限被截断</span><button type="button" class="ai-btn" data-ai-continue="1">继续生成</button></div>`
      : '';
    const errHtml = msg.error ? `<div class="ai-test-result">${esc(msg.error)}</div>` : '';
    const metaHtml = !isLive ? formatUsageHtml(msg.usage, msg.model, msg) : '';

    return `<div class="ai-msg ai-msg-assistant">${thinkHtml}${toolsHtml}${approvalHtml}${bodyHtml}${galleryHtml}${truncHtml}${errHtml}${metaHtml}</div>`;
  }

  function selectionLabel(item) {
    if (!inDocumentReader) return '选区 P.' + (item.page || 1);
    if (!item.startLine) return '选区';
    return item.endLine > item.startLine ? '第 ' + item.startLine + '–' + item.endLine + ' 行' : '第 ' + item.startLine + ' 行';
  }

  function buildUserMsgHtml(msg, turnIdx = 0) {
    const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
    const attsHtml = atts.length
      ? `<div class="ai-msg-attachments">${atts
          .map((a) => {
            if (a.kind === 'image' && a.url) {
              return `<img class="ai-att-thumb" src="${esc(appendUrlToken(a.url))}" alt="区域截图 P.${esc(a.page)}" data-ai-zoom="1" />`;
            }
            if (a.kind === 'quote') {
              const snippet = String(a.text || '').replace(/\s+/g, ' ').trim();
              return `<div class="ai-att-quote-card" title="${esc(a.text || '')}">${ICON_QUOTE}<span class="ai-att-quote-text">${esc(snippet)}</span></div>`;
            }
            if (inDocumentReader) {
              return `<div class="ai-att-card"><span class="ai-att-location">${esc(selectionLabel(a))}</span><span class="ai-draft-chip-text">${esc(a.text || '')}</span></div>`;
            }
            return `<div class="ai-att-card"><button type="button" class="ai-page-jump" data-ai-page="${esc(a.page || 1)}">P.${esc(a.page || 1)}</button><span class="ai-draft-chip-text">${esc(a.text || '')}</span></div>`;
          })
          .join('')}</div>`
      : '';
    const textShown = msg.displayText || msg.text || '';
    const quoteFallback = atts.find((a) => a.kind === 'quote')?.text || '';
    const preview = String(
      textShown ||
      (quoteFallback ? `[引用] ${quoteFallback}` : '') ||
      (atts.some((a) => a.kind === 'image') ? '[区域截图提问]' : '提问')
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 70);

    const hasBusyJob = Boolean(
      aiState.activeJob && (aiState.activeJob.status === 'running' || aiState.activeJob.status === 'awaiting_approval')
    );
    if (aiState.editingMsgId && aiState.editingMsgId === msg.id) {
      return `<div class="ai-msg ai-msg-user is-editing" data-ai-turn-idx="${turnIdx}" data-ai-turn-preview="${esc(preview)}">${attsHtml}
        <div class="ai-msg-edit-box">
          <textarea class="ai-msg-edit-input" data-ai-el="edit-msg-input" data-msg-id="${esc(msg.id)}" rows="3">${esc(textShown)}</textarea>
          <div class="ai-msg-edit-bar">
            <button type="button" class="ai-btn" data-ai-edit-cancel="1">取消</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-edit-submit="${esc(msg.id)}">重新发送</button>
          </div>
        </div>
      </div>`;
    }

    const bubbleHtml = textShown ? `<div class="ai-msg-bubble-user">${esc(textShown).replace(/\n/g, '<br>')}</div>` : '';
    const userActionsHtml = msg.id
      ? `<div class="ai-user-actions"><button type="button" class="ai-msg-act-btn" data-ai-edit-msg="${esc(msg.id)}" title="修改此条提问并重新发送"${hasBusyJob ? ' disabled' : ''}>${ICON_EDIT}<span>编辑</span></button></div>`
      : '';
    return `<div class="ai-msg ai-msg-user" data-ai-turn-idx="${turnIdx}" data-ai-turn-preview="${esc(preview)}">${attsHtml}${bubbleHtml}${userActionsHtml}</div>`;
  }

  function hideTurnTooltip() {
    const tt = paneEl.querySelector('[data-ai-el="turn-tooltip"]');
    if (tt) {
      tt.hidden = true;
      tt.innerHTML = '';
    }
  }

  function showTurnTooltip(dotBtn) {
    const shell = paneEl.querySelector('[data-ai-el="messages-shell"]');
    const tt = paneEl.querySelector('[data-ai-el="turn-tooltip"]');
    if (!shell || !tt || !dotBtn) return;
    const idx = Number(dotBtn.dataset.aiJumpTurn || 0);
    const preview = String(dotBtn.dataset.preview || '对话提问').trim();
    tt.innerHTML = `<span class="ai-turn-tt-idx">#${idx + 1}</span><span class="ai-turn-tt-text">${esc(preview)}</span>`;
    tt.hidden = false;
    const shellRect = shell.getBoundingClientRect();
    const dotRect = dotBtn.getBoundingClientRect();
    const centerY = dotRect.top - shellRect.top + dotRect.height / 2;
    const halfH = Math.max(16, (tt.offsetHeight || 28) / 2 + 4);
    const clampedY = Math.max(halfH, Math.min(Math.max(halfH, shellRect.height - halfH), centerY));
    tt.style.top = `${Math.round(clampedY)}px`;
  }

  function updateActiveTurnDot() {
    const listEl = paneEl.querySelector('[data-ai-el="messages"]');
    const railEl = paneEl.querySelector('[data-ai-el="turn-rail"]');
    if (!listEl || !railEl || railEl.hidden) return;
    const turnEls = Array.from(listEl.querySelectorAll('.ai-msg-user[data-ai-turn-idx]'));
    if (turnEls.length < 2) return;
    let activeIdx = 0;
    const nearBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 24;
    if (nearBottom) {
      activeIdx = turnEls.length - 1;
    } else {
      const anchor = listEl.scrollTop + Math.min(84, Math.max(24, listEl.clientHeight * 0.28));
      for (let i = 0; i < turnEls.length; i += 1) {
        if (turnEls[i].offsetTop <= anchor) activeIdx = i;
        else break;
      }
    }
    for (const btn of railEl.querySelectorAll('.ai-turn-dot')) {
      btn.classList.toggle('is-active', Number(btn.dataset.aiJumpTurn) === activeIdx);
    }
  }

  function scheduleTurnRailActiveUpdate() {
    if (aiState.turnRailActiveRaf) return;
    aiState.turnRailActiveRaf = requestAnimationFrame(() => {
      aiState.turnRailActiveRaf = 0;
      updateActiveTurnDot();
    });
  }

  function updateTurnRail() {
    const listEl = paneEl.querySelector('[data-ai-el="messages"]');
    const railEl = paneEl.querySelector('[data-ai-el="turn-rail"]');
    if (!listEl || !railEl) return;
    const turnEls = Array.from(listEl.querySelectorAll('.ai-msg-user[data-ai-turn-idx]'));
    if (turnEls.length < 2) {
      railEl.hidden = true;
      railEl.innerHTML = '';
      aiState.lastTurnRailSig = '';
      hideTurnTooltip();
      return;
    }

    const scrollH = Math.max(1, listEl.scrollHeight);
    const railH = Math.max(60, railEl.clientHeight || listEl.clientHeight || 200);
    const rawGapPct = Math.max(1.2, (12 / railH) * 100);
    const minGapPct = Math.min(rawGapPct, 92 / Math.max(1, turnEls.length - 1));
    const items = turnEls.map((el, idx) => {
      const rawPct = Math.max(4, Math.min(96, (el.offsetTop / scrollH) * 100));
      return {
        idx,
        pct: rawPct,
        preview: el.dataset.aiTurnPreview || `第 ${idx + 1} 轮`,
      };
    });

    for (let i = 1; i < items.length; i += 1) {
      if (items[i].pct - items[i - 1].pct < minGapPct) {
        items[i].pct = items[i - 1].pct + minGapPct;
      }
    }
    if (items[items.length - 1].pct > 96) {
      items[items.length - 1].pct = 96;
      for (let i = items.length - 2; i >= 0; i -= 1) {
        if (items[i + 1].pct - items[i].pct < minGapPct) {
          items[i].pct = items[i + 1].pct - minGapPct;
        }
      }
    }

    const sig = items.map((it) => `${it.idx}:${it.pct.toFixed(1)}:${it.preview}`).join('|');
    railEl.hidden = false;
    if (sig !== aiState.lastTurnRailSig) {
      aiState.lastTurnRailSig = sig;
      railEl.innerHTML = items
        .map(
          (it) =>
            `<button type="button" class="ai-turn-dot" data-ai-jump-turn="${it.idx}" data-preview="${esc(it.preview)}" data-top="${it.pct.toFixed(2)}" aria-label="跳转至第 ${it.idx + 1} 轮：${esc(it.preview)}"><span class="ai-turn-dot-bar"></span></button>`
        )
        .join('');
    }
    for(const dot of railEl.querySelectorAll('[data-top]'))dot.style.top=dot.dataset.top+'%';
    updateActiveTurnDot();
  }

  function scheduleTurnRailUpdate() {
    if (aiState.turnRailRaf) return;
    aiState.turnRailRaf = requestAnimationFrame(() => {
      aiState.turnRailRaf = 0;
      updateTurnRail();
    });
  }

  function cleanupTurnRailObservers() {
    if (aiState.turnRailRaf) {
      cancelAnimationFrame(aiState.turnRailRaf);
      aiState.turnRailRaf = 0;
    }
    if (aiState.turnRailActiveRaf) {
      cancelAnimationFrame(aiState.turnRailActiveRaf);
      aiState.turnRailActiveRaf = 0;
    }
    if (aiState.turnRailRO) {
      try { aiState.turnRailRO.disconnect(); } catch {}
      aiState.turnRailRO = null;
    }
    aiState.lastTurnRailSig = '';
    hideTurnTooltip();
  }

  function extractCleanChatSelection(sel) {
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return '';
    const range = sel.getRangeAt(0);
    const commonEl =
      range.commonAncestorContainer?.nodeType === 1
        ? range.commonAncestorContainer
        : range.commonAncestorContainer?.parentElement;
    const outerKatex = commonEl?.closest?.('.katex');
    const frag = range.cloneContents();
    const wrap = document.createElement('div');
    wrap.appendChild(frag);
    const katexNodes = wrap.querySelectorAll('.katex');
    if (katexNodes.length > 0) {
      for (const kEl of katexNodes) {
        const ann = kEl.querySelector('annotation[encoding="application/x-tex"]');
        const tex = ann?.textContent?.trim() || '';
        const replacement = tex ? `$${tex}$` : (kEl.querySelector('.katex-html')?.textContent || '');
        kEl.replaceWith(document.createTextNode(replacement));
      }
      const chunks = [];
      const walkText = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
          chunks.push(node.nodeValue || '');
          return;
        }
        if (node.nodeType !== 1) return;
        const tag = node.tagName;
        if (tag === 'BR') {
          chunks.push('\n');
          return;
        }
        const isBlock = /^(P|DIV|LI|TR|H[1-6]|PRE|BLOCKQUOTE)$/.test(tag);
        if (isBlock && chunks.length && !String(chunks[chunks.length - 1]).endsWith('\n')) {
          chunks.push('\n');
        }
        for (const ch of node.childNodes) walkText(ch);
        if (isBlock && chunks.length && !String(chunks[chunks.length - 1]).endsWith('\n')) {
          chunks.push('\n');
        }
      };
      walkText(wrap);
      return chunks.join('').replace(/\n{3,}/g, '\n\n').trim();
    }
    if (outerKatex) {
      const ann = outerKatex.querySelector('annotation[encoding="application/x-tex"]');
      const tex = ann?.textContent?.trim();
      if (tex) return `$${tex}$`;
    }
    return String(sel.toString() || '').replace(/\n{3,}/g, '\n\n').trim();
  }

  function hideChatQuotePill() {
    aiState.pendingChatQuote = null;
    const pill = paneEl.querySelector('[data-ai-el="sel-quote-pill"]');
    if (pill) pill.hidden = true;
  }

  function resolveChatSelectionContext() {
    if (!aiState.open || aiState.view !== 'chat') return null;
    const listEl = paneEl.querySelector('[data-ai-el="messages"]');
    if (!listEl) return null;
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const anchorInList = sel.anchorNode && listEl.contains(sel.anchorNode);
    const focusInList = sel.focusNode && listEl.contains(sel.focusNode);
    if (!anchorInList || !focusInList) return null;

    const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    if (anchorEl?.closest?.('.ai-empty-hero, .ai-msg-meta, .ai-trunc-bar, .ai-approval-bar, button, input, textarea')) {
      return null;
    }
    const text = extractCleanChatSelection(sel);
    if (!text || text.length < 2) return null;
    const sourceRole = anchorEl?.closest?.('.ai-msg-user') ? 'user' : 'assistant';
    return {
      text: text.slice(0, 2000),
      sourceRole,
      range: sel.getRangeAt(0),
    };
  }

  function maybeShowChatQuotePill() {
    const shell = paneEl.querySelector('[data-ai-el="messages-shell"]');
    const pill = paneEl.querySelector('[data-ai-el="sel-quote-pill"]');
    if (!shell || !pill) return;
    const ctx = resolveChatSelectionContext();
    if (!ctx) {
      hideChatQuotePill();
      return;
    }
    const selRect = ctx.range.getBoundingClientRect();
    if (!selRect || (selRect.width === 0 && selRect.height === 0)) {
      hideChatQuotePill();
      return;
    }
    aiState.pendingChatQuote = { text: ctx.text, sourceRole: ctx.sourceRole };
    pill.style.visibility = 'hidden';
    pill.hidden = false;
    const shellRect = shell.getBoundingClientRect();
    const pillW = pill.offsetWidth || 104;
    const pillH = pill.offsetHeight || 26;
    const rawLeft = ((selRect.left + selRect.right) / 2) - shellRect.left - pillW / 2;
    const maxLeft = Math.max(8, Math.round(shellRect.width - pillW - 22));
    const leftPx = Math.max(8, Math.min(maxLeft, Math.round(rawLeft)));
    let topPx = Math.round(selRect.top - shellRect.top - pillH - 6);
    if (topPx < 6) {
      topPx = Math.round(selRect.bottom - shellRect.top + 6);
    }
    const maxTop = Math.max(6, Math.round(shellRect.height - pillH - 6));
    topPx = Math.max(6, Math.min(maxTop, topPx));
    pill.style.left = `${leftPx}px`;
    pill.style.top = `${topPx}px`;
    pill.style.visibility = '';
  }

  function commitChatQuote(quotePayload) {
    if (!quotePayload?.text) return;
    const cleanText = String(quotePayload.text).trim().slice(0, 2000);
    if (!cleanText) return;
    const last = aiState.draftAttachments[aiState.draftAttachments.length - 1];
    if (!(last && last.kind === 'quote' && last.text === cleanText)) {
      aiState.draftAttachments.push({
        kind: 'quote',
        sourceRole: quotePayload.sourceRole === 'user' ? 'user' : 'assistant',
        text: cleanText,
      });
    }
    try {
      window.getSelection()?.removeAllRanges?.();
    } catch {}
    hideChatQuotePill();
    renderDraftChips();
    const inputEl = paneEl.querySelector('[data-ai-el="input"]');
    if (inputEl) {
      if (!inputEl.value.trim()) {
        inputEl.placeholder = '针对引用内容继续追问…（Enter 发送，Shift+Enter 换行）';
      }
      inputEl.focus();
    }
  }

  function buildLiveMsgRenderKey(job) {
    if (!job) return '';
    const thinkKey = `live:${job.jobId || job.id || 'cur'}`;
    const thinkOpen = job.reasoning ? resolveThinkingOpen(thinkKey, job, true) : false;
    return JSON.stringify([
      job.jobId || job.id || '',
      job.sessionId || '',
      job.status || '',
      job.statusNote || '',
      (job.reasoning || '').length,
      (job.text || '').length,
      (job.toolEvents || []).map((t) => [t.id, t.status, t.durationMs || 0]),
      (job.generatedImages || []).length,
      job.pendingApproval?.id || '',
      job.error || '',
      thinkOpen ? 1 : 0,
    ]);
  }

  function renderMessagesArea({ liveOnly = false } = {}) {
    const listEl = paneEl.querySelector('[data-ai-el="messages"]');
    if (!listEl) return;
    const sess = getActiveSession();
    const msgs = sess?.messages || [];
    const job = aiState.activeJob;
    const hasLive = Boolean(job && job.sessionId === sess?.id && !job.finalMessage);

    if (msgs.length === 0 && !hasLive) {
      aiState.lastLiveRenderKey = '';
      const generic=inDocumentReader;
      const pageTxt = !generic&&aiState.totalPages > 0 ? `共 ${aiState.totalPages} 页` : '';
      const hasKey = Boolean(
        aiState.config?.profiles?.find((p) => p.id === aiState.config?.activeProfileId)?.hasApiKey ||
        aiState.config?.profiles?.find((p) => p.id === aiState.config?.activeProfileId)?.presetId === 'ollama'
      );
      listEl.innerHTML = `
        <div class="ai-empty-hero">
          <div class="ai-empty-title">${generic?'文档问答':'PDF 伴读助手'}已就绪 ${pageTxt ? `· ${esc(pageTxt)}` : ''}</div>
          <div class="ai-empty-desc">
            ${generic?'可以直接提问，也可以选中文字后点「问这段」。':'对话历史已按当前 PDF 路径自动绑定存储。支持直接读图与公式、划词/截图后点击「问 AI」、检索同类文献，以及调用 Python 对曲线进行像素级定量提取。'}
            ${!hasKey ? '<br><br>当前尚未配置 API Key，可点击右上角齿轮从 Zotero 一键导入或手动填写。' : ''}
          </div>
          <div class="ai-quick-chips">
            <button type="button" class="ai-btn ai-btn-primary" data-ai-quick="summary">总结全文</button>
            ${generic ? '' : `<button type="button" class="ai-btn" data-ai-quick="related">检索同类文献</button>
            <button type="button" class="ai-btn" data-ai-quick="methods">提炼研究方法与关键参数</button>`}
            ${!hasKey ? '<button type="button" class="ai-btn" data-ai-open-settings="1">去配置 API Key</button>' : ''}
          </div>
        </div>`;
      return;
    }

    const wasNearBottom = (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight) < 72;
    let historyWrap = listEl.querySelector('[data-ai-el="history-msgs"]');
    let liveWrap = listEl.querySelector('[data-ai-el="live-msg"]');

    if (!historyWrap || !liveWrap || !liveOnly) {
      listEl.innerHTML = '<div class="ai-history-list" data-ai-el="history-msgs"></div><div class="ai-live-slot" data-ai-el="live-msg"></div>';
      historyWrap = listEl.querySelector('[data-ai-el="history-msgs"]');
      liveWrap = listEl.querySelector('[data-ai-el="live-msg"]');
      let turnCounter = 0;
      historyWrap.innerHTML = msgs
        .map((m) => (m.role === 'user' ? buildUserMsgHtml(m, turnCounter++) : buildAssistantMsgHtml(m, false)))
        .join('');
      aiState.lastLiveRenderKey = '';
      if (aiState.turnRailRO && historyWrap) {
        try { aiState.turnRailRO.observe(historyWrap); } catch {}
      }
    }

    if (hasLive) {
      const nextKey = buildLiveMsgRenderKey(job);
      if (!liveOnly || nextKey !== aiState.lastLiveRenderKey) {
        liveWrap.innerHTML = buildAssistantMsgHtml(
          {
            id: job.id,
            jobId: job.jobId || job.id,
            reasoning: job.reasoning,
            text: job.text,
            statusNote: job.statusNote,
            toolEvents: job.toolEvents,
            pendingApproval: job.pendingApproval,
            images: job.generatedImages,
            error: job.error,
          },
          true
        );
        aiState.lastLiveRenderKey = nextKey;
      }
    } else if (liveWrap.innerHTML) {
      liveWrap.innerHTML = '';
      aiState.lastLiveRenderKey = '';
    }

    if (!liveOnly || wasNearBottom) {
      listEl.scrollTop = listEl.scrollHeight;
    }
    scheduleTurnRailUpdate();
  }

  function renderDraftChips() {
    const wrap = paneEl.querySelector('[data-ai-el="draft-atts"]');
    if (!wrap) return;
    if (aiState.draftAttachments.length === 0) {
      wrap.style.display = 'none';
      wrap.innerHTML = '';
      return;
    }
    wrap.style.display = 'flex';
    wrap.innerHTML = aiState.draftAttachments
      .map((a, idx) => {
        if (a.kind === 'quote') {
          const qTxt = String(a.text || '').replace(/\s+/g, ' ').trim();
          return `<span class="ai-draft-chip ai-draft-chip-quote" title="${esc(a.text || '')}">${ICON_QUOTE}<span class="ai-draft-chip-text">${esc(qTxt)}</span><button type="button" data-ai-rm-att="${idx}" aria-label="移除">×</button></span>`;
        }
        const lbl = a.kind === 'image' ? `[截图 P.${a.page}] ${a.note || ''}` : `[${selectionLabel(a)}] ${a.text}`;
        return `<span class="ai-draft-chip"><span class="ai-draft-chip-text" title="${esc(lbl)}">${esc(lbl)}</span><button type="button" data-ai-rm-att="${idx}" aria-label="移除">×</button></span>`;
      })
      .join('');
  }

  function renderSettingsView() {
    cleanupTurnRailObservers();
    const cfg = aiState.config || { profiles: [], tools: {}, presets: [] };
    const profiles = cfg.profiles || [];
    if (!aiState.editingProfileId || !profiles.some((p) => p.id === aiState.editingProfileId)) {
      aiState.editingProfileId = cfg.activeProfileId || profiles[0]?.id || '';
    }
    const p = profiles.find((x) => x.id === aiState.editingProfileId) || profiles[0] || {};
    const presets = cfg.presets || [];
    const tools = cfg.tools || {};
    const mineru = cfg.mineru || { apiToken: '', modelVersion: 'vlm', autoParseOnChat: true, hasMineruToken: false };

    const prevInputEl = paneEl.querySelector('[data-ai-el="input"]');
    if (inDocumentReader && prevInputEl) documentDraftText = prevInputEl.value;
    const prevDraftInput = prevInputEl?.value ?? (inDocumentReader ? documentDraftText : '');
    const prevListEl = paneEl.querySelector('[data-ai-el="messages"]');
    const prevScrollTop = prevListEl ? prevListEl.scrollTop : null;
    const prevWasNearBottom = prevListEl
      ? (prevListEl.scrollHeight - prevListEl.scrollTop - prevListEl.clientHeight) < 72
      : true;

    paneEl.innerHTML = `
      <div class="ai-pane-hdr">
        <div class="ai-hdr-left">
          <button type="button" class="ai-btn" data-ai-back="1">${ICON_BACK}<span>返回对话</span></button>
          <span class="ai-settings-heading">模型与工具设置</span>
        </div>
        <div class="ai-hdr-actions">
          <button type="button" class="ai-btn" data-ai-import-zotero="1" title="复用 Zotero 当前翻译配置">复用 Zotero</button>
          ${inReaderPanel ? `<button type="button" class="ai-icon-btn" data-ai-act="close-pane" aria-label="收起问答">${ICON_CLOSE}</button>` : ''}
        </div>
      </div>
      <div class="ai-settings-view">
        <div class="ai-set-section">
          <div class="ai-set-title">
            <span>模型配置</span>
            <div class="ai-profile-actions">
              <button type="button" class="ai-btn" data-ai-add-profile="1">+ 新增</button>
              <button type="button" class="ai-btn" data-ai-del-profile="1"${profiles.length <= 1 || p.source==='zotero_translation' ? ' disabled' : ''}>删除</button>
            </div>
          </div>
          <div class="ai-field">
            <select data-ai-set="profileSelect">
              ${profiles.map((item) => `<option value="${esc(item.id)}"${item.id === p.id ? ' selected' : ''}>${esc(item.label || item.model)}${item.id === cfg.activeProfileId ? '（当前启用）' : ''}</option>`).join('')}
            </select>
          </div>
          <div class="ai-preset-row">
            ${presets.map((pr) => `<button type="button" class="ai-preset-pill${p.presetId === pr.id ? ' active' : ''}" data-ai-preset="${esc(pr.id)}"${pr.helperText ? ` title="${esc(pr.helperText)}"` : ''}>${esc(pr.label)}</button>`).join('')}
          </div>
          <div class="ai-field">
            <label>显示名称</label>
            <input type="text" data-ai-set="label" value="${esc(p.label || '')}" />
          </div>
          <div class="ai-field-row">
            <div class="ai-field">
              <label>协议类型</label>
              <select data-ai-set="protocol">
                <option value="openai_chat_compat"${p.protocol === 'openai_chat_compat' ? ' selected' : ''}>OpenAI Chat 兼容 (/chat/completions)</option>
                <option value="gemini_native"${p.protocol === 'gemini_native' ? ' selected' : ''}>Gemini 原生 (generateContent)</option>
                <option value="anthropic_messages"${p.protocol === 'anthropic_messages' ? ' selected' : ''}>Anthropic 原生 (/messages)</option>
              </select>
            </div>
            <div class="ai-field">
              <label>模型名称</label>
              <input type="text" data-ai-set="model" value="${esc(p.model || '')}" placeholder="例如 deepseek-flash" />
            </div>
          </div>
          <div class="ai-field">
            <label>API Base URL</label>
            <input type="text" data-ai-set="apiBase" value="${esc(p.apiBase || '')}" placeholder="https://api.openai.com/v1" />
          </div>
          <div class="ai-field">
            <label>API Key${p.source==='zotero_translation'||p.credentialSource==='zotero_translation'?'（复用 Zotero）':p.hasApiKey?'（已保存）':''}</label>
            <input type="password" data-ai-set="apiKey" value="${esc(p.apiKey || '')}" placeholder="${p.hasApiKey ? '留空保留原 Key' : '输入 API Key'}" autocomplete="off" />
          </div>
          <div class="ai-model-catalog" aria-busy="${modelCatalogLoading===p.id}">
            <button type="button" class="ai-btn" data-ai-fetch-models="1"${modelCatalogLoading===p.id?' disabled':''}>${modelCatalogLoading===p.id?'拉取中…':'拉取模型'}</button>
            <select data-ai-model-choice aria-label="服务端可用模型"${!(modelCatalogs.get(p.id)?.length)?' disabled':''}>
              <option value="">选择服务端模型</option>
              ${(modelCatalogs.get(p.id)||[]).map(item=>`<option value="${esc(item.id)}">${esc(item.name===item.id?item.id:item.name+' · '+item.id)}</option>`).join('')}
            </select>
            <button type="button" class="ai-btn" data-ai-add-remote-model="1" disabled>添加并启用</button>
          </div>
          ${modelCatalogError?`<div class="ai-test-result" role="status">${esc(modelCatalogError)}</div>`:''}
          <div class="ai-setting-save-actions">
            <button type="button" class="ai-btn" data-ai-test="1">测试连接</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-save-cfg="1">保存并启用</button>
          </div>
          ${aiState.testResult ? `<div class="ai-test-result">${esc(aiState.testResult)}</div>` : ''}
        </div>

        <div class="ai-set-section">
          <div class="ai-set-title">
            <span>高级参数与系统提示词</span>
            <button type="button" class="ai-btn" data-ai-toggle-adv="1">${aiState.editingAdvanced ? '收起' : '展开'}</button>
          </div>
          ${aiState.editingAdvanced ? `
            <div class="ai-field-row">
              <div class="ai-field">
                <label>思考档位</label>
                <select data-ai-set="reasoning">
                  <option value="off"${p.reasoning === 'off' ? ' selected' : ''}>关闭</option>
                  <option value="low"${p.reasoning === 'low' ? ' selected' : ''}>Low</option>
                  <option value="medium"${p.reasoning === 'medium' ? ' selected' : ''}>Medium</option>
                  <option value="high"${p.reasoning === 'high' ? ' selected' : ''}>High</option>
                </select>
              </div>
              <div class="ai-field">
                <label>Temperature</label>
                <input type="number" step="0.1" min="0" max="2" data-ai-set="temperature" value="${esc(p.temperature ?? 0.2)}" />
              </div>
              <div class="ai-field">
                <label>Max Tokens</label>
                <input type="number" step="1024" min="256" max="131072" data-ai-set="maxTokens" value="${esc(p.maxTokens ?? 65536)}" />
                <div class="ai-maxtok-row">
                  ${[
                    [8192, '8K'],
                    [16384, '16K'],
                    [32768, '32K'],
                    [65536, '64K'],
                  ]
                    .map(([v, lbl]) => `<button type="button" class="ai-preset-pill${Number(p.maxTokens ?? 65536) === v ? ' active' : ''}" data-ai-maxtok="${v}">${lbl}</button>`)
                    .join('')}
                </div>
              </div>
            </div>
            <div class="ai-field">
              <label>System Prompt</label>
              <textarea rows="5" data-ai-set="systemPrompt">${esc(p.systemPrompt || cfg.defaultSystemPrompt || '')}</textarea>
            </div>
          ` : ''}
        </div>

        <div class="ai-set-section">
          <div class="ai-set-title"><span>精读与分析工具</span></div>
          <label class="ai-check-row">
            <span>学术文献检索</span>
            <input type="checkbox" data-ai-tool="enableLiteratureSearch"${tools.enableLiteratureSearch !== false ? ' checked' : ''} />
          </label>
          <label class="ai-check-row">
            <span>PDF 高清渲染</span>
            <input type="checkbox" data-ai-tool="enableRenderPage"${tools.enableRenderPage !== false ? ' checked' : ''} />
          </label>
          <label class="ai-check-row">
            <span>Python 图表分析</span>
            <input type="checkbox" data-ai-tool="enablePythonAnalysis"${tools.enablePythonAnalysis !== false ? ' checked' : ''} />
          </label>
          <div class="ai-field">
            <label>Python 执行方式</label>
            <select data-ai-tool="pythonApprovalMode">
              <option value="ask"${tools.pythonApprovalMode !== 'auto' ? ' selected' : ''}>运行前确认</option>
              <option value="auto"${tools.pythonApprovalMode === 'auto' ? ' selected' : ''}>自动执行</option>
            </select>
          </div>
          <div class="ai-field">
            <label>Tavily API Key（可选）${tools.hasTavilyKey ? '（已保存）' : ''}</label>
            <input type="password" data-ai-tool="tavilyApiKey" value="${esc(tools.tavilyApiKey || '')}" placeholder="留空使用学术检索" autocomplete="off" />
          </div>
        </div>

        <div class="ai-set-section">
          <div class="ai-set-title">
            <span>MinerU 解析</span>
          </div>
          <div class="ai-field">
            <label>API Token${mineru.hasMineruToken ? '（已保存）' : ''}</label>
            <input type="password" data-ai-mineru="apiToken" value="${esc(mineru.apiToken || '')}" placeholder="${mineru.hasMineruToken ? '留空保留原 Token' : '留空使用本地解析'}" autocomplete="off" />
          </div>
          <div class="ai-field-row">
            <div class="ai-field">
              <label>解析引擎版本</label>
              <select data-ai-mineru="modelVersion">
                <option value="vlm"${mineru.modelVersion !== 'pipeline' ? ' selected' : ''}>VLM</option>
                <option value="pipeline"${mineru.modelVersion === 'pipeline' ? ' selected' : ''}>Pipeline</option>
              </select>
            </div>
          </div>
          <label class="ai-check-row">
            <span>提问前自动解析（OpenAI 兼容模型）</span>
            <input type="checkbox" data-ai-mineru="autoParseOnChat"${mineru.autoParseOnChat !== false ? ' checked' : ''} />
          </label>
          <div class="ai-setting-save-actions">
            <button type="button" class="ai-btn" data-ai-test-mineru="1">测试 MinerU</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-save-cfg="1">保存设置</button>
          </div>
          ${aiState.mineruTestResult ? `<div class="ai-test-result">${esc(aiState.mineruTestResult)}</div>` : ''}
        </div>
      </div>`;
    if(p.source==='zotero_translation')for(const input of paneEl.querySelectorAll('[data-ai-set=apiBase],[data-ai-set=apiKey],[data-ai-set=model],[data-ai-set=protocol],[data-ai-set=label],[data-ai-preset]'))input.disabled=true;
    if(p.credentialSource==='zotero_translation')for(const input of paneEl.querySelectorAll('[data-ai-set=apiBase],[data-ai-set=apiKey],[data-ai-set=protocol],[data-ai-preset]'))input.disabled=true;
    paneEl.querySelector('[data-ai-model-choice]').onchange=event=>{paneEl.querySelector('[data-ai-add-remote-model]').disabled=!event.target.value;};
    for(const [index,field] of [...paneEl.querySelectorAll('.ai-field')].entries()){
      const label=field.querySelector('label'),control=field.querySelector('input,select,textarea');
      if(!label||!control)continue;
      if(!control.id)control.id='agcf-model-field-'+index;
      label.htmlFor=control.id;
    }
  }

  function renderPane() {
    if (!aiState.open) {
      cleanupTurnRailObservers();
      return;
    }
    if (aiState.view === 'settings') {
      renderSettingsView();
      return;
    }
    cleanupTurnRailObservers();

    const sessions = aiState.store?.sessions || [];
    const sess = getActiveSession();
    const cfg = aiState.config;
    const profiles = cfg?.profiles || [];
    const activeProfileId = cfg?.activeProfileId || profiles[0]?.id || '';
    const isBusy = Boolean(aiState.activeJob && (aiState.activeJob.status === 'running' || aiState.activeJob.status === 'awaiting_approval'));

    const totalPages = aiState.totalPages || 0;
    const ps = aiState.parseStatus;
    const mineruBusy = ps?.status === 'uploading' || ps?.status === 'parsing' || ps?.status === 'downloading';
    const mineruReady = ps?.status === 'cached' || ps?.status === 'done';
    const mineruBtnLabel = mineruBusy ? 'MinerU 解析中…' : (mineruReady ? 'MinerU ✓' : 'MinerU 解析');
    const mineruBtnTitle = mineruBusy
      ? (ps?.progressText || 'MinerU 正在解析当前 PDF…')
      : (mineruReady
        ? `${ps?.sourceLabel || 'MinerU'} 已缓存（${ps?.pageCount || totalPages || '?'} 页），点击重新解析`
        : '调用 MinerU v4 VLM 高精度解析公式与表格；未解析时自动使用 PyMuPDF 干净文本');

    const curPageRange = sess?.pageRange || '';
    const cropPressed = paneEl.querySelector('[data-ai-act="crop-page"]')?.getAttribute('aria-pressed') === 'true';
    const scopeLabel = curPageRange
      ? `自定义 P.${curPageRange}`
      : (aiState.oversizedDefault ? `超大文件自动切窗` : `全文${totalPages ? ` (${totalPages} 页)` : ''}`);

    const rangeControls = inDocumentReader ? '' : `
          <input type="text" class="ai-range-input" data-ai-el="page-range" value="${esc(curPageRange)}" placeholder="页码 1-15" title="留空自动；大文件可填区间如 25-45" />
          ${aiState.oversizedDefault ? `<button type="button" class="ai-btn" data-ai-act="near-pages" title="以当前页为中心截取前后页">当前页±8</button>` : ''}
    `;
    const documentTools = `
          ${inDocumentReader ? '' : `<button type="button" class="ai-btn ai-mineru-btn${mineruReady ? ' is-ready' : ''}${mineruBusy ? ' is-busy' : ''}" data-ai-act="mineru-parse" title="${esc(mineruBtnTitle)}"${mineruBusy ? ' disabled' : ''}>${esc(mineruBtnLabel)}</button>`}
          <button type="button" class="ai-btn" data-ai-quick="summary" title="按学术模板总结当前论文"${isBusy ? ' disabled' : ''}>总结全文</button>
          <button type="button" class="ai-icon-btn" data-ai-act="export-md" title="导出对话为 Markdown">${ICON_DOWNLOAD}</button>
          <button type="button" class="ai-icon-btn" data-ai-act="clear-session" title="清空当前对话消息">${ICON_CLEAR}</button>
    `;

    const prevInputEl = paneEl.querySelector('[data-ai-el="input"]');
    const prevDraftInput = prevInputEl?.value ?? (inDocumentReader ? documentDraftText : '');
    const prevListEl = paneEl.querySelector('[data-ai-el="messages"]');
    const prevScrollTop = prevListEl ? prevListEl.scrollTop : null;
    const prevWasNearBottom = prevListEl
      ? (prevListEl.scrollHeight - prevListEl.scrollTop - prevListEl.clientHeight) < 72
      : true;

    const inlineAct = aiState.inlineAction;
    let inlineBarHtml = '';
    if (inlineAct?.type === 'delete-session' && sess) {
      const hint = sessions.length <= 1 ? '（将重置为空白默认对话）' : '';
      inlineBarHtml = `
        <div class="ai-confirm-bar">
          <span class="ai-confirm-text">删除对话「${esc(sess.title || '当前对话')}」？${esc(hint)}</span>
          <div class="ai-confirm-btns">
            <button type="button" class="ai-btn" data-ai-inline-cancel="1">取消</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-confirm-del="1">确认删除</button>
          </div>
        </div>`;
    } else if (inlineAct?.type === 'clear-session' && sess) {
      inlineBarHtml = `
        <div class="ai-confirm-bar">
          <span class="ai-confirm-text">清空「${esc(sess.title || '当前对话')}」中的全部消息？</span>
          <div class="ai-confirm-btns">
            <button type="button" class="ai-btn" data-ai-inline-cancel="1">取消</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-confirm-clear="1">确认清空</button>
          </div>
        </div>`;
    } else if (inlineAct?.type === 'rename-session' && sess) {
      inlineBarHtml = `
        <div class="ai-confirm-bar">
          <input type="text" class="ai-rename-input" data-ai-el="rename-input" value="${esc(inlineAct.value ?? sess.title ?? '')}" placeholder="输入新的对话名称…" maxlength="60" />
          <div class="ai-confirm-btns">
            <button type="button" class="ai-btn" data-ai-inline-cancel="1">取消</button>
            <button type="button" class="ai-btn ai-btn-primary" data-ai-confirm-rename="1">保存</button>
          </div>
        </div>`;
    }

    paneEl.innerHTML = `
      <div class="ai-pane-hdr">
        <div class="ai-hdr-left">
          <select class="ai-session-select" data-ai-el="session-select" title="切换当前 PDF 下的对话会话">
            ${sessions.map((s) => `<option value="${esc(s.id)}"${s.id === sess?.id ? ' selected' : ''}>${esc(s.title || '对话')}</option>`).join('')}
          </select>
          <button type="button" class="ai-icon-btn" data-ai-act="new-session" title="新建对话">${ICON_PLUS}</button>
          <button type="button" class="ai-icon-btn" data-ai-act="rename-session" title="重命名当前对话">${ICON_EDIT}</button>
          <button type="button" class="ai-icon-btn" data-ai-act="delete-session" title="删除当前对话">${ICON_TRASH}</button>
        </div>
        <div class="ai-hdr-actions">
          <button type="button" class="ai-icon-btn" data-ai-act="open-settings" title="模型与工具设置">${ICON_GEAR}</button>
          <button type="button" class="ai-icon-btn" data-ai-act="close-pane" title="收起问答" aria-label="收起问答">${ICON_CLOSE}</button>
        </div>
      </div>

      <div class="ai-scope-bar">
        <div class="ai-scope-left">
          <span class="ai-scope-badge${inDocumentReader?' ai-file-scope':''}" title="${esc(inDocumentReader ? getActivePdfPath() : '当前阅读范围')}">${esc(inDocumentReader ? getActivePdfPath().split(/[\\/]/).at(-1) || '当前文件' : scopeLabel)}</span>
          ${inReaderPanel ? '' : rangeControls}
        </div>
        ${inReaderPanel ? `<details class="ai-reader-tools"${paneEl.querySelector('.ai-reader-tools')?.open ? ' open' : ''}>
          <summary>问答工具</summary>
          <div>${rangeControls}${documentTools}</div>
        </details>` : `<div class="ai-scope-actions">${documentTools}</div>`}
      </div>

      ${inlineBarHtml}

      ${aiState.pdfChanged && !aiState.pdfChangedDismissed ? `
        <div class="ai-notice-banner">
          <span>检测到磁盘上的 PDF 已更新，下次提问将自动附带最新版本。</span>
          <button type="button" class="ai-icon-btn" data-ai-act="dismiss-changed" title="关闭提示">${ICON_CLOSE}</button>
        </div>
      ` : ''}

      <div class="ai-messages-shell" data-ai-el="messages-shell">
        <div class="ai-messages" data-ai-el="messages"></div>
        <div class="ai-turn-rail" data-ai-el="turn-rail" aria-label="对话轮次快速跳转" hidden></div>
        <div class="ai-turn-tooltip" data-ai-el="turn-tooltip" hidden></div>
        <div class="ai-sel-quote-pill" data-ai-el="sel-quote-pill" role="toolbar" aria-label="引用选中文本" hidden>
          <button type="button" class="ai-sel-quote-btn" data-ai-act="quote-selection" title="引用到当前 AI 对话输入框 (Ctrl+L)">
            ${ICON_QUOTE}<span>引用</span><kbd class="ai-sel-quote-kbd">Ctrl+L</kbd>
          </button>
        </div>
      </div>

      <div class="ai-composer-wrap">
        <div class="ai-draft-atts" data-ai-el="draft-atts"></div>
        <textarea class="ai-composer-input" data-ai-el="input" placeholder="${window.appState?.isGeneric?'围绕当前文件提问…（Enter 发送，Shift+Enter 换行）':'围绕当前 PDF 提问…（Enter 发送，Shift+Enter 换行；支持先划词/截图再点「问 AI」）'}"></textarea>
        <div class="ai-composer-bar">
          ${inPdfReader ? `<button type="button" class="ai-icon-btn" data-ai-act="crop-page" aria-pressed="${cropPressed}" aria-label="框选图表" title="框选图表"><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5m3 1 3-3 2 2 2-3 3 4H5z"/></svg></button>` : ''}
          <select class="ai-model-select" data-ai-el="model-select" title="快速切换模型配置">
            ${profiles.map((p) => `<option value="${esc(p.id)}"${p.id === activeProfileId ? ' selected' : ''}>${esc(p.label || p.model)}</option>`).join('')}
          </select>
          <div class="ai-composer-btns">
            ${isBusy
              ? `<button type="button" class="ai-btn ai-btn-primary" data-ai-act="stop">停止</button>`
              : `<button type="button" class="ai-btn ai-btn-primary" data-ai-act="send">发送</button>`}
          </div>
        </div>
      </div>
    `;

    const msgListEl = paneEl.querySelector('[data-ai-el="messages"]');
    const railEl = paneEl.querySelector('[data-ai-el="turn-rail"]');
    const quotePillEl = paneEl.querySelector('[data-ai-el="sel-quote-pill"]');
    if (msgListEl) {
      msgListEl.addEventListener('scroll', () => {
        hideChatQuotePill();
        scheduleTurnRailActiveUpdate();
      }, { passive: true });
      msgListEl.addEventListener('mouseup', () => {
        setTimeout(() => maybeShowChatQuotePill(), 10);
      });
      msgListEl.addEventListener('keyup', (ev) => {
        if (ev.shiftKey) maybeShowChatQuotePill();
      });
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => scheduleTurnRailUpdate());
        ro.observe(msgListEl);
        aiState.turnRailRO = ro;
      }
    }
    if (quotePillEl) {
      quotePillEl.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
      });
    }
    if (railEl) {
      railEl.addEventListener('pointerover', (ev) => {
        const dot = ev.target?.closest?.('[data-ai-jump-turn]');
        if (dot) showTurnTooltip(dot);
      });
      railEl.addEventListener('pointerout', (ev) => {
        if (!ev.relatedTarget || !railEl.contains(ev.relatedTarget)) hideTurnTooltip();
      });
      railEl.addEventListener('focusin', (ev) => {
        const dot = ev.target?.closest?.('[data-ai-jump-turn]');
        if (dot) showTurnTooltip(dot);
      });
      railEl.addEventListener('focusout', (ev) => {
        if (!ev.relatedTarget || !railEl.contains(ev.relatedTarget)) hideTurnTooltip();
      });
    }

    renderMessagesArea();
    if (prevInputEl || inDocumentReader) {
      const nextInputEl = paneEl.querySelector('[data-ai-el="input"]');
      if (nextInputEl && prevDraftInput) nextInputEl.value = prevDraftInput;
    }
    if (prevListEl && !prevWasNearBottom && prevScrollTop !== null) {
      const nextListEl = paneEl.querySelector('[data-ai-el="messages"]');
      if (nextListEl) nextListEl.scrollTop = prevScrollTop;
    }
    renderDraftChips();
    scheduleTurnRailUpdate();
  }

  function carryOverThinkingToggleState(jobId, finalMsgId) {
    if (!jobId || !finalMsgId) return;
    const liveKey = `live:${jobId}`;
    const msgKey = `msg:${finalMsgId}`;
    if (aiState.thinkingUserToggled.has(liveKey)) {
      aiState.thinkingUserToggled.add(msgKey);
      aiState.thinkingOpenMap.set(msgKey, Boolean(aiState.thinkingOpenMap.get(liveKey)));
    }
  }

  function stopJobPolling() {
    clearTimeout(aiState.pollTimer);
    aiState.pollTimer = null;
  }

  function startJobPolling(jobId, jobPdfPath = aiState.pdfPath) {
    stopJobPolling();
    aiState.pollFailCount = 0;

    const tick = async () => {
      if (!aiState.activeJob || (aiState.activeJob.id !== jobId && aiState.activeJob.jobId !== jobId)) {
        return;
      }
      if (jobPdfPath && aiState.pdfPath && aiState.pdfPath !== jobPdfPath) {
        stopJobPolling();
        return;
      }
      const res = await aiRequest(`/api/ai/chat/poll?jobId=${encodeURIComponent(jobId)}`, 'GET');
      if (jobPdfPath && aiState.pdfPath && aiState.pdfPath !== jobPdfPath) {
        stopJobPolling();
        return;
      }
      if (!res || !res.ok) {
        aiState.pollFailCount += 1;
        if (res?.status !== 404 && aiState.pollFailCount <= 3) {
          aiState.pollTimer = setTimeout(tick, 350);
          return;
        }
        stopJobPolling();
        if (aiState.activeJob) {
          aiState.activeJob.status = 'error';
          aiState.activeJob.error = res?.error || '轮询状态中断（后台任务已结束或连接超时）';
          renderPane();
        }
        return;
      }

      aiState.pollFailCount = 0;
      const prevStatus = aiState.activeJob?.status;
      aiState.activeJob = {
        ...res,
        id: res.jobId || res.id || jobId,
        pdfPath: jobPdfPath || aiState.pdfPath,
        generatedImages: Array.isArray(res.generatedImages) && res.generatedImages.length
          ? res.generatedImages
          : ((aiState.activeJob?.generatedImages || []).length
            ? aiState.activeJob.generatedImages
            : collectImagesFromTools(res.toolEvents)),
      };
      if (res.finalMessage?.images) {
        aiState.activeJob.generatedImages = res.finalMessage.images;
      }

      if (res.status === 'running' || res.status === 'awaiting_approval') {
        if (!document.hidden && aiState.open && aiState.view === 'chat') {
          if (prevStatus !== res.status) renderPane();
          else renderMessagesArea({ liveOnly: true });
        }
        aiState.pollTimer = setTimeout(tick, document.hidden ? 600 : 220);
        return;
      }

      stopJobPolling();
      if (res.finalMessage?.id) {
        carryOverThinkingToggleState(jobId, res.finalMessage.id);
      }

      const activeSessId = aiState.activeJob?.sessionId;
      if (aiState.pdfPath) {
        await loadHistoryForPdf(aiState.pdfPath);
      }
      const reloadedSess = getActiveSession();
      const persistedOk = Boolean(
        res.finalMessage ||
        (reloadedSess?.id === activeSessId &&
          reloadedSess?.messages?.some((m) => m.role === 'assistant' && m.ts >= (aiState.activeJob?.startedTs || 0)))
      );
      if (persistedOk || !aiState.activeJob?.error) {
        aiState.activeJob = null;
      }
      updateToggleCount();
      if (aiState.open && aiState.view === 'chat') renderPane();
    };

    aiState.pollTimer = setTimeout(tick, 140);
  }

  function collectImagesFromTools(toolEvents = []) {
    const imgs = [];
    for (const t of toolEvents || []) {
      if (t?.details?.url) imgs.push({ url: t.details.url, name: `P.${t.details.page || ''}` });
      if (Array.isArray(t?.details?.generatedFiles)) {
        // full finalMessage carries exact URLs
      }
    }
    return imgs;
  }

  async function sendChat({ text = '', quickAction = '' } = {}) {
    const pdfPath = getActivePdfPath();
    if (!pdfPath) {
      showToast('请先打开一份文件');
      return;
    }
    await ensureConfigLoaded();
    const cfg = aiState.config;
    const activeP = cfg?.profiles?.find((p) => p.id === cfg.activeProfileId) || cfg?.profiles?.[0];
    if (!activeP?.apiBase || (activeP.presetId !== 'ollama' && !activeP.hasApiKey)) {
      aiState.view = 'settings';
      renderPane();
      showToast('请先填写 API Key 并保存设置');
      return;
    }

    const sess = getActiveSession();
    if (inDocumentReader && !sess) { showToast('当前文件的对话正在加载，请稍后重试。'); return; }
    const inputEl = paneEl.querySelector('[data-ai-el="input"]');
    const rangeEl = paneEl.querySelector('[data-ai-el="page-range"]');
    const rawText = quickAction ? text : (text || inputEl?.value || '').trim();
    if (!rawText && !quickAction && aiState.draftAttachments.length === 0) return;

    const atts = aiState.draftAttachments.slice();
    aiState.draftAttachments = [];
    if (inputEl && !quickAction) inputEl.value = '';
    if (inDocumentReader && !quickAction) documentDraftText = '';

    const res = await aiRequest('/api/ai/chat/start', 'POST', {
      pdfPath,
      sessionId: sess?.id,
      text: rawText,
      quickAction,
      attachments: atts,
      pageRange: rangeEl?.value || sess?.pageRange || '',
      currentPage: getCurrentPageNum(),
      profileId: activeP.id,
    });

    if (inDocumentReader && pdfPath !== getActivePdfPath()) return;
    if (!res?.ok) {
      showToast(res?.error || '发送失败');
      return;
    }

    if (sess && res.userMessage) {
      sess.messages.push(res.userMessage);
    }
    aiState.activeJob = {
      id: res.jobId,
      jobId: res.jobId,
      pdfPath,
      sessionId: res.sessionId,
      status: 'running',
      startedTs: res.userMessage?.ts || Date.now(),
      text: '',
      reasoning: '',
      toolEvents: [],
      generatedImages: [],
      pendingApproval: null,
    };
    aiState.lastLiveRenderKey = '';
    updateToggleCount();
    renderPane();
    startJobPolling(res.jobId, pdfPath);
  }

  function readSettingsFormProfile() {
    const cfg = aiState.config;
    const profiles = (cfg?.profiles || []).map((x) => ({ ...x }));
    const idx = profiles.findIndex((x) => x.id === aiState.editingProfileId);
    if (idx < 0) return null;
    const p = { ...profiles[idx] };
    const getVal = (k) => paneEl.querySelector(`[data-ai-set="${k}"]`)?.value;
    if (getVal('label') !== undefined) p.label = getVal('label').trim();
    if (getVal('protocol') !== undefined) p.protocol = getVal('protocol');
    if (getVal('model') !== undefined) p.model = getVal('model').trim();
    if (getVal('apiBase') !== undefined) p.apiBase = getVal('apiBase').trim();
    const rawKey = getVal('apiKey');
    if (rawKey !== undefined) {
      p.apiKey = rawKey;
      p.keepExistingKey = rawKey === '';
    }
    if (getVal('reasoning') !== undefined) p.reasoning = getVal('reasoning');
    if (getVal('temperature') !== undefined) p.temperature = Number(getVal('temperature'));
    if (getVal('maxTokens') !== undefined) p.maxTokens = Number(getVal('maxTokens'));
    if (getVal('systemPrompt') !== undefined) p.systemPrompt = getVal('systemPrompt');
    profiles[idx] = p;

    const tools = { ...(cfg.tools || {}) };
    for (const k of ['enableLiteratureSearch', 'enableRenderPage', 'enablePythonAnalysis']) {
      const cb = paneEl.querySelector(`[data-ai-tool="${k}"]`);
      if (cb) tools[k] = Boolean(cb.checked);
    }
    const apMode = paneEl.querySelector('[data-ai-tool="pythonApprovalMode"]')?.value;
    if (apMode) tools.pythonApprovalMode = apMode;
    const tavVal = paneEl.querySelector('[data-ai-tool="tavilyApiKey"]')?.value;
    if (tavVal !== undefined) {
      tools.tavilyApiKey = tavVal;
      tools.keepExistingTavilyKey = tavVal === '';
    }

    const mineru = { ...(cfg.mineru || {}) };
    const mineruTok = paneEl.querySelector('[data-ai-mineru="apiToken"]')?.value;
    if (mineruTok !== undefined) {
      mineru.apiToken = mineruTok;
      mineru.keepExistingMineruToken = mineruTok === '';
    }
    const mineruVer = paneEl.querySelector('[data-ai-mineru="modelVersion"]')?.value;
    if (mineruVer) mineru.modelVersion = mineruVer;
    const mineruAuto = paneEl.querySelector('[data-ai-mineru="autoParseOnChat"]');
    if (mineruAuto) mineru.autoParseOnChat = Boolean(mineruAuto.checked);

    return { activeProfileId: p.id, profiles, tools, mineru };
  }

  function openLightbox(src) {
    const box = document.createElement('div');
    box.className = 'ai-lightbox';
    box.innerHTML = `<img src="${esc(src)}" alt="图像放大预览" />`;
    box.addEventListener('click', () => box.remove());
    document.body.appendChild(box);
  }

  // Event delegation on #ai-chat-pane
  paneEl.addEventListener('pointerdown', (e) => {
    if (!e.target?.closest?.('[data-ai-el="sel-quote-pill"]')) {
      hideChatQuotePill();
    }
    if (isHostedByWorkbench()) {
      try {
        window.parent?.postMessage({ type: 'wf-frame-interact' }, window.location.origin);
      } catch {}
    }
  });

  paneEl.addEventListener('click', async (e) => {
    const target = e.target;

    const thinkToggleBtn = target.closest?.('[data-ai-toggle-think]');
    if (thinkToggleBtn) {
      const thinkKey = thinkToggleBtn.dataset.aiToggleThink || '';
      const boxEl = thinkToggleBtn.closest('.ai-thinking-box');
      const bodyEl = boxEl?.querySelector('.ai-thinking-body');
      const curOpen = thinkToggleBtn.getAttribute('aria-expanded') === 'true';
      const nextOpen = !curOpen;
      if (thinkKey) {
        aiState.thinkingUserToggled.add(thinkKey);
        aiState.thinkingOpenMap.set(thinkKey, nextOpen);
        aiState.lastLiveRenderKey = '';
      }
      if (boxEl && bodyEl) {
        boxEl.classList.toggle('is-open', nextOpen);
        thinkToggleBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        const caret = thinkToggleBtn.querySelector('.ai-thinking-caret');
        const meta = thinkToggleBtn.querySelector('.ai-thinking-meta');
        if (caret) caret.textContent = nextOpen ? '▾' : '▸';
        if (meta) {
          const charLen = (bodyEl.textContent || '').length;
          meta.textContent = `${charLen} 字 · ${nextOpen ? '点击收起' : '点击展开'}`;
        }
        bodyEl.hidden = !nextOpen;
        scheduleTurnRailUpdate();
      }
      return;
    }

    const turnDotBtn = target.closest?.('[data-ai-jump-turn]');
    if (turnDotBtn) {
      const turnIdx = Number(turnDotBtn.dataset.aiJumpTurn);
      const listEl = paneEl.querySelector('[data-ai-el="messages"]');
      const targetMsg = listEl?.querySelector(`.ai-msg-user[data-ai-turn-idx="${turnIdx}"]`);
      if (listEl && targetMsg) {
        hideTurnTooltip();
        listEl.scrollTo({ top: Math.max(0, targetMsg.offsetTop - 10), behavior: 'smooth' });
        targetMsg.classList.remove('ai-msg-flash');
        void targetMsg.offsetWidth;
        targetMsg.classList.add('ai-msg-flash');
        setTimeout(() => targetMsg.classList.remove('ai-msg-flash'), 950);
        setTimeout(() => updateActiveTurnDot(), 180);
      }
      return;
    }

    const zoomImg = target.closest?.('img[data-ai-zoom="1"]');
    if (zoomImg) {
      openLightbox(zoomImg.getAttribute('src'));
      return;
    }

    const pageJump = target.closest?.('[data-ai-page]');
    if (pageJump) {
      const rawNum = Number(pageJump.dataset.aiPage);
      if (rawNum > 0 && typeof window.scrollToPdfPage === 'function') {
        const total = aiState.totalPages || 0;
        if (total > 0 && rawNum > total) {
          window.scrollToPdfPage(total);
          showToast(`当前 PDF 共 ${total} 页，P.${rawNum} 疑为期刊印刷页码，已定位至第 ${total} 页`);
        } else {
          window.scrollToPdfPage(rawNum);
        }
      }
      return;
    }

    const contBtn = target.closest?.('[data-ai-continue]');
    if (contBtn) {
      void sendChat({ text: '请紧接上一条被截断的内容继续完整输出，不要重复已写部分。' });
      return;
    }

    const startJobFromMutatedRes = (res) => {
      if (res?.store) aiState.store = res.store;
      const jobPdf = getActivePdfPath() || aiState.pdfPath;
      aiState.activeJob = {
        id: res.jobId,
        jobId: res.jobId,
        pdfPath: jobPdf,
        sessionId: res.sessionId,
        status: 'running',
        startedTs: res.userMessage?.ts || Date.now(),
        text: '',
        reasoning: '',
        toolEvents: [],
        generatedImages: [],
        pendingApproval: null,
      };
      aiState.lastLiveRenderKey = '';
      updateToggleCount();
      renderPane();
      startJobPolling(res.jobId, jobPdf);
    };

    const copyMsgBtn = target.closest?.('[data-ai-copy-msg]');
    if (copyMsgBtn) {
      const msgId = copyMsgBtn.dataset.aiCopyMsg;
      const msg = (getActiveSession()?.messages || []).find((m) => m.id === msgId);
      if (msg?.text) {
        try {
          await navigator.clipboard?.writeText?.(msg.text);
          showToast('已复制回答 Markdown');
        } catch {
          showToast('复制失败，请手动选中复制');
        }
      }
      return;
    }

    const regenBtn = target.closest?.('[data-ai-regen-msg]');
    if (regenBtn) {
      const pdfPath = getActivePdfPath();
      const sess = getActiveSession();
      if (!pdfPath || !sess) return;
      await ensureConfigLoaded();
      const cfg = aiState.config;
      const activeP = cfg?.profiles?.find((p) => p.id === cfg.activeProfileId) || cfg?.profiles?.[0];
      if (!activeP?.apiBase || (activeP.presetId !== 'ollama' && !activeP.hasApiKey)) {
        aiState.view = 'settings';
        renderPane();
        showToast('请先填写 API Key 并保存设置');
        return;
      }
      aiState.editingMsgId = '';
      const res = await aiRequest('/api/ai/chat/regenerate', 'POST', {
        pdfPath,
        sessionId: sess.id,
        messageId: regenBtn.dataset.aiRegenMsg,
        currentPage: getCurrentPageNum(),
        profileId: activeP.id,
      });
      if (res?.ok && res.jobId) {
        startJobFromMutatedRes(res);
      } else {
        showToast(res?.error || '重新生成失败');
      }
      return;
    }

    const editMsgBtn = target.closest?.('[data-ai-edit-msg]');
    if (editMsgBtn) {
      aiState.editingMsgId = editMsgBtn.dataset.aiEditMsg || '';
      renderMessagesArea({ liveOnly: false });
      const editInput = paneEl.querySelector('[data-ai-el="edit-msg-input"]');
      if (editInput) {
        editInput.focus();
        const len = editInput.value.length;
        editInput.setSelectionRange?.(len, len);
      }
      return;
    }

    if (target.closest?.('[data-ai-edit-cancel]')) {
      aiState.editingMsgId = '';
      renderMessagesArea({ liveOnly: false });
      return;
    }

    const editSubmitBtn = target.closest?.('[data-ai-edit-submit]');
    if (editSubmitBtn) {
      const pdfPath = getActivePdfPath();
      const sess = getActiveSession();
      const msgId = editSubmitBtn.dataset.aiEditSubmit;
      const editInput = paneEl.querySelector('[data-ai-el="edit-msg-input"]');
      const nextText = (editInput?.value || '').trim();
      if (!pdfPath || !sess || !msgId) return;
      await ensureConfigLoaded();
      const cfg = aiState.config;
      const activeP = cfg?.profiles?.find((p) => p.id === cfg.activeProfileId) || cfg?.profiles?.[0];
      if (!activeP?.apiBase || (activeP.presetId !== 'ollama' && !activeP.hasApiKey)) {
        aiState.view = 'settings';
        renderPane();
        showToast('请先填写 API Key 并保存设置');
        return;
      }
      const res = await aiRequest('/api/ai/chat/edit', 'POST', {
        pdfPath,
        sessionId: sess.id,
        messageId: msgId,
        text: nextText,
        currentPage: getCurrentPageNum(),
        profileId: activeP.id,
      });
      if (res?.ok && res.jobId) {
        aiState.editingMsgId = '';
        startJobFromMutatedRes(res);
      } else {
        showToast(res?.error || '修改并重发失败');
      }
      return;
    }

    if (target.closest?.('[data-ai-inline-cancel]')) {
      aiState.inlineAction = null;
      renderPane();
      return;
    }

    if (target.closest?.('[data-ai-confirm-del]')) {
      const pdfPath = getActivePdfPath();
      const sess = getActiveSession();
      if (pdfPath && sess) {
        const res = await aiRequest('/api/ai/session/delete', 'POST', { pdfPath, sessionId: sess.id });
        if (res?.ok && res.store) {
          aiState.store = res.store;
          if (aiState.activeJob?.sessionId === sess.id) {
            stopJobPolling();
            aiState.activeJob = null;
          }
          aiState.inlineAction = null;
          updateToggleCount();
          renderPane();
          showToast('已删除对话');
        } else {
          showToast(res?.error || '删除对话失败');
        }
      }
      return;
    }

    if (target.closest?.('[data-ai-confirm-clear]')) {
      const pdfPath = getActivePdfPath();
      const sess = getActiveSession();
      if (pdfPath && sess) {
        const res = await aiRequest('/api/ai/session/clear', 'POST', { pdfPath, sessionId: sess.id });
        if (res?.ok && res.store) {
          aiState.store = res.store;
          if (aiState.activeJob?.sessionId === sess.id) {
            stopJobPolling();
            aiState.activeJob = null;
          }
          aiState.inlineAction = null;
          updateToggleCount();
          renderPane();
          showToast('已清空当前对话消息');
        } else {
          showToast(res?.error || '清空失败');
        }
      }
      return;
    }

    if (target.closest?.('[data-ai-confirm-rename]')) {
      const pdfPath = getActivePdfPath();
      const sess = getActiveSession();
      const renameVal = paneEl.querySelector('[data-ai-el="rename-input"]')?.value?.trim() || '';
      if (pdfPath && sess && renameVal) {
        const res = await aiRequest('/api/ai/session/rename', 'POST', { pdfPath, sessionId: sess.id, title: renameVal });
        if (res?.ok && res.store) {
          aiState.store = res.store;
          aiState.inlineAction = null;
          renderPane();
          showToast('已重命名对话');
        } else {
          showToast(res?.error || '重命名失败');
        }
      } else {
        showToast('对话名称不能为空');
      }
      return;
    }

    const rmAtt = target.closest?.('[data-ai-rm-att]');
    if (rmAtt) {
      const idx = Number(rmAtt.dataset.aiRmAtt);
      if (idx >= 0) aiState.draftAttachments.splice(idx, 1);
      renderDraftChips();
      return;
    }

    const aprBtn = target.closest?.('[data-ai-approve]');
    if (aprBtn && aiState.activeJob) {
      const approved = aprBtn.dataset.aiApprove === '1';
      await aiRequest('/api/ai/chat/approve', 'POST', {
        jobId: aiState.activeJob.id,
        approvalId: aprBtn.dataset.aprId,
        approved,
      });
      return;
    }

    const quickBtn = target.closest?.('[data-ai-quick]');
    if (quickBtn) {
      const qk = quickBtn.dataset.aiQuick;
      if (qk === 'summary') void sendChat({ quickAction: 'summary', text: '' });
      else if (qk === 'related') void sendChat({ text: '请调用检索工具查找与本文研究主题最相关的近期同类文献，并对比核心方法与指标差异。' });
      else if (qk === 'methods') void sendChat({ text: '请系统提炼本文的研究方法、关键工艺/表征参数与核心定量结果，并标注原文页码。' });
      return;
    }

    if (target.closest?.('[data-ai-open-settings]')) {
      aiState.view = 'settings';
      renderPane();
      return;
    }
    if (target.closest?.('[data-ai-back]')) {
      aiState.view = 'chat';
      renderPane();
      return;
    }

    const actBtn = target.closest?.('[data-ai-act]');
    if (actBtn) {
      const act = actBtn.dataset.aiAct;
      const pdfPath = getActivePdfPath();
      const sess = getActiveSession();
      if (act === 'close-pane') {
        void setPaneOpen(false);
      } else if (act === 'crop-page') {
        window.__agcfPdfCrop?.();
      } else if (act === 'open-settings') {
        aiState.view = 'settings';
        aiState.testResult = null;
        aiState.mineruTestResult = null;
        renderPane();
      } else if (act === 'mineru-parse' && pdfPath) {
        await ensureConfigLoaded();
        if (!aiState.config?.mineru?.hasMineruToken) {
          aiState.view = 'settings';
          aiState.mineruTestResult = '请先在此填写 MinerU v4 Token 并保存后再执行云端解析';
          renderPane();
          showToast('请先在设置中填写 MinerU v4 Token');
          return;
        }
        const forceReparse = aiState.parseStatus?.status === 'cached' || aiState.parseStatus?.status === 'done';
        const res = await aiRequest('/api/ai/mineru/parse', 'POST', { pdfPath, force: forceReparse });
        if (res?.ok) {
          aiState.parseStatus = res;
          renderPane();
          if (res.status === 'cached') {
            showToast(`已命中缓存（${res.sourceLabel || 'MinerU'}）`);
          } else {
            showToast('已提交 MinerU VLM 解析任务…');
            startMineruStatusPolling(pdfPath);
          }
        } else {
          showToast(res?.error || 'MinerU 解析启动失败');
        }
      } else if (act === 'dismiss-changed') {
        aiState.pdfChangedDismissed = true;
        renderPane();
      } else if (act === 'send') {
        void sendChat();
      } else if (act === 'quote-selection') {
        const payload = aiState.pendingChatQuote || resolveChatSelectionContext();
        if (payload) commitChatQuote(payload);
      } else if (act === 'stop' && aiState.activeJob) {
        await aiRequest('/api/ai/chat/cancel', 'POST', { jobId: aiState.activeJob.id });
      } else if (act === 'new-session' && pdfPath) {
        const curBusy = Boolean(
          aiState.activeJob &&
          (aiState.activeJob.status === 'running' || aiState.activeJob.status === 'awaiting_approval') &&
          aiState.activeJob.sessionId === sess?.id
        );
        if (sess && (!Array.isArray(sess.messages) || sess.messages.length === 0) && !curBusy) {
          paneEl.querySelector('[data-ai-el="input"]')?.focus();
          showToast('当前已是空白新对话');
          return;
        }
        aiState.inlineAction = null;
        const res = await aiRequest('/api/ai/session/new', 'POST', { pdfPath });
        if (res?.ok && res.store) {
          aiState.store = res.store;
          updateToggleCount();
          renderPane();
          showToast('已新建对话');
        }
      } else if (act === 'rename-session' && pdfPath && sess) {
        aiState.inlineAction = aiState.inlineAction?.type === 'rename-session'
          ? null
          : { type: 'rename-session', value: sess.title || '对话' };
        renderPane();
        const rInput = paneEl.querySelector('[data-ai-el="rename-input"]');
        if (rInput) { rInput.focus(); rInput.select(); }
      } else if (act === 'delete-session' && pdfPath && sess) {
        aiState.inlineAction = aiState.inlineAction?.type === 'delete-session'
          ? null
          : { type: 'delete-session' };
        renderPane();
      } else if (act === 'clear-session' && pdfPath && sess) {
        aiState.inlineAction = aiState.inlineAction?.type === 'clear-session'
          ? null
          : { type: 'clear-session' };
        renderPane();
      } else if (act === 'export-md' && pdfPath && sess) {
        const res = await aiRequest('/api/ai/session/export', 'POST', { pdfPath, sessionId: sess.id });
        if (res?.ok && res.markdown) {
          try {
            const blob = new Blob([res.markdown], { type: 'text/markdown;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = res.fileName || 'pdf_ai_chat.md';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1500);
          } catch {
            await navigator.clipboard?.writeText?.(res.markdown);
          }
          showToast('已导出对话 Markdown');
        }
      } else if (act === 'near-pages' && pdfPath && sess) {
        const cur = getCurrentPageNum();
        const total = aiState.totalPages || cur + 8;
        const a = Math.max(1, cur - 8);
        const b = Math.min(total, cur + 8);
        const range = `${a}-${b}`;
        const res = await aiRequest('/api/ai/session/range', 'POST', { pdfPath, sessionId: sess.id, pageRange: range });
        if (res?.ok && res.store) {
          aiState.store = res.store;
          renderPane();
        }
      }
      return;
    }

    // Settings actions
    if(target.closest?.('[data-ai-fetch-models]')){
      const form=readSettingsFormProfile();
      const profile=form?.profiles.find(item=>item.id===aiState.editingProfileId);
      if(!profile)return;
      aiState.config.profiles=form.profiles;
      modelCatalogs.delete(profile.id);modelCatalogSignatures.set(profile.id,modelServiceSignature(profile));
      modelCatalogLoading=profile.id;modelCatalogError='';renderPane();
      const result=await aiRequest('/api/ai/models','POST',{profile});
      modelCatalogLoading='';
      if(result.ok)modelCatalogs.set(profile.id,result.models);else modelCatalogError=result.error||'模型列表拉取失败，请重试。';
      if(aiState.view==='settings')renderPane();return;
    }
    if(target.closest?.('[data-ai-add-remote-model]')){
      const modelId=paneEl.querySelector('[data-ai-model-choice]')?.value;
      const form=readSettingsFormProfile(),profile=form?.profiles.find(item=>item.id===aiState.editingProfileId);
      if(!profile||!modelId)return;
      if(modelCatalogSignatures.get(profile.id)!==modelServiceSignature(profile)){modelCatalogError='API 配置已变化，请重新拉取模型。';modelCatalogs.delete(profile.id);renderPane();return;}
      target.closest('[data-ai-add-remote-model]').disabled=true;
      const result=await aiRequest('/api/ai/models/add','POST',{profile,modelId});
      if(result.ok){aiState.config=result.config;aiState.editingProfileId=result.profileId;aiState.testResult='已添加并启用';modelCatalogError='';}
      else modelCatalogError=result.error||'添加模型失败，请重试。';
      renderPane();return;
    }
    const presetBtn = target.closest?.('[data-ai-preset]');
    if (presetBtn && aiState.config) {
      modelCatalogError='';
      const pid = presetBtn.dataset.aiPreset;
      const preset = (aiState.config.presets || []).find((x) => x.id === pid);
      const prof = (aiState.config.profiles || []).find((x) => x.id === aiState.editingProfileId);
      if (preset && prof) {
        prof.presetId = preset.id;
        prof.protocol = preset.defaultProtocol;
        prof.apiBase = preset.defaultApiBase;
        prof.model = preset.defaultModel;
        if (!prof.label || prof.label.startsWith('未命名')) prof.label = `${preset.label} · ${preset.defaultModel}`;
        renderPane();
      }
      return;
    }

    if (target.closest?.('[data-ai-toggle-adv]')) {
      aiState.editingAdvanced = !aiState.editingAdvanced;
      renderPane();
      return;
    }

    const maxTokBtn = target.closest?.('[data-ai-maxtok]');
    if (maxTokBtn) {
      const nextVal = Number(maxTokBtn.dataset.aiMaxtok);
      const inp = paneEl.querySelector('[data-ai-set="maxTokens"]');
      if (inp && Number.isFinite(nextVal)) {
        inp.value = String(nextVal);
        const prof = (aiState.config?.profiles || []).find((x) => x.id === aiState.editingProfileId);
        if (prof) prof.maxTokens = nextVal;
        paneEl.querySelectorAll('[data-ai-maxtok]').forEach((b) => b.classList.toggle('active', b === maxTokBtn));
      }
      return;
    }

    if (target.closest?.('[data-ai-add-profile]') && aiState.config) {
      const newP = {
        id: `profile_${Date.now().toString(36)}`,
        label: '新模型配置',
        presetId: 'openai_compat',
        protocol: 'openai_chat_compat',
        apiBase: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-4o',
        reasoning: 'medium',
        temperature: 0.2,
        maxTokens: 65536,
        systemPrompt: aiState.config.defaultSystemPrompt || '',
      };
      aiState.config.profiles.push(newP);
      aiState.editingProfileId = newP.id;
      aiState.testResult = null;
      renderPane();
      return;
    }

    if (target.closest?.('[data-ai-del-profile]') && aiState.config && aiState.config.profiles.length > 1) {
      aiState.config.profiles = aiState.config.profiles.filter((x) => x.id !== aiState.editingProfileId);
      aiState.editingProfileId = aiState.config.profiles[0].id;
      const saved = await aiRequest('/api/ai/config', 'POST', {
        activeProfileId: aiState.editingProfileId,
        profiles: aiState.config.profiles,
      });
      if (saved?.ok && saved.config) aiState.config = saved.config;
      renderPane();
      return;
    }

    if (target.closest?.('[data-ai-import-zotero]')) {
      const res = await aiRequest('/api/ai/config/import-zotero', 'POST', {});
      if (res?.ok && res.config) {
        aiState.config = res.config;
        aiState.editingProfileId = res.config.activeProfileId;
        aiState.testResult = `成功复用 Zotero ${res.importedCount} 组配置并保存`;
        renderPane();
      } else {
        aiState.testResult = res?.error || '导入失败';
        renderPane();
      }
      return;
    }

    if (target.closest?.('[data-ai-test-mineru]')) {
      const form = readSettingsFormProfile();
      aiState.mineruTestResult = '正在验证 MinerU v4 Token…';
      renderPane();
      const res = await aiRequest('/api/ai/mineru/test', 'POST', { apiToken: form?.mineru?.apiToken || '' });
      if (res?.ok) {
        aiState.mineruTestResult = `鉴权成功 · ${res.latencyMs} ms · ${res.message || 'MinerU v4 可用'}`;
      } else {
        aiState.mineruTestResult = `鉴权失败：${res?.error || '未知错误'}`;
      }
      renderPane();
      return;
    }

    if (target.closest?.('[data-ai-test]')) {
      const form = readSettingsFormProfile();
      const targetProf = form?.profiles?.find((x) => x.id === aiState.editingProfileId);
      aiState.testResult = '正在测试连通性…';
      renderPane();
      const res = await aiRequest('/api/ai/test', 'POST', { profile: targetProf });
      if (res?.ok) {
        aiState.testResult = `连接成功 · ${res.latencyMs} ms · 模型 ${res.model}（支持 PDF 直传 / 图片 / 工具调用）`;
      } else {
        aiState.testResult = `连接失败：${res?.error || '未知错误'}`;
      }
      renderPane();
      return;
    }

    if (target.closest?.('[data-ai-save-cfg]')) {
      const form = readSettingsFormProfile();
      if (!form) return;
      const res = await aiRequest('/api/ai/config', 'POST', form);
      if (res?.ok && res.config) {
        aiState.config = res.config;
        aiState.testResult = '已保存并设为当前启用模型';
        showToast('AI 设置已保存');
        aiState.view = 'chat';
        renderPane();
      } else {
        aiState.testResult = res?.error || '保存失败';
        renderPane();
      }
    }
  });

  paneEl.addEventListener('change', async (e) => {
    const target = e.target;
    const pdfPath = getActivePdfPath();
    if (target.matches?.('[data-ai-el="session-select"]') && pdfPath) {
      aiState.inlineAction = null;
      const res = await aiRequest('/api/ai/session/switch', 'POST', { pdfPath, sessionId: target.value });
      if (res?.ok && res.store) {
        aiState.store = res.store;
        await loadHistoryForPdf(pdfPath);
      }
    } else if (target.matches?.('[data-ai-el="page-range"]') && pdfPath) {
      const sess = getActiveSession();
      const res = await aiRequest('/api/ai/session/range', 'POST', {
        pdfPath,
        sessionId: sess?.id,
        pageRange: target.value,
      });
      if (res?.ok && res.store) {
        aiState.store = res.store;
        renderPane();
      }
    } else if (target.matches?.('[data-ai-el="model-select"]')) {
      const res = await aiRequest('/api/ai/config', 'POST', { activeProfileId: target.value });
      if (res?.ok && res.config) aiState.config = res.config;
    } else if (target.matches?.('[data-ai-set="profileSelect"]')) {
      aiState.editingProfileId = target.value;
      modelCatalogError='';
      aiState.testResult = null;
      renderPane();
    }
  });

  paneEl.addEventListener('keydown', (e) => {
    const target = e.target;
    if (target.matches?.('[data-ai-el="input"]') && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendChat();
    } else if (target.matches?.('[data-ai-el="rename-input"]')) {
      if (e.key === 'Enter') {
        e.preventDefault();
        paneEl.querySelector('[data-ai-confirm-rename]')?.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        aiState.inlineAction = null;
        renderPane();
      }
    } else if (target.matches?.('[data-ai-el="edit-msg-input"]')) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        paneEl.querySelector('[data-ai-edit-submit]')?.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        aiState.editingMsgId = '';
        renderMessagesArea({ liveOnly: false });
      }
    }
  });

  document.addEventListener('selectionchange', () => {
    const pill = paneEl.querySelector('[data-ai-el="sel-quote-pill"]');
    if (!pill || pill.hidden) return;
    if (!resolveChatSelectionContext()) {
      hideChatQuotePill();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const pill = paneEl.querySelector('[data-ai-el="sel-quote-pill"]');
      if (pill && !pill.hidden) hideChatQuotePill();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && String(e.key || '').toLowerCase() === 'l') {
      const payload = aiState.pendingChatQuote || resolveChatSelectionContext();
      if (payload) {
        e.preventDefault();
        e.stopPropagation();
        commitChatQuote(payload);
      }
    }
  });

  toggleBtn.addEventListener('click', () => {
    if (!window.__agcfPdfAskSelection?.()) void setPaneOpen(!aiState.open);
  });

  // Resizable splitter drag
  if (splitterEl) {
    let dragging = false;
    let startX = 0;
    let startW = 380;
    let rafId = 0;
    let pendingW = 380;
    splitterEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      window.__agSplitterDragging = true;
      startX = e.clientX;
      startW = paneEl.getBoundingClientRect().width || 380;
      pendingW = startW;
      splitterEl.classList.add('dragging');
      splitterEl.setPointerCapture?.(e.pointerId);
    });
    splitterEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = startX - e.clientX;
      pendingW = startW + dx;
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          applyPaneWidth(pendingW);
        });
      }
    });
    const endDrag = async () => {
      if (!dragging) return;
      dragging = false;
      window.__agSplitterDragging = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      applyPaneWidth(pendingW);
      splitterEl.classList.remove('dragging');
      window.dispatchEvent(new CustomEvent('pdf-splitter-drag-end'));
      const finalW = Math.round(paneEl.getBoundingClientRect().width || 380);
      if (aiState.config) {
        const res = await aiRequest('/api/ai/config', 'POST', { ui: { paneWidth: finalW } });
        if (res?.ok && res.config) aiState.config = res.config;
      }
    };
    splitterEl.addEventListener('pointerup', () => void endDrag());
    splitterEl.addEventListener('pointercancel', () => void endDrag());
  }

  let lastHiddenAt = 0;
  const syncAfterResume = () => {
    if (document.hidden || !aiState.open || aiState.view !== 'chat' || !aiState.pdfPath || aiState.editingMsgId) return;
    const job = aiState.activeJob;
    if (job && (job.status === 'running' || job.status === 'awaiting_approval')) {
      renderMessagesArea({ liveOnly: true });
      return;
    }
    if (lastHiddenAt > 0 && Date.now() - lastHiddenAt > 1200) {
      lastHiddenAt = 0;
      void loadHistoryForPdf(aiState.pdfPath);
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      lastHiddenAt = Date.now();
    } else {
      syncAfterResume();
    }
  });
  window.addEventListener('focus', syncAfterResume);

  window.addEventListener('pdf-rendered', (e) => {
    const pdfPath = e?.detail?.pdfPath || getActivePdfPath();
    if (pdfPath) void loadHistoryForPdf(pdfPath);
  });

  window.pdfAiChat = {
    openSettings:async()=>{await setPaneOpen(true);aiState.view='settings';renderPane();},
    open: () => setPaneOpen(true),
    close: () => setPaneOpen(false),
    toggle: () => setPaneOpen(!aiState.open),
    renderMarkdownSafe,
    attachFromSelection: async (item) => {
      if (!item) return;
      if (!aiState.open) await setPaneOpen(true);
      if (aiState.view !== 'chat') {
        aiState.view = 'chat';
        renderPane();
      }
      const selectionLocation = inDocumentReader
        ? { startLine: item.startLine || 0, endLine: item.endLine || item.startLine || 0 }
        : { page: Number(item.page || 1) || 1 };
      const duplicate = item.kind !== 'image' && aiState.draftAttachments.some(attachment =>
        attachment.kind === 'selection' && attachment.page === selectionLocation.page &&
        attachment.startLine === selectionLocation.startLine && attachment.endLine === selectionLocation.endLine &&
        attachment.text === item.text);
      if (!duplicate) aiState.draftAttachments.push({
        kind: item.kind === 'image' ? 'image' : 'selection',
        ...selectionLocation,
        text: item.text || '',
        imageB64: item.imageB64 || '',
        note: item.note || '',
      });
      renderDraftChips();
      const inputEl = paneEl.querySelector('[data-ai-el="input"]');
      if (inputEl) {
        if (item.kind === 'image' && !inputEl.value.trim()) {
          inputEl.placeholder = '已附带区域截图（如：提取曲线均匀延伸率并生成叠加校验图）…';
        }
        inputEl.focus();
      }
    },
    getState: () => aiState,
  };

  // Boot check if PDF already rendered before script loaded
  const initialPdf = getActivePdfPath();
  if (initialPdf) void loadHistoryForPdf(initialPdf);
})();
