(function (globalScope) {
  'use strict';

  const loadedScripts = new Map();
  const loadedStyles = new Map();
  const pdfFrames = new Map(); // `${paneId}|${normKey(origPath || path)}` -> HTMLIFrameElement
  const boundPdfDocs = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
  const boundHtmlDocs = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
  const MAX_CACHED_PDF_FRAMES = 4;
  const MD_MAX_WIDTH_KEY = 'ag_wf_md_max_width_v1';
  const MD_FONT_SIZE_KEY = 'ag_wf_md_font_size_v1';
  const MD_DEFAULT_FONT_SIZE = 14;
  let mdMaxWidthPref = false;
  try { mdMaxWidthPref = localStorage.getItem(MD_MAX_WIDTH_KEY) === '1'; } catch {}
  let mdFontSizePref = MD_DEFAULT_FONT_SIZE;

  function readMdMaxWidth() {
    try {
      const v = localStorage.getItem(MD_MAX_WIDTH_KEY);
      if (v === '1') mdMaxWidthPref = true;
      else if (v === '0') mdMaxWidthPref = false;
    } catch {}
    return mdMaxWidthPref;
  }

  function loadMdFontSize() {
    try {
      const n = Number(localStorage.getItem(MD_FONT_SIZE_KEY));
      if (Number.isFinite(n) && n >= 11.5 && n <= 17) {
        mdFontSizePref = n;
        return n;
      }
    } catch {}
    return mdFontSizePref;
  }

  function applyMdFontSize(size) {
    const clamped = Math.round(Math.min(17, Math.max(11.5, Number(size) || MD_DEFAULT_FONT_SIZE)) * 2) / 2;
    mdFontSizePref = clamped;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.style.setProperty('--wf-md-font-size', `${clamped}px`);
    }
    try { localStorage.setItem(MD_FONT_SIZE_KEY, String(clamped)); } catch {}
    return clamped;
  }

  function getMdPrefs() {
    return { fontSize: loadMdFontSize(), maxWidth: readMdMaxWidth() };
  }

  function applyMdPrefs({ fontSize, maxWidth } = {}) {
    if (Number.isFinite(Number(fontSize))) {
      applyMdFontSize(Number(fontSize));
    }
    if (typeof maxWidth === 'boolean') {
      mdMaxWidthPref = maxWidth;
      try { localStorage.setItem(MD_MAX_WIDTH_KEY, maxWidth ? '1' : '0'); } catch {}
    }
  }

  applyMdFontSize(loadMdFontSize());
  const draftTexts = new Map(); // normKey -> { original, draft }
  const paneResources = new Map(); // paneId -> { mediaUrl, mediaState, resizeObserver, keydownHandler }
  const tabViewStates = new Map(); // `${paneId}|${normKey(filePath)}` -> { scrollTop, scrollLeft, ... }
  let onViewStateChangeCb = null;

  function setOnViewStateChange(fn) {
    onViewStateChangeCb = typeof fn === 'function' ? fn : null;
  }

  function notifyViewStateChange() {
    try { onViewStateChangeCb?.(); } catch {}
  }

  const SERIALIZABLE_VIEW_KEYS = [
    'scrollTop',
    'scrollLeft',
    'scrollRatio',
    'scrollMax',
    'pdfScrollTop',
    'pdfScrollLeft',
    'mediaMode',
    'mediaZoom',
    'docxZoom',
    'sheetName',
    'slideIndex',
    'textMode',
    'tocOpen',
    'expandedTables',
    'expandedMermaids',
  ];

  function exportTabViewStates(allowedKeys = null) {
    const out = {};
    let count = 0;
    for (const [k, raw] of tabViewStates.entries()) {
      if (count >= 40) break;
      if (allowedKeys && allowedKeys.size > 0 && !allowedKeys.has(k)) continue;
      if (!raw || typeof raw !== 'object') continue;
      const entry = {};
      for (const field of SERIALIZABLE_VIEW_KEYS) {
        const val = raw[field];
        if (val === undefined || val === null) continue;
        if (field === 'expandedTables' || field === 'expandedMermaids') {
          if (Array.isArray(val) && val.length > 0) entry[field] = val.slice(0, 64);
        } else {
          entry[field] = val;
        }
      }
      if (Object.keys(entry).length > 0) {
        out[k] = entry;
        count += 1;
      }
    }
    return out;
  }

  function importTabViewStates(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    tabViewStates.clear();
    for (const [rawKey, raw] of Object.entries(obj)) {
      if (!rawKey || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const sepIdx = rawKey.indexOf('|');
      const pid = sepIdx > 0 ? rawKey.slice(0, sepIdx) : 'a';
      const pathPart = sepIdx > 0 ? rawKey.slice(sepIdx + 1) : rawKey;
      const norm = getTabViewKey(pathPart, pid);
      const entry = { scrollTop: 0, scrollLeft: 0 };
      for (const field of SERIALIZABLE_VIEW_KEYS) {
        if (raw[field] !== undefined) {
          entry[field] = Array.isArray(raw[field]) ? raw[field].slice(0, 64) : raw[field];
        }
      }
      tabViewStates.set(norm, entry);
    }
  }

  function getTabViewKey(filePath, paneId = 'a') {
    return `${paneId || 'a'}|${normKey(filePath)}`;
  }

  function getOrCreateTabViewState(filePath, paneId = 'a') {
    const k = getTabViewKey(filePath, paneId);
    let st = tabViewStates.get(k);
    if (!st) {
      st = { scrollTop: 0, scrollLeft: 0 };
      tabViewStates.set(k, st);
    }
    return st;
  }

  function clearTabViewState(filePath, paneId = null) {
    const targetKey = normKey(filePath);
    if (paneId) {
      tabViewStates.delete(`${paneId}|${targetKey}`);
      return;
    }
    const suffix = `|${targetKey}`;
    for (const k of Array.from(tabViewStates.keys())) {
      if (k.endsWith(suffix)) tabViewStates.delete(k);
    }
  }

  function moveTabViewState(filePath, fromPaneId = 'a', toPaneId = 'b') {
    const fromK = getTabViewKey(filePath, fromPaneId);
    const draft=draftTexts.get(fromK);
    if(draft){draftTexts.set(getTabViewKey(filePath,toPaneId),draft);draftTexts.delete(fromK);}
    const st = tabViewStates.get(fromK);
    if (st) {
      tabViewStates.set(getTabViewKey(filePath, toPaneId), st);
      tabViewStates.delete(fromK);
    }
  }

  function savePaneViewState(paneId = 'a', docStage = null, activeTabPath = '') {
    if (!activeTabPath) return;
    const st = getOrCreateTabViewState(activeTabPath, paneId);
    if (docStage && docStage.style.display !== 'none' && docStage.clientHeight > 0) {
      const scrollEl = docStage.querySelector(
        '[data-wf-el="md-scroll"], [data-wf-el="code-wrap"], [data-wf-el="editor"], [data-wf-el="docx-stage"], [data-wf-el="xlsx-table"], [data-wf-el="media-vp"]'
      );
      if (scrollEl && scrollEl.clientHeight > 0 && scrollEl.dataset.wfRestoring !== '1') {
        const max = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        st.scrollTop = scrollEl.scrollTop || 0;
        st.scrollLeft = scrollEl.scrollLeft || 0;
        st.scrollMax = max;
        st.scrollRatio = max > 0 ? Math.min(1, Math.max(0, st.scrollTop / max)) : 0;
      }
    }
    const frame = pdfFrames.get(getTabViewKey(activeTabPath, paneId));
    if (frame) {
      try {
        const vc = frame.contentDocument?.getElementById('viewerContainer');
        if (vc) {
          st.pdfScrollTop = vc.scrollTop || 0;
          st.pdfScrollLeft = vc.scrollLeft || 0;
        }
      } catch {}
    }
  }

  function attachScrollTracker(el, tabState) {
    if (!el || !tabState) return;
    el.addEventListener(
      'scroll',
      () => {
        if (el.dataset.wfRestoring === '1' || el.clientHeight === 0) return;
        const max = Math.max(0, el.scrollHeight - el.clientHeight);
        tabState.scrollTop = el.scrollTop || 0;
        tabState.scrollLeft = el.scrollLeft || 0;
        tabState.scrollMax = max;
        tabState.scrollRatio = max > 0 ? Math.min(1, Math.max(0, tabState.scrollTop / max)) : 0;
        notifyViewStateChange();
      },
      { passive: true }
    );
  }

  function restoreScrollNow(el, tabState) {
    if (!el || !tabState) return;
    const savedTop = Number(tabState.scrollTop || 0);
    const savedLeft = Number(tabState.scrollLeft || 0);
    const savedMax = Number(tabState.scrollMax || 0);
    const savedRatio = Number(tabState.scrollRatio);
    if (savedTop <= 0 && savedLeft <= 0) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
      return;
    }

    const applyOnce = () => {
      const curMax = Math.max(0, el.scrollHeight - el.clientHeight);
      let targetTop = savedTop;
      if (savedMax > 0 && curMax > 0 && Number.isFinite(savedRatio) && Math.abs(curMax - savedMax) / Math.max(savedMax, 1) > 0.12) {
        targetTop = Math.round(Math.min(1, Math.max(0, savedRatio)) * curMax);
      } else if (curMax > 0) {
        targetTop = Math.min(curMax, savedTop);
      }
      el.scrollTop = targetTop;
      el.scrollLeft = savedLeft;
    };

    const cancelRestore = () => {
      delete el.dataset.wfRestoring;
    };
    el.addEventListener('wheel', cancelRestore, { passive: true, once: true });
    el.addEventListener('pointerdown', cancelRestore, { passive: true, once: true });

    el.dataset.wfRestoring = '1';
    applyOnce();
    requestAnimationFrame(() => {
      if (el.dataset.wfRestoring !== '1') return;
      applyOnce();
      requestAnimationFrame(() => {
        if (el.dataset.wfRestoring === '1') {
          applyOnce();
        }
        requestAnimationFrame(() => {
          delete el.dataset.wfRestoring;
        });
      });
    });
  }

  function restorePaneScrollIfReset(paneId = 'a', docStage = null, activeTabPath = '') {
    if (!activeTabPath || !docStage || docStage.style.display === 'none' || docStage.clientHeight <= 0) return;
    const st = tabViewStates.get(getTabViewKey(activeTabPath, paneId));
    if (!st || Number(st.scrollTop || 0) <= 0) return;
    const scrollEl = docStage.querySelector(
      '[data-wf-el="md-scroll"], [data-wf-el="code-wrap"], [data-wf-el="editor"], [data-wf-el="docx-stage"], [data-wf-el="xlsx-table"], [data-wf-el="media-vp"]'
    );
    if (scrollEl && scrollEl.clientHeight > 0 && scrollEl.scrollTop === 0) {
      restoreScrollNow(scrollEl, st);
    }
  }

  function getPaneRes(paneId = 'a') {
    const id = paneId || 'a';
    let res = paneResources.get(id);
    if (!res) {
      res = { mediaUrl: null, mediaState: null, resizeObserver: null, keydownHandler: null };
      paneResources.set(id, res);
    }
    return res;
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normKey(p) {
    const value=String(p||'').replace(/[\\/]+/g,'/');
    return navigator.platform.startsWith('Win')?value.toLowerCase():value;
  }

  function dirOfPath(p) {
    const s = String(p || '');
    const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return idx > 0 ? s.slice(0, idx) : '';
  }

  function joinRelPath(baseDir, relPath) {
    const r = String(relPath || '').trim();
    if (!r) return '';
    if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(r)) return r;
    const sep = baseDir.includes('\\') ? '\\' : '/';
    const baseParts = baseDir.replace(/[\\/]+$/, '').split(/[\\/]/);
    for (const seg of r.split(/[\\/]/)) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (baseParts.length > 1) baseParts.pop();
      } else {
        baseParts.push(seg);
      }
    }
    return baseParts.join(sep);
  }

  function formatBytesLocal(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function loadVendorScript(src) {
    if (loadedScripts.has(src)) return loadedScripts.get(src);
    const p = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load component: ${src}`));
      document.head.appendChild(script);
    });
    loadedScripts.set(src, p);
    return p;
  }

  function loadVendorCss(href) {
    if (loadedStyles.has(href)) return loadedStyles.get(href);
    const p = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve();
      link.onerror = () => reject(new Error(`Failed to load stylesheet: ${href}`));
      document.head.appendChild(link);
    });
    loadedStyles.set(href, p);
    return p;
  }

  async function ensureKatexLoaded() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (window.katex && typeof window.katex.renderToString === 'function') return true;
    try {
      await Promise.all([
        loadVendorCss('/lib/katex/katex.min.css'),
        loadVendorScript('/lib/katex/katex.min.js'),
      ]);
      return Boolean(window.katex && typeof window.katex.renderToString === 'function');
    } catch {
      return false;
    }
  }

  async function ensureMermaidLoaded() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (globalThis.mermaid && typeof globalThis.mermaid.render === 'function') return true;
    try {
      await loadVendorScript('/lib/mermaid.min.js');
      return Boolean(globalThis.mermaid && typeof globalThis.mermaid.render === 'function');
    } catch {
      return false;
    }
  }

  function clearNonPdfResources(stageEl, paneId = 'a') {
    getPaneRes(paneId).officeCleanup?.();getPaneRes(paneId).officeCleanup=null;
    const res = getPaneRes(paneId);
    if (res.mediaUrl) {
      try { URL.revokeObjectURL(res.mediaUrl); } catch {}
      res.mediaUrl = null;
    }
    res.mediaState = null;
    if (res.resizeObserver) {
      try { res.resizeObserver.disconnect(); } catch {}
      res.resizeObserver = null;
    }
    if (res.tableResizeObserver) {
      try { res.tableResizeObserver.disconnect(); } catch {}
      res.tableResizeObserver = null;
    }
    if (res.keydownHandler) {
      document.removeEventListener('keydown', res.keydownHandler);
      res.keydownHandler = null;
    }
    if (stageEl) stageEl.innerHTML = '';
  }

  function showDocStage(ctx) {
    if (ctx.emptyStage) ctx.emptyStage.style.display = 'none';
    if (ctx.pdfLayer) ctx.pdfLayer.classList.remove('is-visible');
    if (ctx.docStage) ctx.docStage.style.display = 'flex';
  }

  function showPdfStage(ctx) {
    if (ctx.emptyStage) ctx.emptyStage.style.display = 'none';
    if (ctx.docStage) ctx.docStage.style.display = 'none';
    if (ctx.pdfLayer) ctx.pdfLayer.classList.add('is-visible');
  }

  function flushPdfFrameReadingState(frame) {
    if (!frame) return;
    try {
      const cw = frame.contentWindow;
      if (!cw) return;
      if (typeof cw.flushReadingStateNow === 'function') {
        cw.flushReadingStateNow(true);
        return;
      }
      cw.postMessage({ type: 'ag-save-reading-state-now' }, window.location.origin);
    } catch {}
  }

  function flushAllPdfReadingStates() {
    for (const frame of pdfFrames.values()) {
      flushPdfFrameReadingState(frame);
    }
  }

  function removePdfFrame(filePath, paneId = null) {
    const targetKey = normKey(filePath);
    if (paneId) {
      const fullKey = `${paneId}|${targetKey}`;
      const frame = pdfFrames.get(fullKey);
      if (frame) {
        flushPdfFrameReadingState(frame);
        try { frame.remove(); } catch {}
        pdfFrames.delete(fullKey);
      }
      return;
    }
    const suffix = `|${targetKey}`;
    for (const [k, frame] of Array.from(pdfFrames.entries())) {
      if (k.endsWith(suffix)) {
        flushPdfFrameReadingState(frame);
        try { frame.remove(); } catch {}
        pdfFrames.delete(k);
      }
    }
  }

  function clearPanePdfFrames(paneId = 'a') {
    const prefix = `${paneId}|`;
    for (const [k, frame] of Array.from(pdfFrames.entries())) {
      if (k.startsWith(prefix)) {
        flushPdfFrameReadingState(frame);
        try { frame.remove(); } catch {}
        pdfFrames.delete(k);
      }
    }
  }

  function parseSvgIntrinsicSize(svgText) {
    const vbMatch = svgText.match(/viewBox\s*=\s*["']\s*[+-]?\d*\.?\d+[\s,]+[+-]?\d*\.?\d+[\s,]+([+-]?\d*\.?\d+)[\s,]+([+-]?\d*\.?\d+)/i);
    if (vbMatch) {
      const w = Number(vbMatch[1]);
      const h = Number(vbMatch[2]);
      if (w > 0 && h > 0) return { w, h };
    }
    const wMatch = svgText.match(/<svg[^>]*\bwidth\s*=\s*["']\s*(\d*\.?\d+)/i);
    const hMatch = svgText.match(/<svg[^>]*\bheight\s*=\s*["']\s*(\d*\.?\d+)/i);
    if (wMatch && hMatch) {
      const w = Number(wMatch[1]);
      const h = Number(hMatch[1]);
      if (w > 0 && h > 0) return { w, h };
    }
    return null;
  }

  async function fetchFileBuffer(tab, ctx) {
    if (tab.memoryBuffer) {
      return { buf: tab.memoryBuffer, contentType: '' };
    }
    const qs = new URLSearchParams({
      path: tab.path,
      workspaceUris: JSON.stringify(ctx.getWorkspaceUris()),
      t: String(Date.now()),
    });
    const res = await ctx.fetchFn(`/api/wf/file?${qs.toString()}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || `Failed to read file (HTTP ${res.status})`);
    }
    const contentType = res.headers.get('content-type') || '';
    const buf = await res.arrayBuffer();
    return { buf, contentType };
  }

  function renderPdfTab(tab, ctx) {
    const paneId = ctx.paneId || 'a';
    clearNonPdfResources(ctx.docStage, paneId);
    showPdfStage(ctx);

    const prefix = `${paneId}|`;
    const k = `${prefix}${normKey(tab.origPath || tab.path)}`;
    for (const [key, frame] of pdfFrames.entries()) {
      if (key.startsWith(prefix)) {
        frame.classList.toggle('active', key === k);
      }
    }

    let frame = pdfFrames.get(k);
    const buildSrc = (restoreMode = 'prompt') => {
      const theme = document.documentElement.getAttribute('data-theme') || 'light';
      return `/pdfjs/web/viewer.html?file=&localPath=${encodeURIComponent(tab.path)}&viewId=${encodeURIComponent(paneId)}&token=${encodeURIComponent(new URLSearchParams(location.search).get('token')||'')}`;
    };

    if (!frame) {
      if (pdfFrames.size >= MAX_CACHED_PDF_FRAMES) {
        let oldestKey = null;
        let oldestTs = Infinity;
        for (const [fk, fEl] of pdfFrames.entries()) {
          if (fEl.classList.contains('active') || fEl.contentWindow?.__agcfPdf?.isDirty()) continue;
          const ts = Number(fEl.dataset.wfLastUsed || 0);
          if (ts < oldestTs) {
            oldestTs = ts;
            oldestKey = fk;
          }
        }
        if (oldestKey) {
          const evictedFrame = pdfFrames.get(oldestKey);
          flushPdfFrameReadingState(evictedFrame);
          try { evictedFrame?.remove(); } catch {}
          pdfFrames.delete(oldestKey);
        }
      }
      frame = document.createElement('iframe');
      frame.className = 'wf-pdf-frame active';
      frame.setAttribute('title', `PDF Reviewer - ${tab.name || tab.path}`);
      frame.addEventListener('load', () => {
        globalThis.WorkspaceFilesTheme?.syncHostThemeToFrame?.(frame);
        try {
          const doc = frame.contentDocument;
          if (doc && (!boundPdfDocs || !boundPdfDocs.has(doc))) {
            if (boundPdfDocs) boundPdfDocs.add(doc);
            doc.addEventListener(
              'pointerdown',
              () => {
                try {
                  window.postMessage({ type: 'wf-frame-interact', suppressMs: 2500, forceSuppress: true }, window.location.origin);
                } catch {}
              },
              true
            );
            doc.addEventListener(
              'mouseup',
              () => {
                try {
                  window.postMessage({ type: 'wf-suppress-popover', ms: 1500, force: true }, window.location.origin);
                } catch {}
              },
              true
            );
            doc.addEventListener(
              'selectionchange',
              () => {
                try {
                  const sel = doc.defaultView?.getSelection?.();
                  if (sel && !sel.isCollapsed && sel.toString().trim()) {
                    window.postMessage({ type: 'wf-suppress-popover', ms: 1500, force: false }, window.location.origin);
                  }
                } catch {}
              },
              true
            );
          }
        } catch {}
      });
      const initRestore = tab._pdfRestoreMode || 'prompt';
      if (tab._pdfRestoreMode) delete tab._pdfRestoreMode;
      frame.src = buildSrc(initRestore);
      ctx.pdfLayer.appendChild(frame);
      pdfFrames.set(k, frame);
    } else {
      globalThis.WorkspaceFilesTheme?.syncHostThemeToFrame?.(frame);
      const st = tabViewStates.get(getTabViewKey(tab.origPath || tab.path, paneId));
      if (st && Number.isFinite(st.pdfScrollTop) && st.pdfScrollTop > 4) {
        requestAnimationFrame(() => {
          try {
            const vc = frame.contentDocument?.getElementById('viewerContainer');
            if (vc && Math.abs(vc.scrollTop - st.pdfScrollTop) > 4) {
              vc.scrollTop = st.pdfScrollTop;
              vc.scrollLeft = st.pdfScrollLeft || 0;
            }
          } catch {}
        });
      }
    }
    if(!frame.__agcfDirtyTimer){
      frame.__agcfDirtyTimer=setInterval(()=>{
        if(!frame.isConnected){clearInterval(frame.__agcfDirtyTimer);return;}
        ctx.setDirty(tab.path,Boolean(frame.contentWindow?.__agcfPdf?.isDirty()));
      },500);
    }
    frame.dataset.wfLastUsed = String(Date.now());

    const revealTarget = tab.origPath || tab.path;
    const setSubMeta = (meta) => {
      if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta(meta);
      else if (ctx.subbarInfo) ctx.subbarInfo.textContent = meta || (tab.relPath || tab.path);
    };
    setSubMeta(tab.origPath ? 'Converted PDF' : '');
    ctx.subbarControls.innerHTML = `
      <button type="button" class="wf-btn" data-wf-el="pdf-reveal">Reveal</button>
      <button type="button" class="wf-btn" data-wf-el="pdf-default">Open External</button>
      <button type="button" class="wf-btn" data-wf-el="pdf-reload">Reload PDF</button>
    `;
    ctx.subbarControls.querySelector('[data-wf-el="pdf-reveal"]')?.addEventListener('click', () => ctx.revealPath(revealTarget));
    ctx.subbarControls.querySelector('[data-wf-el="pdf-default"]')?.addEventListener('click', () => ctx.openDefault(revealTarget));
    ctx.subbarControls.querySelector('[data-wf-el="pdf-reload"]')?.addEventListener('click', () => {
      flushPdfFrameReadingState(frame);
      if(frame.contentWindow?.__agcfPdf?.isDirty()&&!confirm('当前 PDF 有未保存批注，确定重新加载？'))return;
      frame.src = buildSrc('auto');
    });
  }

  function reloadPdfTab(tab, paneId = 'a') {
    if (!tab?.path) return false;
    const prefix = `${paneId || 'a'}|`;
    const k = `${prefix}${normKey(tab.origPath || tab.path)}`;
    const frame = pdfFrames.get(k);
    if (!frame) return false;
    flushPdfFrameReadingState(frame);
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    frame.src = `/pdfjs/web/viewer.html?file=&localPath=${encodeURIComponent(tab.path)}&viewId=${encodeURIComponent(paneId)}&token=${encodeURIComponent(new URLSearchParams(location.search).get('token')||'')}`;
    return true;
  }

  async function renderLegacyOfficeTab(tab, ctx) {
    const paneId = ctx.paneId || 'a';
    clearNonPdfResources(ctx.docStage, paneId);
    showDocStage(ctx);
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Converting via Office…');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Converting legacy Office via local COM…`;
    ctx.subbarControls.innerHTML = `<button type="button" class="wf-btn" data-wf-el="legacy-default">Open External</button>`;
    ctx.subbarControls.querySelector('[data-wf-el="legacy-default"]')?.addEventListener('click', () => ctx.openDefault(tab.path));
    ctx.docStage.innerHTML = `
      <div class="wf-empty">
        Converting <code>${escapeHtml(tab.name)}</code> to PDF via local Microsoft Office…<br>
        <span style="font-size:12px;color:var(--wf-muted);">(Session cached up to 100 MB; automatically cleaned on exit)</span>
      </div>`;

    if (tab.convertedPdfPath) {
      renderPdfTab({ ...tab, path: tab.convertedPdfPath, origPath: tab.path }, ctx);
      return;
    }

    const res = await ctx.apiPostJson('/api/wf/convert-legacy-office', {
      path: tab.path,
      workspaceUris: ctx.getWorkspaceUris(),
    });
    if (!ctx.isCurrentTab(tab)) return;
    if (!res?.ok || !res?.pdfPath) {
      throw new Error(res?.error || 'Legacy Office conversion failed');
    }
    tab.convertedPdfPath = res.pdfPath;
    renderPdfTab({ ...tab, path: res.pdfPath, origPath: tab.path }, ctx);
  }

  async function renderMediaTab(tab, ctx) {
    const paneId = ctx.paneId || 'a';
    const pRes = getPaneRes(paneId);
    if(/\.(mp4|webm|mp3|wav|ogg|m4a)$/i.test(tab.path)){
      clearNonPdfResources(ctx.docStage,paneId);showDocStage(ctx);
      const {buf,contentType}=await fetchFileBuffer(tab,ctx);if(!ctx.isCurrentTab(tab))return;
      const media=document.createElement(/\.(mp4|webm)$/i.test(tab.path)?'video':'audio');
      const url=URL.createObjectURL(new Blob([buf],{type:contentType}));pRes.mediaUrl=url;
      media.controls=true;media.preload='metadata';media.src=url;media.style.cssText='max-width:100%;max-height:100%;margin:auto';ctx.docStage.append(media);return;
    }
    const isSvg = (tab.ext || '').toLowerCase() === '.svg';

    const existingVp = ctx.docStage.querySelector('[data-wf-el="media-vp"]');
    const existingImg = ctx.docStage.querySelector('[data-wf-el="media-img"]');
    if (tab._inPlaceRefresh && existingVp && existingImg && pRes.mediaState) {
      const { buf, contentType } = await fetchFileBuffer(tab, ctx);
      if (!ctx.isCurrentTab(tab)) return;
      const mime = isSvg ? 'image/svg+xml' : (contentType || 'image/png');
      let intrinsic = null;
      if (isSvg) {
        const svgText = new TextDecoder('utf-8').decode(buf);
        intrinsic = parseSvgIntrinsicSize(svgText);
      }
      const blob = new Blob([buf], { type: mime });
      const newUrl = URL.createObjectURL(blob);
      const probe = new Image();
      try {
        await new Promise((resolve, reject) => {
          probe.onload = resolve;
          probe.onerror = () => reject(new Error('Image decoding failed'));
          probe.src = newUrl;
        });
      } catch (err) {
        try { URL.revokeObjectURL(newUrl); } catch {}
        throw err;
      }
      if (!ctx.isCurrentTab(tab)) {
        try { URL.revokeObjectURL(newUrl); } catch {}
        return;
      }

      const prevUrl = pRes.mediaUrl;
      const ms = pRes.mediaState;
      const tabState = getOrCreateTabViewState(tab.path, paneId);
      const savedScrollL = existingVp.scrollLeft;
      const savedScrollT = existingVp.scrollTop;

      existingImg.src = newUrl;
      pRes.mediaUrl = newUrl;
      if (prevUrl && prevUrl !== newUrl) {
        try { URL.revokeObjectURL(prevUrl); } catch {}
      }

      ms.natW = (isSvg && intrinsic?.w) ? intrinsic.w : (probe.naturalWidth || ms.natW || 800);
      ms.natH = (isSvg && intrinsic?.h) ? intrinsic.h : (probe.naturalHeight || ms.natH || 600);
      if (typeof ms.refreshAfterSwap === 'function') {
        ms.refreshAfterSwap(savedScrollL, savedScrollT, tabState, ctx);
      }
      return;
    }

    clearNonPdfResources(ctx.docStage, paneId);
    showDocStage(ctx);
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Loading image…');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Loading image…`;
    ctx.subbarControls.innerHTML = '';

    const { buf, contentType } = await fetchFileBuffer(tab, ctx);
    if (!ctx.isCurrentTab(tab)) return;

    const mime = isSvg ? 'image/svg+xml' : (contentType || 'image/png');
    let intrinsic = null;
    if (isSvg) {
      const svgText = new TextDecoder('utf-8').decode(buf);
      intrinsic = parseSvgIntrinsicSize(svgText);
    }

    const blob = new Blob([buf], { type: mime });
    const url = URL.createObjectURL(blob);
    pRes.mediaUrl = url;

    ctx.docStage.innerHTML = `
      <div class="wf-media-stage-wrap">
        <div class="wf-media-viewport bg-checker" data-wf-el="media-vp">
          <div class="wf-media-frame" data-wf-el="media-frame">
            <img class="wf-media-img" data-wf-el="media-img" src="${url}" alt="${escapeHtml(tab.name)}" />
          </div>
        </div>
        <button type="button" class="wf-media-nav-btn prev" data-wf-el="media-stage-prev" title="上一张 (← / 小键盘4)" aria-label="Previous image" style="display:none;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <button type="button" class="wf-media-nav-btn next" data-wf-el="media-stage-next" title="下一张 (→ / 小键盘6)" aria-label="Next image" style="display:none;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
        </button>
      </div>`;

    const vp = ctx.docStage.querySelector('[data-wf-el="media-vp"]');
    const img = ctx.docStage.querySelector('[data-wf-el="media-img"]');
    const stagePrevBtn = ctx.docStage.querySelector('[data-wf-el="media-stage-prev"]');
    const stageNextBtn = ctx.docStage.querySelector('[data-wf-el="media-stage-next"]');
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Image decoding failed'));
    });
    if (!ctx.isCurrentTab(tab)) return;

    const natW = (isSvg && intrinsic?.w) ? intrinsic.w : (img.naturalWidth || 800);
    const natH = (isSvg && intrinsic?.h) ? intrinsic.h : (img.naturalHeight || 600);
    const tabState = getOrCreateTabViewState(tab.path, paneId);
    const ms = { natW, natH, zoom: 1, mode: 'fit', checker: true };
    pRes.mediaState = ms;

    const computeFitZoom = () => {
      const availW = Math.max(160, vp.clientWidth - 40);
      const availH = Math.max(160, vp.clientHeight - 40);
      const fit = Math.min(availW / ms.natW, availH / ms.natH);
      return isSvg ? Math.min(6, Math.max(0.1, fit * 0.94)) : Math.min(2.5, Math.max(0.1, fit * 0.96));
    };

    const applyMediaZoom = (nextZoom, modeLabel, anchorClientPt = true, targetCtx = ctx) => {
      const vpRect = vp.getBoundingClientRect();
      let relX = vp.clientWidth / 2;
      let relY = vp.clientHeight / 2;
      if (anchorClientPt && typeof anchorClientPt === 'object' && Number.isFinite(anchorClientPt.clientX)) {
        relX = Math.max(0, Math.min(vp.clientWidth, anchorClientPt.clientX - vpRect.left));
        relY = Math.max(0, Math.min(vp.clientHeight, anchorClientPt.clientY - vpRect.top));
      }
      const prevCX = vp.scrollWidth > vp.clientWidth ? (vp.scrollLeft + relX) / vp.scrollWidth : 0.5;
      const prevCY = vp.scrollHeight > vp.clientHeight ? (vp.scrollTop + relY) / vp.scrollHeight : 0.5;

      ms.mode = modeLabel;
      ms.zoom = Math.max(0.1, Math.min(8, nextZoom));
      tabState.mediaMode = ms.mode;
      tabState.mediaZoom = ms.zoom;
      if (anchorClientPt) notifyViewStateChange();
      const dispW = Math.max(24, Math.round(ms.natW * ms.zoom));
      const dispH = Math.max(24, Math.round(ms.natH * ms.zoom));
      img.style.width = `${dispW}px`;
      img.style.height = `${dispH}px`;

      const overflow = dispW + 32 > vp.clientWidth || dispH + 32 > vp.clientHeight;
      vp.classList.toggle('is-overflow', overflow);

      if (anchorClientPt && overflow) {
        vp.scrollLeft = Math.max(0, Math.round(prevCX * vp.scrollWidth - relX));
        vp.scrollTop = Math.max(0, Math.round(prevCY * vp.scrollHeight - relY));
      }

      const pct = `${Math.round(ms.zoom * 100)}%`;
      const meta = `${Math.round(ms.natW)}×${Math.round(ms.natH)}${isSvg ? ' (Vector)' : ''} · ${pct}`;
      const activeCtx = targetCtx || ctx;
      if (typeof activeCtx.setSubbarMeta === 'function') activeCtx.setSubbarMeta(meta);
      else activeCtx.subbarInfo.textContent = `${tab.relPath || tab.name} · ${meta}`;
      const zoomSpan = activeCtx.subbarControls.querySelector('[data-wf-el="zoom-label"]');
      if (zoomSpan) zoomSpan.textContent = ms.mode === 'fit' ? `Fit (${pct})` : pct;
    };

    ctx.subbarControls.innerHTML = `
      <span data-wf-el="media-sib-slot" style="display:none;align-items:center;gap:2px;"></span>
      <button type="button" class="wf-btn" data-wf-el="zoom-out">-</button>
      <span data-wf-el="zoom-label" style="font-size:11px;min-width:64px;text-align:center;">Fit</span>
      <button type="button" class="wf-btn" data-wf-el="zoom-in">+</button>
      <button type="button" class="wf-btn" data-wf-el="zoom-fit">Fit</button>
      <button type="button" class="wf-btn" data-wf-el="zoom-1x">1:1</button>
      <button type="button" class="wf-btn active" data-wf-el="bg-toggle">Grid</button>
    `;

    const initZoom = (tabState.mediaMode === 'manual' && Number(tabState.mediaZoom) > 0) ? Number(tabState.mediaZoom) : computeFitZoom();
    const initMode = (tabState.mediaMode === 'manual' && Number(tabState.mediaZoom) > 0) ? 'manual' : 'fit';
    applyMediaZoom(initZoom, initMode, false);
    ms.refreshAfterSwap = (savedScrollL, savedScrollT, ts, nextCtx) => {
      const nextZoom = ms.mode === 'fit' ? computeFitZoom() : ms.zoom;
      applyMediaZoom(nextZoom, ms.mode, false, nextCtx);
      requestAnimationFrame(() => {
        vp.scrollLeft = savedScrollL;
        vp.scrollTop = savedScrollT;
        if (ts) {
          ts.scrollLeft = savedScrollL;
          ts.scrollTop = savedScrollT;
        }
      });
    };
    attachScrollTracker(vp, tabState);
    restoreScrollNow(vp, tabState);

    let siblings = typeof ctx.getSiblingMedia === 'function' ? ctx.getSiblingMedia(tab.path) : [];
    let sibIdx = siblings.findIndex((s) => normKey(s.path) === normKey(tab.path));

    const openSibling = (delta) => {
      if (siblings.length <= 1 || sibIdx < 0) return;
      const next = siblings[(sibIdx + delta + siblings.length) % siblings.length];
      if (!next?.path) return;
      if (typeof ctx.switchSiblingMedia === 'function') {
        void ctx.switchSiblingMedia(tab.path, next.path);
      } else {
        void ctx.openLocalInput(next.path);
      }
    };

    const mountSiblingControls = (list) => {
      siblings = Array.isArray(list) ? list : [];
      sibIdx = siblings.findIndex((s) => normKey(s.path) === normKey(tab.path));
      const hasMulti = siblings.length > 1 && sibIdx >= 0;
      const sibSlot = ctx.subbarControls.querySelector('[data-wf-el="media-sib-slot"]');
      if (sibSlot) {
        if (hasMulti) {
          sibSlot.style.display = 'inline-flex';
          sibSlot.innerHTML = `
            <button type="button" class="wf-btn" data-wf-el="media-prev" title="上一张 (← / 小键盘4)">←</button>
            <span class="wf-sib-count">${sibIdx + 1} / ${siblings.length}</span>
            <button type="button" class="wf-btn" data-wf-el="media-next" title="下一张 (→ / 小键盘6)">→</button>
          `;
          sibSlot.querySelector('[data-wf-el="media-prev"]')?.addEventListener('click', () => openSibling(-1));
          sibSlot.querySelector('[data-wf-el="media-next"]')?.addEventListener('click', () => openSibling(1));
        } else {
          sibSlot.style.display = 'none';
          sibSlot.innerHTML = '';
        }
      }
      if (stagePrevBtn) stagePrevBtn.style.display = hasMulti ? 'inline-flex' : 'none';
      if (stageNextBtn) stageNextBtn.style.display = hasMulti ? 'inline-flex' : 'none';
    };

    stagePrevBtn?.addEventListener('click', (e) => { e.stopPropagation(); openSibling(-1); });
    stageNextBtn?.addEventListener('click', (e) => { e.stopPropagation(); openSibling(1); });

    mountSiblingControls(siblings);
    if ((siblings.length <= 1 || sibIdx < 0) && typeof ctx.getSiblingMediaAsync === 'function' && !tab.isMemory) {
      void ctx.getSiblingMediaAsync(tab.path).then((resolvedList) => {
        if (!ctx.isCurrentTab(tab)) return;
        if (Array.isArray(resolvedList) && resolvedList.length > 1) {
          mountSiblingControls(resolvedList);
        }
      });
    }

    pRes.keydownHandler = (e) => {
      if (siblings.length <= 1 || sibIdx < 0) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return;
      if (typeof ctx.isActivePane === 'function' && !ctx.isActivePane()) return;
      if (!ctx.isCurrentTab(tab)) return;
      if (e.key === 'ArrowLeft' || e.code === 'ArrowLeft' || e.code === 'Numpad4') {
        e.preventDefault();
        openSibling(-1);
      } else if (e.key === 'ArrowRight' || e.code === 'ArrowRight' || e.code === 'Numpad6') {
        e.preventDefault();
        openSibling(1);
      }
    };
    document.addEventListener('keydown', pRes.keydownHandler);

    ctx.subbarControls.querySelector('[data-wf-el="zoom-out"]')?.addEventListener('click', () => applyMediaZoom(ms.zoom / 1.2, 'manual', true));
    ctx.subbarControls.querySelector('[data-wf-el="zoom-in"]')?.addEventListener('click', () => applyMediaZoom(ms.zoom * 1.2, 'manual', true));
    ctx.subbarControls.querySelector('[data-wf-el="zoom-fit"]')?.addEventListener('click', () => applyMediaZoom(computeFitZoom(), 'fit', false));
    ctx.subbarControls.querySelector('[data-wf-el="zoom-1x"]')?.addEventListener('click', () => applyMediaZoom(1, 'manual', true));
    ctx.subbarControls.querySelector('[data-wf-el="bg-toggle"]')?.addEventListener('click', (e) => {
      ms.checker = !ms.checker;
      vp.classList.toggle('bg-checker', ms.checker);
      e.target.classList.toggle('active', ms.checker);
      e.target.textContent = ms.checker ? 'Grid' : 'Solid';
    });

    img.addEventListener('dblclick', (e) => {
      if (ms.mode === 'fit') applyMediaZoom(1, 'manual', e);
      else applyMediaZoom(computeFitZoom(), 'fit', false);
    });

    vp.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.002);
      applyMediaZoom(ms.zoom * factor, 'manual', { clientX: e.clientX, clientY: e.clientY });
    }, { passive: false });

    let panning = false;
    let panX = 0;
    let panY = 0;
    let startL = 0;
    let startT = 0;
    vp.addEventListener('pointerdown', (e) => {
      if (vp.scrollWidth <= vp.clientWidth && vp.scrollHeight <= vp.clientHeight) return;
      panning = true;
      panX = e.clientX;
      panY = e.clientY;
      startL = vp.scrollLeft;
      startT = vp.scrollTop;
      vp.setPointerCapture?.(e.pointerId);
    });
    vp.addEventListener('pointermove', (e) => {
      if (!panning) return;
      vp.scrollLeft = startL - (e.clientX - panX);
      vp.scrollTop = startT - (e.clientY - panY);
    });
    const stopPan = () => { panning = false; };
    vp.addEventListener('pointerup', stopPan);
    vp.addEventListener('pointercancel', stopPan);

    const ro = new ResizeObserver(() => {
      if (pRes.mediaState !== ms) {
        ro.disconnect();
        return;
      }
      if (ms.mode === 'fit') applyMediaZoom(computeFitZoom(), 'fit', false);
    });
    ro.observe(vp);
    pRes.resizeObserver = ro;
  }

  async function renderDocxPreview(tab, ctx) {
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Loading Word engine…');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Loading Word engine…`;
    await loadVendorScript('/lib/jszip.min.js');
    await loadVendorScript('/lib/docx-preview.min.js');
    const { buf } = await fetchFileBuffer(tab, ctx);
    if (!ctx.isCurrentTab(tab)) return;

    const tabState = getOrCreateTabViewState(tab.path, ctx.paneId || 'a');
    ctx.docStage.innerHTML = `<div class="wf-docx-stage" data-wf-el="docx-stage"><div class="wf-docx-inner" data-wf-el="docx-inner"></div></div>`;
    const docxStageEl = ctx.docStage.querySelector('[data-wf-el="docx-stage"]');
    const target = ctx.docStage.querySelector('[data-wf-el="docx-inner"]');
    await window.docx.renderAsync(buf, target, null, {
      className: 'docx',
      inWrapper: true,
      ignoreWidth: false,
    });
    if (!ctx.isCurrentTab(tab)) return;

    let zoom = Number(tabState.docxZoom || 1);
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Word Document');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Word Document`;
    ctx.subbarControls.innerHTML = `
      <button type="button" class="wf-btn" data-wf-el="docx-out">-</button>
      <span data-wf-el="docx-pct" style="font-size:11px;min-width:44px;text-align:center;">${Math.round(zoom * 100)}%</span>
      <button type="button" class="wf-btn" data-wf-el="docx-in">+</button>
    `;
    const applyZoom = (next, notify = true) => {
      zoom = Math.max(0.6, Math.min(2.0, next));
      tabState.docxZoom = zoom;
      target.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
      const el = ctx.subbarControls.querySelector('[data-wf-el="docx-pct"]');
      if (el) el.textContent = `${Math.round(zoom * 100)}%`;
      if (notify) notifyViewStateChange();
    };
    if (zoom !== 1) applyZoom(zoom, false);
    ctx.subbarControls.querySelector('[data-wf-el="docx-out"]')?.addEventListener('click', () => applyZoom(zoom - 0.1));
    ctx.subbarControls.querySelector('[data-wf-el="docx-in"]')?.addEventListener('click', () => applyZoom(zoom + 0.1));
    attachScrollTracker(docxStageEl, tabState);
    restoreScrollNow(docxStageEl, tabState);
  }

  async function renderXlsxPreview(tab, ctx) {
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Loading spreadsheet engine…');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Loading spreadsheet engine…`;
    await loadVendorScript('/lib/xlsx.full.min.js');
    const { buf } = await fetchFileBuffer(tab, ctx);
    if (!ctx.isCurrentTab(tab)) return;

    const ext = (tab.ext || '').toLowerCase();
    let wb;
    if (ext === '.csv') {
      const text = new TextDecoder('utf-8').decode(buf);
      wb = window.XLSX.read(text, { type: 'string', raw: false });
    } else {
      wb = window.XLSX.read(new Uint8Array(buf), { type: 'array' });
    }

    const sheets = wb.SheetNames || [];
    if (!sheets.length) {
      ctx.docStage.innerHTML = '<div class="wf-empty">No sheets found in workbook</div>';
      return;
    }

    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta(`${sheets.length} sheet(s)`);
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · ${sheets.length} sheet(s)`;
    ctx.subbarControls.innerHTML = '';
    ctx.docStage.innerHTML = `
      <div class="wf-xlsx-wrap">
        <div class="wf-xlsx-sheets" data-wf-el="xlsx-sheets"></div>
        <div class="wf-xlsx-table-wrap" data-wf-el="xlsx-table"></div>
      </div>`;

    const tabState = getOrCreateTabViewState(tab.path, ctx.paneId || 'a');
    const tabsEl = ctx.docStage.querySelector('[data-wf-el="xlsx-sheets"]');
    const tableEl = ctx.docStage.querySelector('[data-wf-el="xlsx-table"]');
    const drawSheet = (name, notify = true) => {
      tabState.sheetName = name;
      tabsEl.querySelectorAll('.wf-sheet-tab').forEach((b) => b.classList.toggle('active', b.dataset.sheet === name));
      tableEl.innerHTML = window.XLSX.utils.sheet_to_html(wb.Sheets[name], { editable: false });
      if (notify) notifyViewStateChange();
    };

    tabsEl.innerHTML = sheets.map((s) => `<button type="button" class="wf-sheet-tab" data-sheet="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('');
    tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest?.('[data-sheet]');
      if (btn) drawSheet(btn.dataset.sheet, true);
    });
    const initialSheet = (tabState.sheetName && sheets.includes(tabState.sheetName)) ? tabState.sheetName : sheets[0];
    drawSheet(initialSheet, false);
    attachScrollTracker(tableEl, tabState);
    restoreScrollNow(tableEl, tabState);
  }

  async function renderPptxPreview(tab, ctx) {
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Loading slides engine…');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Loading slides engine…`;
    await loadVendorScript('/lib/jszip.min.js');
    if (typeof window.Chart === 'undefined') {
      window.Chart = function () { return { destroy() {}, update() {} }; };
    }
    if (window.PptxViewJS && typeof window.PptxViewJS.PPTXViewer !== 'function') {
      try { delete window.PptxViewJS; } catch { window.PptxViewJS = undefined; }
    }
    await loadVendorScript('/lib/PptxViewJS.min.js');

    const { buf } = await fetchFileBuffer(tab, ctx);
    if (!ctx.isCurrentTab(tab)) return;

    ctx.docStage.innerHTML = `<div class="wf-pptx-stage" data-wf-el="pptx-stage"><canvas class="wf-pptx-canvas" data-wf-el="pptx-canvas"></canvas></div>`;
    const stageEl = ctx.docStage.querySelector('[data-wf-el="pptx-stage"]');
    const canvas = ctx.docStage.querySelector('[data-wf-el="pptx-canvas"]');
    const viewer = new window.PptxViewJS.PPTXViewer({ canvas, autoChartRerenderDelayMs: 0 });
    await viewer.loadFile(buf);
    if (!ctx.isCurrentTab(tab)) return;

    const tabState = getOrCreateTabViewState(tab.path, ctx.paneId || 'a');
    const slideSize = viewer.presentation?.slideSize || { cx: 16, cy: 9 };
    const aspect = (Number(slideSize.cx) > 0 && Number(slideSize.cy) > 0) ? Number(slideSize.cx) / Number(slideSize.cy) : 16 / 9;
    const total = viewer.getSlideCount();
    let zoom = 1;
    let fitW = 640;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

    const measureFit = () => {
      const aw = Math.max(280, stageEl.clientWidth - 36);
      const ah = Math.max(200, stageEl.clientHeight - 36);
      fitW = Math.max(280, Math.min(aw, ah * aspect));
    };

    const drawSlide = async (nextZoom = zoom) => {
      zoom = Math.max(0.6, Math.min(3, nextZoom));
      const lw = Math.round(fitW * zoom);
      const lh = Math.round(lw / aspect);
      canvas.style.width = `${lw}px`;
      canvas.style.height = `${lh}px`;
      canvas.width = Math.max(1, Math.round(lw * dpr));
      canvas.height = Math.max(1, Math.round(lh * dpr));
      await viewer.render(canvas);
      const curIdx = viewer.getCurrentSlideIndex();
      tabState.slideIndex = curIdx;
      const cur = curIdx + 1;
      if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta(`Slide ${cur} / ${total}`);
      else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Slide ${cur} / ${total}`;
      const lbl = ctx.subbarControls.querySelector('[data-wf-el="pptx-lbl"]');
      if (lbl) lbl.textContent = `${cur} / ${total}`;
    };

    ctx.subbarControls.innerHTML = `
      <button type="button" class="wf-btn" data-wf-el="pptx-prev">Prev</button>
      <span data-wf-el="pptx-lbl" style="font-size:11px;min-width:46px;text-align:center;">1 / ${total}</span>
      <button type="button" class="wf-btn" data-wf-el="pptx-next">Next</button>
      <button type="button" class="wf-btn" data-wf-el="pptx-out">-</button>
      <button type="button" class="wf-btn" data-wf-el="pptx-fit">Fit</button>
      <button type="button" class="wf-btn" data-wf-el="pptx-in">+</button>
    `;

    measureFit();
    if (Number.isInteger(tabState.slideIndex) && tabState.slideIndex > 0 && tabState.slideIndex < total && typeof viewer.goToSlide === 'function') {
      try { await viewer.goToSlide(tabState.slideIndex); } catch {}
    }
    await drawSlide(1);

    ctx.subbarControls.querySelector('[data-wf-el="pptx-prev"]')?.addEventListener('click', async () => {
      await viewer.previousSlide();
      await drawSlide(zoom);
      notifyViewStateChange();
    });
    ctx.subbarControls.querySelector('[data-wf-el="pptx-next"]')?.addEventListener('click', async () => {
      await viewer.nextSlide();
      await drawSlide(zoom);
      notifyViewStateChange();
    });
    ctx.subbarControls.querySelector('[data-wf-el="pptx-out"]')?.addEventListener('click', () => void drawSlide(zoom / 1.2));
    ctx.subbarControls.querySelector('[data-wf-el="pptx-in"]')?.addEventListener('click', () => void drawSlide(zoom * 1.2));
    ctx.subbarControls.querySelector('[data-wf-el="pptx-fit"]')?.addEventListener('click', () => {
      measureFit();
      void drawSlide(1);
    });
  }

  async function renderOfficeTab(tab, ctx) {
    if(/\.(docx|pptx)$/i.test(tab.path)&&window.__agcfOfficePreview){
      const paneId=ctx.paneId||'a';clearNonPdfResources(ctx.docStage,paneId);showDocStage(ctx);
      const container=document.createElement('div');container.style.cssText='height:100%;width:100%;min-height:0';container.setAttribute('data-agcf-office','');ctx.docStage.append(container);
      const release=await window.__agcfOfficePreview(container,tab.path);
      if(!ctx.isCurrentTab(tab)){release?.();return;}
      getPaneRes(paneId).officeCleanup=release;return;
    }
    clearNonPdfResources(ctx.docStage, ctx.paneId || 'a');
    showDocStage(ctx);
    const ext = (tab.ext || '').toLowerCase();
    if (ext === '.docx') return renderDocxPreview(tab, ctx);
    if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') return renderXlsxPreview(tab, ctx);
    if (ext === '.pptx') return renderPptxPreview(tab, ctx);
    throw new Error(`Unsupported Office format: ${ext}`);
  }

  // Offline LaTeX-to-Unicode / HTML expression formatter (zero external CDN)
  const GREEK_MAP = {
    '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\delta': 'δ', '\\epsilon': 'ε',
    '\\varepsilon': 'ε', '\\zeta': 'ζ', '\\eta': 'η', '\\theta': 'θ', '\\vartheta': 'ϑ',
    '\\iota': 'ι', '\\kappa': 'κ', '\\lambda': 'λ', '\\mu': 'μ', '\\nu': 'ν',
    '\\xi': 'ξ', '\\pi': 'π', '\\rho': 'ρ', '\\sigma': 'σ', '\\tau': 'τ',
    '\\upsilon': 'υ', '\\phi': 'φ', '\\varphi': 'φ', '\\chi': 'χ', '\\psi': 'ψ', '\\omega': 'ω',
    '\\Gamma': 'Γ', '\\Delta': 'Δ', '\\Theta': 'Θ', '\\Lambda': 'Λ', '\\Xi': 'Ξ',
    '\\Pi': 'Π', '\\Sigma': 'Σ', '\\Phi': 'Φ', '\\Psi': 'Ψ', '\\Omega': 'Ω',
    '\\nabla': '∇', '\\partial': '∂', '\\infty': '∞', '\\approx': '≈', '\\pm': '±',
    '\\mp': '∓', '\\times': '×', '\\cdot': '·', '\\le': '≤', '\\leq': '≤',
    '\\ge': '≥', '\\geq': '≥', '\\neq': '≠', '\\ne': '≠', '\\sim': '∼',
    '\\simeq': '≃', '\\equiv': '≡', '\\propto': '∝', '\\rightarrow': '→', '\\to': '→',
    '\\leftarrow': '←', '\\leftrightarrow': '↔', '\\Rightarrow': '⇒', '\\in': '∈',
    '\\notin': '∉', '\\subset': '⊂', '\\subseteq': '⊆', '\\cup': '∪', '\\cap': '∩',
    '\\sum': '∑', '\\prod': '∏', '\\int': '∫', '\\forall': '∀', '\\exists': '∃',
    '\\circ': '°', '\\degree': '°', '\\ldots': '…', '\\cdots': '⋯', '\\%': '%',
  };

  function formatMathExpr(rawTex) {
    let s = String(rawTex || '').trim();
    s = escapeHtml(s);
    s = s.replace(/\^\s*\\circ\b/g, '°').replace(/\\circ\b/g, '°').replace(/\\degree\b/g, '°');
    s = s.replace(/\\(?:text|mathrm|operatorname|textrm)\s*\{([^{}]+)\}/g, '<span class="wf-math-rm">$1</span>');
    s = s.replace(/\\(?:mathbf|boldsymbol|bf)\s*\{([^{}]+)\}/g, '<b>$1</b>');
    s = s.replace(/\\(?:mathcal|mathbb)\s*\{([^{}]+)\}/g, '<span class="wf-math-rm">$1</span>');
    s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)');
    s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '<span class="wf-frac"><span class="wf-frac-num">$1</span><span class="wf-frac-den">$2</span></span>');
    s = s.replace(/\\(?:left|right)([()\[\]|.])/g, (_m, ch) => (ch === '.' ? '' : ch));
    s = s.replace(/\\(?:q?quad)\b/g, '&ensp;');
    s = s.replace(/\\[ ,;:]/g, '&nbsp;');
    s = s.replace(/\\[A-Za-z%]+/g, (tok) => (Object.prototype.hasOwnProperty.call(GREEK_MAP, tok) ? GREEK_MAP[tok] : tok));
    s = s.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>').replace(/\^([A-Za-z0-9+\-*/°])/g, '<sup>$1</sup>');
    s = s.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>').replace(/_([A-Za-z0-9+\-])/g, '<sub>$1</sub>');
    s = s.replace(/\{([^{}]+)\}/g, '$1');
    return s;
  }

  function renderMathHtml(rawTex, displayMode = false) {
    const tex = String(rawTex || '').trim();
    if (!tex) return '';
    if (typeof globalThis.katex?.renderToString === 'function') {
      try {
        return globalThis.katex.renderToString(tex, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: false,
          trust: false,
        });
      } catch {}
    }
    if (displayMode) {
      return `<div class="wf-math-block">${formatMathExpr(tex)}</div>`;
    }
    return `<span class="wf-math-inline">${formatMathExpr(tex)}</span>`;
  }

  function buildFileLinkIconHtml(cleanUrl) {
    const icons = globalThis.WorkspaceFileIcons;
    const noHash = String(cleanUrl || '').split('#')[0].split('?')[0].trim();
    let decoded = noHash;
    try { decoded = decodeURIComponent(noHash); } catch {}
    const isDir = /[\\/]$/.test(decoded);
    const baseName = decoded.split(/[\\/]/).filter(Boolean).pop() || decoded;
    if (icons) {
      if (isDir && typeof icons.getFolderIconSvg === 'function') {
        return icons.getFolderIconSvg(false, false, 14);
      }
      if (typeof icons.getFileIconSvg === 'function') {
        return icons.getFileIconSvg(baseName, 14);
      }
    }
    return '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3.6 2.2H9.5L12.4 5.1V13.8H3.6V2.2Z"/></svg>';
  }

  function decodeLinkTitle(cleanUrl) {
    try {
      return decodeURIComponent(String(cleanUrl || ''));
    } catch {
      return String(cleanUrl || '');
    }
  }

  function splitTableRow(rawRow) {
    let s = String(rawRow || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    let inCode = false;
    let inMath = false;
    for (let i = 0; i < s.length; i += 1) {
      const ch = s[i];
      if (ch === '\\' && i + 1 < s.length) {
        if (s[i + 1] === '|') {
          cur += '|';
          i += 1;
          continue;
        }
        cur += ch + s[i + 1];
        i += 1;
        continue;
      }
      if (ch === '`' && !inMath) {
        inCode = !inCode;
        cur += ch;
        continue;
      }
      if (ch === '$' && !inCode) {
        inMath = !inMath;
        cur += ch;
        continue;
      }
      if (ch === '|' && !inCode && !inMath) {
        cells.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableAlignments(sepRow) {
    return splitTableRow(sepRow).map((cell) => {
      const t = cell.trim();
      const left = t.startsWith(':');
      const right = t.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      if (left) return 'left';
      return '';
    });
  }

  function measureVisualCellLength(rawCell) {
    let text = String(rawCell || '');
    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/(\*\*|~~|\*)([^*~]+)\1/g, '$2')
      .replace(/\$([^$]+)\$/g, '$1');
    const lines = text.split('\n');
    let maxLine = 0;
    for (const line of lines) {
      let units = 0;
      const clean = line.trim();
      for (let idx = 0; idx < clean.length; idx += 1) {
        const code = clean.charCodeAt(idx);
        const isWide =
          (code >= 0x4e00 && code <= 0x9fff) ||
          (code >= 0x3400 && code <= 0x4dbf) ||
          (code >= 0x3000 && code <= 0x303f) ||
          (code >= 0xff00 && code <= 0xffef);
        units += isWide ? 1.85 : 1.0;
      }
      if (units > maxLine) maxLine = units;
    }
    return maxLine;
  }

  function computeTableLayout(headers, rows) {
    const colCount = Math.max(1, Array.isArray(headers) ? headers.length : 0);
    const colStats = [];
    for (let c = 0; c < colCount; c += 1) {
      const hLen = measureVisualCellLength(headers[c] || '');
      let maxLen = hLen;
      const bodyLens = [];
      for (const r of rows) {
        const vLen = measureVisualCellLength(r.cells?.[c] || '');
        if (vLen > maxLen) maxLen = vLen;
        if (vLen > 0) bodyLens.push(vLen);
      }
      bodyLens.sort((a, b) => a - b);
      const p85Len = bodyLens.length
        ? bodyLens[Math.min(bodyLens.length - 1, Math.floor((bodyLens.length - 1) * 0.85))]
        : hLen;
      const effectiveLen = Math.max(hLen, p85Len * 0.85 + maxLen * 0.15);
      const compact = colCount >= 3 && maxLen <= 14 && hLen <= 14;
      const weight = compact
        ? Math.max(4.5, Math.min(13, maxLen * 0.85 + 2.5))
        : Math.max(10, Math.pow(Math.max(effectiveLen, 14), 0.72) * 1.45);
      const minPx = compact
        ? Math.round(Math.max(68, Math.min(148, Math.max(maxLen, hLen * 1.1) * 8.6 + 26)))
        : Math.round(Math.max(135, Math.min(200, Math.sqrt(Math.max(effectiveLen, 14)) * 16.5)));
      colStats.push({ compact, weight, minPx });
    }
    const totalMinPx = colStats.reduce((acc, s) => acc + s.minPx, 0) || 1;
    const sumWeights = colStats.reduce((acc, s) => acc + s.weight, 0) || 1;
    const pcts = colStats.map((s) => (s.weight / sumWeights) * 100);
    if (colCount >= 3) {
      const proseCount = colStats.filter((s) => !s.compact).length;
      const proseFloor = Math.min(18, 70 / Math.max(1, proseCount));
      const compactCap = colCount <= 3 ? 28 : 22;
      for (let c = 0; c < colCount; c += 1) {
        const minPct = (colStats[c].minPx / totalMinPx) * 100;
        if (colStats[c].compact) {
          pcts[c] = Math.max(7, minPct, Math.min(compactCap, pcts[c]));
        } else {
          pcts[c] = Math.max(proseFloor, minPct, pcts[c]);
        }
      }
      const clampedSum = pcts.reduce((acc, p) => acc + p, 0) || 1;
      for (let c = 0; c < colCount; c += 1) {
        pcts[c] = (pcts[c] / clampedSum) * 100;
      }
    }
    const cols = colStats.map((s, idx) => ({
      pct: Number.isFinite(pcts[idx]) ? pcts[idx] : 100 / colCount,
      minPx: s.minPx,
      compact: s.compact,
    }));
    return { cols, totalMinPx, isWide: colCount >= 4 };
  }

  // Safe Markdown Renderer (escapes raw HTML, renders real KaTeX, Mermaid diagrams, file-type link icons, GFM tables & alerts, preserves 1-based line metadata)
  function renderSafeMarkdown(mdText, baseDir = '', getWorkspaceUris = null, paneId = 'a') {
    const codeBlocks = [];
    const mathBlocks = [];
    const mermaidBlocks = [];
    let normalized = String(mdText || '').replace(/\r\n?/g, '\n');

    normalized = normalized.replace(/^[ \t]*```([^\n]*)\n([\s\S]*?)```[ \t]*$/gm, (match, lang, code) => {
      const idx = codeBlocks.length;
      const lineCount = match.split('\n').length;
      codeBlocks.push({ lang: String(lang || '').trim(), code, lineCount });
      return `@@WF_CODE_BLOCK_${idx}@@${'\n'.repeat(Math.max(0, lineCount - 1))}`;
    });

    // Fallback for any remaining fenced code blocks not on isolated lines
    normalized = normalized.replace(/```([^\n]*)\n([\s\S]*?)```/g, (match, lang, code) => {
      const idx = codeBlocks.length;
      const lineCount = match.split('\n').length;
      codeBlocks.push({ lang: String(lang || '').trim(), code, lineCount });
      return `\n@@WF_CODE_BLOCK_${idx}@@${'\n'.repeat(Math.max(1, lineCount - 1))}`;
    });

    normalized = normalized.replace(/\$\$([\s\S]+?)\$\$/g, (match, tex, offset, full) => {
      const idx = mathBlocks.length;
      const lineCount = match.split('\n').length;
      mathBlocks.push({ tex, lineCount });
      const atLineStart = offset === 0 || full[offset - 1] === '\n';
      const afterPos = offset + match.length;
      const atLineEnd = afterPos >= full.length || full[afterPos] === '\n';
      if (atLineStart && atLineEnd) {
        return `@@WF_MATH_BLOCK_${idx}@@${'\n'.repeat(Math.max(0, lineCount - 1))}`;
      }
      return `\n@@WF_MATH_BLOCK_${idx}@@${'\n'.repeat(Math.max(1, lineCount - 1))}`;
    });

    normalized = normalized.replace(/\\\[([\s\S]+?)\\\]/g, (match, tex, offset, full) => {
      const idx = mathBlocks.length;
      const lineCount = match.split('\n').length;
      mathBlocks.push({ tex, lineCount });
      const atLineStart = offset === 0 || full[offset - 1] === '\n';
      const afterPos = offset + match.length;
      const atLineEnd = afterPos >= full.length || full[afterPos] === '\n';
      if (atLineStart && atLineEnd) {
        return `@@WF_MATH_BLOCK_${idx}@@${'\n'.repeat(Math.max(0, lineCount - 1))}`;
      }
      return `\n@@WF_MATH_BLOCK_${idx}@@${'\n'.repeat(Math.max(1, lineCount - 1))}`;
    });

    const formatInline = (raw) => {
      const inlineTokens = [];
      let work = String(raw || '').replace(/`([^`\n]+)`/g, (_m, c) => {
        const idx = inlineTokens.length;
        inlineTokens.push(`<code>${escapeHtml(c)}</code>`);
        return `@@WF_INL_${idx}@@`;
      });

      work = work.replace(/\\\$/g, '@@WF_ESC_DOLLAR@@');
      work = work.replace(/\\\(([^\n]+?)\\\)/g, (_m, tex) => {
        const idx = inlineTokens.length;
        inlineTokens.push(renderMathHtml(tex, false));
        return `@@WF_INL_${idx}@@`;
      });
      work = work.replace(/\$([^\n$]+?)\$/g, (m, tex) => {
        if (/^\s|\s$/.test(tex) && tex.trim().length > 1) return m;
        const idx = inlineTokens.length;
        inlineTokens.push(renderMathHtml(tex, false));
        return `@@WF_INL_${idx}@@`;
      });

      let s = escapeHtml(work);
      s = s.replace(/@@WF_ESC_DOLLAR@@/g, '$');
      s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br>');

      // Markdown images ![alt](src)
      s = s.replace(/!\[([^\]]*)\]\(((?:[^()\s]+|\([^()\s]*\))+)\)/g, (_m, alt, srcRaw) => {
        const cleanSrc = srcRaw.replace(/&amp;/g, '&').trim();
        let imgUrl = '';
        if (/^file:\/\/\//i.test(cleanSrc)) {
          const ws = typeof getWorkspaceUris === 'function' ? JSON.stringify(getWorkspaceUris()) : '[]';
          imgUrl = `/api/wf/file?path=${encodeURIComponent(cleanSrc)}&workspaceUris=${encodeURIComponent(ws)}`;
        } else if (baseDir && !/^(?:https?:|data:|blob:)/i.test(cleanSrc)) {
          const ws = typeof getWorkspaceUris === 'function' ? JSON.stringify(getWorkspaceUris()) : '[]';
          imgUrl = `/api/wf/html-asset?base=${encodeURIComponent(baseDir)}&rel=${encodeURIComponent(cleanSrc)}&workspaceUris=${encodeURIComponent(ws)}`;
        } else if (/^https?:\/\//i.test(cleanSrc)) {
          imgUrl = cleanSrc;
        }
        if (imgUrl) {
          return `<img class="wf-md-img" src="${escapeHtml(imgUrl)}" alt="${alt}" loading="lazy" />`;
        }
        return `[Image: ${alt || cleanSrc}]`;
      });

      // Markdown links [label](url) with inline file-type SVG icons on file:/// & local links
      s = s.replace(/\[([^\]]+)\]\(((?:[^()\s]+|\([^()\s]*\))+)\)/g, (_m, label, url) => {
        const cleanUrl = url.replace(/&amp;/g, '&').trim();
        if (/^file:\/\/\//i.test(cleanUrl)) {
          const iconSvg = buildFileLinkIconHtml(cleanUrl);
          const title = decodeLinkTitle(cleanUrl);
          return `<a class="wf-md-file-link" href="${escapeHtml(cleanUrl)}" data-wf-link="${escapeHtml(cleanUrl)}" title="${escapeHtml(title)}"><span class="wf-md-link-icon" aria-hidden="true">${iconSvg}</span><span class="wf-md-link-text">${label}</span></a>`;
        }
        if (/^https?:\/\//i.test(cleanUrl)) {
          return `<a class="wf-md-ext-link" href="${escapeHtml(cleanUrl)}" data-wf-link="${escapeHtml(cleanUrl)}" title="${escapeHtml(cleanUrl)}">${label}</a>`;
        }
        if (cleanUrl.startsWith('#')) {
          return `<a class="wf-md-anchor-link" href="${escapeHtml(cleanUrl)}" data-wf-link="${escapeHtml(cleanUrl)}">${label}</a>`;
        }
        if (/^[A-Za-z0-9._\\/@\u4e00-\u9fff-]+(?:#L?\d+)?$/i.test(cleanUrl) && !/^javascript:/i.test(cleanUrl)) {
          const iconSvg = buildFileLinkIconHtml(cleanUrl);
          return `<a class="wf-md-file-link" href="${escapeHtml(cleanUrl)}" data-wf-link="${escapeHtml(cleanUrl)}" title="${escapeHtml(cleanUrl)}"><span class="wf-md-link-icon" aria-hidden="true">${iconSvg}</span><span class="wf-md-link-text">${label}</span></a>`;
        }
        return `${label} (${url})`;
      });

      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
      s = s.replace(/@@WF_INL_(\d+)@@/g, (_m, idx) => inlineTokens[Number(idx)] || '');
      return s;
    };

    const lines = normalized.split('\n');
    const out = [];
    const headings = [];
    let i = 0;

    const parseListBlock = (startIdx) => {
      const rootType = /^\s*\d+\.\s+/.test(lines[startIdx]) ? 'ol' : 'ul';
      const stack = [];
      let htmlOut = '';
      let idx = startIdx;

      const openTag = (type, indent) => {
        stack.push({ type, indent });
        htmlOut += `<${type}>`;
      };
      const closeToIndent = (targetIndent) => {
        while (stack.length > 1 && stack[stack.length - 1].indent > targetIndent) {
          const top = stack.pop();
          htmlOut += `</li></${top.type}>`;
        }
      };

      while (idx < lines.length) {
        const rawLine = lines[idx];
        const mUl = rawLine.match(/^(\s*)[-*+]\s+(.*)$/);
        const mOl = rawLine.match(/^(\s*)\d+\.\s+(.*)$/);
        const m = mUl || mOl;
        if (!m) break;
        const type = mOl ? 'ol' : 'ul';
        const indent = m[1].replace(/\t/g, '  ').length;
        let bodyText = m[2];

        if (stack.length === 0) {
          openTag(type || rootType, indent);
        } else {
          const top = stack[stack.length - 1];
          if (indent > top.indent) {
            openTag(type, indent);
          } else {
            if (indent < top.indent) {
              closeToIndent(indent);
            }
            const cur = stack[stack.length - 1];
            if (cur.type !== type) {
              htmlOut += `</li></${cur.type}>`;
              stack.pop();
              openTag(type, indent);
            } else {
              htmlOut += '</li>';
            }
          }
        }

        const lineNum = idx + 1;
        const taskM = bodyText.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskM) {
          const checked = taskM[1].toLowerCase() === 'x';
          htmlOut += `<li class="wf-task-item" data-line-start="${lineNum}" data-line-end="${lineNum}"><input type="checkbox" disabled${checked ? ' checked' : ''} /> <span>${formatInline(taskM[2])}</span>`;
        } else {
          htmlOut += `<li data-line-start="${lineNum}" data-line-end="${lineNum}">${formatInline(bodyText)}`;
        }
        idx += 1;
      }

      while (stack.length > 0) {
        const top = stack.pop();
        htmlOut += `</li></${top.type}>`;
      }
      return { html: htmlOut, nextIdx: idx };
    };

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      const cbMatch = trimmed.match(/^@@WF_CODE_BLOCK_(\d+)@@$/);
      if (cbMatch) {
        const block = codeBlocks[Number(cbMatch[1])];
        const lineStart = i + 1;
        const lineEnd = i + Math.max(1, block.lineCount || 1);
        const lineAttrs = `data-line-start="${lineStart}" data-line-end="${lineEnd}"`;
        if (block.lang.toLowerCase() === 'mermaid') {
          const mIdx = mermaidBlocks.length;
          mermaidBlocks.push({ idx: mIdx, code: block.code });
          out.push(
            `<div class="wf-mermaid-wrap" data-wf-el="mermaid-wrap" data-mermaid-idx="${mIdx}" ${lineAttrs}>` +
              `<div class="wf-mermaid-toolbar">` +
                `<span class="wf-mermaid-badge">Mermaid</span>` +
                `<div class="wf-mermaid-actions">` +
                  `<button type="button" class="wf-table-expand-btn" data-wf-el="mermaid-zoom-out" title="缩小图表">-</button>` +
                  `<span class="wf-mermaid-zoom-lbl" data-wf-el="mermaid-zoom-lbl">Fit</span>` +
                  `<button type="button" class="wf-table-expand-btn" data-wf-el="mermaid-zoom-in" title="放大图表">+</button>` +
                  `<button type="button" class="wf-table-expand-btn" data-wf-el="mermaid-zoom-reset" title="重置比例">Fit</button>` +
                  `<button type="button" class="wf-table-expand-btn" data-wf-el="mermaid-max-width" title="切换图表最大宽度 (Max Width)" aria-pressed="false"><span>Max Width</span></button>` +
                  `<button type="button" class="wf-table-expand-btn" data-wf-el="mermaid-toggle-src" title="查看 Mermaid 源码" aria-pressed="false"><span>Source</span></button>` +
                `</div>` +
              `</div>` +
              `<div class="wf-mermaid-stage" data-wf-el="mermaid-stage"><div class="wf-mermaid-loading">Rendering Mermaid diagram…</div></div>` +
              `<pre class="wf-mermaid-source" data-wf-el="mermaid-source" style="display:none;"><code>${escapeHtml(block.code)}</code></pre>` +
            `</div>`
          );
          i += 1;
          continue;
        }
        const langAttr = block.lang ? ` data-lang="${escapeHtml(block.lang)}"` : '';
        out.push(`<pre${langAttr} ${lineAttrs}><code>${escapeHtml(block.code)}</code></pre>`);
        i += 1;
        continue;
      }

      const mbMatch = trimmed.match(/^@@WF_MATH_BLOCK_(\d+)@@$/);
      if (mbMatch) {
        const mb = mathBlocks[Number(mbMatch[1])];
        const tex = typeof mb === 'string' ? mb : mb.tex;
        const lineStart = i + 1;
        const lineEnd = i + Math.max(1, typeof mb === 'string' ? 1 : (mb.lineCount || 1));
        out.push(`<div class="wf-math-block" data-line-start="${lineStart}" data-line-end="${lineEnd}">${renderMathHtml(tex, true)}</div>`);
        i += 1;
        continue;
      }

      if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
        const lineNum = i + 1;
        out.push(`<hr data-line-start="${lineNum}" data-line-end="${lineNum}">`);
        i += 1;
        continue;
      }

      const hMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (hMatch) {
        const lvl = hMatch[1].length;
        const hid = `${paneId}-wf-h-${headings.length + 1}`;
        const rawText = hMatch[2].replace(/[`*$[\]]/g, '').trim();
        const lineNum = i + 1;
        headings.push({ id: hid, level: lvl, text: rawText || `Section ${headings.length + 1}` });
        out.push(`<h${lvl} id="${hid}" data-line-start="${lineNum}" data-line-end="${lineNum}">${formatInline(hMatch[2])}</h${lvl}>`);
        i += 1;
        continue;
      }

      if (trimmed.startsWith('>')) {
        const qStartLine = i + 1;
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        const qEndLine = i;
        const qAttrs = `data-line-start="${qStartLine}" data-line-end="${qEndLine}"`;
        const alertMatch = qLines[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
        if (alertMatch) {
          const kind = alertMatch[1].toLowerCase();
          const titleMap = { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution' };
          const bodyLines = [];
          if (alertMatch[2]) bodyLines.push(alertMatch[2]);
          bodyLines.push(...qLines.slice(1));
          const bodyHtml = bodyLines.filter(Boolean).map(formatInline).join('<br>');
          out.push(`<div class="wf-alert wf-alert-${kind}" ${qAttrs}><div class="wf-alert-title">${titleMap[kind] || alertMatch[1]}</div>${bodyHtml ? `<div class="wf-alert-body">${bodyHtml}</div>` : ''}</div>`);
        } else {
          out.push(`<blockquote ${qAttrs}><p ${qAttrs}>${qLines.map(formatInline).join('<br>')}</p></blockquote>`);
        }
        continue;
      }

      // GFM table wrapped in rounded container with clean horizontal dividers
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const tableStartLine = i + 1;
        const headers = splitTableRow(line);
        const aligns = parseTableAlignments(lines[i + 1]);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push({ cells: splitTableRow(lines[i]), line: i + 1 });
          i += 1;
        }
        const tableEndLine = i;
        const layout = computeTableLayout(headers, rows);
        const colgroupHtml = `<colgroup>${layout.cols.map((c) => `<col style="width:${c.pct.toFixed(2)}%" />`).join('')}</colgroup>`;
        const thHtml = headers
          .map((h, colIdx) => {
            const align = aligns[colIdx];
            const colCls = layout.cols[colIdx]?.compact ? 'wf-col-compact' : 'wf-col-prose';
            return `<th class="${colCls}"${align ? ` style="text-align:${align}"` : ''}>${formatInline(h)}</th>`;
          })
          .join('');
        const bodyHtml = rows
          .map(
            (r) =>
              `<tr data-line-start="${r.line}" data-line-end="${r.line}">${headers
                .map((_, colIdx) => {
                  const align = aligns[colIdx];
                  const colCls = layout.cols[colIdx]?.compact ? 'wf-col-compact' : 'wf-col-prose';
                  return `<td class="${colCls}"${align ? ` style="text-align:${align}"` : ''}>${formatInline(r.cells[colIdx] || '')}</td>`;
                })
                .join('')}</tr>`
          )
          .join('');
        out.push(
          `<div class="wf-table-wrap${layout.isWide ? ' wf-table-wide' : ''}" data-line-start="${tableStartLine}" data-line-end="${tableEndLine}">` +
            `<div class="wf-table-toolbar">` +
              `<span class="wf-table-scroll-hint" data-wf-el="table-scroll-hint" hidden>← 左右滚动 →</span>` +
              `<button type="button" class="wf-table-expand-btn" data-wf-el="table-max-width" title="切换表格全宽显示" aria-pressed="false">` +
                `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>` +
                `<span>全宽</span>` +
              `</button>` +
            `</div>` +
            `<div class="wf-table-frame"><div class="wf-table-scroll"><table class="wf-md-table" style="--wf-table-min-w:${layout.totalMinPx}px">${colgroupHtml}<thead><tr data-line-start="${tableStartLine}" data-line-end="${tableStartLine}">${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div></div>` +
          `</div>`
        );
        continue;
      }

      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        const listRes = parseListBlock(i);
        out.push(listRes.html);
        i = listRes.nextIdx;
        continue;
      }

      const pStartLine = i + 1;
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^@@WF_(?:CODE|MATH)_BLOCK_\d+@@$/.test(lines[i].trim()) &&
        !/^(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|---+$|\*\*\*+$)/.test(lines[i].trim()) &&
        !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
      ) {
        pLines.push(lines[i]);
        i += 1;
      }
      const pEndLine = i;
      out.push(`<p data-line-start="${pStartLine}" data-line-end="${pEndLine}">${pLines.map(formatInline).join('<br>')}</p>`);
    }

    return { html: out.join('\n'), headings, mermaidBlocks };
  }

  async function renderMermaidBlocks(mdBodyEl, mermaidBlocks, { paneId, ctx, tab, tabState, scrollEl, didUserScroll }) {
    if (!mdBodyEl || !Array.isArray(mermaidBlocks) || mermaidBlocks.length === 0) return;
    const loaded = await ensureMermaidLoaded();
    if (!ctx.isCurrentTab(tab)) return;

    const wraps = Array.from(mdBodyEl.querySelectorAll('[data-wf-el="mermaid-wrap"]'));
    if (!loaded || typeof globalThis.mermaid?.render !== 'function') {
      for (const wrap of wraps) {
        const stage = wrap.querySelector('[data-wf-el="mermaid-stage"]');
        const srcEl = wrap.querySelector('[data-wf-el="mermaid-source"]');
        const srcBtn = wrap.querySelector('[data-wf-el="mermaid-toggle-src"]');
        if (stage) stage.innerHTML = '<div class="wf-mermaid-error">Offline Mermaid runtime unavailable — showing source</div>';
        if (srcEl) srcEl.style.display = '';
        if (srcBtn) {
          srcBtn.classList.add('active');
          srcBtn.setAttribute('aria-pressed', 'true');
        }
      }
      return;
    }

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const runtimeFontFamily =
      (typeof document !== 'undefined' && document.body && getComputedStyle(document.body).fontFamily) ||
      'system-ui, sans-serif';
    globalThis.mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: isDark ? 'dark' : 'default',
      flowchart: { useMaxWidth: true, htmlLabels: true },
      fontFamily: runtimeFontFamily,
    });

    const expandedSet = new Set(Array.isArray(tabState.expandedMermaids) ? tabState.expandedMermaids : []);
    for (let idx = 0; idx < mermaidBlocks.length; idx += 1) {
      if (!ctx.isCurrentTab(tab)) return;
      const block = mermaidBlocks[idx];
      const wrap = wraps[idx];
      if (!wrap) continue;
      const stage = wrap.querySelector('[data-wf-el="mermaid-stage"]');
      const srcEl = wrap.querySelector('[data-wf-el="mermaid-source"]');
      const srcBtn = wrap.querySelector('[data-wf-el="mermaid-toggle-src"]');
      const expBtn = wrap.querySelector('[data-wf-el="mermaid-max-width"]');
      if (expandedSet.has(idx)) {
        wrap.classList.add('wf-mermaid-expanded');
        expBtn?.classList.add('active');
        expBtn?.setAttribute('aria-pressed', 'true');
        const lbl = expBtn?.querySelector('span');
        if (lbl) lbl.textContent = 'Reset Width';
      }
      try {
        const uid = `wf-mmd-${paneId}-${Date.now()}-${idx}`;
        const rendered = await globalThis.mermaid.render(uid, block.code);
        if (!ctx.isCurrentTab(tab)) return;
        if (stage) {
          stage.innerHTML = rendered.svg || '';
          const svg = stage.querySelector('svg');
          if (svg) {
            svg.dataset.wfZoom = '1';
            svg.style.transformOrigin = 'top center';
          }
        }
      } catch (err) {
        if (stage) {
          stage.innerHTML = `<div class="wf-mermaid-error">Mermaid render error: ${escapeHtml(err?.message || 'Syntax error')}</div>`;
        }
        if (srcEl) srcEl.style.display = '';
        if (srcBtn) {
          srcBtn.classList.add('active');
          srcBtn.setAttribute('aria-pressed', 'true');
        }
      }
    }

    if (scrollEl && !didUserScroll() && (Number(tabState.scrollTop) > 0 || Number(tabState.scrollLeft) > 0)) {
      restoreScrollNow(scrollEl, tabState);
    }
  }

  function highlightLineHtml(lineText, queryLower) {
    if (!queryLower) return escapeHtml(lineText) || ' ';
    const src = lineText || '';
    const lower = src.toLowerCase();
    let out = '';
    let pos = 0;
    while (pos < src.length) {
      const idx = lower.indexOf(queryLower, pos);
      if (idx === -1) {
        out += escapeHtml(src.slice(pos));
        break;
      }
      out += escapeHtml(src.slice(pos, idx));
      out += `<mark class="wf-find-hit">${escapeHtml(src.slice(idx, idx + queryLower.length))}</mark>`;
      pos = idx + queryLower.length;
    }
    return out || ' ';
  }

  function renderBinaryCard(tab, payload, ctx) {
    const icons = globalThis.WorkspaceFileIcons;
    const iconSvg = icons?.getFileIconSvg ? icons.getFileIconSvg(payload.ext || tab.name, 36) : '';
    const sizeText = formatBytesLocal(payload.size || tab.size || 0);
    const modText = payload.mtimeMs ? new Date(payload.mtimeMs).toLocaleString() : '—';
    const hashRow = payload.sha256Prefix
      ? `<div class="wf-bin-row"><span>SHA-256</span><code>${escapeHtml(payload.sha256Prefix)}…</code></div>`
      : '';
    const reasonText = payload.isOversized
      ? 'File exceeds 2 MB inline text preview limit'
      : 'Binary file — inline text editing disabled';

    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta(sizeText);
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · ${sizeText}`;
    ctx.subbarControls.innerHTML = `
      <button type="button" class="wf-btn" data-wf-el="bin-reveal">Reveal</button>
      <button type="button" class="wf-btn wf-btn-accent" data-wf-el="bin-default">Open External</button>
    `;
    ctx.docStage.innerHTML = `
      <div class="wf-binary-stage">
        <div class="wf-binary-card">
          <div class="wf-bin-head">
            <div class="wf-bin-icon">${iconSvg}</div>
            <div class="wf-bin-title-wrap">
              <div class="wf-bin-name">${escapeHtml(payload.name || tab.name)}</div>
              <div class="wf-bin-reason">${escapeHtml(reasonText)}</div>
            </div>
          </div>
          <div class="wf-bin-meta">
            <div class="wf-bin-row"><span>Type</span><code>${escapeHtml((payload.ext || tab.ext || 'BIN').toUpperCase())}</code></div>
            <div class="wf-bin-row"><span>Size</span><code>${escapeHtml(sizeText)}</code></div>
            <div class="wf-bin-row"><span>Modified</span><code>${escapeHtml(modText)}</code></div>
            ${hashRow}
            <div class="wf-bin-row"><span>Path</span><code title="${escapeHtml(tab.path)}">${escapeHtml(tab.path)}</code></div>
          </div>
          <div class="wf-bin-actions">
            <button type="button" class="wf-btn" data-wf-el="bin-copy">Copy Path</button>
            <button type="button" class="wf-btn" data-wf-el="bin-reveal-2">Reveal in Explorer</button>
            <button type="button" class="wf-btn wf-btn-accent" data-wf-el="bin-open-2">Open with Default App</button>
          </div>
        </div>
      </div>`;

    ctx.subbarControls.querySelector('[data-wf-el="bin-reveal"]')?.addEventListener('click', () => ctx.revealPath(tab.path));
    ctx.subbarControls.querySelector('[data-wf-el="bin-default"]')?.addEventListener('click', () => ctx.openDefault(tab.path));
    ctx.docStage.querySelector('[data-wf-el="bin-reveal-2"]')?.addEventListener('click', () => ctx.revealPath(tab.path));
    ctx.docStage.querySelector('[data-wf-el="bin-open-2"]')?.addEventListener('click', () => ctx.openDefault(tab.path));
    ctx.docStage.querySelector('[data-wf-el="bin-copy"]')?.addEventListener('click', async () => {
      const ok = await ctx.copyText?.(tab.path);
      ctx.showToast(ok ? 'Copied Path' : 'Copy failed');
    });
  }

  async function renderTextTab(tab, ctx) {
    window.__agcfActiveSource=tab.path;
    const paneId = ctx.paneId || 'a';
    clearNonPdfResources(ctx.docStage, paneId);
    showDocStage(ctx);
    if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta('Loading…');
    else ctx.subbarInfo.textContent = `${tab.relPath || tab.name} · Loading…`;
    ctx.subbarControls.innerHTML = '';

    const k = getTabViewKey(tab.path,paneId);
    let data;
    if (typeof tab.memoryText === 'string') {
      data = { ok: true, path: tab.path, name: tab.name, ext: tab.ext || '', content: tab.memoryText, writable: false };
    } else {
      const qs = new URLSearchParams({
        path: tab.path,
        workspaceUris: JSON.stringify(ctx.getWorkspaceUris()),
      });
      const res = await ctx.fetchFn(`/api/wf/read-text?${qs.toString()}`);
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 415 || res.status === 413) {
          renderBinaryCard(tab, payload, ctx);
          return;
        }
        throw new Error(payload?.error || `HTTP ${res.status}`);
      }
      data = payload;
    }

    if (!ctx.isCurrentTab(tab)) return;

    const ext = (data.ext || tab.ext || '').toLowerCase();
    const isMd = ext === '.md' || ext === '.markdown' || ext === '.mdx';
    const isHtml = ext === '.html' || ext === '.htm';
    const writable = Boolean(data.writable) && !tab.isMemory;
    const tabState = getOrCreateTabViewState(tab.path, paneId);

    if (isMd) {
      await ensureKatexLoaded();
      if (!ctx.isCurrentTab(tab)) return;
    }

    let draftState = draftTexts.get(k);
    if (!draftState || (!tab.dirty && draftState.original !== data.content)) {
      draftState = { original: data.content, draft: data.content, revision:data.revision };
      draftTexts.set(k, draftState);
    }

    if (!tab.textMode) {
      tab.textMode = tabState.textMode || (isMd ? 'rendered' : (isHtml ? 'preview' : 'source'));
    }
    tabState.textMode = tab.textMode;
    if (typeof tab.wrapLines !== 'boolean') tab.wrapLines = true;
    let findQuery = '';
    let currentHitIdx = -1;

    const getActiveContent = () => draftState.draft;
    const isDirtyNow = () => draftState.draft !== draftState.original;

    const saveDraft = async () => {
      if (!writable) return;
      try {
        const res = await ctx.apiPostJson('/api/wf/write-text', {
          path: tab.path,
          content: draftState.draft,
          revision:draftState.revision,
          workspaceUris: ctx.getWorkspaceUris(),
        });
        draftState.original = draftState.draft;
        draftState.revision=res.revision;
        ctx.setDirty(tab.path, false);
        tab.size = res.size;
        ctx.showToast(`Saved · ${tab.name}`);
        updateStatusBar();
      } catch (err) {
        ctx.showToast(`Save failed: ${err?.message || 'Error'}`);
      }
    };

    const updateStatusBar = () => {
      const linesCount = getActiveContent().split(/\r?\n/).length;
      const dirtyLabel = isDirtyNow() ? ' · Unsaved' : '';
      const meta = `${linesCount} lines${dirtyLabel}`;
      if (typeof ctx.setSubbarMeta === 'function') ctx.setSubbarMeta(meta);
      else ctx.subbarInfo.textContent = `${tab.relPath || tab.path} · ${meta}`;
    };

    const renderView = () => {
      updateStatusBar();

      const modeBtns = [];
      if (isMd) {
        modeBtns.push(`<button type="button" class="wf-btn${tab.textMode === 'rendered' ? ' active' : ''}" data-mode="rendered">Preview</button>`);
        modeBtns.push(`<button type="button" class="wf-btn${tab.textMode === 'source' ? ' active' : ''}" data-mode="source">Source</button>`);
      } else if (isHtml) {
        modeBtns.push(`<button type="button" class="wf-btn${tab.textMode === 'preview' ? ' active' : ''}" data-mode="preview">Preview</button>`);
        modeBtns.push(`<button type="button" class="wf-btn${tab.textMode === 'source' ? ' active' : ''}" data-mode="source">Source</button>`);
      } else {
        modeBtns.push(`<button type="button" class="wf-btn${tab.textMode === 'source' ? ' active' : ''}" data-mode="source">View</button>`);
      }
      if (writable) {
        modeBtns.push(`<button type="button" class="wf-btn${tab.textMode === 'edit' ? ' active' : ''}" data-mode="edit">Edit</button>`);
      }

      let mdMaxWidth = readMdMaxWidth();

      let extraCtrls = '';
      if (tab.textMode === 'rendered' && isMd) {
        extraCtrls = `
          <span class="wf-font-size-group">
            <button type="button" class="wf-btn wf-font-size-btn" data-wf-el="md-font-dec" title="减小 Markdown 正文字号">A-</button>
            <button type="button" class="wf-btn wf-font-size-btn" data-wf-el="md-font-inc" title="增大 Markdown 正文字号">A+</button>
          </span>
          <button type="button" class="wf-btn${mdMaxWidth ? ' active' : ''}" data-wf-el="md-max-width-btn" title="切换全文与表格最大宽度 (Max Width)" aria-pressed="${mdMaxWidth ? 'true' : 'false'}">Max Width</button>
          <button type="button" class="wf-btn" data-wf-el="md-toc-btn">TOC</button>
        `;
      } else if (tab.textMode === 'preview' && isHtml) {
        extraCtrls = `
          <button type="button" class="wf-btn" data-wf-el="html-reload">Reload</button>
          <button type="button" class="wf-btn" data-wf-el="html-browser">Open External</button>
        `;
      } else if (tab.textMode === 'source') {
        extraCtrls = `
          <input data-wf-el="txt-find" class="wf-subbar-input" type="text" value="${escapeHtml(findQuery)}" placeholder="Find in file..." />
          <button type="button" class="wf-btn" data-wf-el="find-next">Next</button>
          <button type="button" class="wf-btn${tab.wrapLines ? ' active' : ''}" data-wf-el="txt-wrap">Wrap</button>
        `;
      } else if (tab.textMode === 'edit' && writable) {
        extraCtrls = `
          <button type="button" class="wf-btn wf-btn-accent" data-wf-el="txt-save">Save (Ctrl+S)</button>
          <button type="button" class="wf-btn" data-wf-el="txt-discard">Discard</button>
        `;
      }

      ctx.subbarControls.innerHTML = `${modeBtns.join('')}${extraCtrls}`;

      ctx.subbarControls.querySelectorAll('[data-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          tab.textMode = btn.dataset.mode;
          tabState.textMode = tab.textMode;
          notifyViewStateChange();
          renderView();
        });
      });

      if (tab.textMode === 'edit' && writable) {
        ctx.docStage.innerHTML = `<div class="wf-editor-wrap"><textarea data-wf-el="editor" class="wf-editor" spellcheck="false"></textarea></div>`;
        const ta = ctx.docStage.querySelector('[data-wf-el="editor"]');
        ta.value = draftState.draft;
        ta.addEventListener('input', () => {
          draftState.draft = ta.value;
          ctx.setDirty(tab.path, isDirtyNow());
          updateStatusBar();
        });
        ta.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            void saveDraft();
          } else if (e.key === 'Tab') {
            e.preventDefault();
            const start = ta.selectionStart;
            const end = ta.selectionEnd;
            ta.value = `${ta.value.slice(0, start)}  ${ta.value.slice(end)}`;
            ta.selectionStart = ta.selectionEnd = start + 2;
            draftState.draft = ta.value;
            ctx.setDirty(tab.path, isDirtyNow());
            updateStatusBar();
          }
        });
        ctx.subbarControls.querySelector('[data-wf-el="txt-save"]')?.addEventListener('click', () => void saveDraft());
        ctx.subbarControls.querySelector('[data-wf-el="txt-discard"]')?.addEventListener('click', () => {
          draftState.draft = draftState.original;
          ta.value = draftState.original;
          ctx.setDirty(tab.path, false);
          updateStatusBar();
          ctx.showToast('Reverted unsaved changes');
        });
        attachScrollTracker(ta, tabState);
        restoreScrollNow(ta, tabState);
        ta.focus();
        return;
      }

      if (tab.textMode === 'rendered' && isMd) {
        const mdDir = dirOfPath(tab.path);
        const { html, headings, mermaidBlocks } = renderSafeMarkdown(getActiveContent(), mdDir, ctx.getWorkspaceUris, paneId);
        const isSplit = Boolean(ctx.docStage.closest?.('.wf-split-container:not(.split-none)'));
        const defaultToc = !isSplit && headings.length >= 2 && (ctx.docStage.clientWidth || 0) >= 980;
        const showTocInitial = typeof tabState.tocOpen === 'boolean' ? tabState.tocOpen : defaultToc;
        const tocHtml = headings.length
          ? headings
              .map((h) => `<button type="button" class="wf-toc-item wf-toc-l${h.level}" data-target="${escapeHtml(h.id)}" title="${escapeHtml(h.text)}">${escapeHtml(h.text)}</button>`)
              .join('')
          : '<div class="wf-toc-empty">No headings</div>';

        ctx.docStage.innerHTML = `
          <div class="wf-md-shell">
            <div data-wf-el="md-scroll" class="wf-md-scroll">
              <article data-wf-el="md-body" class="wf-md-body${mdMaxWidth ? ' wf-md-max-width' : ''}">${html}</article>
            </div>
            <aside data-wf-el="md-toc" class="wf-md-toc${showTocInitial ? '' : ' collapsed'}"${typeof tabState.tocOpen === 'boolean' ? '' : ' data-wf-toc-auto="1"'} aria-label="Outline">
              <div class="wf-toc-hdr">
                <span class="wf-toc-title">Outline (${headings.length})</span>
                <button type="button" class="wf-icon-btn wf-toc-close-btn" data-wf-el="md-toc-close" title="关闭大纲 (TOC)" aria-label="关闭大纲">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                </button>
              </div>
              <div class="wf-toc-list">${tocHtml}</div>
            </aside>
          </div>`;

        const scrollEl = ctx.docStage.querySelector('[data-wf-el="md-scroll"]');
        const mdBodyEl = ctx.docStage.querySelector('[data-wf-el="md-body"]');
        const tocEl = ctx.docStage.querySelector('[data-wf-el="md-toc"]');
        const tocBtn = ctx.subbarControls.querySelector('[data-wf-el="md-toc-btn"]');
        const tocCloseBtn = ctx.docStage.querySelector('[data-wf-el="md-toc-close"]');
        const maxWidthBtn = ctx.subbarControls.querySelector('[data-wf-el="md-max-width-btn"]');

        // Track if user manually interacts with scroll before Mermaid async layout finishes
        let userScrolledDuringBoot = false;
        const markUserScrolled = () => { userScrolledDuringBoot = true; };
        scrollEl?.addEventListener('wheel', markUserScrolled, { passive: true, once: true });
        scrollEl?.addEventListener('pointerdown', markUserScrolled, { passive: true, once: true });
        attachScrollTracker(scrollEl, tabState);

        // Restore expanded tables
        const allTableWraps = Array.from(mdBodyEl?.querySelectorAll('.wf-table-wrap') || []);
        const savedTables = new Set(Array.isArray(tabState.expandedTables) ? tabState.expandedTables : []);
        const syncTableOverflowIndicators = (wrap) => {
          if (!wrap) return;
          const sc = wrap.querySelector('.wf-table-scroll');
          const hint = wrap.querySelector('[data-wf-el="table-scroll-hint"]');
          if (!sc) return;
          const maxScroll = sc.scrollWidth - sc.clientWidth;
          const hasOverflow = maxScroll > 2;
          const left = hasOverflow && sc.scrollLeft > 2;
          const right = hasOverflow && sc.scrollLeft < maxScroll - 2;
          wrap.dataset.overflowLeft = left ? 'true' : 'false';
          wrap.dataset.overflowRight = right ? 'true' : 'false';
          if (hint) hint.hidden = !hasOverflow;
        };
        const syncAllTableOverflows = () => {
          for (const wrap of allTableWraps) syncTableOverflowIndicators(wrap);
        };
        allTableWraps.forEach((wrap, idx) => {
          if (savedTables.has(idx)) {
            wrap.classList.add('wf-table-expanded');
            const btn = wrap.querySelector('[data-wf-el="table-max-width"]');
            btn?.classList.add('active');
            btn?.setAttribute('aria-pressed', 'true');
            const span = btn?.querySelector('span');
            if (span) span.textContent = '还原';
          }
          wrap.querySelector('.wf-table-scroll')?.addEventListener('scroll', () => syncTableOverflowIndicators(wrap), { passive: true });
        });
        syncAllTableOverflows();
        requestAnimationFrame(syncAllTableOverflows);
        if (typeof ResizeObserver !== 'undefined' && mdBodyEl && allTableWraps.length > 0) {
          const pRes = getPaneRes(paneId);
          if (pRes.tableResizeObserver) {
            try { pRes.tableResizeObserver.disconnect(); } catch {}
          }
          const tableRo = new ResizeObserver(() => requestAnimationFrame(syncAllTableOverflows));
          tableRo.observe(mdBodyEl);
          pRes.tableResizeObserver = tableRo;
        }

        restoreScrollNow(scrollEl, tabState);

        if (maxWidthBtn && mdBodyEl) {
          maxWidthBtn.addEventListener('click', () => {
            const next = !mdBodyEl.classList.contains('wf-md-max-width');
            mdBodyEl.classList.toggle('wf-md-max-width', next);
            maxWidthBtn.classList.toggle('active', next);
            maxWidthBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
            mdMaxWidthPref = next;
            try { localStorage.setItem(MD_MAX_WIDTH_KEY, next ? '1' : '0'); } catch {}
            notifyViewStateChange();
            requestAnimationFrame(syncAllTableOverflows);
          });
        }

        const fontDecBtn = ctx.subbarControls.querySelector('[data-wf-el="md-font-dec"]');
        const fontIncBtn = ctx.subbarControls.querySelector('[data-wf-el="md-font-inc"]');
        if (fontDecBtn || fontIncBtn) {
          fontDecBtn?.addEventListener('click', () => {
            const next = applyMdFontSize(loadMdFontSize() - 0.5);
            ctx.showToast(`正文字号 ${next}px`);
            notifyViewStateChange();
            requestAnimationFrame(syncAllTableOverflows);
          });
          fontIncBtn?.addEventListener('click', () => {
            const next = applyMdFontSize(loadMdFontSize() + 0.5);
            ctx.showToast(`正文字号 ${next}px`);
            notifyViewStateChange();
            requestAnimationFrame(syncAllTableOverflows);
          });
        }

        const setTocOpen = (open) => {
          const next = Boolean(open);
          if (tocEl) {
            tocEl.classList.toggle('collapsed', !next);
            delete tocEl.dataset.wfTocAuto;
          }
          tabState.tocOpen = next;
          if (tocBtn) {
            tocBtn.classList.toggle('active', next);
            tocBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
          }
          notifyViewStateChange();
          requestAnimationFrame(syncAllTableOverflows);
        };

        if (tocBtn) {
          tocBtn.classList.toggle('active', showTocInitial);
          tocBtn.setAttribute('aria-pressed', showTocInitial ? 'true' : 'false');
          tocBtn.style.display = headings.length ? '' : 'none';
          tocBtn.addEventListener('click', () => {
            setTocOpen(tocEl?.classList.contains('collapsed'));
          });
        }
        tocCloseBtn?.addEventListener('click', () => {
          setTocOpen(false);
        });

        tocEl?.addEventListener('click', (e) => {
          const btn = e.target.closest?.('.wf-toc-item[data-target]');
          if (!btn) return;
          const target = ctx.docStage.querySelector(`#${btn.dataset.target}`);
          if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });

        if (headings.length > 0 && scrollEl && tocEl) {
          const tocButtons = Array.from(tocEl.querySelectorAll('.wf-toc-item[data-target]'));
          const headingNodes = headings.map((h) => ({ id: h.id, node: ctx.docStage.querySelector(`#${h.id}`) }));
          let rafId = 0;
          const runSync = () => {
            rafId = 0;
            const topRef = scrollEl.getBoundingClientRect().top + 36;
            let activeId = headings[0].id;
            for (const item of headingNodes) {
              if (item.node && item.node.getBoundingClientRect().top <= topRef) {
                activeId = item.id;
              }
            }
            for (const b of tocButtons) {
              b.classList.toggle('active', b.dataset.target === activeId);
            }
          };
          const scheduleSync = () => {
            if (!rafId) rafId = requestAnimationFrame(runSync);
          };
          scrollEl.addEventListener('scroll', scheduleSync, { passive: true });
          runSync();
        }

        mdBodyEl?.addEventListener('click', (e) => {
          const expandBtn = e.target.closest?.('[data-wf-el="table-max-width"]');
          if (expandBtn) {
            e.preventDefault();
            const wrap = expandBtn.closest('.wf-table-wrap');
            if (wrap) {
              const expanded = wrap.classList.toggle('wf-table-expanded');
              expandBtn.classList.toggle('active', expanded);
              expandBtn.setAttribute('aria-pressed', expanded ? 'true' : 'false');
              const labelSpan = expandBtn.querySelector('span');
              if (labelSpan) labelSpan.textContent = expanded ? '还原' : '全宽';
              tabState.expandedTables = allTableWraps
                .map((w, i) => (w.classList.contains('wf-table-expanded') ? i : -1))
                .filter((i) => i >= 0);
              notifyViewStateChange();
              requestAnimationFrame(() => syncTableOverflowIndicators(wrap));
            }
            return;
          }

          const mmdMaxBtn = e.target.closest?.('[data-wf-el="mermaid-max-width"]');
          if (mmdMaxBtn) {
            e.preventDefault();
            const wrap = mmdMaxBtn.closest('[data-wf-el="mermaid-wrap"]');
            if (wrap) {
              const expanded = wrap.classList.toggle('wf-mermaid-expanded');
              mmdMaxBtn.classList.toggle('active', expanded);
              mmdMaxBtn.setAttribute('aria-pressed', expanded ? 'true' : 'false');
              const span = mmdMaxBtn.querySelector('span');
              if (span) span.textContent = expanded ? 'Reset Width' : 'Max Width';
              const allMmd = Array.from(mdBodyEl.querySelectorAll('[data-wf-el="mermaid-wrap"]'));
              tabState.expandedMermaids = allMmd
                .map((w, i) => (w.classList.contains('wf-mermaid-expanded') ? i : -1))
                .filter((i) => i >= 0);
              notifyViewStateChange();
            }
            return;
          }

          const mmdSrcBtn = e.target.closest?.('[data-wf-el="mermaid-toggle-src"]');
          if (mmdSrcBtn) {
            e.preventDefault();
            const wrap = mmdSrcBtn.closest('[data-wf-el="mermaid-wrap"]');
            const stage = wrap?.querySelector('[data-wf-el="mermaid-stage"]');
            const srcEl = wrap?.querySelector('[data-wf-el="mermaid-source"]');
            if (stage && srcEl) {
              const showSrc = srcEl.style.display === 'none';
              srcEl.style.display = showSrc ? '' : 'none';
              stage.style.display = showSrc ? 'none' : '';
              mmdSrcBtn.classList.toggle('active', showSrc);
              mmdSrcBtn.setAttribute('aria-pressed', showSrc ? 'true' : 'false');
              const span = mmdSrcBtn.querySelector('span');
              if (span) span.textContent = showSrc ? 'Diagram' : 'Source';
            }
            return;
          }

          const mmdZoomBtn = e.target.closest?.('[data-wf-el="mermaid-zoom-out"], [data-wf-el="mermaid-zoom-in"], [data-wf-el="mermaid-zoom-reset"]');
          if (mmdZoomBtn) {
            e.preventDefault();
            const wrap = mmdZoomBtn.closest('[data-wf-el="mermaid-wrap"]');
            const stage = wrap?.querySelector('[data-wf-el="mermaid-stage"]');
            const svg = stage?.querySelector('svg');
            const lbl = wrap?.querySelector('[data-wf-el="mermaid-zoom-lbl"]');
            if (svg) {
              const kind = mmdZoomBtn.getAttribute('data-wf-el');
              let z = Number(svg.dataset.wfZoom || 1);
              if (kind === 'mermaid-zoom-out') z = Math.max(0.4, z / 1.2);
              else if (kind === 'mermaid-zoom-in') z = Math.min(3.5, z * 1.2);
              else z = 1;
              svg.dataset.wfZoom = String(z);
              svg.style.width = z === 1 ? '' : `${Math.round(z * 100)}%`;
              svg.style.maxWidth = z === 1 ? '100%' : 'none';
              if (lbl) lbl.textContent = z === 1 ? 'Fit' : `${Math.round(z * 100)}%`;
            }
            return;
          }

          const a = e.target.closest?.('a[data-wf-link]');
          if (!a) return;
          const href = a.getAttribute('data-wf-link') || '';
          const openTarget = (targetUrl) => {
            if (typeof ctx.openLinkFromDoc === 'function') {
              return ctx.openLinkFromDoc(targetUrl, { ctrlKey: e.ctrlKey || e.metaKey, altKey: e.altKey });
            }
            return ctx.openLocalInput(targetUrl);
          };
          if (href.startsWith('#')) {
            e.preventDefault();
            const slug = href.slice(1).toLowerCase();
            const match = headings.find((h) => h.id === slug || h.text.toLowerCase().includes(slug));
            if (match) ctx.docStage.querySelector(`#${match.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
          }
          if (href.toLowerCase().startsWith('file:///')) {
            e.preventDefault();
            void openTarget(href);
            return;
          }
          if (/^https?:\/\//i.test(href)) {
            e.preventDefault();
            window.open(href, '_blank', 'noopener,noreferrer');
            return;
          }
          if (mdDir) {
            e.preventDefault();
            const lineMatch = href.match(/#L(\d+)$/i);
            const cleanRel = href.replace(/#.*$/, '');
            const resolved = joinRelPath(mdDir, cleanRel);
            const target = lineMatch ? `${resolved}#L${lineMatch[1]}` : resolved;
            void openTarget(target);
          }
        });
        if (mermaidBlocks.length > 0) {
          void renderMermaidBlocks(mdBodyEl, mermaidBlocks, {
            paneId,
            ctx,
            tab,
            tabState,
            scrollEl,
            didUserScroll: () => userScrolledDuringBoot,
          });
        }
        return;
      }

      if (tab.textMode === 'preview' && isHtml) {
        ctx.docStage.innerHTML = `<iframe data-wf-el="html-iframe" class="wf-html-iframe" sandbox="allow-scripts"></iframe>`;
        const ifr = ctx.docStage.querySelector('[data-wf-el="html-iframe"]');
        const loadHtmlFrame = () => {
          if (!ifr) return;
          if (!tab.isMemory && !isDirtyNow()) {
            const qs = new URLSearchParams({
              path: tab.path,
              workspaceUris: JSON.stringify(ctx.getWorkspaceUris()),
              t: String(Date.now()),
            });
            ifr.removeAttribute('srcdoc');
            void ctx.fetchFn(`/api/wf/html-render?${qs.toString()}`).then(async response=>{if(!response.ok)throw Error('HTML 预览失败');const html=await response.text();if(ctx.isCurrentTab(tab))ifr.srcdoc=html;}).catch(error=>ctx.showToast(error.message));
          } else {
            ifr.removeAttribute('src');
            ifr.srcdoc = getActiveContent();
          }
        };
        const bindHtmlFrameSelection = () => {
          try {
            const win = ifr?.contentWindow;
            const doc = ifr?.contentDocument;
            if (!win || !doc || (boundHtmlDocs && boundHtmlDocs.has(doc))) return;
            if (boundHtmlDocs) boundHtmlDocs.add(doc);

            const computeHtmlSelection = () => {
              const sel = win.getSelection ? win.getSelection() : null;
              if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
              let text = sel.toString().trim();
              if (!text) return null;
              if (text.length > 1400) text = `${text.slice(0, 1400)}…`;
              const range = sel.getRangeAt(0);
              const clientRects = Array.from(range.getClientRects()).filter((r) => r && r.width > 1 && r.height > 1);
              const rawRect = clientRects[clientRects.length - 1] || range.getBoundingClientRect();
              const ifrRect = ifr.getBoundingClientRect();
              return {
                source: 'html',
                filePath: tab.path,
                fileName: tab.name,
                startLine: 0,
                endLine: 0,
                selectedText: text,
                anchorRect: {
                  left: ifrRect.left + (rawRect?.left || 24),
                  right: ifrRect.left + (rawRect?.right || 144),
                  top: ifrRect.top + (rawRect?.top || 24),
                  bottom: ifrRect.top + (rawRect?.bottom || 48),
                  width: rawRect?.width || 120,
                  height: rawRect?.height || 24,
                },
              };
            };

            doc.addEventListener('pointerdown', () => {
              try {
                window.postMessage({ type: 'wf-frame-interact', suppressMs: 1500, forceSuppress: true }, window.location.origin);
              } catch {}
            }, true);

            doc.addEventListener('mouseup', () => {
              try {
                window.postMessage({ type: 'wf-suppress-popover', ms: 1500, force: true }, window.location.origin);
              } catch {}
              setTimeout(() => {
                try {
                  const payload = computeHtmlSelection();
                  if (payload) {
                    window.postMessage({ type: 'wf-html-selection', payload }, window.location.origin);
                  } else {
                    window.postMessage({ type: 'wf-html-selection-clear' }, window.location.origin);
                  }
                } catch {}
              }, 15);
            });

            doc.addEventListener('selectionchange', () => {
              try {
                const sel = win.getSelection ? win.getSelection() : null;
                if (!sel || sel.isCollapsed || !sel.toString().trim()) {
                  window.postMessage({ type: 'wf-html-selection-clear' }, window.location.origin);
                }
              } catch {}
            });

            doc.addEventListener('scroll', () => {
              try {
                window.postMessage({ type: 'wf-html-selection-clear' }, window.location.origin);
              } catch {}
            }, true);

            doc.addEventListener('keydown', (e) => {
              if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key || '').toLowerCase() === 'l') {
                const payload = computeHtmlSelection();
                if (payload) {
                  e.preventDefault();
                  e.stopPropagation();
                  window.postMessage({ type: 'wf-html-quote-now', payload }, window.location.origin);
                }
              }
            }, true);
          } catch {}
        };
        ifr?.addEventListener('load', bindHtmlFrameSelection);
        loadHtmlFrame();
        ctx.subbarControls.querySelector('[data-wf-el="html-reload"]')?.addEventListener('click', loadHtmlFrame);
        ctx.subbarControls.querySelector('[data-wf-el="html-browser"]')?.addEventListener('click', () => ctx.openDefault(tab.path));
        return;
      }

      // Source / Line-numbered Code View
      const drawSource = () => {
        const lines = getActiveContent().replace(/\r\n/g, '\n').split('\n');
        const qLower = findQuery.trim().toLowerCase();
        const rowsHtml = lines
          .map((line, idx) => `<tr data-line="${idx + 1}"><td class="wf-ln">${idx + 1}</td><td class="wf-lc">${highlightLineHtml(line, qLower)}</td></tr>`)
          .join('');
        ctx.docStage.innerHTML = `<div data-wf-el="code-wrap" class="wf-code-wrap${tab.wrapLines ? ' wf-wrap' : ''}"><table class="wf-code-table"><tbody>${rowsHtml}</tbody></table></div>`;
      };
      drawSource();
      const codeWrapEl = ctx.docStage.querySelector('[data-wf-el="code-wrap"]');
      attachScrollTracker(codeWrapEl, tabState);
      if (tab.targetLine > 0) {
        const row = ctx.docStage.querySelector(`tr[data-line="${tab.targetLine}"]`);
        tab.targetLine = 0;
        if (row) {
          row.style.background = 'var(--wf-selected)';
          requestAnimationFrame(() => row.scrollIntoView({ block: 'center', behavior: 'smooth' }));
        }
      } else {
        restoreScrollNow(codeWrapEl, tabState);
      }

      const findEl = ctx.subbarControls.querySelector('[data-wf-el="txt-find"]');
      findEl?.addEventListener('input', () => {
        findQuery = findEl.value;
        currentHitIdx = -1;
        drawSource();
      });
      const stepHit = () => {
        const hits = Array.from(ctx.docStage.querySelectorAll('.wf-find-hit'));
        if (!hits.length) return;
        hits.forEach((h) => h.classList.remove('current'));
        currentHitIdx = (currentHitIdx + 1) % hits.length;
        const target = hits[currentHitIdx];
        target.classList.add('current');
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
      ctx.subbarControls.querySelector('[data-wf-el="find-next"]')?.addEventListener('click', stepHit);
      findEl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          stepHit();
        }
      });
      ctx.subbarControls.querySelector('[data-wf-el="txt-wrap"]')?.addEventListener('click', (e) => {
        tab.wrapLines = !tab.wrapLines;
        e.target.classList.toggle('active', tab.wrapLines);
        ctx.docStage.querySelector('[data-wf-el="code-wrap"]')?.classList.toggle('wf-wrap', tab.wrapLines);
        notifyViewStateChange();
      });
    };

    renderView();
  }

  globalScope.WorkspaceFilesViewers = {
    getDraft:(path,paneId)=>draftTexts.get(getTabViewKey(path,paneId)),
    hasUnsavedPdf:(path,paneId)=>[...pdfFrames.entries()].some(([key,frame])=>(!path||key.endsWith('|'+normKey(path)))&&(!paneId||key.startsWith(paneId+'|'))&&frame.contentWindow?.__agcfPdf?.isDirty()),
    renderMediaTab,
    renderOfficeTab,
    renderLegacyOfficeTab,
    renderTextTab,
    renderPdfTab,
    reloadPdfTab,
    flushPdfFrameReadingState,
    flushAllPdfReadingStates,
    removePdfFrame,
    clearPanePdfFrames,
    clearNonPdfResources,
    savePaneViewState,
    restorePaneScrollIfReset,
    clearTabViewState,
    moveTabViewState,
    setOnViewStateChange,
    exportTabViewStates,
    importTabViewStates,
    getMdPrefs,
    applyMdPrefs,
    renderSafeMarkdown,
    escapeHtml,
  };
})(globalThis);
