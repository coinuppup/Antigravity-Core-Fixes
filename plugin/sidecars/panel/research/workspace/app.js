(function () {
  'use strict';

  const { initNativeThemeSync = () => {} } = globalThis.WorkspaceFilesTheme || {};
  const Viewers = globalThis.WorkspaceFilesViewers || {};

  const scopedStorage=window.__agcfScopedStorage;
  const TABS_STORAGE_KEY = 'ag_wf_open_tabs_v2';
  const TABS_B_STORAGE_KEY = 'ag_wf_open_tabs_b_v2';
  const TABS_C_STORAGE_KEY = 'ag_wf_open_tabs_c_v2';
  const TABS_D_STORAGE_KEY = 'ag_wf_open_tabs_d_v2';
  const PANE_TAB_STORAGE_KEYS = {
    a: TABS_STORAGE_KEY,
    b: TABS_B_STORAGE_KEY,
    c: TABS_C_STORAGE_KEY,
    d: TABS_D_STORAGE_KEY,
  };
  const ALL_PANE_IDS = ['a', 'b', 'c', 'd'];
  const VALID_SPLIT_MODES = ['none', 'h', 'v', 'left-2r', 'right-2l', 'top-2b', 'bottom-2t', 'cols-3', 'rows-3', 'grid-2x2'];
  const SPLIT_MODE_LABELS = {
    none: '单栏视图',
    h: '左右分栏',
    v: '上下分栏',
    'left-2r': '左主右二分栏',
    'right-2l': '左二右主分栏',
    'top-2b': '上主下二分栏',
    'bottom-2t': '上二下主分栏',
    'cols-3': '三列并排',
    'rows-3': '三行并排',
    'grid-2x2': '四宫格分栏',
  };
  const LAYOUT_STORAGE_KEY = 'ag_wf_workbench_layout_v2';
  const AUTO_FOLLOW_KEY = 'ag_wf_auto_follow_v1';
  const MAX_OPEN_TABS = 12;

  function loadLayoutPrefs() {
    try {
      const raw = scopedStorage.getItem(LAYOUT_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        treeSide: parsed?.treeSide === 'right' ? 'right' : 'left',
        treeWidth: Math.min(560, Math.max(170, Number(parsed?.treeWidth) || 260)),
        treeCollapsed: Boolean(parsed?.treeCollapsed),
        splitMode: VALID_SPLIT_MODES.includes(parsed?.splitMode) ? parsed.splitMode : 'none',
        splitRatio: Math.min(85, Math.max(15, Number(parsed?.splitRatio) || 50)),
        splitRatioSub: Math.min(85, Math.max(15, Number(parsed?.splitRatioSub) || 50)),
        tabWrap: Boolean(parsed?.tabWrap),
      };
    } catch {
      return { treeSide: 'left', treeWidth: 260, treeCollapsed: false, splitMode: 'none', splitRatio: 50, splitRatioSub: 50, tabWrap: false };
    }
  }

  function getVisiblePaneIds(mode = layoutPrefs.splitMode) {
    if (mode === 'none') return ['a'];
    if (mode === 'h' || mode === 'v') return ['a', 'b'];
    if (mode === 'grid-2x2') return ['a', 'b', 'c', 'd'];
    if (mode === 'left-2r' || mode === 'right-2l' || mode === 'top-2b' || mode === 'bottom-2t' || mode === 'cols-3' || mode === 'rows-3') return ['a', 'b', 'c'];
    return ['a'];
  }

  function normalizePaneId(id) {
    return ALL_PANE_IDS.includes(id) ? id : 'a';
  }

  function getNextVisiblePaneId(fromId = state.activePaneId) {
    const vis = getVisiblePaneIds();
    if (vis.length <= 1) return 'a';
    const idx = vis.indexOf(normalizePaneId(fromId));
    return vis[(idx + 1 + vis.length) % vis.length];
  }

  function getPaneDisplayName(mode, paneId) {
    const map = {
      h: { a: '左栏', b: '右栏' },
      v: { a: '上栏', b: '下栏' },
      'left-2r': { a: '左主栏', b: '右上栏', c: '右下栏' },
      'right-2l': { a: '左上栏', b: '右主栏', c: '左下栏' },
      'top-2b': { a: '上主栏', b: '左下栏', c: '右下栏' },
      'bottom-2t': { a: '左上栏', b: '下主栏', c: '右上栏' },
      'cols-3': { a: '左列', b: '中列', c: '右列' },
      'rows-3': { a: '上行', b: '中行', c: '下行' },
      'grid-2x2': { a: '左上', b: '右上', c: '左下', d: '右下' },
    };
    return map[mode]?.[paneId] || `分栏 ${String(paneId).toUpperCase()}`;
  }

  function normalizeTabOrder(list) {
    if (!Array.isArray(list) || list.length <= 1) return list;
    const pinnedTabs = list.filter((t) => t.pinned);
    const regularTabs = list.filter((t) => !t.pinned);
    list.splice(0, list.length, ...pinnedTabs, ...regularTabs);
    return list;
  }

  function loadPersistedTabs(storageKey = TABS_STORAGE_KEY) {
    try {
      const raw = scopedStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      const mapped = parsed
        .filter((t) => t && typeof t.path === 'string' && t.path && !t.isMemory)
        .slice(0, MAX_OPEN_TABS)
        .map((t) => ({
          path: t.path,
          name: t.name || t.path.split(/[\\/]/).pop() || 'File',
          relPath: t.relPath || t.name || t.path,
          ext: t.ext || '',
          viewKind: t.viewKind || 'text',
          size: t.size || 0,
          pinned: Boolean(t.pinned),
          wrapLines: Boolean(t.wrapLines),
          textMode: typeof t.textMode === 'string' ? t.textMode : undefined,
          dirty: false,
          isMemory: false,
        }));
      return normalizeTabOrder(mapped);
    } catch {
      return [];
    }
  }

  const layoutPrefs = loadLayoutPrefs();
  let syncTexLayout = 'auto';
  const panes = {
    a: { id: 'a', openTabs: loadPersistedTabs(TABS_STORAGE_KEY), activeTabPath: '', renderSeq: 0 },
    b: { id: 'b', openTabs: loadPersistedTabs(TABS_B_STORAGE_KEY), activeTabPath: '', renderSeq: 0 },
    c: { id: 'c', openTabs: loadPersistedTabs(TABS_C_STORAGE_KEY), activeTabPath: '', renderSeq: 0 },
    d: { id: 'd', openTabs: loadPersistedTabs(TABS_D_STORAGE_KEY), activeTabPath: '', renderSeq: 0 },
  };
  const state = {
    workspaceUris: [],
    workspaceUrisKey: '',
    hostWorkspaceUris: [],
    workspaces: [],
    workspaceLoadError: '',
    artifacts: [],
    chatLinks: [],
    chatLinksSig: '',
    chatSource: 'all',
    chatSectionCollapsed: false,
    expanded: new Set(),
    dirCache: new Map(),
    multiSelected: new Map(),
    searchQuery: '',
    scope: 'all',
    selectedPath: '',
    activePaneId: 'a',
    qpTab: 'zotero',
    sincePdfTs: 0,
    sinceDocTs: 0,
    sinceHookTs: 0,
    sincePopoverTs: 0,
    sinceCalibrateTs: 0,
    popoverEnabled: false,
    autoPasteToChat: true,
    chatAnchorCalibrated: false,
    quoteQueue: (() => {
      try {
        const items = JSON.parse(scopedStorage.getItem('agcf-quote-queue') || '[]');
        return Array.isArray(items) ? items.filter(item => typeof item === 'string').slice(0, 30) : [];
      } catch { return []; }
    })(),
    activeDocSelection: null,
    autoFollow: (() => {
      try { return scopedStorage.getItem(AUTO_FOLLOW_KEY) === '1'; } catch { return false; }
    })(),
  };

  const makePaneDom = (pid) => ({
    pane: document.getElementById(`wf-pane-${pid}`),
    tabsBar: document.getElementById(`wf-tabs-${pid}`),
    tabListBtn: document.getElementById(`wf-tab-list-btn-${pid}`),
    subbar: document.getElementById(`wf-subbar-${pid}`),
    subbarBreadcrumb: document.getElementById(`subbar-breadcrumb-${pid}`),
    subbarInfo: document.getElementById(`subbar-info-${pid}`),
    subbarControls: document.getElementById(`subbar-controls-${pid}`),
    subbarRefresh: document.getElementById(`subbar-refresh-${pid}`),
    emptyStage: document.getElementById(`wf-empty-stage-${pid}`),
    docStage: document.getElementById(`wf-doc-stage-${pid}`),
    pdfLayer: document.getElementById(`wf-pdf-layer-${pid}`),
  });
  const paneDom = {
    a: makePaneDom('a'),
    b: makePaneDom('b'),
    c: makePaneDom('c'),
    d: makePaneDom('d'),
  };

  const el = {
    workbench: document.getElementById('workbench'),
    splitContainer: document.getElementById('wf-split-container'),
    splitDivider: document.getElementById('wf-split-divider'),
    splitDividerSub: document.getElementById('wf-split-divider-sub'),
    splitHBtn: document.getElementById('split-h-btn'),
    splitVBtn: document.getElementById('split-v-btn'),
    splitLayoutBtn: document.getElementById('split-layout-btn'),
    layoutPopover: document.getElementById('wf-layout-popover'),
    layoutHint: document.getElementById('wf-layout-hint'),
    tabListBtnA: document.getElementById('wf-tab-list-btn-a'),
    tabListBtnB: document.getElementById('wf-tab-list-btn-b'),
    tabListBtnC: document.getElementById('wf-tab-list-btn-c'),
    tabListBtnD: document.getElementById('wf-tab-list-btn-d'),
    tabListPopover: document.getElementById('wf-tab-list-popover'),
    moreBtn: document.getElementById('wf-more-btn'),
    moreDot: document.getElementById('wf-more-dot'),
    morePopover: document.getElementById('wf-more-popover'),
    quoteCurrentFileBtn: document.getElementById('quote-current-file-btn'),
    splitSwapPanesBtn: document.getElementById('split-swap-panes-btn'),
    splitCloseBtn: document.getElementById('split-close-btn'),
    popoverToggleBtn: document.getElementById('popover-toggle-btn'),
    popoverTogglePill: document.getElementById('popover-toggle-pill'),
    quotePasteBtn: document.getElementById('quote-paste-btn'),
    quotePastePill: document.getElementById('quote-paste-pill'),
    quoteCalibrateState: document.getElementById('quote-calibrate-state'),
    quoteCalibrateBtn: document.getElementById('quote-calibrate-btn'),
    autoFollowBtn: document.getElementById('auto-follow-btn'),
    autoFollowPill: document.getElementById('auto-follow-pill'),
    tabWrapToggleBtn: document.getElementById('tab-wrap-toggle-btn'),
    tabWrapPill: document.getElementById('tab-wrap-pill'),
    quickOpenBtn: document.getElementById('quick-open-btn'),
    swapLayoutBtn: document.getElementById('swap-layout-btn'),
    swapLayoutSub: document.getElementById('swap-layout-sub'),
    toggleTreeBtn: document.getElementById('toggle-tree-btn'),
    splitter: document.getElementById('wf-splitter'),
    treePane: document.getElementById('tree-pane'),
    searchInput: document.getElementById('search-input'),
    searchClearBtn: document.getElementById('search-clear-btn'),
    scopeBtns: Array.from(document.querySelectorAll('.wf-seg-btn[data-scope]')),
    revealClipBtn: document.getElementById('reveal-clip-btn'),
    refreshBtn: document.getElementById('refresh-btn'),
    treeStage: document.getElementById('tree-stage'),
    batchBar: document.getElementById('wf-batch-bar'),
    quickPopover: document.getElementById('wf-quick-popover'),
    qpPathInput: document.getElementById('qp-path-input'),
    qpOpenBtn: document.getElementById('qp-open-btn'),
    qpClipBtn: document.getElementById('qp-clip-btn'),
    qpTabZotero: document.getElementById('qp-tab-zotero'),
    qpTabRecent: document.getElementById('qp-tab-recent'),
    qpSearchInput: document.getElementById('qp-search-input'),
    qpList: document.getElementById('qp-list'),
    dropOverlay: document.getElementById('wf-drop-overlay'),
    bcDropdown: document.getElementById('wf-bc-dropdown'),
    ctxMenu: document.getElementById('wf-ctx-menu'),
    selectionPill: document.getElementById('wf-selection-pill'),
    selQuoteBtn: document.getElementById('wf-sel-quote-btn'),
    selAskBtn: document.getElementById('wf-sel-ask-btn'),
    selAppendBtn: document.getElementById('wf-sel-append-btn'),
    quoteTray: document.getElementById('wf-quote-tray'),
    quoteItems: document.getElementById('wf-qt-items'),
    qtCount: document.getElementById('wf-qt-count'),
    qtSendBtn: document.getElementById('wf-qt-send-btn'),
    qtCopyBtn: document.getElementById('wf-qt-copy-btn'),
    qtClearBtn: document.getElementById('wf-qt-clear-btn'),
    toast: document.getElementById('wf-toast'),
  };

  let toastTimer = null;
  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2200);
  }

  function normKey(p) {
    const value=String(p||'').replace(/\\/g,'/').replace(/([^/])\/{2,}/g,'$1/').replace(/([^:])\/$/,'$1');
    return navigator.platform.startsWith('Win')?value.toLowerCase():value;
  }

  function pathWithin(path, root) {
    const key = normKey(path), base = normKey(root);
    return key === base || key.startsWith(base.replace(/\/$/, '') + '/');
  }

  function parentDirectory(path) {
    const value = String(path).replace(/\\/g, '/').replace(/\/$/, '');
    const index = value.lastIndexOf('/');
    if (index < 0) return '';
    const parent = value.slice(0, index) || '/';
    return /^[A-Za-z]:$/.test(parent) ? parent + '/' : parent;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function encodeClickableFileUrl(fsPath, { line = 0, endLine = 0, page = 0 } = {}) {
    let s = String(fsPath || '').replace(/\\/g, '/');
    if (/^[a-z]:/.test(s)) s = s[0].toUpperCase() + s.slice(1);
    s=s.split('/').map(part=>/^[A-Za-z]:$/.test(part)?part:encodeURIComponent(part)).join('/');
    let uri = s.startsWith('/') ? `file://${s}` : `file:///${s}`;
    const sLine = Number(line) || 0;
    const eLine = Number(endLine) || 0;
    const pNum = Number(page) || 0;
    if (sLine > 0) {
      uri += eLine > sLine ? `#L${sLine}-L${eLine}` : `#L${sLine}`;
    } else if (pNum > 0 && /\.pdf$/i.test(s)) {
      uri += `#page=${pNum}`;
    }
    return uri;
  }

  function formatClickableLink(item) {
    return `[${item.name || 'file'}](${encodeClickableFileUrl(item.path)})`;
  }

  function getExtFromName(name) {
    const idx = String(name || '').lastIndexOf('.');
    return idx >= 0 ? String(name).slice(idx).toLowerCase() : '';
  }

  function classifyViewKind(filePathOrExt) {
    const ext = filePathOrExt.startsWith('.') ? filePathOrExt.toLowerCase() : getExtFromName(filePathOrExt);
    if (ext === '.pdf') return 'pdf';
    if (['.doc', '.ppt'].includes(ext)) return 'legacy-office';
    if (['.docx', '.xlsx', '.xls', '.csv', '.pptx'].includes(ext)) return 'office';
    if (['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return 'media';
    if (ext === '.md' || ext === '.markdown' || ext === '.mdx') return 'markdown';
    if (ext === '.html' || ext === '.htm') return 'html';
    return 'text';
  }

  async function copyTextSafe(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function getFetchFn() {
    if(window.__agcfResearchFetch)return window.__agcfResearchFetch;
    return window.sidecar && typeof window.sidecar.fetch === 'function'
      ? window.sidecar.fetch.bind(window.sidecar)
      : window.fetch.bind(window);
  }

  async function apiGetJson(endpoint, params = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const url = qs.toString() ? `${endpoint}?${qs.toString()}` : endpoint;
    const res = await getFetchFn()(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  }

  async function apiPostJson(endpoint, payload = {}) {
    const res = await getFetchFn()(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  }

  async function saveWorkbenchDefault(patch) {
    const defaults = await apiPostJson('/api/wf/defaults', patch);
    try { scopedStorage.setItem('agcf-workbench-defaults-applied', JSON.stringify([defaults.autoFollowOutputs, defaults.multiRowTabs, defaults.fileTreeSide])); } catch {}
  }

  let sessionHydrated = false;
  let restoredHasSession = false;
  let sessionSaveTimer = null;
  let lastSavedSessionJson = '';

  function serializePaneTabs(id) {
    return panes[id].openTabs
      .filter((t) => t && !t.isMemory)
      .slice(0, MAX_OPEN_TABS)
      .map((t) => ({
        path: t.path,
        name: t.name,
        relPath: t.relPath || t.name,
        ext: t.ext || getExtFromName(t.name),
        viewKind: t.viewKind || classifyViewKind(t.path),
        size: t.size || 0,
        pinned: Boolean(t.pinned),
        wrapLines: Boolean(t.wrapLines),
        textMode: typeof t.textMode === 'string' ? t.textMode : undefined,
      }));
  }

  function buildSessionSnapshot() {
    if (!document.hidden) {
      for (const pid of ALL_PANE_IDS) {
        if (panes[pid].activeTabPath) {
          Viewers.savePaneViewState?.(pid, paneDom[pid]?.docStage, panes[pid].activeTabPath);
        }
      }
    }
    const mdPrefs = Viewers.getMdPrefs ? Viewers.getMdPrefs() : { fontSize: 14, maxWidth: false };
    const activeTabKeySet = new Set();
    for (const pid of ALL_PANE_IDS) {
      for (const t of panes[pid].openTabs) {
        if (t && !t.isMemory && t.path) {
          activeTabKeySet.add(`${pid}|${normKey(t.path)}`);
        }
      }
    }
    const visibleIds = getVisiblePaneIds();
    return {
      version: 1,
      updatedAt: Date.now(),
      layout: {
        treeSide: layoutPrefs.treeSide === 'left' ? 'left' : 'right',
        treeWidth: Math.min(560, Math.max(170, Number(layoutPrefs.treeWidth) || 276)),
        treeCollapsed: Boolean(layoutPrefs.treeCollapsed),
        splitMode: VALID_SPLIT_MODES.includes(layoutPrefs.splitMode) ? layoutPrefs.splitMode : 'none',
        splitRatio: Math.min(85, Math.max(15, Number(layoutPrefs.splitRatio) || 50)),
        splitRatioSub: Math.min(85, Math.max(15, Number(layoutPrefs.splitRatioSub) || 50)),
        tabWrap: Boolean(layoutPrefs.tabWrap),
      },
      ui: {
        activePaneId: visibleIds.includes(state.activePaneId) ? state.activePaneId : 'a',
        scope: state.scope || 'all',
        chatSource: state.chatSource || 'all',
        chatSectionCollapsed: Boolean(state.chatSectionCollapsed),
        autoFollow: Boolean(state.autoFollow),
        mdFontSize: Number(mdPrefs.fontSize) || 14,
        mdMaxWidth: Boolean(mdPrefs.maxWidth),
        expandedDirs: Array.from(state.expanded).slice(0, 120),
      },
      panes: {
        a: { activeTabPath: panes.a.activeTabPath || '', openTabs: serializePaneTabs('a') },
        b: { activeTabPath: panes.b.activeTabPath || '', openTabs: serializePaneTabs('b') },
        c: { activeTabPath: panes.c.activeTabPath || '', openTabs: serializePaneTabs('c') },
        d: { activeTabPath: panes.d.activeTabPath || '', openTabs: serializePaneTabs('d') },
      },
      viewStates: Viewers.exportTabViewStates ? Viewers.exportTabViewStates(activeTabKeySet) : {},
    };
  }

  let sessionSaving=false,sessionPending=false;
  async function flushSessionSave({ keepalive = false } = {}) {
    if(sessionSaving){sessionPending=true;return;}
    if (!sessionHydrated) return;
    if (sessionSaveTimer) {
      clearTimeout(sessionSaveTimer);
      sessionSaveTimer = null;
    }
    sessionSaving=true;
    try {
      const snapshot = buildSessionSnapshot();
      const sigJson = JSON.stringify({
        version: snapshot.version,
        layout: snapshot.layout,
        ui: snapshot.ui,
        panes: snapshot.panes,
        viewStates: snapshot.viewStates,
      });
      if (sigJson === lastSavedSessionJson) return;
      const response=await getFetchFn()('/api/wf/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot),
        ...(keepalive ? { keepalive: true } : {}),
      });
      if(!response.ok)throw Error('工作台状态保存失败');
      lastSavedSessionJson=sigJson;
    } catch {scheduleSessionSave(2000);}
    finally{sessionSaving=false;if(sessionPending){sessionPending=false;scheduleSessionSave(0);}}
  }

  function scheduleSessionSave(delayMs = 450) {
    if (!sessionHydrated) return;
    if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
    sessionSaveTimer = setTimeout(() => {
      sessionSaveTimer = null;
      void flushSessionSave();
    }, delayMs);
  }

  async function restoreSessionFromDisk() {
    const savedActive = { a: '', b: '', c: '', d: '' };
    let savedActivePaneId = 'a';
    try {
      const res = await apiGetJson('/api/wf/session');
      if (res?.exists && res?.session && typeof res.session === 'object') {
        restoredHasSession = true;
        const s = res.session;
        if (s.layout && typeof s.layout === 'object') {
          layoutPrefs.treeSide = s.layout.treeSide === 'left' ? 'left' : 'right';
          layoutPrefs.treeWidth = Math.min(560, Math.max(170, Number(s.layout.treeWidth) || 276));
          layoutPrefs.treeCollapsed = Boolean(s.layout.treeCollapsed);
          layoutPrefs.splitMode = VALID_SPLIT_MODES.includes(s.layout.splitMode) ? s.layout.splitMode : 'none';
          layoutPrefs.splitRatio = Math.min(85, Math.max(15, Number(s.layout.splitRatio) || 50));
          layoutPrefs.splitRatioSub = Math.min(85, Math.max(15, Number(s.layout.splitRatioSub) || 50));
          layoutPrefs.tabWrap = Boolean(s.layout.tabWrap);
          try { scopedStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layoutPrefs)); } catch {}
        }
        const vis = getVisiblePaneIds(layoutPrefs.splitMode);
        if (s.ui && typeof s.ui === 'object') {
          savedActivePaneId = vis.includes(s.ui.activePaneId) ? s.ui.activePaneId : 'a';
          state.activePaneId = savedActivePaneId;
          if (['all', 'chat', 'workspaces', 'artifacts'].includes(s.ui.scope)) {
            state.scope = s.ui.scope;
            el.scopeBtns.forEach((b) => b.classList.toggle('active', b.dataset.scope === state.scope));
          }
          if (['all', 'transcript', 'artifacts'].includes(s.ui.chatSource)) {
            state.chatSource = s.ui.chatSource;
          }
          state.chatSectionCollapsed = Boolean(s.ui.chatSectionCollapsed);
          state.autoFollow = Boolean(s.ui.autoFollow);
          try { scopedStorage.setItem(AUTO_FOLLOW_KEY, state.autoFollow ? '1' : '0'); } catch {}
          Viewers.applyMdPrefs?.({ fontSize: s.ui.mdFontSize, maxWidth: s.ui.mdMaxWidth });
          if (Array.isArray(s.ui.expandedDirs)) {
            state.expanded = new Set(s.ui.expandedDirs.filter((d) => typeof d === 'string' && d.trim()).map(normKey));
          }
        }
        if (s.viewStates && typeof s.viewStates === 'object') {
          Viewers.importTabViewStates?.(s.viewStates);
        }
        for (const pid of ALL_PANE_IDS) {
          const paneData = s.panes?.[pid];
          if (!paneData || !Array.isArray(paneData.openTabs)) continue;
          const mapped = paneData.openTabs
            .filter((t) => t && typeof t.path === 'string' && t.path && !t.isMemory)
            .slice(0, MAX_OPEN_TABS)
            .map((t) => ({
              path: t.path,
              name: t.name || t.path.split(/[\\/]/).pop() || 'File',
              relPath: t.relPath || t.name || t.path,
              ext: t.ext || getExtFromName(t.name || t.path),
              viewKind: t.viewKind || classifyViewKind(t.path),
              size: Number(t.size) || 0,
              pinned: Boolean(t.pinned),
              wrapLines: Boolean(t.wrapLines),
              textMode: typeof t.textMode === 'string' ? t.textMode : undefined,
              dirty: false,
              isMemory: false,
            }));
          panes[pid].openTabs = normalizeTabOrder(mapped);
          const storageKey = PANE_TAB_STORAGE_KEYS[pid] || TABS_STORAGE_KEY;
          try { scopedStorage.setItem(storageKey, JSON.stringify(panes[pid].openTabs)); } catch {}
          savedActive[pid] = typeof paneData.activeTabPath === 'string' ? paneData.activeTabPath : '';
        }
      }
    } catch {}
    return { savedActive, savedActiveA: savedActive.a, savedActiveB: savedActive.b, savedActivePaneId };
  }

  function persistLayoutPrefs() {
    try { scopedStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layoutPrefs)); } catch {}
    scheduleSessionSave(300);
  }

  function updateMoreDot() {
    const anyOn = Boolean(state.popoverEnabled || state.autoFollow || layoutPrefs.tabWrap);
    el.moreBtn?.classList.toggle('has-active', anyOn);
  }

  function applyLayoutPrefs() {
    if (!el.workbench) return;
    el.workbench.classList.toggle('tree-left', layoutPrefs.treeSide === 'left');
    el.workbench.classList.toggle('tree-right', layoutPrefs.treeSide !== 'left');
    el.workbench.classList.toggle('tree-collapsed', layoutPrefs.treeCollapsed);
    document.documentElement.style.setProperty('--wf-tree-w', `${layoutPrefs.treeWidth}px`);
    el.toggleTreeBtn?.classList.toggle('active', !layoutPrefs.treeCollapsed);
    el.swapLayoutBtn?.classList.toggle('active', layoutPrefs.treeSide === 'left');
    if (el.swapLayoutSub) {
      el.swapLayoutSub.textContent = layoutPrefs.treeSide === 'left'
        ? '当前在左侧 · 点击移至右侧'
        : '当前在右侧 · 点击移至左侧';
    }

    const wrapOn = Boolean(layoutPrefs.tabWrap);
    for (const pid of ALL_PANE_IDS) {
      paneDom[pid]?.tabsBar?.closest?.('.wf-tabbar')?.classList.toggle('tabs-wrap', wrapOn);
    }
    el.tabWrapToggleBtn?.classList.toggle('active', wrapOn);
    el.tabWrapToggleBtn?.setAttribute('aria-pressed', wrapOn ? 'true' : 'false');
    if (el.tabWrapPill) {
      el.tabWrapPill.textContent = wrapOn ? 'ON' : 'OFF';
      el.tabWrapPill.classList.toggle('active', wrapOn);
    }

    const visibleIds = getVisiblePaneIds();
    if (!visibleIds.includes(state.activePaneId)) {
      state.activePaneId = 'a';
    }
    if (el.splitContainer) {
      for (const m of VALID_SPLIT_MODES) {
        el.splitContainer.classList.remove(`split-${m}`);
      }
      el.splitContainer.classList.add(`split-${layoutPrefs.splitMode}`);
    }
    document.documentElement.style.setProperty('--wf-split-ratio', `${layoutPrefs.splitRatio}%`);
    document.documentElement.style.setProperty('--wf-split-ratio-sub', `${layoutPrefs.splitRatioSub}%`);
    el.splitHBtn?.classList.toggle('active', layoutPrefs.splitMode === 'h');
    el.splitHBtn?.setAttribute('aria-pressed', layoutPrefs.splitMode === 'h' ? 'true' : 'false');
    el.splitVBtn?.classList.toggle('active', layoutPrefs.splitMode === 'v');
    el.splitVBtn?.setAttribute('aria-pressed', layoutPrefs.splitMode === 'v' ? 'true' : 'false');
    el.splitLayoutBtn?.classList.toggle('active', layoutPrefs.splitMode !== 'none');

    if (el.layoutPopover) {
      let activePreset = layoutPrefs.splitMode;
      if (layoutPrefs.splitMode === 'h') {
        activePreset = layoutPrefs.splitRatio >= 60 ? 'h-65' : 'h-50';
      } else if (layoutPrefs.splitMode === 'v') {
        activePreset = 'v-50';
      } else if (layoutPrefs.splitMode === 'cols-3') {
        activePreset = (layoutPrefs.splitRatio <= 28 && layoutPrefs.splitRatioSub >= 42) ? 'cols-3-center' : 'cols-3';
      }
      el.layoutPopover.querySelectorAll('.wf-snap-item').forEach((item) => {
        item.classList.toggle('active', item.dataset.snapPreset === activePreset);
      });
    }

    for (const pid of ALL_PANE_IDS) {
      paneDom[pid]?.pane?.classList.toggle('active-pane', visibleIds.includes(pid) && state.activePaneId === pid);
    }
    updateMoreDot();
  }

  function getTargetPaneId(preferred = null) {
    const visibleIds = getVisiblePaneIds();
    if (preferred && visibleIds.includes(preferred)) return preferred;
    return visibleIds.includes(state.activePaneId) ? state.activePaneId : 'a';
  }

  function setActivePane(paneId) {
    const visibleIds = getVisiblePaneIds();
    const next = visibleIds.includes(paneId) ? paneId : 'a';
    if (state.activePaneId === next) return;
    state.activePaneId = next;
    state.selectedPath = getActiveTab(next)?.path || '';
    window.__agcfActiveDocumentChanged?.(state.selectedPath);
    syncTreeActiveHighlight();
    for (const pid of ALL_PANE_IDS) {
      paneDom[pid]?.pane?.classList.toggle('active-pane', visibleIds.includes(pid) && next === pid);
    }
    scheduleSessionSave(300);
  }

  function getActiveTab(paneId = 'a') {
    const pid = normalizePaneId(paneId);
    const pState = panes[pid];
    if (!pState || !pState.activeTabPath) return null;
    const k = normKey(pState.activeTabPath);
    return pState.openTabs.find((t) => normKey(t.path) === k) || null;
  }

  function persistTabs(paneId = null) {
    const writePane = (id) => {
      const storageKey = PANE_TAB_STORAGE_KEYS[id] || TABS_STORAGE_KEY;
      try {
        scopedStorage.setItem(storageKey, JSON.stringify(serializePaneTabs(id)));
      } catch {}
    };
    if (ALL_PANE_IDS.includes(paneId)) {
      writePane(paneId);
    } else {
      for (const pid of ALL_PANE_IDS) writePane(pid);
    }
    scheduleSessionSave(300);
  }

  async function detectWorkspaceUris() {
    const sp = new URLSearchParams(window.location.search);
    const raw = sp.get('workspaceUris') || sp.get('workspaceUri') || sp.get('workspace') || '';
    let fallback = [];
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        fallback = Array.isArray(parsed) ? parsed : [raw];
      } catch { fallback = [raw]; }
      fallback = fallback.filter(uri => typeof uri === 'string' && uri.trim());
    }
    if (window.sidecar && typeof window.sidecar.getWorkspaceUris === 'function') {
      try {
        const uris = await Promise.race([
          window.sidecar.getWorkspaceUris(),
          new Promise(resolve => setTimeout(() => resolve(null), 2500)),
        ]);
        if (Array.isArray(uris)) {
          const current = uris.filter(uri => typeof uri === 'string' && uri.trim());
          return current.length || !sp.has('detached') ? current : fallback;
        }
      } catch {}
      return fallback.length ? fallback : null;
    }
    return fallback;
  }

  // Context Menu (Strictly native Antigravity/VS Code English labels)
  function closeContextMenu() {
    if (!el.ctxMenu) return;
    el.ctxMenu.style.display = 'none';
    el.ctxMenu.innerHTML = '';
  }

  function openContextMenu(clientX, clientY, item) {
    if (!el.ctxMenu || !item) return;
    const menuItems = [];

    if (item.path && state.multiSelected.size >= 2 && state.multiSelected.has(normKey(item.path))) {
      const batch = Array.from(state.multiSelected.values());
      menuItems.push({
        label: `Copy ${batch.length} Markdown Links`,
        onClick: async () => {
          const ok = await copyTextSafe(batch.map(formatClickableLink).join('\n'));
          showToast(ok ? `Copied ${batch.length} Markdown Links` : 'Copy failed');
        },
      });
      menuItems.push({
        label: `Copy ${batch.length} Paths`,
        onClick: async () => {
          const ok = await copyTextSafe(batch.map((x) => x.path).join('\n'));
          showToast(ok ? `Copied ${batch.length} Paths` : 'Copy failed');
        },
      });
      menuItems.push({ sep: true });
    }

    if (item.path && !item.isMemory) {
      if(state.workspaces.some(root=>(root.kind==='global'||root.alsoGlobal)&&normKey(root.root)===normKey(item.path)))menuItems.push({label:'移除常用目录',onClick:async()=>{await apiPostJson('/api/wf/global-roots',{action:'remove',path:item.path});await refreshRoots(true);}});
      menuItems.push({label:'引用到当前对话',onClick:()=>window.__agcfHostAction('reference',{path:item.path})});
      if(!item.isDir)menuItems.push({label:'在反重力中打开',onClick:()=>window.__agcfOpenNativeFile(item.path)});
      menuItems.push({
        label: 'Copy Path',
        onClick: async () => {
          const ok = await copyTextSafe(item.path);
          showToast(ok ? 'Copied Path' : 'Copy failed');
        },
      });
      if (item.relPath && item.relPath !== item.path) {
        menuItems.push({
          label: 'Copy Relative Path',
          onClick: async () => {
            const ok = await copyTextSafe(item.relPath);
            showToast(ok ? 'Copied Relative Path' : 'Copy failed');
          },
        });
      }
      menuItems.push({
        label: 'Copy Markdown Link',
        onClick: async () => {
          const ok = await copyTextSafe(formatClickableLink(item));
          showToast(ok ? 'Copied Markdown Link' : 'Copy failed');
        },
      });
      if (!item.isDir) {
        menuItems.push({
          label: 'Quote File Link to Chat',
          onClick: async () => {
            const compact = formatCompactQuotePath(item.path);
            const lineSuffix = Number(item.line) > 0 ? `:L${Number(item.line)}` : '';
            await dispatchQuoteToChat(`${compact}${lineSuffix}`, { preserveClipboard: false, metaLabel: item.name });
          },
        });
      }
      if (!item.isDir && !item.isTab) {
        menuItems.push({
          label: 'Open in Split Pane',
          onClick: async () => {
            const target = item.line > 0 ? `${item.path}#L${item.line}` : item.path;
            await openInSplitPane(target);
          },
        });
      }
      menuItems.push({ sep: true });
      menuItems.push({
        label: 'Reveal in File Explorer',
        onClick: async () => {
          try {
            await apiPostJson('/api/wf/reveal', { path: item.path });
          } catch (err) {
            showToast(err?.message || 'Reveal failed');
          }
        },
      });
      if (!item.isDir) {
        menuItems.push({
          label: '用系统默认应用打开',
          onClick: async () => {
            try {
              await apiPostJson('/api/wf/open-default', { path: item.path });
            } catch (err) {
              showToast(err?.message || 'Open failed');
            }
          },
        });
      }
    }

    if (item.isTab && typeof item.onCloseTab === 'function') {
      const tabPaneId = normalizePaneId(item.paneId);
      const tabList = panes[tabPaneId].openTabs;
      const tabIdx = tabList.findIndex((t) => normKey(t.path) === normKey(item.path));
      const hasClosableLeft = tabIdx > 0 && tabList.slice(0, tabIdx).some((t) => !t.pinned);
      const hasClosableRight = tabIdx >= 0 && tabList.slice(tabIdx + 1).some((t) => !t.pinned);
      const hasClosableOthers = tabIdx >= 0 && tabList.some((t, i) => i !== tabIdx && !t.pinned);

      if (menuItems.length) menuItems.push({ sep: true });
      if (typeof item.onTogglePin === 'function') {
        menuItems.push({
          label: item.pinned ? 'Unpin Tab' : 'Pin Tab',
          onClick: () => void item.onTogglePin(),
        });
      }
      if (layoutPrefs.splitMode !== 'none') {
        const visibleIds = getVisiblePaneIds();
        if (visibleIds.length === 2) {
          menuItems.push({
            label: 'Move to Other Pane',
            onClick: () => void moveTabToOtherPane(item.path, tabPaneId),
          });
        } else {
          for (const targetPid of visibleIds) {
            if (targetPid === tabPaneId) continue;
            menuItems.push({
              label: `移至${getPaneDisplayName(layoutPrefs.splitMode, targetPid)}`,
              onClick: () => void moveTabToOtherPane(item.path, tabPaneId, null, targetPid),
            });
          }
        }
      } else {
        menuItems.push({
          label: 'Split Right (Move)',
          onClick: () => void moveTabToOtherPane(item.path, tabPaneId, 'h'),
        });
        menuItems.push({
          label: 'Split Down (Move)',
          onClick: () => void moveTabToOtherPane(item.path, tabPaneId, 'v'),
        });
      }
      menuItems.push({ sep: true });
      menuItems.push({ label: 'Close Tab', onClick: () => void item.onCloseTab() });
      if (hasClosableOthers && typeof item.onCloseOthers === 'function') {
        menuItems.push({ label: 'Close Others', onClick: () => void item.onCloseOthers() });
      }
      if (hasClosableLeft && typeof item.onCloseLeft === 'function') {
        menuItems.push({ label: 'Close Tabs to the Left', onClick: () => void item.onCloseLeft() });
      }
      if (hasClosableRight && typeof item.onCloseRight === 'function') {
        menuItems.push({ label: 'Close Tabs to the Right', onClick: () => void item.onCloseRight() });
      }
    }

    if (!menuItems.length) return;
    el.ctxMenu.innerHTML = '';
    for (const mi of menuItems) {
      if (mi.sep) {
        const sep = document.createElement('div');
        sep.className = 'wf-ctx-sep';
        el.ctxMenu.appendChild(sep);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wf-ctx-item';
      btn.textContent = mi.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeContextMenu();
        void mi.onClick();
      });
      el.ctxMenu.appendChild(btn);
    }

    el.ctxMenu.style.display = 'flex';
    const rect = el.ctxMenu.getBoundingClientRect();
    const x = Math.min(window.innerWidth - rect.width - 6, Math.max(6, clientX));
    const y = Math.min(window.innerHeight - rect.height - 6, Math.max(6, clientY));
    el.ctxMenu.style.left = `${x}px`;
    el.ctxMenu.style.top = `${y}px`;
  }

  // Tab Rendering, Split Control & Viewer Dispatch
  function makeViewerCtx(paneId, seq) {
    const dom = paneDom[paneId] || paneDom.a;
    const pState = panes[paneId] || panes.a;
    return {
      paneId,
      fetchFn: getFetchFn(),
      apiPostJson,
      getWorkspaceUris: () => state.workspaceUris,
      isCurrentTab: (t) => pState.renderSeq === seq && normKey(pState.activeTabPath) === normKey(t.path),
      isActivePane: () => layoutPrefs.splitMode === 'none' || state.activePaneId === paneId,
      emptyStage: dom.emptyStage,
      docStage: dom.docStage,
      pdfLayer: dom.pdfLayer,
      subbarInfo: dom.subbarInfo,
      subbarControls: dom.subbarControls,
      setSubbarMeta: (metaText) => {
        if (!dom.subbarInfo) return;
        const clean = String(metaText || '').trim();
        dom.subbarInfo.textContent = clean;
        dom.subbarInfo.style.display = clean ? '' : 'none';
      },
      showToast,
      copyText: copyTextSafe,
      getSiblingMedia: (targetPath) => {
        const s = String(targetPath || '');
        const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (idx <= 0) return [];
        const parent = s.slice(0, idx);
        let entries = state.dirCache.get(normKey(parent));
        if (!entries) {
          const pk = normKey(parent);
          for (const [k, v] of state.dirCache.entries()) {
            if (normKey(k) === pk) { entries = v; break; }
          }
        }
        if (!Array.isArray(entries)) return [];
        return entries.filter((ent) => !ent.isDir && classifyViewKind(ent.ext || ent.name) === 'media');
      },
      getSiblingMediaAsync: async (targetPath) => {
        const s = String(targetPath || '');
        const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (idx <= 0) return [];
        const parent = s.slice(0, idx);
        const pk = normKey(parent);
        let entries = state.dirCache.get(normKey(parent));
        if (!entries) {
          for (const [k, v] of state.dirCache.entries()) {
            if (normKey(k) === pk) { entries = v; break; }
          }
        }
        if (!Array.isArray(entries)) {
          try {
            const data = await apiGetJson('/api/wf/breadcrumb-dir', { path: parent });
            if (Array.isArray(data?.entries)) {
              entries = data.entries;
              state.dirCache.set(normKey(parent), entries);
            }
          } catch {
            entries = [];
          }
        }
        if (!Array.isArray(entries)) return [];
        return entries.filter((ent) => !ent.isDir && classifyViewKind(ent.ext || ent.name) === 'media');
      },
      switchSiblingMedia: async (currentPath, nextPath) => {
        const trimmed = String(nextPath || '').trim();
        if (!trimmed) return false;
        try {
          const res = await apiPostJson('/api/wf/open-local', {
            path: trimmed,
            workspaceUris: state.workspaceUris,
          });
          if (!res?.file) return false;
          const pid = normalizePaneId(paneId);
          const pState = panes[pid];
          const existing = pState.openTabs.find((t) => normKey(t.path) === normKey(res.file.path));
          if (existing) {
            await activateTab(existing.path, pid);
            return true;
          }
          const curIdx = pState.openTabs.findIndex((t) => normKey(t.path) === normKey(currentPath));
          const curTab = curIdx >= 0 ? pState.openTabs[curIdx] : null;
          if (curTab && !curTab.pinned && !curTab.dirty) {
            Viewers.clearTabViewState?.(curTab.path, pid);
            pState.openTabs[curIdx] = {
              path: res.file.path,
              name: res.file.name || res.file.path.split(/[\\/]/).pop() || 'File',
              relPath: res.file.relPath || res.file.name || res.file.path,
              ext: res.file.ext || getExtFromName(res.file.name || res.file.path),
              viewKind: res.file.viewKind || classifyViewKind(res.file.ext || res.file.path),
              size: res.file.size || 0,
              targetLine: 0,
              pinned: false,
              dirty: false,
              isMemory: false,
            };
            persistTabs(pid);
            await activateTab(res.file.path, pid);
            return true;
          }
          await openFileTab(res.file, { paneId: pid });
          return true;
        } catch (err) {
          showToast(err?.message || 'Switch image failed');
          return false;
        }
      },
      revealPath: async (p) => {
        try { await apiPostJson('/api/wf/reveal', { path: p }); } catch (err) { showToast(err?.message || 'Reveal failed'); }
      },
      openDefault: async (p) => {
        try { await apiPostJson('/api/wf/open-default', { path: p }); } catch (err) { showToast(err?.message || 'Open failed'); }
      },
      openLocalInput: (raw) => openLocalPath(raw, { paneId }),
      openLinkFromDoc: async (rawTarget, mods = {}) => {
        if (mods?.ctrlKey || mods?.altKey) {
          if (layoutPrefs.splitMode === 'none') {
            await setSplitMode('h');
            return await openLocalPath(rawTarget, { paneId: 'b' });
          }
          const otherId = getNextVisiblePaneId(paneId);
          return await openLocalPath(rawTarget, { paneId: otherId });
        }
        return await openLocalPath(rawTarget, { paneId });
      },
      setDirty: (filePath, isDirty) => {
        const t = panes[paneId].openTabs.find((x) => normKey(x.path) === normKey(filePath));
        if (t && t.dirty !== Boolean(isDirty)) {
          t.dirty = Boolean(isDirty);
          renderTabs(paneId);
        }
      },
    };
  }

  function renderEmptyStage(paneId = 'a') {
    const dom = paneDom[paneId] || paneDom.a;
    renderBreadcrumb(paneId, null);
    Viewers.clearNonPdfResources?.(dom.docStage, paneId);
    if (dom.docStage) dom.docStage.style.display = 'none';
    if (dom.pdfLayer) dom.pdfLayer.classList.remove('is-visible');
    if (dom.emptyStage) dom.emptyStage.style.display = 'flex';
    if (dom.subbarInfo) {
      dom.subbarInfo.style.display = '';
      dom.subbarInfo.textContent = paneId !== 'a'
        ? 'Ctrl/Alt 点击链接、拖入标签或从右侧文件树打开'
        : 'Select any file from the tree on the right';
    }
    if (dom.subbarControls) dom.subbarControls.innerHTML = '';
    if (dom.subbarRefresh) dom.subbarRefresh.style.display = 'none';
  }

  // Interactive Antigravity-Native Breadcrumb Navigation & Dropdown
  const bcDropdownState = {
    open: false,
    paneId: 'a',
    anchorBtn: null,
    currentDir: '',
    parentDir: '',
    highlightPath: '',
    entries: [],
    filterText: '',
  };

  function parsePathSegments(fsPath) {
    const raw = String(fsPath || '').trim();
    if (!raw) return [];
    const normalized = raw.replace(/\//g, '\\').replace(/\\+$/, '');
    const winDrive = normalized.match(/^([A-Za-z]:)(?:\\(.*))?$/);
    const segments = [];
    if (winDrive) {
      const driveName = `${winDrive[1].toUpperCase()}`;
      const driveRoot = `${driveName}\\`;
      const rest = winDrive[2] ? winDrive[2].split('\\').filter(Boolean) : [];
      segments.push({
        name: driveName,
        fullPath: driveRoot,
        parentPath: '',
        isRoot: true,
        isFile: rest.length === 0,
      });
      let acc = driveName;
      for (let i = 0; i < rest.length; i += 1) {
        const part = rest[i];
        const prev = i === 0 ? driveRoot : acc;
        acc = `${acc}\\${part}`;
        segments.push({
          name: part,
          fullPath: acc,
          parentPath: prev,
          isRoot: false,
          isFile: i === rest.length - 1,
        });
      }
      return segments;
    }
    const posixParts = normalized.split('\\').filter(Boolean);
    let acc = '';
    for (let i = 0; i < posixParts.length; i += 1) {
      const part = posixParts[i];
      const prev = acc || '/';
      acc = `${acc}/${part}`;
      segments.push({
        name: part,
        fullPath: acc,
        parentPath: prev,
        isRoot: i === 0,
        isFile: i === posixParts.length - 1,
      });
    }
    return segments;
  }

  function closeBreadcrumbDropdown() {
    if (!el.bcDropdown) return;
    bcDropdownState.open = false;
    bcDropdownState.anchorBtn?.classList.remove('open');
    bcDropdownState.anchorBtn?.setAttribute('aria-expanded','false');
    const stack=el.bcDropdown.parentElement;
    stack?.classList.remove('has-folder-navigator');
    stack?.querySelector('.wf-pdf-frame.active')?.contentDocument?.body?.removeAttribute('data-folder-open');
    bcDropdownState.anchorBtn = null;
    el.bcDropdown.style.display = 'none';
    el.bcDropdown.innerHTML = '';
  }

  function renderBreadcrumbDropdownList() {
    if (!el.bcDropdown || !bcDropdownState.open) return;
    const listEl = el.bcDropdown.querySelector('.wf-bc-dd-list');
    const dirLabel = el.bcDropdown.querySelector('.wf-bc-dd-dir');
    const upBtn = el.bcDropdown.querySelector('.wf-bc-up-btn');
    if (dirLabel) {
      dirLabel.textContent = bcDropdownState.currentDir || '';
      dirLabel.title = bcDropdownState.currentDir || '';
    }
    if (upBtn) {
      upBtn.disabled = !bcDropdownState.parentDir;
      upBtn.title = bcDropdownState.parentDir ? `Go to parent folder (${bcDropdownState.parentDir})` : 'At root drive';
    }
    if (!listEl) return;

    const q = bcDropdownState.filterText.trim().toLowerCase();
    const filtered = q
      ? bcDropdownState.entries.filter((ent) => ent.name.toLowerCase().includes(q))
      : bcDropdownState.entries;

    if (!filtered.length) {
      listEl.innerHTML = `<div class="wf-bc-dd-empty">${q ? '没有匹配的文件' : '空目录'}</div>`;
      return;
    }

    const icons = globalThis.WorkspaceFileIcons;
    const activeK = normKey(bcDropdownState.highlightPath);
    const frag = document.createDocumentFragment();

    for (const ent of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isMatch = activeK && normKey(ent.path) === activeK;
      btn.className = `wf-bc-dd-item${isMatch ? ' active' : ''}`;
      btn.title = ent.path;

      const iconHtml = icons
        ? (ent.isDir && typeof icons.getFolderIconSvg === 'function'
          ? icons.getFolderIconSvg(false, false, 15)
          : (typeof icons.getFileIconSvg === 'function' ? icons.getFileIconSvg(ent.ext || ent.name, 15) : ''))
        : '';

      btn.innerHTML = `
        <span class="wf-bc-dd-icon">${iconHtml}</span>
        <span class="wf-bc-dd-name">${Viewers.escapeHtml?.(ent.name) || ent.name}</span>
        ${ent.isDir ? '<span class="wf-bc-dd-chev">›</span>' : ''}
      `;

      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (ent.isDir) {
          await loadBreadcrumbDir(ent.path, bcDropdownState.highlightPath);
          return;
        }
        const splitOpen = (e.ctrlKey || e.metaKey || e.altKey) && layoutPrefs.splitMode !== 'none';
        const targetPane = splitOpen
          ? getNextVisiblePaneId(bcDropdownState.paneId)
          : bcDropdownState.paneId;
        closeBreadcrumbDropdown();
        await openLocalPath(ent.path, { paneId: targetPane });
        if(!splitOpen)openCurrentFolder(targetPane);
      });

      const row=document.createElement('div');
      row.className='agcf-navigation-row';
      row.append(btn);
      window.__agcfBindNavigationReference?.(row,btn,{path:ent.path});
      if(isMatch)btn.setAttribute('aria-current','true');
      frag.append(row);
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);
    const activeItem = listEl.querySelector('.wf-bc-dd-item.active');
    if (activeItem && typeof activeItem.scrollIntoView === 'function') {
      requestAnimationFrame(() => activeItem.scrollIntoView({ block: 'nearest' }));
    }
  }

  async function loadBreadcrumbDir(dirPath, highlightPath = '') {
    if (!el.bcDropdown || !bcDropdownState.open || !dirPath) return;
    const listEl = el.bcDropdown.querySelector('.wf-bc-dd-list');
    const request=(bcDropdownState.request||0)+1;
    bcDropdownState.request=request;
    if (listEl) listEl.innerHTML = '<div class="wf-bc-dd-empty">正在加载…</div>';
    try {
      const data = await apiGetJson('/api/wf/breadcrumb-dir', { path: dirPath });
      if (!bcDropdownState.open||bcDropdownState.request!==request) return;
      bcDropdownState.currentDir = data.path || dirPath;
      bcDropdownState.parentDir = data.parentPath || '';
      bcDropdownState.highlightPath = highlightPath || bcDropdownState.highlightPath;
      bcDropdownState.entries = Array.isArray(data.entries) ? data.entries : [];
      bcDropdownState.filterText = '';
      const filterInput = el.bcDropdown.querySelector('.wf-bc-dd-filter');
      if (filterInput) filterInput.value = '';
      renderBreadcrumbDropdownList();
    } catch (err) {
      if (listEl) {
        listEl.innerHTML = `<div class="wf-bc-dd-empty">${Viewers.escapeHtml?.(err?.message || 'Cannot open directory') || 'Cannot open directory'}</div>`;
      }
    }
  }

  function openCurrentFolder(paneId=state.activePaneId){
    const pane=paneDom[paneId];
    const path=panes[paneId]?.activeTabPath;
    const trigger=pane?.subbarBreadcrumb?.querySelector('.is-file');
    const segment=path&&parsePathSegments(path).at(-1);
    if(trigger&&segment)void openBreadcrumbDropdown(trigger,paneId,segment);
  }
  window.__agcfOpenFolderNavigator=paneId=>openCurrentFolder(paneDom[paneId]?paneId:state.activePaneId);
  window.__agcfCloseFolderNavigator=()=>{
    const wasOpen=bcDropdownState.open;
    if(wasOpen)closeBreadcrumbDropdown();
    return wasOpen;
  };

  async function openBreadcrumbDropdown(btnEl, paneId, seg) {
    if (!el.bcDropdown || !seg) return;
    const wasSameBtn = bcDropdownState.open && bcDropdownState.anchorBtn === btnEl;
    closeBreadcrumbDropdown();
    if (wasSameBtn) return;

    bcDropdownState.open = true;
    bcDropdownState.paneId = paneId;
    bcDropdownState.anchorBtn = btnEl;
    bcDropdownState.highlightPath = seg.fullPath;
    bcDropdownState.filterText = '';
    btnEl.classList.add('open');
    btnEl.setAttribute('aria-expanded','true');
    const stack=paneDom[paneId].docStage.parentElement;
    stack.prepend(el.bcDropdown);
    stack.classList.add('has-folder-navigator');
    stack.querySelector('.wf-pdf-frame.active')?.contentDocument?.body?.setAttribute('data-folder-open','');

    el.bcDropdown.innerHTML = `
      <div class="wf-toc-hdr"><span class="wf-toc-title">同目录文件</span>
        <button type="button" class="wf-icon-btn wf-toc-close-btn" aria-label="收起文件列表" title="收起文件列表">×</button>
      </div>
      <div class="wf-bc-dd-hdr">
        <button type="button" class="wf-bc-up-btn" title="上一级目录" aria-label="上一级目录">↑</button>
        <span class="wf-bc-dd-dir"></span>
      </div>
      <input type="search" class="wf-bc-dd-filter" placeholder="筛选文件" aria-label="筛选文件" autocomplete="off" />
      <div class="wf-bc-dd-list"><div class="wf-bc-dd-empty">正在加载…</div></div>
    `;
    el.bcDropdown.style.display = 'flex';
    el.bcDropdown.querySelector('.wf-toc-close-btn').onclick=()=>{
      closeBreadcrumbDropdown();
      btnEl.focus({preventScroll:true});
    };

    const upBtn = el.bcDropdown.querySelector('.wf-bc-up-btn');
    const filterInput = el.bcDropdown.querySelector('.wf-bc-dd-filter');
    upBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (bcDropdownState.parentDir) {
        void loadBreadcrumbDir(bcDropdownState.parentDir, bcDropdownState.currentDir);
      }
    });
    filterInput?.addEventListener('click', (e) => e.stopPropagation());
    filterInput?.addEventListener('input', () => {
      bcDropdownState.filterText = filterInput.value || '';
      renderBreadcrumbDropdownList();
    });
    filterInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeBreadcrumbDropdown();
      } else if (e.key === 'Enter') {
        const firstBtn = el.bcDropdown.querySelector('.wf-bc-dd-item');
        if (firstBtn) {
          e.preventDefault();
          firstBtn.click();
        }
      }
    });

    const targetDir = seg.parentPath || seg.fullPath;
    await loadBreadcrumbDir(targetDir, seg.fullPath);
  }

  function renderBreadcrumb(paneId = 'a', tab = null) {
    const dom = paneDom[paneId];
    if (!dom?.subbar || !dom?.subbarBreadcrumb) return;
    if (bcDropdownState.open && bcDropdownState.paneId === paneId) {
      closeBreadcrumbDropdown();
    }
    if (!tab || !tab.path || tab.isMemory) {
      dom.subbarBreadcrumb.innerHTML = '';
      dom.subbar.classList.remove('has-breadcrumb');
      if (dom.subbarInfo) dom.subbarInfo.style.display = '';
      return;
    }

    const segments = parsePathSegments(tab.path);
    if (!segments.length) {
      dom.subbarBreadcrumb.innerHTML = '';
      dom.subbar.classList.remove('has-breadcrumb');
      if (dom.subbarInfo) dom.subbarInfo.style.display = '';
      return;
    }

    dom.subbar.classList.add('has-breadcrumb');
    const frag = document.createDocumentFragment();
    const icons = globalThis.WorkspaceFileIcons;

    segments.forEach((seg, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'wf-bc-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '›';
        frag.appendChild(sep);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `wf-bc-seg${seg.isFile ? ' is-file' : ''}`;
      btn.title = seg.isFile ? `Switch sibling files in ${seg.parentPath || seg.fullPath}` : seg.fullPath;
      if (seg.isFile && icons && typeof icons.getFileIconSvg === 'function') {
        const iconSpan = document.createElement('span');
        iconSpan.className = 'wf-bc-seg-icon';
        iconSpan.innerHTML = icons.getFileIconSvg(tab.ext || seg.name, 14);
        btn.appendChild(iconSpan);
      }
      const lbl = document.createElement('span');
      lbl.textContent = seg.name;
      btn.appendChild(lbl);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setActivePane(paneId);
        void openBreadcrumbDropdown(btn, paneId, seg);
      });
      frag.appendChild(btn);
    });

    dom.subbarBreadcrumb.innerHTML = '';
    dom.subbarBreadcrumb.appendChild(frag);
    requestAnimationFrame(() => {
      dom.subbarBreadcrumb.scrollLeft = dom.subbarBreadcrumb.scrollWidth;
    });
  }

  function renderTabs(paneId = 'a') {
    const dom = paneDom[paneId];
    const pState = panes[paneId];
    if (!dom?.tabsBar || !pState) return;
    dom.tabsBar.innerHTML = '';
    const activeK = normKey(pState.activeTabPath);

    for (const tab of pState.openTabs) {
      const isActive = normKey(tab.path) === activeK;
      const div = document.createElement('div');
      div.className = `wf-tab${isActive ? ' active' : ''}${tab.pinned ? ' pinned' : ''}${tab.dirty ? ' dirty' : ''}`;
      div.setAttribute('role', 'tab');
      div.setAttribute('aria-selected', isActive ? 'true' : 'false');
      div.draggable = true;
      div.dataset.tabPath = tab.path;
      div.dataset.paneId = paneId;
      div.title = tab.isMemory ? `拖入的文件：${tab.name}` : tab.path;

      const icons = globalThis.WorkspaceFileIcons;
      if (icons && typeof icons.getFileIconSvg === 'function') {
        const iconSpan = document.createElement('span');
        iconSpan.className = 'wf-tab-icon';
        iconSpan.innerHTML = icons.getFileIconSvg(tab.ext || tab.name, 15);
        div.appendChild(iconSpan);
      } else {
        const badge = document.createElement('span');
        badge.className = 'wf-tab-badge';
        badge.textContent = (tab.ext || getExtFromName(tab.name)).replace('.', '').toUpperCase() || 'FILE';
        div.appendChild(badge);
      }

      const title = document.createElement('span');
      title.className = 'wf-tab-title';
      title.textContent = tab.name || 'File';
      div.appendChild(title);

      const dot = document.createElement('span');
      dot.className = 'wf-tab-dirty';
      dot.title = '有未保存的修改';
      div.appendChild(dot);

      if (tab.pinned) {
        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'wf-tab-pin';
        pinBtn.title = 'Unpin Tab';
        pinBtn.setAttribute('aria-label', 'Unpin Tab');
        pinBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
        pinBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          togglePinTab(tab.path, paneId);
        });
        div.appendChild(pinBtn);
      } else {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'wf-tab-close';
        closeBtn.title = 'Close Tab';
        closeBtn.setAttribute('aria-label', 'Close Tab');
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.path, paneId);
        });
        div.appendChild(closeBtn);
      }

      div.addEventListener('click', () => {
        const isAlreadyActive = normKey(panes[paneId].activeTabPath) === normKey(tab.path);
        const stageVisible = (paneDom[paneId]?.docStage && paneDom[paneId].docStage.style.display !== 'none')
          || paneDom[paneId]?.pdfLayer?.classList.contains('is-visible');
        setActivePane(paneId);
        if (isAlreadyActive && stageVisible) return;
        void activateTab(tab.path, paneId);
      });
      div.addEventListener('auxclick', (e) => {
        if (e.button === 1 && !tab.pinned) {
          e.preventDefault();
          closeTab(tab.path, paneId);
        }
      });
      div.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setActivePane(paneId);
        openContextMenu(e.clientX, e.clientY, {
          path: tab.path,
          relPath: tab.relPath || tab.name,
          name: tab.name,
          isDir: false,
          isMemory: Boolean(tab.isMemory),
          isTab: true,
          pinned: Boolean(tab.pinned),
          paneId,
          onTogglePin: () => togglePinTab(tab.path, paneId),
          onCloseTab: () => closeTab(tab.path, paneId),
          onCloseOthers: () => closeOtherTabs(tab.path, paneId),
          onCloseLeft: () => closeTabsToLeft(tab.path, paneId),
          onCloseRight: () => closeTabsToRight(tab.path, paneId),
        });
      });

      div.addEventListener('dragstart', (e) => {
        internalDrag = { kind: 'tab', path: tab.path, fromPaneId: paneId };
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-wf-tab', JSON.stringify(internalDrag));
          e.dataTransfer.setData('text/plain', tab.path);
          if (!tab.isMemory) window.__agcfWriteReferenceDrag?.(e, { path: tab.path });
          e.dataTransfer.effectAllowed = tab.isMemory ? 'move' : 'copyMove';
        }
        div.classList.add('dragging');
        setAllIframeShield(true);
      });

      div.addEventListener('dragover', (e) => {
        if (internalDrag?.kind !== 'tab' || internalDrag.fromPaneId !== paneId || normKey(internalDrag.path) === normKey(tab.path)) {
          return;
        }
        e.preventDefault();
        const rect = div.getBoundingClientRect();
        const before = e.clientX < rect.left + rect.width / 2;
        div.classList.toggle('drop-before', before);
        div.classList.toggle('drop-after', !before);
      });

      div.addEventListener('dragleave', () => {
        div.classList.remove('drop-before', 'drop-after');
      });

      div.addEventListener('drop', (e) => {
        if (internalDrag?.kind !== 'tab' || internalDrag.fromPaneId !== paneId) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = div.getBoundingClientRect();
        const insertAfter = e.clientX >= rect.left + rect.width / 2;
        const dragPath = internalDrag.path;
        internalDrag = null;
        clearInternalDragVisuals();

        if (normKey(dragPath) === normKey(tab.path)) return;
        const list = panes[paneId].openTabs;
        const fromIdx = list.findIndex((t) => normKey(t.path) === normKey(dragPath));
        if (fromIdx === -1) return;
        const [moved] = list.splice(fromIdx, 1);
        let toIdx = list.findIndex((t) => normKey(t.path) === normKey(tab.path));
        if (toIdx === -1) toIdx = list.length;
        else if (insertAfter) toIdx += 1;
        list.splice(toIdx, 0, moved);
        normalizeTabOrder(list);
        persistTabs(paneId);
        renderTabs(paneId);
      });

      div.addEventListener('dragend', () => {
        internalDrag = null;
        clearInternalDragVisuals();
      });

      dom.tabsBar.appendChild(div);
      if (isActive && typeof div.scrollIntoView === 'function') {
        div.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }

    const tabListBtn = paneDom[paneId]?.tabListBtn || el.tabListBtnA;
    if (tabListBtn) {
      tabListBtn.style.display = pState.openTabs.length >= 2 ? 'inline-flex' : 'none';
      tabListBtn.title = `All open tabs (${pState.openTabs.length})`;
    }
  }

  async function activateTab(filePath, paneId = null) {
    const pid = normalizePaneId(paneId);
    const pState = panes[pid];
    const dom = paneDom[pid];
    if (pState.activeTabPath) {
      Viewers.savePaneViewState?.(pid, dom.docStage, pState.activeTabPath);
    }
    const k = normKey(filePath);
    const tab = pState.openTabs.find((t) => normKey(t.path) === k);
    if (!tab) {
      renderEmptyStage(pid);
      renderTabs(pid);
      return;
    }

    pState.activeTabPath = tab.path;
    if (pid === state.activePaneId) state.selectedPath = tab.path;
    pState.documentLoad = { path: tab.path, status: 'loading' };
    renderTabs(pid);
    renderBreadcrumb(pid, tab);
    if (dom.subbarRefresh) {
      dom.subbarRefresh.style.display = tab.isMemory ? 'none' : 'inline-flex';
    }
    syncTreeActiveHighlight();
    scheduleSessionSave(350);

    const seq = ++pState.renderSeq;
    const ctx = makeViewerCtx(pid, seq);
    const viewKind = tab.viewKind || classifyViewKind(tab.ext || tab.path);
    dom.pane.dataset.viewKind=viewKind;
    window.__agcfInstallFileModes?.(dom.pane,tab);

    if (!tab.isMemory && viewKind !== 'pdf') {
      void fetchTabDiskStat(tab).then((st) => {
        if (st?.exists && pState.renderSeq === seq) {
          tab._lastDiskSig = `${st.mtimeMs}:${st.size}`;
        }
      });
    }
    scheduleDiskPoll();

    try {
      if (viewKind === 'pdf') {
        await Viewers.renderPdfTab(tab, ctx);
      } else if (viewKind === 'legacy-office') {
        await Viewers.renderLegacyOfficeTab(tab, ctx);
      } else if (viewKind === 'office') {
        await Viewers.renderOfficeTab(tab, ctx);
      } else if (viewKind === 'media') {
        await Viewers.renderMediaTab(tab, ctx);
      } else {
        await Viewers.renderTextTab(tab, ctx);
      }
      if (pState.renderSeq === seq) pState.documentLoad = { path: tab.path, status: 'ready' };
    } catch (err) {
      if (pState.renderSeq === seq) {
        pState.documentLoad = { path: tab.path, status: 'error', message: err?.message || 'Preview failed' };
        if (dom.emptyStage) dom.emptyStage.style.display = 'none';
        if (dom.pdfLayer) dom.pdfLayer.classList.remove('is-visible');
        if (dom.docStage) {
          dom.docStage.style.display = 'flex';
          dom.docStage.innerHTML = `<div class="wf-empty">预览失败：${Viewers.escapeHtml?.(err?.message || 'Error')}</div>`;
        }
        dom.subbarInfo.textContent = tab.relPath || tab.path;
        dom.subbarControls.innerHTML = tab.isMemory
          ? ''
          : `<button type="button" class="wf-btn" data-wf-el="err-default">用系统默认应用打开</button>`;
        dom.subbarControls.querySelector('[data-wf-el="err-default"]')?.addEventListener('click', () => ctx.openDefault(tab.path));
      }
    }
  }

  async function fetchTabDiskStat(tab) {
    if (!tab?.path || tab.isMemory) return null;
    try {
      const res = await apiGetJson('/api/wf/stat', {
        path: tab.path,
        workspaceUris: JSON.stringify(state.workspaceUris),
      });
      return res?.ok ? res : null;
    } catch {
      return null;
    }
  }

  async function reloadPaneTab(paneId = 'a', { silent = false } = {}) {
    const pid = normalizePaneId(paneId);
    const pState = panes[pid];
    const dom = paneDom[pid];
    if (!pState || pState.isReloading) return;
    const tab = getActiveTab(pid);
    if (!tab || !tab.path || tab.isMemory) return;

    if (tab.dirty) {
      if (silent) return;
      if (!window.confirm(`"${tab.name}" has unsaved changes. Reload from disk and discard edits?`)) {
        return;
      }
      tab.dirty = false;
      renderTabs(pid);
    }

    pState.isReloading = true;
    const spinBtn = !silent ? dom?.subbarRefresh : null;
    if (spinBtn) {
      spinBtn.classList.remove('is-spinning');
      void spinBtn.offsetWidth;
      spinBtn.classList.add('is-spinning');
    }

    try {
      Viewers.savePaneViewState?.(pid, dom?.docStage, tab.path);
      const st = await fetchTabDiskStat(tab);
      if (st?.exists) {
        tab._lastDiskSig = `${st.mtimeMs}:${st.size}`;
      }
      const viewKind = tab.viewKind || classifyViewKind(tab.ext || tab.path);
      if (viewKind === 'pdf') {
        if (!Viewers.reloadPdfTab?.(tab, pid)) {
          await activateTab(tab.path, pid);
        }
      } else if (viewKind === 'legacy-office') {
        delete tab.convertedPdfPath;
        await activateTab(tab.path, pid);
      } else {
        tab._inPlaceRefresh = viewKind === 'media';
        try {
          await activateTab(tab.path, pid);
        } finally {
          delete tab._inPlaceRefresh;
        }
      }
      showToast(silent ? `已自动刷新 · ${tab.name}` : `已刷新 · ${tab.name}`);
    } catch (err) {
      if (!silent) showToast(err?.message || `刷新失败 · ${tab.name}`);
    } finally {
      pState.isReloading = false;
      if (spinBtn) {
        setTimeout(() => spinBtn.classList.remove('is-spinning'), 560);
      }
    }
  }

  let diskPollRunning = false;
  let diskPollTimer = null;
  function scheduleDiskPoll() {
    clearTimeout(diskPollTimer);
    diskPollTimer = setTimeout(() => {
      if (!document.hidden) void pollActiveTabsDiskChanges();
      scheduleDiskPoll();
    }, 2000);
  }
  async function pollActiveTabsDiskChanges() {
    if (diskPollRunning || document.hidden || internalDrag) return;
    diskPollRunning = true;
    try {
      const pids = getVisiblePaneIds();
      for (const pid of pids) {
        const pState = panes[pid];
        if (!pState || pState.isReloading) continue;
        const tab = getActiveTab(pid);
        if (!tab || !tab.path || tab.isMemory || tab.dirty) continue;
        const viewKind = tab.viewKind || classifyViewKind(tab.ext || tab.path);
        if (viewKind === 'pdf') continue;
        if (tab.textMode === 'edit') continue;

        const st = await fetchTabDiskStat(tab);
        if (!st?.exists || !st.isFile) continue;
        if (getActiveTab(pid) !== tab) continue;
        const nextSig = `${st.mtimeMs}:${st.size}`;
        if (!tab._lastDiskSig) {
          tab._lastDiskSig = nextSig;
        } else if (tab._lastDiskSig !== nextSig) {
          await reloadPaneTab(pid, { silent: true });
        }
      }
    } finally {
      diskPollRunning = false;
    }
  }

  async function openFileTab(fileMeta, { paneId = null } = {}) {
    if (!fileMeta?.path) return;
    const pid = getTargetPaneId(paneId);
    const pState = panes[pid];
    setActivePane(pid);
    const k = normKey(fileMeta.path);
    const existing = pState.openTabs.find((t) => normKey(t.path) === k);
    const ext = fileMeta.ext || getExtFromName(fileMeta.name || fileMeta.path);
    const viewKind = fileMeta.viewKind || classifyViewKind(ext);

    if (existing) {
      if (fileMeta.memoryBuffer) existing.memoryBuffer = fileMeta.memoryBuffer;
      if (typeof fileMeta.memoryText === 'string') existing.memoryText = fileMeta.memoryText;
      if (Number(fileMeta.targetLine) > 0) existing.targetLine = Number(fileMeta.targetLine);
      await activateTab(existing.path, pid);
      return;
    }

    const tabObj = {
      path: fileMeta.path,
      name: fileMeta.name || fileMeta.path.split(/[\\/]/).pop() || 'File',
      relPath: fileMeta.relPath || fileMeta.name || fileMeta.path,
      ext,
      viewKind,
      size: fileMeta.size || 0,
      targetLine: Number(fileMeta.targetLine || 0) || 0,
      pinned: Boolean(fileMeta.pinned),
      dirty: false,
      isMemory: Boolean(fileMeta.isMemory),
      memoryBuffer: fileMeta.memoryBuffer,
      memoryText: fileMeta.memoryText,
    };

    const firstUnpinned = pState.openTabs.findIndex((t) => !t.pinned);
    if (firstUnpinned === -1) pState.openTabs.push(tabObj);
    else pState.openTabs.splice(firstUnpinned, 0, tabObj);
    if (pState.openTabs.length > MAX_OPEN_TABS) {
      let evictIdx = -1;
      for (let i = pState.openTabs.length - 1; i >= 0; i -= 1) {
        if (!pState.openTabs[i].pinned && !pState.openTabs[i].dirty && normKey(pState.openTabs[i].path) !== normKey(tabObj.path)) {
          evictIdx = i;
          break;
        }
      }
      if (evictIdx === -1) {
        for (let i = pState.openTabs.length - 1; i >= 0; i -= 1) {
          if (!pState.openTabs[i].pinned && normKey(pState.openTabs[i].path) !== normKey(tabObj.path)) {
            evictIdx = i;
            break;
          }
        }
      }
      if (evictIdx !== -1) {
        const [removed] = pState.openTabs.splice(evictIdx, 1);
        if (removed && removed.viewKind === 'pdf') Viewers.removePdfFrame?.(removed.path, pid);
        if (removed) Viewers.clearTabViewState?.(removed.path, pid);
      }
    }
    persistTabs(pid);
    await activateTab(tabObj.path, pid);
  }

  const locatedRoots=new Map();
  let revealSequence = 0;
  window.__agcfRefreshRoots=()=>refreshRoots(true);
  window.__agcfRevealFileInTree=async path=>{
    if (typeof path !== 'string' || !/^(?:[\\/]|[A-Za-z]:[\\/])/.test(path) || path.includes('\0')) throw Error('请选择本地文件。');
    const sequence = ++revealSequence;
    const normalized=path.replace(/\\/g,'/');
    let owner=[...state.workspaces,...state.artifacts].filter(item=>pathWithin(normalized,item.root)).sort((a,b)=>b.root.length-a.root.length)[0]?.root;
    if(!owner){
      owner=parentDirectory(normalized);
      const root={root:owner,name:owner.split('/').pop()||owner,kind:'external'};
      locatedRoots.set(owner,root);state.workspaces.push(root);
      if(!state.workspaceUris.includes(owner))state.workspaceUris.push(owner);
      state.workspaceUrisKey=JSON.stringify(state.workspaceUris);
    }
    state.searchQuery='';searchSequence++;if(el.searchInput)el.searchInput.value='';state.scope='all';
    document.querySelectorAll('[data-scope]').forEach(button=>button.classList.toggle('active',button.dataset.scope==='all'));
    layoutPrefs.treeCollapsed=false;applyLayoutPrefs();
    const directories=[];let current=parentDirectory(normalized);
    while(current&&pathWithin(current,owner)){
      directories.unshift(current);
      if(normKey(current)===normKey(owner))break;
      const parent=parentDirectory(current);if(parent===current)break;current=parent;
    }
    for(const directory of directories){
      if(sequence!==revealSequence)return {located:false};
      state.expanded.add(normKey(directory));await loadDirectory(directory,owner);
    }
    if(sequence!==revealSequence)return {located:false};
    state.selectedPath=path;state.locatedPath=path;renderTreeOrSearch();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if(sequence!==revealSequence)return {located:false};
    // Prefer the actual tree row over duplicate chat-link rows.
    const rows=[...el.treeStage.querySelectorAll('[data-path]')].filter(item=>normKey(item.dataset.path)===normKey(path));
    const row=rows.at(-1);
    if(!row)throw Error('文件尚未出现在目录树中，请刷新目录后重试。');
    row.setAttribute('aria-current','true');row.classList.add('wf-located');row.scrollIntoView({block:'center'});
    return {located:true};
  };
  window.__agcfRevealCurrentDocument=async()=>{
    // Tab and pane actions update activePaneId; keyboard focus can remain in
    // the previous pane after a synthetic or accessibility-triggered click.
    const pid=state.activePaneId;
    const tab=getActiveTab(pid);
    if(!tab||tab.isMemory)throw Error('请先选择要定位的本地文件标签。');
    return window.__agcfRevealFileInTree(tab.path);
  };
  window.__agcfDocumentLoadState=(path,paneId=state.activePaneId)=>{
    const pid=normalizePaneId(paneId), pane=panes[pid], load=pane.documentLoad;
    if(normKey(pane.activeTabPath)!==normKey(path)||!load||normKey(load.path)!==normKey(path))return {status:'loading'};
    if(load.status!=='ready')return {status:load.status,...(load.message?{message:load.message}:{})};
    const tab=getActiveTab(pid);
    const htmlFrame=paneDom[pid]?.docStage?.querySelector?.('[data-wf-el="html-iframe"]');
    if(htmlFrame&&!htmlFrame.hasAttribute('srcdoc'))return {status:'loading'};
    const frame=paneDom[pid]?.pdfLayer?.querySelector('.wf-pdf-frame.active');
    if((tab?.viewKind||classifyViewKind(tab?.ext||path))==='pdf'||frame&&paneDom[pid].pdfLayer.classList.contains('is-visible')){
      try{
        const viewer=frame?.contentWindow?.__agcfPdf;
        if(viewer?.ready)return {status:'ready'};
        const message=frame?.contentDocument?.getElementById('agcf-pdf-state')?.textContent||'';
        if(/^PDF (?:引擎)?加载失败[：:]/.test(message))return {status:'error',message};
      }catch{}
      return {status:'loading'};
    }
    return {status:'ready'};
  };
  window.__agcfCloseResearchFile=(path,paneId)=>{
    if(!ALL_PANE_IDS.includes(paneId))return {closed:false,reason:'目标窗格无效。'};
    const pane=panes[paneId];
    const target=pane.openTabs.find(tab=>normKey(tab.path)===normKey(path));
    if(!target)return {closed:false,reason:'原文件标签已关闭或移动。'};
    if(target.dirty||Viewers.hasUnsavedPdf?.(target.path,paneId))return {closed:false,reason:'原文件有未保存的编辑或 PDF 批注。'};
    const closed=closeTab(target.path,paneId,{requireClean:true});
    return closed?{closed:true}:{closed:false,reason:'原文件状态已变化，保留原标签。'};
  };
  window.__agcfCurrentDocument=()=>{
    const focused=document.activeElement;if(focused?.tagName==='IFRAME'){const owner=focused.closest('.wf-pane'),pid=ALL_PANE_IDS.find(id=>paneDom[id]?.pane===owner);if(pid)setActivePane(pid);}
    const tab=getActiveTab(state.activePaneId);
    const captured=captureActiveDocSelection();
    const selection=captured&&tab&&captured.paneId===state.activePaneId&&normKey(captured.filePath)===normKey(tab.path)?captured:null;
    return tab?{path:tab.path,paneId:state.activePaneId,viewKind:tab.viewKind||classifyViewKind(tab.ext||tab.path),selectedText:selection?.selectedText||'',startLine:selection?.startLine||0,endLine:selection?.endLine||0}:null;
  };
  window.__agcfPrepareMove=async()=>{
    if(ALL_PANE_IDS.some(id=>panes[id].openTabs.some(tab=>tab.dirty))||[...document.querySelectorAll('.wf-pdf-frame')].some(frame=>frame.contentWindow?.__agcfPdf?.isDirty()))throw Error('请先保存未保存的文件和批注，再移出工作台。');
    Viewers.flushAllPdfReadingStates?.();
    const snapshot=buildSessionSnapshot();
    const response=await getFetchFn()('/api/wf/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot)});
    if(!response.ok)throw Error('工作台状态未保存，暂不能移动。');
    return {snapshot,source:getActiveTab(state.activePaneId)?.path||''};
  };

  window.addEventListener('blur',()=>setTimeout(()=>{const frame=document.activeElement;if(frame?.tagName==='IFRAME'){const pane=frame.closest('.wf-pane');const pid=ALL_PANE_IDS.find(id=>paneDom[id]?.pane===pane);if(pid)setActivePane(pid);}},0));
  window.__agcfResearchReady=false;
  window.__agcfWorkbenchNotice=showToast;
  window.__agcfWorkspaceRoots=()=>[...state.workspaceUris];
  // Preserve the originating pane and reuse open documents, including drafts.
  window.__agcfOpenSyncTarget=async(path,line=0,origin=state.activePaneId)=>{
    const owner=getVisiblePaneIds().find(id=>panes[id].openTabs.some(tab=>normKey(tab.path)===normKey(path)));
    if(!owner&&syncTexLayout==='auto'&&layoutPrefs.splitMode==='none'&&!Viewers.hasUnsavedPdf?.()){
      await setSplitMode('h',{silent:true,focusPane:origin});
    }
    const paneId=owner||(syncTexLayout==='current'?origin:getNextVisiblePaneId(origin));
    const opened=await openLocalPath(path,{paneId,line,nativeHandoff:true,silentToast:true,strict:true});
    if(!opened)throw Error('未能打开定位目标，请检查编译结果。');
    if(line){
      const stage=paneDom[paneId].docStage;
      const editor=stage.querySelector('[data-wf-el="editor"]');
      const marked=stage.querySelector('tr[data-source-target]')?.dataset.line;
      const actual=editor?editor.value.slice(0,editor.selectionStart).split('\n').length:Number(marked);
      if(actual!==line)throw Error('源码行号与排版结果不符，请重新编译后再定位。');
      showToast('已定位到 '+getActiveTab(paneId).name+' · 第 '+line+' 行');
    }
    return paneId;
  };
  window.__agcfOpenResearchFile=(path,line=0,paneId=state.activePaneId,{nativeHandoff=false}={})=>
    openLocalPath(nativeHandoff?path:path+(line?'#L'+line:''),{paneId,nativeHandoff,line});

  function closeTab(filePath, paneId = 'a', {requireClean = false} = {}) {
    const pid = normalizePaneId(paneId);
    const pState = panes[pid];
    const k = normKey(filePath);
    const idx = pState.openTabs.findIndex((t) => normKey(t.path) === k);
    if (idx === -1) return false;
    const target = pState.openTabs[idx];
    const pdfDirty=Viewers.hasUnsavedPdf?.(filePath,pid);
    if(requireClean&&(target.dirty||pdfDirty))return false;
    if(pdfDirty)target.dirty=true;
    if (target.dirty && !window.confirm(`"${target.name}" has unsaved changes. Close anyway?`)) {
      return;
    }

    if (['pdf', 'legacy-office'].includes(target.viewKind || classifyViewKind(target.path))) {
      Viewers.removePdfFrame?.(target.path, pid);
    }
    Viewers.clearTabViewState?.(target.path, pid);
    pState.openTabs.splice(idx, 1);
    persistTabs(pid);

    if (normKey(pState.activeTabPath) === k) {
      const fallback = pState.openTabs[idx] || pState.openTabs[idx - 1] || pState.openTabs[0];
      if (fallback) {
        void activateTab(fallback.path, pid);
      } else {
        pState.activeTabPath = '';
        renderTabs(pid);
        renderEmptyStage(pid);
      }
    } else {
      renderTabs(pid);
    }
    return true;
  }

  function togglePinTab(filePath, paneId = 'a') {
    const pid = normalizePaneId(paneId);
    const pState = panes[pid];
    const k = normKey(filePath);
    const idx = pState.openTabs.findIndex((t) => normKey(t.path) === k);
    if (idx === -1) return;
    const [tab] = pState.openTabs.splice(idx, 1);
    tab.pinned = !tab.pinned;
    const firstUnpinned = pState.openTabs.findIndex((t) => !t.pinned);
    if (firstUnpinned === -1) pState.openTabs.push(tab);
    else pState.openTabs.splice(firstUnpinned, 0, tab);
    persistTabs(pid);
    renderTabs(pid);
    showToast(tab.pinned ? `Pinned · ${tab.name}` : `Unpinned · ${tab.name}`);
  }

  function closeTabBatch(shouldClose, { paneId = 'a', confirmAction = 'close tabs', fallbackPath = '' } = {}) {
    const pid = normalizePaneId(paneId);
    const pState = panes[pid];
    const toClose = pState.openTabs.filter((tab, idx) => !tab.pinned && shouldClose(tab, idx));
    if (!toClose.length) return;

    for (const tab of toClose) {
      if (tab.dirty && !window.confirm(`"${tab.name}" has unsaved changes. ${confirmAction}?`)) {
        return;
      }
    }
    const closeSet = new Set(toClose);
    for (const tab of toClose) {
      if (['pdf', 'legacy-office'].includes(tab.viewKind || classifyViewKind(tab.path))) {
        Viewers.removePdfFrame?.(tab.path, pid);
      }
      Viewers.clearTabViewState?.(tab.path, pid);
    }
    pState.openTabs = pState.openTabs.filter((t) => !closeSet.has(t));
    persistTabs(pid);

    const activeStillOpen = pState.openTabs.some((t) => normKey(t.path) === normKey(pState.activeTabPath));
    if (activeStillOpen) {
      renderTabs(pid);
      return;
    }
    const fallback =
      pState.openTabs.find((t) => normKey(t.path) === normKey(fallbackPath)) ||
      pState.openTabs[0];
    if (fallback) {
      void activateTab(fallback.path, pid);
    } else {
      pState.activeTabPath = '';
      renderTabs(pid);
      renderEmptyStage(pid);
    }
  }

  function closeOtherTabs(keepPath, paneId = 'a') {
    const keepK = normKey(keepPath);
    closeTabBatch((tab) => normKey(tab.path) !== keepK, {
      paneId,
      confirmAction: 'Close others anyway',
      fallbackPath: keepPath,
    });
  }

  function closeTabsToLeft(anchorPath, paneId = 'a') {
    const pid = normalizePaneId(paneId);
    const anchorIdx = panes[pid].openTabs.findIndex((t) => normKey(t.path) === normKey(anchorPath));
    if (anchorIdx <= 0) return;
    closeTabBatch((_tab, idx) => idx < anchorIdx, {
      paneId: pid,
      confirmAction: 'Close tabs to the left anyway',
      fallbackPath: anchorPath,
    });
  }

  function closeTabsToRight(anchorPath, paneId = 'a') {
    const pid = normalizePaneId(paneId);
    const anchorIdx = panes[pid].openTabs.findIndex((t) => normKey(t.path) === normKey(anchorPath));
    if (anchorIdx === -1) return;
    closeTabBatch((_tab, idx) => idx > anchorIdx, {
      paneId: pid,
      confirmAction: 'Close tabs to the right anyway',
      fallbackPath: anchorPath,
    });
  }

  function mergePaneTabsInto(fromId, toId = 'a') {
    const src = normalizePaneId(fromId);
    const dst = normalizePaneId(toId);
    if (src === dst) return;
    if (panes[src].activeTabPath) {
      Viewers.savePaneViewState?.(src, paneDom[src]?.docStage, panes[src].activeTabPath);
    }
    const seen = new Set(panes[dst].openTabs.map((t) => normKey(t.path)));
    for (const tab of panes[src].openTabs) {
      const k = normKey(tab.path);
      if (!seen.has(k)) {
        seen.add(k);
        const copy = { ...tab };
        if (['pdf', 'legacy-office'].includes(copy.viewKind || classifyViewKind(copy.path))) {
          copy._pdfRestoreMode = 'auto';
        }
        panes[dst].openTabs.push(copy);
        Viewers.moveTabViewState?.(tab.path, src, dst);
      } else {
        const existing = panes[dst].openTabs.find((t) => normKey(t.path) === k);
        if (existing) {
          if (tab.dirty) existing.dirty = true;
          if (tab.pinned) existing.pinned = true;
        }
        Viewers.clearTabViewState?.(tab.path, src);
      }
    }
    normalizeTabOrder(panes[dst].openTabs);
    while (panes[dst].openTabs.length > MAX_OPEN_TABS) {
      const idx = panes[dst].openTabs.findIndex((t) => !t.pinned && !t.dirty && normKey(t.path) !== normKey(panes[dst].activeTabPath));
      if (idx === -1) break;
      panes[dst].openTabs.splice(idx, 1);
    }
    Viewers.clearPanePdfFrames?.(src);
    Viewers.clearNonPdfResources?.(paneDom[src]?.docStage, src);
    panes[src].openTabs = [];
    panes[src].activeTabPath = '';
    renderTabs(src);
    renderEmptyStage(src);
  }

  function moveAllPaneTabs(fromId, toId) {
    const src = normalizePaneId(fromId);
    const dst = normalizePaneId(toId);
    if (src === dst) return;
    if (panes[src].activeTabPath) {
      Viewers.savePaneViewState?.(src, paneDom[src]?.docStage, panes[src].activeTabPath);
    }
    if (panes[dst].activeTabPath) {
      Viewers.savePaneViewState?.(dst, paneDom[dst]?.docStage, panes[dst].activeTabPath);
    }
    Viewers.clearPanePdfFrames?.(src);
    Viewers.clearPanePdfFrames?.(dst);
    Viewers.clearNonPdfResources?.(paneDom[src]?.docStage, src);
    Viewers.clearNonPdfResources?.(paneDom[dst]?.docStage, dst);

    const moved = panes[src].openTabs.map((tab) => {
      const copy = { ...tab };
      if (['pdf', 'legacy-office'].includes(copy.viewKind || classifyViewKind(copy.path))) {
        copy._pdfRestoreMode = 'auto';
      }
      Viewers.moveTabViewState?.(tab.path, src, dst);
      return copy;
    });
    panes[dst].openTabs = moved;
    panes[dst].activeTabPath = panes[src].activeTabPath || '';
    panes[src].openTabs = [];
    panes[src].activeTabPath = '';
    renderTabs(src);
    renderEmptyStage(src);
    renderTabs(dst);
  }

  function hasConflictingDrafts(){
    const drafts=new Map();
    for(const [paneId,pane] of Object.entries(panes))for(const tab of pane.openTabs){
      if(!tab.dirty)continue;
      const draft=Viewers.getDraft?.(tab.path,paneId);if(!draft)continue;
      const key=normKey(tab.path);
      if(drafts.has(key)&&drafts.get(key)!==draft.draft){showToast('同一文件在多个分栏有不同草稿，请先保存或处理冲突，再合并分栏。');return true;}
      drafts.set(key,draft.draft);
    }
    return false;
  }

  async function closeSplitAndMerge() {
    if(hasConflictingDrafts())return;
    if(Viewers.hasUnsavedPdf?.()){showToast('请先保存 PDF 批注，再调整分栏。');return;}
    if (layoutPrefs.splitMode === 'none') return;
    if (panes.a.activeTabPath) Viewers.savePaneViewState?.('a', paneDom.a.docStage, panes.a.activeTabPath);
    for (const pid of ['b', 'c', 'd']) {
      mergePaneTabsInto(pid, 'a');
    }
    layoutPrefs.splitMode = 'none';
    state.activePaneId = 'a';
    persistTabs();
    persistLayoutPrefs();
    renderTabs('a');
    applyLayoutPrefs();

    if (!panes.a.activeTabPath && panes.a.openTabs[0]) {
      await activateTab(panes.a.openTabs[0].path, 'a');
    }
  }

  async function setSplitMode(mode, { ratio = null, ratioSub = null, focusPane = null, silent = false, fromToggleBtn = false } = {}) {
    if(Viewers.hasUnsavedPdf?.()){showToast('请先保存 PDF 批注，再调整分栏。');return;}
    if (!VALID_SPLIT_MODES.includes(mode)) mode = 'none';
    if (mode === 'none' || (fromToggleBtn && layoutPrefs.splitMode === mode)) {
      await closeSplitAndMerge();
      return;
    }
    const prevMode = layoutPrefs.splitMode;
    const prevVisible = getVisiblePaneIds(prevMode);
    const nextVisible = getVisiblePaneIds(mode);
    if(nextVisible.length<prevVisible.length&&hasConflictingDrafts())return;
    for (const pid of prevVisible) {
      if (panes[pid].activeTabPath) {
        Viewers.savePaneViewState?.(pid, paneDom[pid]?.docStage, panes[pid].activeTabPath);
      }
    }
    for (const pid of ['b', 'c', 'd']) {
      if (!nextVisible.includes(pid) && panes[pid].openTabs.length > 0) {
        mergePaneTabsInto(pid, 'a');
      }
    }
    layoutPrefs.splitMode = mode;
    if (ratio !== null && Number.isFinite(Number(ratio))) {
      layoutPrefs.splitRatio = Math.min(85, Math.max(15, Number(ratio)));
    }
    if (ratioSub !== null && Number.isFinite(Number(ratioSub))) {
      layoutPrefs.splitRatioSub = Math.min(85, Math.max(15, Number(ratioSub)));
    }
    if (mode === 'cols-3' || mode === 'rows-3') {
      if (ratio === null && ratioSub === null && prevMode !== mode && layoutPrefs.splitRatio + layoutPrefs.splitRatioSub > 85) {
        layoutPrefs.splitRatio = 33.3;
        layoutPrefs.splitRatioSub = 33.3;
      }
      layoutPrefs.splitRatio = Math.min(70, Math.max(15, layoutPrefs.splitRatio));
      layoutPrefs.splitRatioSub = Math.min(85 - layoutPrefs.splitRatio, Math.max(15, layoutPrefs.splitRatioSub));
    }

    if (focusPane && nextVisible.includes(focusPane)) {
      state.activePaneId = focusPane;
    } else if (!nextVisible.includes(state.activePaneId)) {
      state.activePaneId = 'a';
    } else if (prevMode === 'none' && panes.b.openTabs.length === 0 && !focusPane) {
      state.activePaneId = 'b';
    }

    persistTabs();
    persistLayoutPrefs();
    applyLayoutPrefs();
    renderTabs('a');

    for (const pid of nextVisible) {
      renderTabs(pid);
      if (pid === 'a') {
        const autoToc = paneDom.a?.docStage?.querySelector?.('[data-wf-el="md-toc"][data-wf-toc-auto="1"]');
        if (autoToc && !autoToc.classList.contains('collapsed')) {
          autoToc.classList.add('collapsed');
          const tBtn = paneDom.a?.subbarControls?.querySelector?.('[data-wf-el="md-toc-btn"]');
          if (tBtn) {
            tBtn.classList.remove('active');
            tBtn.setAttribute('aria-pressed', 'false');
          }
        }
        if (!panes.a.activeTabPath && panes.a.openTabs[0]) {
          await activateTab(panes.a.openTabs[0].path, 'a');
        }
        continue;
      }
      const newlyShown = !prevVisible.includes(pid);
      if (panes[pid].openTabs.length > 0) {
        if (newlyShown || !panes[pid].activeTabPath) {
          await activateTab(panes[pid].activeTabPath || panes[pid].openTabs[0].path, pid);
        }
      } else {
        renderEmptyStage(pid);
      }
    }
    if (!silent) {
      showToast(`${SPLIT_MODE_LABELS[mode] || '分栏'}已开启`);
    }
  }

  async function closeSinglePane(paneId) {
    if(hasConflictingDrafts())return;
    if(Viewers.hasUnsavedPdf?.()){showToast('请先保存 PDF 批注，再关闭分栏。');return;}
    const pid = normalizePaneId(paneId);
    const mode = layoutPrefs.splitMode;
    if (mode === 'none') return;

    const shiftedPanes = new Set();
    if (pid === 'a') {
      const visibleNow = getVisiblePaneIds(mode);
      for (const vp of visibleNow) {
        if (panes[vp].activeTabPath) {
          Viewers.savePaneViewState?.(vp, paneDom[vp]?.docStage, panes[vp].activeTabPath);
        }
      }
      if (mode === 'right-2l' || mode === 'bottom-2t' || mode === 'grid-2x2') {
        const survivingCActive = panes.c.activeTabPath || panes.c.openTabs[0]?.path || '';
        mergePaneTabsInto('a', 'c');
        moveAllPaneTabs('c', 'a');
        if (!panes.a.activeTabPath) {
          panes.a.activeTabPath = survivingCActive || panes.a.openTabs[0]?.path || '';
        }
        shiftedPanes.add('a');
        if (mode === 'right-2l') {
          await setSplitMode('h', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
        } else if (mode === 'bottom-2t') {
          await setSplitMode('v', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
        } else {
          moveAllPaneTabs('d', 'c');
          shiftedPanes.add('c');
          await setSplitMode('left-2r', { ratio: layoutPrefs.splitRatio, ratioSub: layoutPrefs.splitRatioSub, focusPane: 'a', silent: true });
        }
      } else {
        const fallbackAActive = panes.a.activeTabPath || panes.a.openTabs[0]?.path || '';
        const survivingBActive = panes.b.activeTabPath || panes.b.openTabs[0]?.path || '';
        mergePaneTabsInto('a', 'b');
        moveAllPaneTabs('b', 'a');
        if (!panes.a.activeTabPath) {
          panes.a.activeTabPath = survivingBActive || fallbackAActive || panes.a.openTabs[0]?.path || '';
        }
        shiftedPanes.add('a');

        if (mode === 'h' || mode === 'v') {
          layoutPrefs.splitMode = 'none';
          state.activePaneId = 'a';
          persistTabs();
          persistLayoutPrefs();
          renderTabs('a');
          applyLayoutPrefs();
        } else if (mode === 'left-2r') {
          moveAllPaneTabs('c', 'b');
          shiftedPanes.add('b');
          await setSplitMode('h', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
        } else if (mode === 'top-2b') {
          moveAllPaneTabs('c', 'b');
          shiftedPanes.add('b');
          await setSplitMode('v', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
        } else if (mode === 'cols-3') {
          moveAllPaneTabs('c', 'b');
          shiftedPanes.add('b');
          await setSplitMode('h', { ratio: 50, focusPane: 'a', silent: true });
        } else if (mode === 'rows-3') {
          moveAllPaneTabs('c', 'b');
          shiftedPanes.add('b');
          await setSplitMode('v', { ratio: 50, focusPane: 'a', silent: true });
        }
      }
    } else if (mode === 'grid-2x2' && (pid === 'b' || pid === 'd')) {
      if (pid === 'b') {
        const survivingDActive = panes.d.activeTabPath || panes.d.openTabs[0]?.path || '';
        mergePaneTabsInto('b', 'd');
        moveAllPaneTabs('d', 'b');
        if (!panes.b.activeTabPath) {
          panes.b.activeTabPath = survivingDActive || panes.b.openTabs[0]?.path || '';
        }
        shiftedPanes.add('b');
      } else {
        mergePaneTabsInto('d', 'b');
        if (panes.b.openTabs[0] && !panes.b.activeTabPath) {
          shiftedPanes.add('b');
        }
      }
      await setSplitMode('right-2l', { ratio: layoutPrefs.splitRatio, ratioSub: layoutPrefs.splitRatioSub, focusPane: 'a', silent: true });
    } else {
      mergePaneTabsInto(pid, 'a');
      if (mode === 'h' || mode === 'v') {
        await closeSplitAndMerge();
        showToast('已关闭分栏并合并标签');
        return;
      }
      if (mode === 'left-2r') {
        if (pid === 'b') { moveAllPaneTabs('c', 'b'); shiftedPanes.add('b'); }
        await setSplitMode('h', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
      } else if (mode === 'right-2l') {
        if (pid === 'b') {
          moveAllPaneTabs('c', 'b');
          shiftedPanes.add('b');
          await setSplitMode('v', { ratio: layoutPrefs.splitRatioSub, focusPane: 'a', silent: true });
        } else {
          await setSplitMode('h', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
        }
      } else if (mode === 'top-2b') {
        if (pid === 'b') { moveAllPaneTabs('c', 'b'); shiftedPanes.add('b'); }
        await setSplitMode('v', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
      } else if (mode === 'bottom-2t') {
        if (pid === 'b') {
          moveAllPaneTabs('c', 'b');
          shiftedPanes.add('b');
          await setSplitMode('h', { ratio: layoutPrefs.splitRatioSub, focusPane: 'a', silent: true });
        } else {
          await setSplitMode('v', { ratio: layoutPrefs.splitRatio, focusPane: 'a', silent: true });
        }
      } else if (mode === 'cols-3') {
        if (pid === 'b') { moveAllPaneTabs('c', 'b'); shiftedPanes.add('b'); }
        await setSplitMode('h', { ratio: 50, focusPane: 'a', silent: true });
      } else if (mode === 'rows-3') {
        if (pid === 'b') { moveAllPaneTabs('c', 'b'); shiftedPanes.add('b'); }
        await setSplitMode('v', { ratio: 50, focusPane: 'a', silent: true });
      } else if (mode === 'grid-2x2') {
        moveAllPaneTabs('d', 'c');
        shiftedPanes.add('c');
        await setSplitMode('left-2r', { ratio: layoutPrefs.splitRatio, ratioSub: layoutPrefs.splitRatioSub, focusPane: 'a', silent: true });
      }
    }

    persistTabs();
    const visibleAfter = getVisiblePaneIds();
    for (const vp of visibleAfter) {
      renderTabs(vp);
      if (shiftedPanes.has(vp)) {
        const target = panes[vp].activeTabPath || panes[vp].openTabs[0]?.path || '';
        if (target) await activateTab(target, vp);
        else renderEmptyStage(vp);
      } else if (!panes[vp].activeTabPath && panes[vp].openTabs[0]) {
        await activateTab(panes[vp].openTabs[0].path, vp);
      }
    }
    showToast('已关闭分栏并合并标签');
  }

  async function swapSplitPanes(paneA = 'a', paneB = 'b') {
    if(Viewers.hasUnsavedPdf?.()){showToast('请先保存 PDF 批注，再调整分栏。');return;}
    if (layoutPrefs.splitMode === 'none') return;
    const id1 = normalizePaneId(paneA);
    const id2 = normalizePaneId(paneB);
    if (id1 === id2) return;
    for (const pid of [id1, id2]) {
      if (panes[pid].activeTabPath) Viewers.savePaneViewState?.(pid, paneDom[pid]?.docStage, panes[pid].activeTabPath);
      Viewers.clearPanePdfFrames?.(pid);
      Viewers.clearNonPdfResources?.(paneDom[pid]?.docStage, pid);
    }

    const paths1 = panes[id1].openTabs.map((t) => t.path);
    const paths2 = panes[id2].openTabs.map((t) => t.path);
    for (const p of paths1) Viewers.moveTabViewState?.(p, id1, '__tmp');
    for (const p of paths2) Viewers.moveTabViewState?.(p, id2, id1);
    for (const p of paths1) Viewers.moveTabViewState?.(p, '__tmp', id2);

    const tmpTabs = panes[id1].openTabs;
    const tmpActive = panes[id1].activeTabPath;
    panes[id1].openTabs = panes[id2].openTabs;
    panes[id1].activeTabPath = panes[id2].activeTabPath;
    panes[id2].openTabs = tmpTabs;
    panes[id2].activeTabPath = tmpActive;
    for (const pid of [id1, id2]) {
      for (const t of panes[pid].openTabs) {
        if (['pdf', 'legacy-office'].includes(t.viewKind || classifyViewKind(t.path))) t._pdfRestoreMode = 'auto';
      }
    }
    if (state.activePaneId === id1) state.activePaneId = id2;
    else if (state.activePaneId === id2) state.activePaneId = id1;

    persistTabs();
    applyLayoutPrefs();
    renderTabs(id1);
    renderTabs(id2);

    for (const pid of [id1, id2]) {
      if (panes[pid].activeTabPath || panes[pid].openTabs[0]) {
        await activateTab(panes[pid].activeTabPath || panes[pid].openTabs[0].path, pid);
      } else {
        renderEmptyStage(pid);
      }
    }
  }

  async function moveTabToOtherPane(filePath, fromPaneId, forcedSplitMode = null, targetPaneId = null) {
    if(Viewers.hasUnsavedPdf?.(filePath,fromPaneId)){showToast('请先保存 PDF 批注，再移动标签。');return;}
    if (layoutPrefs.splitMode === 'none') {
      layoutPrefs.splitMode = VALID_SPLIT_MODES.includes(forcedSplitMode) ? forcedSplitMode : 'h';
      persistLayoutPrefs();
      applyLayoutPrefs();
    }
    const fromId = normalizePaneId(fromPaneId);
    const visibleIds = getVisiblePaneIds();
    const toId = targetPaneId && visibleIds.includes(targetPaneId) && targetPaneId !== fromId
      ? targetPaneId
      : getNextVisiblePaneId(fromId);
    const fromState = panes[fromId];
    if (fromState.activeTabPath) {
      Viewers.savePaneViewState?.(fromId, paneDom[fromId]?.docStage, fromState.activeTabPath);
    }
    const k = normKey(filePath);
    const idx = fromState.openTabs.findIndex((t) => normKey(t.path) === k);
    if (idx === -1) return;
    const [tab] = fromState.openTabs.splice(idx, 1);
    Viewers.moveTabViewState?.(tab.path, fromId, toId);
    if (['pdf', 'legacy-office'].includes(tab.viewKind || classifyViewKind(tab.path))) {
      Viewers.removePdfFrame?.(tab.path, fromId);
      tab._pdfRestoreMode = 'auto';
    }
    if (normKey(fromState.activeTabPath) === k) {
      const nextFallback = fromState.openTabs[idx] || fromState.openTabs[idx - 1] || fromState.openTabs[0];
      fromState.activeTabPath = nextFallback ? nextFallback.path : '';
      if (fromState.activeTabPath) {
        await activateTab(fromState.activeTabPath, fromId);
      } else {
        renderTabs(fromId);
        renderEmptyStage(fromId);
      }
    } else {
      renderTabs(fromId);
    }

    await openFileTab(tab, { paneId: toId });
    persistTabs();
  }

  async function openInSplitPane(rawTarget) {
    if (layoutPrefs.splitMode === 'none') {
      await setSplitMode('h', { silent: true });
    }
    const targetPane = getNextVisiblePaneId(state.activePaneId);
    return await openLocalPath(rawTarget, { paneId: targetPane });
  }

  // Tree Loading & Rendering
  async function loadDirectory(dirPath, rootPath) {
    const generation = directoryGeneration;
    const data = await apiGetJson('/api/wf/dir', {
      path: dirPath,
      root: rootPath || dirPath,
      workspaceUris: JSON.stringify(state.workspaceUris),
    });
    if (generation === directoryGeneration) state.dirCache.set(normKey(dirPath), Array.isArray(data.entries) ? data.entries : []);
  }

  async function toggleExpand(dirPath, rootPath) {
    if (state.expanded.has(normKey(dirPath))) {
      state.expanded.delete(normKey(dirPath));
      renderTree();
      scheduleSessionSave(450);
      return;
    }
    state.expanded.add(normKey(dirPath));
    if (!state.dirCache.has(normKey(dirPath))) {
      try {
        await loadDirectory(dirPath, rootPath);
      } catch (err) {
        showToast(err?.message || 'Failed to read directory');
      }
    }
    renderTree();
    scheduleSessionSave(450);
  }

  function fileBadgeInfo(item, isExpanded) {
    const icons = globalThis.WorkspaceFileIcons;
    if (icons) {
      if (item.isDir) {
        return { cls: '', svg: icons.getFolderIconSvg(Boolean(isExpanded), Boolean(item.isArtifact), 16) };
      }
      return { cls: '', svg: icons.getFileIconSvg(item.ext || item.name, 16) };
    }
    if (item.isDir) return { cls: '', svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M1.8 4.1C1.8 3.4 2.3 2.9 3 2.9H6.1L7.4 4.3H13C13.7 4.3 14.2 4.8 14.2 5.5V12C14.2 12.7 13.7 13.2 13 13.2H3C2.3 13.2 1.8 12.7 1.8 12V4.1Z"/></svg>' };
    return { cls: '', svg: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M3.6 2.2H9.5L12.4 5.1V13.8H3.6V2.2Z"/></svg>' };
  }

  function renderBatchBar() {
    if (!el.batchBar) return;
    const count = state.multiSelected.size;
    if (count < 2) {
      el.batchBar.style.display = 'none';
      el.batchBar.innerHTML = '';
      return;
    }
    el.batchBar.style.display = 'flex';
    el.batchBar.innerHTML = `
      <span class="wf-batch-count">${count} selected</span>
      <div class="wf-batch-btns">
        <button type="button" class="wf-btn" id="wf-batch-md">MD Links</button>
        <button type="button" class="wf-btn" id="wf-batch-paths">Paths</button>
        <button type="button" class="wf-btn" id="wf-batch-clear">Clear</button>
      </div>`;
    const batch = Array.from(state.multiSelected.values());
    document.getElementById('wf-batch-md')?.addEventListener('click', async () => {
      const ok = await copyTextSafe(batch.map(formatClickableLink).join('\n'));
      showToast(ok ? `Copied ${batch.length} Markdown Links` : 'Copy failed');
    });
    document.getElementById('wf-batch-paths')?.addEventListener('click', async () => {
      const ok = await copyTextSafe(batch.map((x) => x.path).join('\n'));
      showToast(ok ? `Copied ${batch.length} Paths` : 'Copy failed');
    });
    document.getElementById('wf-batch-clear')?.addEventListener('click', () => {
      state.multiSelected.clear();
      renderBatchBar();
      renderTreeOrSearch();
    });
  }

  function createRowEl({ label, subText, sizeText, sourceFile, path, relPath, isDir, hasChevron, depth, isRoot, isExpanded, badgeHtml, badgeClass, onClick, onContext }) {
    const row = document.createElement('div');
    const isMulti = !isRoot && state.multiSelected.has(normKey(path));
    row.className = `wf-row${isRoot ? ' wf-root-hdr' : ''}${normKey(state.selectedPath) === normKey(path) ? ' active' : ''}${isMulti ? ' multi-selected' : ''}`;
    if (path) row.dataset.path = path;
    const showChevron = typeof hasChevron === 'boolean' ? hasChevron : isDir;
    const baseLeft = showChevron ? 8 : 10;
    row.style.paddingLeft = `${baseLeft + depth * 14}px`;
    const fromSuffix = sourceFile ? ` [from ${sourceFile}]` : '';
    row.title = (sizeText ? `${path} (${sizeText})` : path) + fromSuffix;

    if (showChevron) {
      const chev = document.createElement('span');
      chev.className = 'wf-row-chevron';
      if (isDir) {
        const icons = globalThis.WorkspaceFileIcons;
        chev.innerHTML = icons && typeof icons.getChevronSvg === 'function'
          ? icons.getChevronSvg(Boolean(isExpanded), 12)
          : (isExpanded ? '▾' : '▸');
      }
      row.appendChild(chev);
    }

    const badge = document.createElement('span');
    badge.className = `wf-row-badge${badgeClass ? ` ${badgeClass}` : ''}`;
    badge.innerHTML = badgeHtml;
    row.appendChild(badge);

    const name = document.createElement('span');
    name.className = 'wf-row-name';
    name.textContent = label;
    row.appendChild(name);

    if (subText) {
      const sub = document.createElement('span');
      sub.className = 'wf-row-sub';
      sub.textContent = subText;
      row.appendChild(sub);
    }

    if(path){const ref=document.createElement('button');ref.type='button';ref.className='wf-row-reference';ref.textContent='引用';ref.title='添加到当前对话输入框';ref.onclick=event=>{event.stopPropagation();void window.__agcfHostAction('reference',{path}).then(()=>showToast('已添加文件引用')).catch(error=>showToast(error.message));};row.append(ref);}
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      closeContextMenu();
      if (!isRoot && (e.ctrlKey || e.metaKey)) {
        const mk = normKey(path);
        if (state.multiSelected.has(mk)) {
          state.multiSelected.delete(mk);
        } else {
          state.multiSelected.set(mk, { path, relPath, name: label, isDir });
        }
        renderBatchBar();
        renderTreeOrSearch();
        return;
      }
      if (state.multiSelected.size > 0) {
        state.multiSelected.clear();
        renderBatchBar();
      }
      onClick();
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      state.selectedPath = path;
      syncTreeActiveHighlight();
      onContext(e.clientX, e.clientY, { path, relPath, name: label, isDir });
    });
    if (path) {
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        internalDrag = isDir?null:{ kind: 'tree-file', path, item: { path, relPath, name: label } };
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'copyMove';
          if(!isDir)e.dataTransfer.setData('application/x-wf-tree-file', path);
          window.__agcfWriteReferenceDrag?.(e,{path});
          e.dataTransfer.effectAllowed='copyMove';
        }
        setAllIframeShield(true);
      });
      row.addEventListener('dragend', () => {
        internalDrag = null;
        clearInternalDragVisuals();
      });
    }
    return row;
  }

  function renderDirChildren(parentPath, rootPath, depth, frag) {
    const entries = state.dirCache.get(normKey(parentPath)) || [];
    for (const ent of entries) {
      const isExp = ent.isDir && state.expanded.has(normKey(ent.path));
      const bi = fileBadgeInfo(ent, isExp);
      const row = createRowEl({
        label: ent.name,
        subText: '',
        sizeText: ent.isDir ? '' : formatBytes(ent.size),
        path: ent.path,
        relPath: ent.relPath || ent.name,
        isDir: ent.isDir,
        hasChevron: true,
        depth,
        isRoot: false,
        isExpanded: isExp,
        badgeHtml: bi.svg,
        badgeClass: bi.cls,
        onClick: () => {
          state.selectedPath = ent.path;
          if (ent.isDir) void toggleExpand(ent.path, rootPath);
          else void openFileTab(ent);
        },
        onContext: (x, y, meta) => openContextMenu(x, y, meta),
      });
      frag.appendChild(row);
      if (isExp) renderDirChildren(ent.path, rootPath, depth + 1, frag);
    }
  }

  function renderTree() {
    if (!el.treeStage) return;
    const frag = document.createDocumentFragment();
    const icons = globalThis.WorkspaceFileIcons;
    const showChat = state.scope === 'all' || state.scope === 'chat';
    const showWs = state.scope === 'all' || state.scope === 'workspaces';
    const showArt = state.scope === 'all' || state.scope === 'artifacts';

    if (showChat) {
      const chatHdr = document.createElement('div');
      chatHdr.className = 'wf-section-hdr wf-section-toggle';
      chatHdr.title = 'Click to expand or collapse recent file links mentioned in chat';
      const maxShown = state.scope === 'chat' ? state.chatLinks.length : Math.min(12, state.chatLinks.length);
      const chevHtml = icons && typeof icons.getChevronSvg === 'function'
        ? icons.getChevronSvg(!state.chatSectionCollapsed, 11)
        : (state.chatSectionCollapsed ? '▸' : '▾');
      chatHdr.innerHTML = `<span class="wf-section-hdr-left">${chevHtml}<span>Chat Links</span></span><span>${state.chatLinks.length}</span>`;
      chatHdr.addEventListener('click', () => {
        state.chatSectionCollapsed = !state.chatSectionCollapsed;
        if (!state.chatSectionCollapsed) void refreshChatLinks();
        renderTree();
        scheduleSessionSave(450);
      });
      frag.appendChild(chatHdr);

      if (!state.chatSectionCollapsed) {
        if (state.scope === 'chat') {
          const srcRow = document.createElement('div');
          srcRow.className = 'wf-chat-source-row';
          for (const [key, text] of [['all', 'All'], ['transcript', 'Chat'], ['artifacts', 'Docs']]) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `wf-chat-src-btn${state.chatSource === key ? ' active' : ''}`;
            btn.textContent = text;
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              if (state.chatSource === key) return;
              state.chatSource = key;
              state.chatLinksSig = '';
              void refreshChatLinks();
              renderTree();
              scheduleSessionSave(450);
            });
            srcRow.appendChild(btn);
          }
          frag.appendChild(srcRow);
        }
        if (state.chatLinks.length === 0) {
          if (state.scope === 'chat') {
            const empty = document.createElement('div');
            empty.className = 'wf-empty';
            empty.style.padding = '12px';
            empty.textContent = 'No recent file links found';
            frag.appendChild(empty);
          }
        } else {
          for (const item of state.chatLinks.slice(0, maxShown)) {
            const bi = fileBadgeInfo(item, false);
            const showRealName = item.label && item.name && item.label.toLowerCase() !== item.name.toLowerCase();
            const row = createRowEl({
              label: item.label || item.name,
              subText: showRealName ? item.name : '',
              sizeText: item.isDir ? 'Folder' : formatBytes(item.size),
              sourceFile: item.sourceFile || '',
              path: item.path,
              relPath: item.name,
              isDir: Boolean(item.isDir),
              hasChevron: false,
              depth: 0,
              isRoot: false,
              isExpanded: false,
              badgeHtml: bi.svg,
              badgeClass: bi.cls,
              onClick: () => {
                state.selectedPath = item.path;
                if (item.isDir) {
                  void apiPostJson('/api/wf/reveal', { path: item.path })
                    .then(() => showToast(`Revealed · ${item.name}`))
                    .catch((err) => showToast(err?.message || 'Reveal failed'));
                } else {
                  const target = item.line > 0 ? `${item.path}#L${item.line}` : item.path;
                  void openLocalPath(target);
                }
              },
              onContext: (x, y, meta) => openContextMenu(x, y, meta),
            });
            const nameEl = row.querySelector('.wf-row-name');
            if (nameEl) nameEl.classList.add('wf-chat-row-alias');
            const subEl = row.querySelector('.wf-row-sub');
            if (subEl && showRealName) subEl.classList.add('wf-chat-row-file');
            frag.appendChild(row);
          }
        }
      }
    }

    if (showWs) {
      const hdr = document.createElement('div');
      hdr.className = 'wf-section-hdr';
      hdr.innerHTML = `<span>工作区与插件常用目录</span><span>${state.workspaces.length}</span>`;
      frag.appendChild(hdr);
      if(state.workspaceLoadError&&state.workspaces.length){const warning=document.createElement('div');warning.className='wf-empty';warning.textContent=`部分目录未加载：${state.workspaceLoadError}。点击刷新重试。`;frag.appendChild(warning);}
      if (state.workspaces.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'wf-empty';
        empty.style.padding = '8px 12px';
        empty.textContent = state.workspaceLoadError
          ? `目录加载失败：${state.workspaceLoadError}。点击文件树刷新按钮重试。`
          : '未检测到当前工作区。可点击“+ 常用目录”添加到插件文件树；这不会修改 Antigravity 工作区。';
        frag.appendChild(empty);
      } else {
        for (const ws of state.workspaces) {
          const isExp = state.expanded.has(normKey(ws.root));
          const bi = fileBadgeInfo({ isDir: true, name: ws.name }, isExp);
          frag.appendChild(createRowEl({
            label: ws.name,
            subText: ws.kind==='global'?'插件常用目录':ws.kind==='external'?'临时定位目录':'当前工作区',
            path: ws.root,
            relPath: ws.name,
            isDir: true,
            hasChevron: true,
            depth: 0,
            isRoot: true,
            isExpanded: isExp,
            badgeClass: bi.cls,
            badgeHtml: bi.svg,
            onClick: () => {
              state.selectedPath = ws.root;
              void toggleExpand(ws.root, ws.root);
            },
            onContext: (x, y, meta) => openContextMenu(x, y, meta),
          }));
          if (isExp) renderDirChildren(ws.root, ws.root, 1, frag);
        }
      }
    }

    if (showArt) {
      const hdr = document.createElement('div');
      hdr.className = 'wf-section-hdr';
      hdr.innerHTML = `<span>Conversation Artifacts</span><span>${state.artifacts.length}</span>`;
      frag.appendChild(hdr);
      if (state.artifacts.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'wf-empty';
        empty.style.padding = '8px 12px';
        empty.textContent = 'No conversation artifacts yet';
        frag.appendChild(empty);
      } else {
        for (const art of state.artifacts) {
          const isExp = state.expanded.has(normKey(art.root));
          const bi = fileBadgeInfo({ isDir: true, isArtifact: true, name: art.name }, isExp);
          frag.appendChild(createRowEl({
            label: art.name,
            subText: '',
            path: art.root,
            relPath: art.name,
            isDir: true,
            hasChevron: true,
            depth: 0,
            isRoot: true,
            isExpanded: isExp,
            badgeClass: bi.cls,
            badgeHtml: bi.svg,
            onClick: () => {
              state.selectedPath = art.root;
              void toggleExpand(art.root, art.root);
            },
            onContext: (x, y, meta) => openContextMenu(x, y, meta),
          }));
          if (isExp) renderDirChildren(art.root, art.root, 1, frag);
        }
      }
    }

    el.treeStage.innerHTML = '';
    el.treeStage.appendChild(frag);
    if(state.locatedPath&&normKey(state.locatedPath)===normKey(state.selectedPath)){const row=[...el.treeStage.querySelectorAll('[data-path]')].filter(item=>normKey(item.dataset.path)===normKey(state.locatedPath)).at(-1);if(row){row.setAttribute('aria-current','true');row.classList.add('wf-located');}}
  }

  let latestSearchHits = [];
  let searchSequence = 0;
  function renderSearchHits(hits) {
    if (!el.treeStage) return;
    if (!hits.length) {
      el.treeStage.innerHTML = '<div class="wf-empty">没有匹配的文件</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of hits) {
      const row = document.createElement('div');
      row.className = `wf-search-row${normKey(state.selectedPath) === normKey(item.path) ? ' active' : ''}`;
      if (item.path) row.dataset.path = item.path;
      row.title = item.isDir ? item.path : `${item.path} (${formatBytes(item.size)})`;

      const top = document.createElement('div');
      top.className = 'wf-search-top';
      const titleWrap = document.createElement('div');
      titleWrap.className = 'wf-search-title-wrap';
      const bi = fileBadgeInfo(item, false);
      const badge = document.createElement('span');
      badge.className = 'wf-row-badge';
      badge.innerHTML = bi.svg;
      const title = document.createElement('span');
      title.className = 'wf-search-title';
      title.textContent = item.name;
      titleWrap.appendChild(badge);
      titleWrap.appendChild(title);
      const meta = document.createElement('span');
      meta.className = 'wf-row-sub';
      meta.textContent = item.isDir ? 'Folder' : formatBytes(item.size);
      top.appendChild(titleWrap);
      top.appendChild(meta);

      const sub = document.createElement('div');
      sub.className = 'wf-search-sub';
      sub.textContent = `${item.rootName} / ${item.relPath}`;

      row.appendChild(top);
      row.appendChild(sub);

      row.addEventListener('click', () => {
        state.selectedPath = item.path;
        if (item.isDir) {
          void apiPostJson('/api/wf/reveal', { path: item.path })
            .then(() => showToast(`Revealed · ${item.name}`))
            .catch((err) => showToast(err?.message || 'Reveal failed'));
        } else {
          const target = item.line > 0 ? `${item.path}#L${item.line}` : item.path;
          void openLocalPath(target);
        }
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.selectedPath = item.path;
        syncTreeActiveHighlight();
        openContextMenu(e.clientX, e.clientY, {
          path: item.path,
          relPath: item.relPath,
          name: item.name,
          isDir: Boolean(item.isDir),
        });
      });
      frag.appendChild(row);
    }
    el.treeStage.innerHTML = '';
    el.treeStage.appendChild(frag);
    if(state.locatedPath&&normKey(state.locatedPath)===normKey(state.selectedPath)){const row=[...el.treeStage.querySelectorAll('[data-path]')].filter(item=>normKey(item.dataset.path)===normKey(state.locatedPath)).at(-1);if(row){row.setAttribute('aria-current','true');row.classList.add('wf-located');}}
  }

  function syncTreeActiveHighlight() {
    if (!el.treeStage) return;
    const targetK = normKey(state.selectedPath);
    el.treeStage.querySelectorAll('.wf-row[data-path], .wf-search-row[data-path]').forEach((node) => {
      node.classList.toggle('active', normKey(node.dataset.path) === targetK);
    });
  }

  function renderTreeOrSearch() {
    if (state.searchQuery.trim()) renderSearchHits(latestSearchHits);
    else renderTree();
  }

  async function runSearch() {
    const q = state.searchQuery.trim();
    const sequence = ++searchSequence;
    const scope = state.scope;
    const current = () => sequence === searchSequence && q === state.searchQuery.trim() && scope === state.scope;
    if (!q) {
      latestSearchHits = [];
      renderTree();
      return;
    }
    try {
      const wsParam = JSON.stringify(state.workspaceUris);
      const [aliasRes, searchRes] = await Promise.all([
        apiGetJson('/api/wf/resolve-alias', { q, workspaceUris: wsParam }).catch(() => ({ matches: [] })),
        state.scope === 'chat'
          ? Promise.resolve({ results: [] })
          : apiGetJson('/api/wf/search', {
              q,
              scope: state.scope,
              limit: 120,
              workspaceUris: wsParam,
            }),
      ]);

      if (!current()) return;
      const merged = [];
      const seen = new Set();
      for (const m of Array.isArray(aliasRes?.matches) ? aliasRes.matches : []) {
        const k = normKey(m.path);
        if (seen.has(k)) continue;
        seen.add(k);
        merged.push({
          ...m,
          rootName: m.label && m.label !== m.name ? `Chat · ${m.label}` : 'Chat Link',
          relPath: m.path,
        });
      }
      for (const r of Array.isArray(searchRes?.results) ? searchRes.results : []) {
        const k = normKey(r.path);
        if (seen.has(k)) continue;
        seen.add(k);
        merged.push(r);
      }
      latestSearchHits = merged;
      renderSearchHits(latestSearchHits);
    } catch (err) {
      if (!current()) return;
      el.treeStage.innerHTML = `<div class="wf-empty">搜索失败：${Viewers.escapeHtml?.(err?.message || '')}</div>`;
    }
  }

  async function refreshChatLinks() {
    try {
      const data = await apiGetJson('/api/wf/chat-links', {
        workspaceUris: state.workspaceUrisKey || JSON.stringify(state.workspaceUris),
        limit: 120,
        source: state.chatSource,
      });
      const links = Array.isArray(data?.links) ? data.links : [];
      const sig = `${state.chatSource}::` + links.map((l) => `${l.path}|${l.label}|${l.line || 0}|${l.sourceKind || ''}`).join('\n');
      if (sig === state.chatLinksSig) return;
      state.chatLinksSig = sig;
      state.chatLinks = links;
      if (!state.searchQuery.trim()) renderTree();
    } catch {}
  }

  let rootsSequence = 0;
  let directoryGeneration = 0;
  async function refreshRoots(forceReopenDirs = false) {
    const sequence = ++rootsSequence;
    const detected = await detectWorkspaceUris();
    if (sequence !== rootsSequence) return;
    if (detected !== null) state.hostWorkspaceUris = detected;
    const detectionError = detected === null ? '当前工作区读取超时，点击文件树刷新按钮重试。' : '';
    state.workspaceUris = [...new Set([...state.hostWorkspaceUris,...locatedRoots.keys()])];
    state.workspaceUrisKey = JSON.stringify(state.workspaceUris);

    let data,global;
    try{
      [data,global]=await Promise.all([
        apiGetJson('/api/wf/roots',{workspaceUris:state.workspaceUrisKey,artifactLimit:6}),
        apiGetJson('/api/wf/global-roots',{}),
      ]);
      state.workspaceLoadError=detectionError;
    }catch(error){
      if(sequence!==rootsSequence)return;
      state.workspaceLoadError=error.message||'无法读取目录';
      renderTree();showToast(`文件树加载失败：${state.workspaceLoadError}`);return;
    }
    if (sequence !== rootsSequence) return;
    state.workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
    for(const item of [...(global.roots||[]),...locatedRoots.values()]){
      const existing=state.workspaces.find(root=>normKey(root.root)===normKey(item.root));
      if(!existing)state.workspaces.push(item);
      else if(item.kind==='global')existing.alsoGlobal=true;
    }
    state.artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
    state.workspaceUris = [...new Set([...state.workspaceUris,...state.workspaces.map(root=>root.root)])];
    state.workspaceUrisKey = JSON.stringify(state.workspaceUris);

    if (forceReopenDirs) {
      directoryGeneration++;
      state.dirCache.clear();
    }

    if (!restoredHasSession || state.expanded.size === 0) {
      for (const ws of state.workspaces) state.expanded.add(normKey(ws.root));
      if (state.artifacts[0]) state.expanded.add(normKey(state.artifacts[0].root));
    }

    const preloadList = [];
    for (const ws of state.workspaces) {
      if (state.expanded.has(normKey(ws.root)) && !state.dirCache.has(normKey(ws.root))) {
        preloadList.push(loadDirectory(ws.root, ws.root).catch(error => {state.workspaceLoadError ||= error.message||'无法读取工作区目录';}));
      }
    }
    for (const art of state.artifacts) {
      if (state.expanded.has(normKey(art.root)) && !state.dirCache.has(normKey(art.root))) {
        preloadList.push(loadDirectory(art.root, art.root).catch(error => {state.workspaceLoadError ||= error.message||'无法读取产物目录';}));
      }
    }
    for (const dirPath of state.expanded) {
      if (!state.dirCache.has(normKey(dirPath))) {
        const wsOwner = state.workspaces.filter(w => pathWithin(dirPath,w.root)).sort((a,b)=>b.root.length-a.root.length)[0];
        const artOwner = state.artifacts.filter(a => pathWithin(dirPath,a.root)).sort((a,b)=>b.root.length-a.root.length)[0];
        if (!wsOwner && !artOwner) continue;
        const rootOwner = wsOwner?.root || artOwner.root;
        preloadList.push(loadDirectory(dirPath, rootOwner).catch(error => {state.workspaceLoadError ||= error.message||'无法读取目录';}));
      }
    }
    await Promise.all(preloadList);
    if (sequence !== rootsSequence) return;

    if (state.searchQuery.trim()) await runSearch();
    else renderTree();
  }

  // Quick-Open & External Open
  async function openLocalPath(rawPath, { strict = false, silentToast = false, paneId = null, nativeHandoff = false, line = 0 } = {}) {
    const path = nativeHandoff ? rawPath : String(rawPath || '').trim();
    if (!path) return false;
    try {
      const res = await apiPostJson('/api/wf/open-local', {
        path,
        nativeHandoff,
        line,
        workspaceUris: state.workspaceUris,
      });
      if (res?.file) {
        closeQuickPopover();
        const targetPane = nativeHandoff
          ? getVisiblePaneIds().find(id => panes[id].openTabs.some(tab => normKey(tab.path) === normKey(res.file.path)))
          : null;
        const existing = targetPane && panes[targetPane];
        if (!res.line && existing && normKey(existing.activeTabPath) === normKey(res.file.path) && existing.documentLoad?.status !== 'error') {
          setActivePane(targetPane);
        } else {
          await openFileTab({ ...res.file, targetLine: Number(res.line || 0) || 0 }, { paneId: targetPane || paneId });
        }
        const target=getTargetPaneId(targetPane || paneId);
        const load=panes[target].documentLoad;
        if (load?.status==='error') throw Error(load.message);
        if (strict && (normKey(panes[target].activeTabPath)!==normKey(res.file.path) || load?.status!=='ready')) {
          throw Error('定位已中断，当前标签已改变。');
        }
        if (!silentToast) {
          showToast(res.healedFrom ? `Path healed · ${res.file.name}` : `Opened · ${res.file.name}`);
        }
        return true;
      }
    } catch (err) {
      if (strict) throw err;
      if (!silentToast) showToast(err?.message || 'Cannot open file');
    }
    return false;
  }

  let qpSearchTimer = null;
  async function renderQuickList() {
    if (!el.qpList) return;
    el.qpList.innerHTML = '<div class="wf-empty" style="padding:14px;">正在加载…</div>';
    if (state.qpTab === 'zotero') {
      const q = el.qpSearchInput?.value?.trim() || '';
      try {
        const data = await apiGetJson('/api/zotero_recent', { limit: 50, q });
        if (!data?.available) {
          el.qpList.innerHTML = '<div class="wf-empty" style="padding:14px;">未找到本地 Zotero 存储目录</div>';
          return;
        }
        const pdfs = Array.isArray(data.pdfs) ? data.pdfs : [];
        if (!pdfs.length) {
          el.qpList.innerHTML = '<div class="wf-empty" style="padding:14px;">没有匹配的 Zotero PDF</div>';
          return;
        }
        el.qpList.innerHTML = '';
        for (const item of pdfs) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'wf-qp-item';
          btn.title = item.path;
          btn.innerHTML = `<span class="wf-qp-item-name">${Viewers.escapeHtml?.(item.name)}</span><span class="wf-qp-item-meta">${Viewers.escapeHtml?.(item.key || 'Zotero')} · ${formatBytes(item.size)}</span>`;
          btn.addEventListener('click', () => void openLocalPath(item.path, { paneId: getQuickPopoverPaneId() }));
          btn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openContextMenu(e.clientX, e.clientY, { path: item.path, relPath: item.name, name: item.name, isDir: false });
          });
          el.qpList.appendChild(btn);
        }
      } catch (err) {
        el.qpList.innerHTML = `<div class="wf-empty" style="padding:14px;">${Viewers.escapeHtml?.(err?.message || 'Error')}</div>`;
      }
      return;
    }

    try {
      const q = (el.qpSearchInput?.value || '').trim().toLowerCase();
      const data = await apiGetJson('/api/wf/recent-all');
      let files = Array.isArray(data.files) ? data.files : [];
      if (q) files = files.filter((f) => `${f.name || ''} ${f.path || ''}`.toLowerCase().includes(q));
      if (!files.length) {
        el.qpList.innerHTML = '<div class="wf-empty" style="padding:14px;">没有最近打开的文件</div>';
        return;
      }
      el.qpList.innerHTML = '';
      for (const item of files) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wf-qp-item';
        btn.title = item.path;
        btn.innerHTML = `<span class="wf-qp-item-name">${Viewers.escapeHtml?.(item.name || item.path)}</span><span class="wf-qp-item-meta">${formatBytes(item.size)}</span>`;
        btn.addEventListener('click', () => void openLocalPath(item.path, { paneId: getQuickPopoverPaneId() }));
        btn.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openContextMenu(e.clientX, e.clientY, { path: item.path, relPath: item.name, name: item.name, isDir: false });
        });
        el.qpList.appendChild(btn);
      }
    } catch (err) {
      el.qpList.innerHTML = `<div class="wf-empty" style="padding:14px;">${Viewers.escapeHtml?.(err?.message || 'Error')}</div>`;
    }
  }

  let quickPopoverPaneId = null;
  let quickPopoverAnchorBtn = null;

  function getQuickPopoverPaneId() {
    return quickPopoverPaneId ? getTargetPaneId(quickPopoverPaneId) : getTargetPaneId();
  }

  function openQuickPopover(targetPaneId = null, anchorBtn = null) {
    if (!el.quickPopover) return;
    closeAllFloatingMenus();
    quickPopoverPaneId = targetPaneId ? getTargetPaneId(targetPaneId) : getTargetPaneId();
    setActivePane(quickPopoverPaneId);
    const activeBtn = anchorBtn || document.querySelector(`.wf-pane-quick-open-btn[data-open-pane="${quickPopoverPaneId}"]`) || el.quickOpenBtn;
    quickPopoverAnchorBtn = activeBtn || null;
    document.querySelectorAll('.wf-pane-quick-open-btn').forEach((b) => b.classList.toggle('active', b === activeBtn));
    el.quickPopover.style.display = 'flex';
    el.quickPopover.style.visibility = 'hidden';
    if (activeBtn && typeof activeBtn.getBoundingClientRect === 'function') {
      const btnRect = activeBtn.getBoundingClientRect();
      const popRect = el.quickPopover.getBoundingClientRect();
      const w = popRect.width || 440;
      const h = popRect.height || 320;
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, btnRect.right - w));
      const top = Math.max(8, Math.min(window.innerHeight - h - 8, btnRect.bottom + 6));
      el.quickPopover.style.left = `${Math.round(left)}px`;
      el.quickPopover.style.right = 'auto';
      el.quickPopover.style.top = `${Math.round(top)}px`;
    } else {
      el.quickPopover.style.left = '';
      el.quickPopover.style.right = '12px';
      el.quickPopover.style.top = '40px';
    }
    el.quickPopover.style.visibility = 'visible';
    el.qpPathInput?.focus();
    void renderQuickList();
  }

  function closeQuickPopover() {
    if (!el.quickPopover) return;
    el.quickPopover.style.display = 'none';
    quickPopoverAnchorBtn = null;
    document.querySelectorAll('.wf-pane-quick-open-btn').forEach((b) => b.classList.remove('active'));
  }

  // Universal Drag-and-Drop, Smart Stem Resolver & Ctrl+V Quick Open
  const fileDropTypes = new Set([
    'files', 'resourceurls', 'codefiles', 'text/uri-list', 'application/vnd.code.uri-list',
    'text/x-moz-url', 'application/context-scope-item-cider', 'application/x-agcf-navigation-reference',
  ]);
  let dropIndicatorTimer;
  function showDropFeedback(transfer) {
    const types = Array.from(transfer.types, type => type.toLowerCase());
    if (!types.some(type => fileDropTypes.has(type))) return;
    clearTimeout(dropIndicatorTimer);
    el.dropOverlay.hidden = false;
    document.body.classList.add('wf-file-drop-active');
    // Drag events may stop at a webview boundary without a matching dragleave.
    dropIndicatorTimer = setTimeout(clearDropFeedback, 850);
  }

  function clearDropFeedback() {
    clearTimeout(dropIndicatorTimer);
    if (el.dropOverlay.hidden) return;
    el.dropOverlay.hidden = true;
    document.body.classList.remove('wf-file-drop-active');
    for (const pid of ALL_PANE_IDS) paneDom[pid]?.pane?.classList.remove('drop-target');
  }

  function cancelFileDrag() {
    clearDropFeedback();
    if (internalDrag) {
      internalDrag = null;
      clearInternalDragVisuals();
    }
  }

  function dataTransferToPayload(dt) {
    const types = Array.from(dt?.types || []);
    const dataMap = {};
    for (const t of types) {
      try {
        dataMap[t] = dt.getData(t);
      } catch {}
    }
    const files = Array.from(dt?.files || []);
    const filePaths = files.map((f) => f?.path).filter(Boolean);
    return { types, dataMap, filePaths, files };
  }

  function looksLikeFullPathOrUri(s) {
    if (!s || typeof s !== 'string') return false;
    const t = s.trim();
    return /^file:\/\//i.test(t) || /^[A-Za-z]:[\\/]/.test(t) || /^\\\\[^\\]/.test(t) || (t.startsWith('/') && t.includes('/', 1));
  }

  function cleanShortQuery(raw) {
    if (!raw || typeof raw !== 'string') return '';
    if (/[\r\n]/.test(raw.trim())) return '';
    let t = raw.trim();
    t = t.replace(/^@+/, '').replace(/^[`"'“”‘’\[\(]+/, '').replace(/[`"'“”‘’\]\)]+$/, '').trim();
    t = t.replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/:\d+(?::\d+)?$/, '').trim();
    if (!t || t.length > 160) return '';
    return t;
  }

  function extractDropCandidates(payload) {
    const candidates = [];
    const seen = new Set();
    let fallbackLabel = '';

    const addCandidate = (raw) => {
      if (!raw || typeof raw !== 'string') return;
      let val = raw.replace(/&amp;/g, '&').trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1).trim();
      }
      if (!looksLikeFullPathOrUri(val)) return;
      const key = val.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(val);
    };

    const noteFallback = (raw) => {
      if (fallbackLabel) return;
      const clean = cleanShortQuery(raw);
      if (clean && !looksLikeFullPathOrUri(clean)) fallbackLabel = clean;
    };

    const dataMap = payload?.dataMap || {};
    const getCI = (keyLower) => {
      for (const [k, v] of Object.entries(dataMap)) {
        if (k.toLowerCase() === keyLower && v) return v;
      }
      return '';
    };

    // a. Native File Explorer paths
    for (const fp of Array.isArray(payload?.filePaths) ? payload.filePaths : []) {
      addCandidate(fp);
    }

    // b. Antigravity Cider context chip payload
    const ciderRaw = getCI('application/context-scope-item-cider');
    if (ciderRaw) {
      try {
        const parsed = JSON.parse(ciderRaw);
        const walk = (node) => {
          if (!node) return;
          if (typeof node === 'string') {
            addCandidate(node);
            return;
          }
          if (Array.isArray(node)) {
            node.forEach(walk);
            return;
          }
          if (typeof node === 'object') {
            for (const key of ['absoluteUri', 'uri', 'fsPath', 'filePath', 'path']) {
              if (typeof node[key] === 'string') addCandidate(node[key]);
            }
            for (const key of ['name', 'label', 'title', 'displayName']) {
              if (typeof node[key] === 'string') noteFallback(node[key]);
            }
            for (const v of Object.values(node)) walk(v);
          }
        };
        walk(parsed);
      } catch {
        addCandidate(ciderRaw);
      }
    }

    // c. VS Code / Antigravity Workspace tree ResourceURLs / codefiles
    for (const k of ['resourceurls', 'codefiles']) {
      const raw = getCI(k);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) parsed.forEach(addCandidate);
      } catch {
        raw.split(/\r?\n/).forEach(addCandidate);
      }
    }

    // d. URI lists
    for (const k of ['text/uri-list', 'application/vnd.code.uri-list']) {
      const raw = getCI(k);
      if (!raw) continue;
      for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith('#')) continue;
        addCandidate(s);
      }
    }

    // e. Mozilla / Electron URL
    const mozRaw = getCI('text/x-moz-url');
    if (mozRaw) {
      for (const line of mozRaw.split(/\r?\n/)) {
        addCandidate(line);
      }
    }

    // f. HTML drag fragments from chat pills / links
    const htmlRaw = getCI('text/html');
    if (htmlRaw) {
      let m;
      const attrRe = /\b(?:href|src|data-path|data-uri)\s*=\s*["']([^"']+)["']/gi;
      while ((m = attrRe.exec(htmlRaw)) !== null) {
        addCandidate(m[1]);
      }
      const bareUriRe = /file:\/\/\/[^\s"'<>)]+/gi;
      while ((m = bareUriRe.exec(htmlRaw)) !== null) {
        addCandidate(m[0]);
      }
      const stripped = htmlRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      noteFallback(stripped);
    }

    // g. Plain text (Markdown links, file:///, raw paths, or short label)
    const plainRaw = getCI('text/plain');
    if (plainRaw) {
      let m;
      const mdRe = /\[[^\]]*\]\((file:\/\/\/[^)]+)\)/gi;
      while ((m = mdRe.exec(plainRaw)) !== null) {
        addCandidate(m[1]);
      }
      const bareUriRe = /file:\/\/\/[^\s"'<>)]+/gi;
      while ((m = bareUriRe.exec(plainRaw)) !== null) {
        addCandidate(m[0]);
      }
      for (const line of plainRaw.split(/\r?\n/)) {
        addCandidate(line);
      }
      noteFallback(plainRaw);
    }

    return { candidates, fallbackLabel };
  }

  function stemOfName(name) {
    const s = String(name || '');
    const dot = s.lastIndexOf('.');
    return dot > 0 ? s.slice(0, dot) : s;
  }

  function stemExtensionRank(ext) {
    const e = String(ext || '').toLowerCase();
    if (e === '.pdf') return 0;
    if (e === '.svg') return 1;
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(e)) return 2;
    if (['.docx', '.pptx', '.xlsx', '.xls', '.csv'].includes(e)) return 3;
    if (['.md', '.markdown', '.tex', '.html', '.htm'].includes(e)) return 4;
    return 5;
  }

  async function resolveAndOpenByName(rawQuery, targetPaneId = null) {
    const query = cleanShortQuery(rawQuery);
    if (!query) return false;
    const qLower = query.toLowerCase();
    const wsParam = JSON.stringify(state.workspaceUris);

    try {
      // 0. Check live chat transcript aliases first (e.g. "总技术路线图" -> fig_tech_roadmap.pdf)
      const aliasData = await apiGetJson('/api/wf/resolve-alias', { q: query, workspaceUris: wsParam }).catch(() => ({ matches: [] }));
      const aliasMatches = Array.isArray(aliasData?.matches) ? aliasData.matches : [];
      if (aliasMatches.length > 0 && (aliasMatches[0].tier <= 1 || aliasMatches.length === 1)) {
        const hit = aliasMatches[0];
        if (hit.isDir) {
          await apiPostJson('/api/wf/reveal', { path: hit.path });
          showToast(`Revealed · ${hit.name}`);
          return true;
        }
        const target = hit.line > 0 ? `${hit.path}#L${hit.line}` : hit.path;
        const ok = await openLocalPath(target, { silentToast: true, paneId: targetPaneId });
        if (ok) {
          showToast(hit.label && hit.label !== hit.name ? `Opened · ${hit.name} ("${hit.label}")` : `Opened · ${hit.name}`);
          return true;
        }
      }

      const data = await apiGetJson('/api/wf/search', {
        q: query,
        scope: 'all',
        limit: 50,
        workspaceUris: wsParam,
      });
      const results = Array.isArray(data?.results) ? data.results : [];
      const sortMatches = (arr) =>
        arr.slice().sort((a, b) => {
          const rankDiff = stemExtensionRank(a.ext) - stemExtensionRank(b.ext);
          if (rankDiff !== 0) return rankDiff;
          return Number(b.mtimeMs || 0) - Number(a.mtimeMs || 0);
        });

      const showTreeMatches = (hits) => {
        state.searchQuery = query;
        if (el.searchInput) el.searchInput.value = query;
        el.searchClearBtn?.classList.add('show');
        if (layoutPrefs.treeCollapsed) {
          layoutPrefs.treeCollapsed = false;
          applyLayoutPrefs();
          persistLayoutPrefs();
        }
        latestSearchHits = hits;
        renderSearchHits(hits);
      };

      const exactNameHits = sortMatches(results.filter((item) => item.name.toLowerCase() === qLower));
      if (exactNameHits.length > 0) {
        await openFileTab(exactNameHits[0], { paneId: targetPaneId });
        if (exactNameHits.length > 1) showTreeMatches(exactNameHits);
        showToast(exactNameHits.length > 1 ? `Opened · ${exactNameHits[0].name} (${exactNameHits.length} matches)` : `Opened · ${exactNameHits[0].name}`);
        return true;
      }

      const exactStemHits = sortMatches(results.filter((item) => stemOfName(item.name).toLowerCase() === qLower));
      if (exactStemHits.length > 0) {
        await openFileTab(exactStemHits[0], { paneId: targetPaneId });
        if (exactStemHits.length > 1) showTreeMatches(exactStemHits);
        showToast(exactStemHits.length > 1 ? `Opened · ${exactStemHits[0].name} (${exactStemHits.length} matches)` : `Opened · ${exactStemHits[0].name}`);
        return true;
      }

      if (results.length === 1) {
        await openFileTab(results[0], { paneId: targetPaneId });
        showToast(`Opened · ${results[0].name}`);
        return true;
      }

      if (results.length > 1) {
        showTreeMatches(results);
        showToast(`Found ${results.length} matches for "${query}"`);
        return true;
      }

      // Fallback: Zotero local PDF storage search
      const zot = await apiGetJson('/api/zotero_recent', { q: query, limit: 10 }).catch(() => ({ pdfs: [] }));
      const zPdfs = Array.isArray(zot?.pdfs) ? zot.pdfs : [];
      if (zPdfs.length === 1) {
        return await openLocalPath(zPdfs[0].path, { paneId: targetPaneId });
      }
      if (zPdfs.length > 1) {
        state.qpTab = 'zotero';
        el.qpTabZotero?.classList.add('active');
        el.qpTabRecent?.classList.remove('active');
        if (el.qpSearchInput) el.qpSearchInput.value = query;
        openQuickPopover();
        showToast(`Found ${zPdfs.length} Zotero PDFs for "${query}"`);
        return true;
      }

      showToast(`No matching file found for "${query}"`);
      return false;
    } catch (err) {
      showToast(err?.message || 'Search resolve failed');
      return false;
    }
  }

  async function handleDropPayload(payload, targetPaneId = null) {
    const { candidates, fallbackLabel } = extractDropCandidates(payload);

    if (candidates.length > 0) {
      let opened = 0;
      for (const candidate of candidates.slice(0, 6)) {
        const ok = await openLocalPath(candidate, { silentToast: candidates.length > 1, paneId: targetPaneId });
        if (ok) opened += 1;
      }
      if (opened > 0) {
        if (candidates.length > 1) showToast(`Opened ${opened} file(s)`);
        return true;
      }
    }

    const memFile = payload?.memoryFile;
    if (memFile && memFile.name && memFile.buffer) {
      const ext = getExtFromName(memFile.name);
      const vk = classifyViewKind(ext);
      if (vk === 'office' || vk === 'media') {
        await openFileTab({
          path: `memory://${memFile.name}`,
          name: memFile.name,
          relPath: memFile.name,
          ext,
          viewKind: vk,
          size: memFile.size || 0,
          isMemory: true,
          memoryBuffer: memFile.buffer,
        }, { paneId: targetPaneId });
        showToast(`Opened · ${memFile.name} (Memory)`);
        return true;
      }
      if (vk !== 'pdf') {
        const txt = new TextDecoder('utf-8').decode(memFile.buffer);
        await openFileTab({
          path: `memory://${memFile.name}`,
          name: memFile.name,
          relPath: memFile.name,
          ext,
          viewKind: vk,
          size: memFile.size || 0,
          isMemory: true,
          memoryText: txt,
        }, { paneId: targetPaneId });
        showToast(`Opened · ${memFile.name} (Memory)`);
        return true;
      }
      showToast('Please drop a local PDF with path or use Quick Open (+)');
      return false;
    }

    const firstFile = payload?.files && payload.files[0];
    if (firstFile) {
      const ext = getExtFromName(firstFile.name);
      const vk = classifyViewKind(ext);
      if (vk === 'office' || vk === 'media') {
        const buf = await firstFile.arrayBuffer();
        await openFileTab({
          path: `memory://${firstFile.name}`,
          name: firstFile.name,
          relPath: firstFile.name,
          ext,
          viewKind: vk,
          size: firstFile.size,
          isMemory: true,
          memoryBuffer: buf,
        }, { paneId: targetPaneId });
        showToast(`Opened · ${firstFile.name} (Memory)`);
        return true;
      }
      if (vk !== 'pdf') {
        const txt = await firstFile.text();
        await openFileTab({
          path: `memory://${firstFile.name}`,
          name: firstFile.name,
          relPath: firstFile.name,
          ext,
          viewKind: vk,
          size: firstFile.size,
          isMemory: true,
          memoryText: txt,
        }, { paneId: targetPaneId });
        showToast(`Opened · ${firstFile.name} (Memory)`);
        return true;
      }
      showToast('Please drop a local PDF with path or use Quick Open (+)');
      return false;
    }

    if (fallbackLabel) {
      return await resolveAndOpenByName(fallbackLabel, targetPaneId);
    }

    const mimeHint = Array.isArray(payload?.types) && payload.types.length ? ` (${payload.types.join(', ')})` : '';
    showToast(`Unrecognized drop item${mimeHint} — click in Chat Links or press Ctrl+V`);
    return false;
  }

  let internalDrag = null;

  function setPaneDropVisual(paneId, modeClass = '', label = '') {
    const dom = paneDom[paneId];
    if (!dom?.pane) return;
    dom.pane.classList.remove('drop-target', 'drop-split-left', 'drop-split-right', 'drop-split-top', 'drop-split-bottom');
    const pill = dom.pane.querySelector('.wf-pane-drop-pill');
    if (pill) pill.textContent = label || '';
    if (modeClass) {
      dom.pane.classList.add(modeClass);
    }
  }

  function clearInternalDragVisuals() {
    for (const pid of ALL_PANE_IDS) {
      setPaneDropVisual(pid, '', '');
      paneDom[pid]?.tabsBar?.querySelectorAll('.wf-tab').forEach((t) => {
        t.classList.remove('dragging', 'drop-before', 'drop-after');
      });
    }
    setAllIframeShield(false);
  }

  function detectDropPaneFromEvent(e) {
    const visibleIds = getVisiblePaneIds();
    for (const pid of visibleIds) {
      const rect = paneDom[pid]?.pane?.getBoundingClientRect();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        return pid;
      }
    }
    return 'a';
  }

  function detectEdgeSplitIntent(e, dragObj) {
    if (e.target?.closest?.('.wf-tabbar') && dragObj?.kind === 'tab') return null;
    const hp = detectDropPaneFromEvent(e);
    const paneEl = paneDom[hp]?.pane;
    const rect = paneEl?.getBoundingClientRect();
    if (!rect || rect.width <= 40 || rect.height <= 40) return null;
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      return null;
    }
    const tabbarH = paneEl.querySelector('.wf-tabbar')?.getBoundingClientRect()?.height || 34;
    const contentTop = rect.top + tabbarH;
    const contentH = Math.max(1, rect.bottom - contentTop);
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const relY = Math.max(0, Math.min(1, (e.clientY - contentTop) / contentH));
    const dLeft = relX;
    const dRight = 1 - relX;
    const dTop = relY;
    const dBottom = 1 - relY;
    const minD = Math.min(dLeft, dRight, dTop, dBottom);
    const threshold = layoutPrefs.splitMode === 'none' ? 0.32 : 0.25;
    if (minD > threshold) return null;

    let edge = 'top';
    if (minD === dRight) edge = 'right';
    else if (minD === dLeft) edge = 'left';
    else if (minD === dBottom) edge = 'bottom';

    const mode = layoutPrefs.splitMode;
    if (mode === 'none' && hp === 'a') {
      if (edge === 'right') return { paneId: 'a', edge, modeClass: 'drop-split-right', label: '右侧分栏', nextMode: 'h', targetPane: 'b' };
      if (edge === 'left') return { paneId: 'a', edge, modeClass: 'drop-split-left', label: '左侧分栏', nextMode: 'h', targetPane: 'a', swapAfter: true };
      if (edge === 'bottom') return { paneId: 'a', edge, modeClass: 'drop-split-bottom', label: '下方分栏', nextMode: 'v', targetPane: 'b' };
      return { paneId: 'a', edge: 'top', modeClass: 'drop-split-top', label: '上方分栏', nextMode: 'v', targetPane: 'a', swapAfter: true };
    }
    if (mode === 'h' && hp === 'b') {
      if (edge === 'bottom') return { paneId: 'b', edge, modeClass: 'drop-split-bottom', label: '拆分为右下栏 (左主右二)', nextMode: 'left-2r', targetPane: 'c' };
      if (edge === 'top') return { paneId: 'b', edge, modeClass: 'drop-split-top', label: '拆分为右上栏 (左主右二)', nextMode: 'left-2r', targetPane: 'b', preShift: [['b', 'c']] };
      if (edge === 'right') return { paneId: 'b', edge, modeClass: 'drop-split-right', label: '新增右列 (三列并排)', nextMode: 'cols-3', targetPane: 'c' };
    }
    if (mode === 'h' && hp === 'a') {
      if (edge === 'bottom') return { paneId: 'a', edge, modeClass: 'drop-split-bottom', label: '拆分为左下栏 (左二右主)', nextMode: 'right-2l', targetPane: 'c' };
      if (edge === 'top') return { paneId: 'a', edge, modeClass: 'drop-split-top', label: '拆分为左上栏 (左二右主)', nextMode: 'right-2l', targetPane: 'a', preShift: [['a', 'c']] };
      if (edge === 'left') return { paneId: 'a', edge, modeClass: 'drop-split-left', label: '新增左列 (三列均分)', nextMode: 'cols-3', targetPane: 'a', preShift: [['b', 'c'], ['a', 'b']] };
    }
    if (mode === 'v' && hp === 'b') {
      if (edge === 'right') return { paneId: 'b', edge, modeClass: 'drop-split-right', label: '拆分为右下栏 (上主下二)', nextMode: 'top-2b', targetPane: 'c' };
      if (edge === 'left') return { paneId: 'b', edge, modeClass: 'drop-split-left', label: '拆分为左下栏 (上主下二)', nextMode: 'top-2b', targetPane: 'b', preShift: [['b', 'c']] };
      if (edge === 'bottom') return { paneId: 'b', edge, modeClass: 'drop-split-bottom', label: '新增下行 (三行并排)', nextMode: 'rows-3', targetPane: 'c' };
    }
    if (mode === 'v' && hp === 'a') {
      if (edge === 'right') return { paneId: 'a', edge, modeClass: 'drop-split-right', label: '拆分为右上栏 (上二下主)', nextMode: 'bottom-2t', targetPane: 'c' };
      if (edge === 'left') return { paneId: 'a', edge, modeClass: 'drop-split-left', label: '拆分为左上栏 (上二下主)', nextMode: 'bottom-2t', targetPane: 'a', preShift: [['a', 'c']] };
      if (edge === 'top') return { paneId: 'a', edge, modeClass: 'drop-split-top', label: '新增上行 (三行并排)', nextMode: 'rows-3', targetPane: 'a', preShift: [['b', 'c'], ['a', 'b']] };
    }
    if (mode === 'left-2r' && hp === 'a') {
      if (edge === 'bottom') return { paneId: 'a', edge, modeClass: 'drop-split-bottom', label: '升级为四宫格 (左下)', nextMode: 'grid-2x2', targetPane: 'c', preShift: [['c', 'd']] };
      if (edge === 'top') return { paneId: 'a', edge, modeClass: 'drop-split-top', label: '升级为四宫格 (左上)', nextMode: 'grid-2x2', targetPane: 'a', preShift: [['c', 'd'], ['a', 'c']] };
    }
    if (mode === 'right-2l' && hp === 'b') {
      if (edge === 'bottom') return { paneId: 'b', edge, modeClass: 'drop-split-bottom', label: '升级为四宫格 (右下)', nextMode: 'grid-2x2', targetPane: 'd' };
      if (edge === 'top') return { paneId: 'b', edge, modeClass: 'drop-split-top', label: '升级为四宫格 (右上)', nextMode: 'grid-2x2', targetPane: 'b', preShift: [['b', 'd']] };
    }
    if (mode === 'top-2b' && hp === 'a') {
      if (edge === 'right') return { paneId: 'a', edge, modeClass: 'drop-split-right', label: '升级为四宫格 (右上)', nextMode: 'grid-2x2', targetPane: 'b', preShift: [['c', 'd'], ['b', 'c']] };
      if (edge === 'left') return { paneId: 'a', edge, modeClass: 'drop-split-left', label: '升级为四宫格 (左上)', nextMode: 'grid-2x2', targetPane: 'a', preShift: [['c', 'd'], ['b', 'c'], ['a', 'b']] };
    }
    if (mode === 'bottom-2t' && hp === 'b') {
      if (edge === 'right') return { paneId: 'b', edge, modeClass: 'drop-split-right', label: '升级为四宫格 (右下)', nextMode: 'grid-2x2', targetPane: 'd', preShift: [['b', 'd'], ['c', 'b'], ['d', 'c']] };
      if (edge === 'left') return { paneId: 'b', edge, modeClass: 'drop-split-left', label: '升级为四宫格 (左下)', nextMode: 'grid-2x2', targetPane: 'c', preShift: [['b', 'd'], ['c', 'b']] };
    }
    return null;
  }

  document.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer) return;
    e.preventDefault();
    if (internalDrag) return;
    showDropFeedback(e.dataTransfer);
  });
  document.addEventListener('dragover', (e) => {
    if (!e.dataTransfer) return;
    e.preventDefault();
    const visibleIds = getVisiblePaneIds();
    if (internalDrag) {
      e.dataTransfer.dropEffect = internalDrag.kind === 'tab' ? 'move' : 'copy';
      const intent = detectEdgeSplitIntent(e, internalDrag);
      if (intent) {
        for (const pid of visibleIds) {
          setPaneDropVisual(pid, pid === intent.paneId ? intent.modeClass : '', pid === intent.paneId ? intent.label : '');
        }
        return;
      }
      const dp = detectDropPaneFromEvent(e);
      const label = internalDrag.kind === 'tab' ? '移至此窗格' : '在此窗格打开';
      for (const pid of visibleIds) {
        const allowDrop = pid === dp && (
          layoutPrefs.splitMode !== 'none'
            ? (internalDrag.kind === 'tree-file' || internalDrag.fromPaneId !== pid)
            : (internalDrag.kind === 'tree-file' && !e.target?.closest?.('.wf-tabbar'))
        );
        setPaneDropVisual(pid, allowDrop ? 'drop-target' : '', allowDrop ? label : '');
      }
      return;
    }
    showDropFeedback(e.dataTransfer);
    e.dataTransfer.dropEffect = 'copy';
    if (!el.dropOverlay.hidden && layoutPrefs.splitMode !== 'none') {
      const dp = detectDropPaneFromEvent(e);
      for (const pid of visibleIds) {
        setPaneDropVisual(pid, dp === pid ? 'drop-target' : '', dp === pid ? '在此窗格打开' : '');
      }
    }
  });
  document.addEventListener('dragleave', (e) => {
    if (el.dropOverlay.hidden || e.relatedTarget instanceof Node && document.body.contains(e.relatedTarget)) return;
    clearTimeout(dropIndicatorTimer);
    dropIndicatorTimer = setTimeout(clearDropFeedback, 70);
  });
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    clearDropFeedback();
    if (internalDrag) {
      const drag = internalDrag;
      const splitIntent = detectEdgeSplitIntent(e, drag);
      const dropPane = detectDropPaneFromEvent(e);
      internalDrag = null;
      clearInternalDragVisuals();

      if (splitIntent) {
        const prevMode = layoutPrefs.splitMode;
        let effectiveFromPaneId = drag.fromPaneId;
        const shiftedTargets = new Set();
        if (Array.isArray(splitIntent.preShift)) {
          for (const [src, dst] of splitIntent.preShift) {
            moveAllPaneTabs(src, dst);
            shiftedTargets.add(dst);
            if (effectiveFromPaneId === src) {
              effectiveFromPaneId = dst;
            }
          }
        }
        let ratio = layoutPrefs.splitRatio;
        let ratioSub = layoutPrefs.splitRatioSub;
        if (splitIntent.nextMode === 'cols-3' || splitIntent.nextMode === 'rows-3') {
          ratio = 33.3;
          ratioSub = 33.3;
        } else if (splitIntent.nextMode === 'left-2r' || splitIntent.nextMode === 'right-2l') {
          ratio = prevMode === 'h' ? layoutPrefs.splitRatio : (splitIntent.nextMode === 'left-2r' ? 55 : 45);
          ratioSub = 50;
        } else if (splitIntent.nextMode === 'top-2b' || splitIntent.nextMode === 'bottom-2t') {
          ratio = prevMode === 'v' ? layoutPrefs.splitRatio : 50;
          ratioSub = 50;
        }
        await setSplitMode(splitIntent.nextMode, { ratio, ratioSub, silent: true });
        let finalTargetPane = splitIntent.targetPane;
        if (drag.kind === 'tab') {
          if (splitIntent.swapAfter) {
            finalTargetPane = 'a';
            await moveTabToOtherPane(drag.path, effectiveFromPaneId, splitIntent.nextMode, 'b');
            await swapSplitPanes('a', 'b');
          } else {
            await moveTabToOtherPane(drag.path, effectiveFromPaneId, splitIntent.nextMode, splitIntent.targetPane);
          }
        } else if (drag.kind === 'tree-file' && drag.path) {
          if (splitIntent.swapAfter) {
            finalTargetPane = 'a';
            await openLocalPath(drag.path, { paneId: 'b' });
            await swapSplitPanes('a', 'b');
          } else {
            await openLocalPath(drag.path, { paneId: splitIntent.targetPane });
          }
        }
        const visibleAfterDrop = getVisiblePaneIds();
        for (const pid of shiftedTargets) {
          if (pid !== finalTargetPane && visibleAfterDrop.includes(pid) && panes[pid]?.activeTabPath) {
            await activateTab(panes[pid].activeTabPath, pid);
          }
        }
        showToast(`已贴靠为${SPLIT_MODE_LABELS[splitIntent.nextMode] || '多栏视图'}`);
        return;
      }

      if (drag.kind === 'tab') {
        if (layoutPrefs.splitMode !== 'none' && dropPane !== drag.fromPaneId) {
          await moveTabToOtherPane(drag.path, drag.fromPaneId, null, dropPane);
        }
      } else if (drag.kind === 'tree-file' && drag.path) {
        await openLocalPath(drag.path, { paneId: dropPane });
      }
      return;
    }
    const dropPane = detectDropPaneFromEvent(e);
    clearInternalDragVisuals();
    if (!e.dataTransfer) return;
    await handleDropPayload(dataTransferToPayload(e.dataTransfer), dropPane);
  });
  document.addEventListener('dragend', cancelFileDrag, true);
  document.addEventListener('pointerdown', cancelFileDrag, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') cancelFileDrag();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelFileDrag();
  });
  window.addEventListener('blur', cancelFileDrag);
  window.addEventListener('pagehide', cancelFileDrag, { once: true });

  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin) return;
    if (e.data?.type === 'wf-embedded-drop' && e.data.payload) {
      clearDropFeedback();
      let targetPane = null;
      if (layoutPrefs.splitMode !== 'none' && e.source) {
        for (const pid of getVisiblePaneIds()) {
          const frames = Array.from(paneDom[pid]?.pane?.querySelectorAll('iframe') || []);
          if (frames.some((f) => f.contentWindow === e.source)) {
            targetPane = pid;
            break;
          }
        }
      }
      void handleDropPayload(e.data.payload, targetPane);
    }
  });

  document.addEventListener('paste', (e) => {
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) {
      return;
    }
    if (!e.clipboardData) return;
    e.preventDefault();
    void handleDropPayload(dataTransferToPayload(e.clipboardData));
  });

  function setAllIframeShield(shield) {
    document.body.classList.toggle('wf-iframe-shielded', Boolean(shield));
    for (const pid of ALL_PANE_IDS) {
      const dom = paneDom[pid];
      if (!dom) continue;
      if (dom.pdfLayer) dom.pdfLayer.style.pointerEvents = shield ? 'none' : '';
      if (dom.docStage) dom.docStage.style.pointerEvents = shield ? 'none' : '';
      dom.pane?.querySelectorAll('iframe').forEach((f) => {
        f.style.pointerEvents = shield ? 'none' : '';
        try {
          f.contentWindow?.postMessage({ type: 'wf-split-dragging', dragging: Boolean(shield) }, window.location.origin);
        } catch {}
      });
    }
  }

  // Splitter Drag-to-Resize (shields iframes so pointermove never drops)
  function initSplitter() {
    if (!el.splitter || !el.workbench) return;
    let dragging = false;
    let startX = 0;
    let startW = layoutPrefs.treeWidth;
    let rafId = 0;
    let pendingW = layoutPrefs.treeWidth;

    el.splitter.addEventListener('pointerdown', (e) => {
      dragging = true;
      startX = e.clientX;
      startW = layoutPrefs.treeWidth;
      pendingW = startW;
      el.splitter.classList.add('dragging');
      setAllIframeShield(true);
      el.splitter.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });

    el.splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const next = layoutPrefs.treeSide === 'left' ? startW + dx : startW - dx;
      pendingW = Math.min(560, Math.max(170, Math.round(next)));
      layoutPrefs.treeWidth = pendingW;
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          document.documentElement.style.setProperty('--wf-tree-w', `${pendingW}px`);
        });
      }
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      document.documentElement.style.setProperty('--wf-tree-w', `${layoutPrefs.treeWidth}px`);
      el.splitter.classList.remove('dragging');
      setAllIframeShield(false);
      persistLayoutPrefs();
    };
    el.splitter.addEventListener('pointerup', endDrag);
    el.splitter.addEventListener('pointercancel', endDrag);
  }

  function initSplitDivider() {
    if (!el.splitContainer) return;
    const bindDivider = (divEl, isSub) => {
      if (!divEl) return;
      let dragging = false;
      let cachedRect = null;
      let rafId = 0;
      let pendingPrimary = null;
      let pendingSub = null;

      divEl.addEventListener('pointerdown', (e) => {
        if (layoutPrefs.splitMode === 'none') return;
        dragging = true;
        cachedRect = el.splitContainer.getBoundingClientRect();
        pendingPrimary = null;
        pendingSub = null;
        divEl.classList.add('dragging');
        setAllIframeShield(true);
        divEl.setPointerCapture?.(e.pointerId);
        e.preventDefault();
      });

      divEl.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const rect = cachedRect || el.splitContainer.getBoundingClientRect();
        const mode = layoutPrefs.splitMode;
        const pctX = rect.width > 40 ? ((e.clientX - rect.left) / rect.width) * 100 : 50;
        const pctY = rect.height > 40 ? ((e.clientY - rect.top) / rect.height) * 100 : 50;

        if (!isSub) {
          if (mode === 'cols-3') {
            const maxPrimary = Math.max(15, 85 - layoutPrefs.splitRatioSub);
            layoutPrefs.splitRatio = Math.min(maxPrimary, Math.max(15, Math.round(pctX * 10) / 10));
          } else if (mode === 'rows-3') {
            const maxPrimary = Math.max(15, 85 - layoutPrefs.splitRatioSub);
            layoutPrefs.splitRatio = Math.min(maxPrimary, Math.max(15, Math.round(pctY * 10) / 10));
          } else if (mode === 'v' || mode === 'top-2b' || mode === 'bottom-2t') {
            layoutPrefs.splitRatio = Math.min(85, Math.max(15, Math.round(pctY * 10) / 10));
          } else {
            layoutPrefs.splitRatio = Math.min(85, Math.max(15, Math.round(pctX * 10) / 10));
          }
          pendingPrimary = `${layoutPrefs.splitRatio}%`;
        } else {
          if (mode === 'cols-3') {
            const rawSub = pctX - layoutPrefs.splitRatio;
            const maxSub = Math.max(15, 85 - layoutPrefs.splitRatio);
            layoutPrefs.splitRatioSub = Math.min(maxSub, Math.max(15, Math.round(rawSub * 10) / 10));
          } else if (mode === 'rows-3') {
            const rawSub = pctY - layoutPrefs.splitRatio;
            const maxSub = Math.max(15, 85 - layoutPrefs.splitRatio);
            layoutPrefs.splitRatioSub = Math.min(maxSub, Math.max(15, Math.round(rawSub * 10) / 10));
          } else if (mode === 'top-2b' || mode === 'bottom-2t') {
            layoutPrefs.splitRatioSub = Math.min(85, Math.max(15, Math.round(pctX * 10) / 10));
          } else {
            layoutPrefs.splitRatioSub = Math.min(85, Math.max(15, Math.round(pctY * 10) / 10));
          }
          pendingSub = `${layoutPrefs.splitRatioSub}%`;
        }

        if (!rafId) {
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            if (pendingPrimary !== null) {
              document.documentElement.style.setProperty('--wf-split-ratio', pendingPrimary);
              pendingPrimary = null;
            }
            if (pendingSub !== null) {
              document.documentElement.style.setProperty('--wf-split-ratio-sub', pendingSub);
              pendingSub = null;
            }
          });
        }
      });

      const endSplitDrag = () => {
        if (!dragging) return;
        dragging = false;
        cachedRect = null;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        document.documentElement.style.setProperty('--wf-split-ratio', `${layoutPrefs.splitRatio}%`);
        document.documentElement.style.setProperty('--wf-split-ratio-sub', `${layoutPrefs.splitRatioSub}%`);
        divEl.classList.remove('dragging');
        setAllIframeShield(false);
        persistLayoutPrefs();
      };
      divEl.addEventListener('pointerup', endSplitDrag);
      divEl.addEventListener('pointercancel', endSplitDrag);

      divEl.addEventListener('dblclick', () => {
        if (layoutPrefs.splitMode === 'cols-3' || layoutPrefs.splitMode === 'rows-3') {
          layoutPrefs.splitRatio = 33.3;
          layoutPrefs.splitRatioSub = 33.3;
        } else if (!isSub) {
          layoutPrefs.splitRatio = 50;
        } else {
          layoutPrefs.splitRatioSub = 50;
        }
        document.documentElement.style.setProperty('--wf-split-ratio', `${layoutPrefs.splitRatio}%`);
        document.documentElement.style.setProperty('--wf-split-ratio-sub', `${layoutPrefs.splitRatioSub}%`);
        persistLayoutPrefs();
        showToast(layoutPrefs.splitMode === 'cols-3' ? '三列比例已重置均分' : (layoutPrefs.splitMode === 'rows-3' ? '三行比例已重置均分' : '分栏比例已重置 50%'));
      });
    };

    bindDivider(el.splitDivider, false);
    bindDivider(el.splitDividerSub, true);
  }

  // Poll MCP Push Events from pdf-reviewer, doc-previewer, workflow-hooks & selection-popover
  async function pollPushEvents() {
    try {
      const data = await apiGetJson('/api/wf/poll-events', {
        sincePdf: state.sincePdfTs,
        sinceDoc: state.sinceDocTs,
        sinceHook: state.sinceHookTs,
        sincePopover: state.sincePopoverTs,
        sinceCalibrate: state.sinceCalibrateTs,
      });
      if (data?.pdfEvent?.ts && data.pdfEvent.ts > state.sincePdfTs && data.pdfEvent.pdfPath) {
        state.sincePdfTs = Number(data.pdfEvent.ts);
        await openLocalPath(data.pdfEvent.pdfPath);
      }
      if (data?.docEvent?.ts && data.docEvent.ts > state.sinceDocTs && data.docEvent.file?.path) {
        state.sinceDocTs = Number(data.docEvent.ts);
        await openFileTab(data.docEvent.file);
      }
      if (data?.hookEvent?.ts && data.hookEvent.ts > state.sinceHookTs && data.hookEvent.path) {
        state.sinceHookTs = Number(data.hookEvent.ts);
        void refreshRoots(true);
        void refreshChatLinks();
        if (state.autoFollow) {
          await openLocalPath(data.hookEvent.path);
        } else {
          showToast(`New output · ${data.hookEvent.name || 'file'}`);
        }
      }
      if (data?.popoverEvent?.ts && data.popoverEvent.ts > state.sincePopoverTs && data.popoverEvent.path) {
        state.sincePopoverTs = Number(data.popoverEvent.ts);
        const lineSuffix = Number(data.popoverEvent.line) > 0 ? `#L${Number(data.popoverEvent.line)}` : '';
        await openLocalPath(`${data.popoverEvent.path}${lineSuffix}`);
      }
      if (data?.calibrationEvent?.ts && data.calibrationEvent.ts > state.sinceCalibrateTs) {
        state.sinceCalibrateTs = Number(data.calibrationEvent.ts);
        state.chatAnchorCalibrated = true;
        syncQuotePasteUi({ supported: true, autoPasteToChat: state.autoPasteToChat, chatAnchorCalibrated: true });
        showToast('对话框输入框位置已校准');
      }
    } catch {}
  }

  // Wire Controls & Boot
  const syncPopoverUi = (status) => {
    if (!el.popoverToggleBtn) return;
    if (status && status.supported === false) {
      el.popoverToggleBtn.style.display = 'none';
      if (el.popoverTogglePill) el.popoverTogglePill.textContent = 'N/A';
      updateMoreDot();
      return;
    }
    el.popoverToggleBtn.style.display = '';
    const on = Boolean(status?.enabled);
    state.popoverEnabled = on;
    el.popoverToggleBtn.classList.toggle('active', on);
    el.popoverToggleBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (el.popoverTogglePill) {
      el.popoverTogglePill.textContent = on ? 'ON' : 'OFF';
      el.popoverTogglePill.classList.toggle('active', on);
    }
    el.popoverToggleBtn.title = on
      ? '划词确认浮窗：已开启（在 Antigravity 中拖选 PDF / MD 引用后自动浮窗确认）'
      : '划词确认浮窗：已暂停（点击开启）';
    updateMoreDot();
  };

  const syncQuotePasteUi = (status) => {
    if (!el.quotePasteBtn) return;
    if (status && status.supported === false) {
      el.quotePasteBtn.style.display = 'none';
      if (el.quoteCalibrateBtn) el.quoteCalibrateBtn.style.display = 'none';
      state.autoPasteToChat = false;
      updateMoreDot();
      return;
    }
    el.quotePasteBtn.style.display = '';
    if (el.quoteCalibrateBtn) el.quoteCalibrateBtn.style.display = '';
    const on = Boolean(status?.autoPasteToChat);
    state.autoPasteToChat = on;
    if (typeof status?.chatAnchorCalibrated === 'boolean') {
      state.chatAnchorCalibrated = status.chatAnchorCalibrated;
    }
    el.quotePasteBtn.classList.toggle('active', on);
    el.quotePasteBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (el.quotePastePill) {
      el.quotePastePill.textContent = on ? 'ON' : 'OFF';
      el.quotePastePill.classList.toggle('active', on);
    }
    const calText = state.chatAnchorCalibrated ? '已手动校准 · 优先自动定位' : 'UIA 自动定位 · 可点右侧校准';
    if (el.quoteCalibrateState) {
      el.quoteCalibrateState.textContent = on ? `${calText} · 支持 PDF/MD/HTML/代码` : '已暂停自动直塞（仅复制引用）';
    }
    el.quotePasteBtn.title = on
      ? `自动引用到对话框：已开启 · ${calText}（按 Ctrl+L 或点击引用自动填入主对话框，不自动发送）`
      : '自动引用到对话框：已关闭（仅复制到剪贴板，点击开启自动填入）';
    updateMoreDot();
  };

  async function refreshPopoverStatus() {
    try {
      const status = await apiGetJson('/api/wf/popover/status');
      syncPopoverUi(status);
      syncQuotePasteUi(status);
    } catch {}
  }

  // =========================================================================
  // Unified Quote-to-Chat (PDF SyncTeX + Markdown + Source/Editor + Queue)
  // =========================================================================
  let lastSuppressTs = 0;
  function suppressExternalSelectionPopover(ms = 1200, { force = false } = {}) {
    const now = Date.now();
    if (!force && now - lastSuppressTs < 300) return;
    lastSuppressTs = now;
    void apiPostJson('/api/wf/popover/suppress', { ms }).catch(() => {});
  }

  function formatBlockquoteText(rawText) {
    const clean = String(rawText || '').replace(/\r\n?/g, '\n').trim();
    if (!clean) return '';
    return clean
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
  }

  function formatCompactQuotePath(fsPath) {
    let s = String(fsPath || '').replace(/[\\/]+/g, '/').trim();
    if (!s) return '';
    if (/^[a-z]:/.test(s)) s = s[0].toUpperCase() + s.slice(1);
    const sKey = normKey(s);
    const roots = Array.isArray(state.workspaces) ? state.workspaces : [];
    for (const ws of roots) {
      const rKey = normKey(ws?.root || '').replace(/\/+$/, '');
      if (rKey && (sKey === rKey || sKey.startsWith(`${rKey}/`))) {
        const rel = s.slice(rKey.length).replace(/^\/+/, '');
        if (rel) return rel;
      }
    }
    return s;
  }

  function formatQuoteBlock(payload) {
    if (!payload) return { text: '', metaLabel: '' };
    if (payload.source === 'pdf') {
      const pdfName = payload.pdfName || 'document.pdf';
      const page = Number(payload.page || 1) || 1;

      let header = '';
      let metaLabel = `${pdfName} P.${page}`;
      if (payload.synctex?.texFile && Number(payload.synctex?.startLine) > 0) {
        const sLine = Number(payload.synctex.startLine);
        const eLine = Number(payload.synctex.endLine || sLine);
        const compactTex = formatCompactQuotePath(payload.synctex.texFile);
        const lineTag = eLine > sLine ? `L${sLine}-L${eLine}` : `L${sLine}`;
        header = `> [${compactTex}:${lineTag} | P.${page}]`;
        metaLabel = `${compactTex.split('/').pop()}:${lineTag}`;
      } else {
        const compactPdf = payload.pdfPath ? formatCompactQuotePath(payload.pdfPath) : '';
        const normalizedFull = String(payload.pdfPath || '').replace(/[\\/]+/g, '/').trim().replace(/^[a-z]:/, (m) => m.toUpperCase());
        const isInWorkspace = Boolean(compactPdf && compactPdf !== normalizedFull);
        const loc = isInWorkspace ? `${compactPdf} | P.${page}` : `${pdfName} | P.${page}`;
        header = `> [${loc}]`;
      }

      if (payload.kind === 'area') {
        const notePart = payload.note ? `\n> ${payload.note}` : '';
        return { text: `${header} [区域截图]${notePart}`, metaLabel };
      }
      const body = formatBlockquoteText(payload.selectedText || '');
      return { text: body ? `${header}\n${body}` : header, metaLabel };
    }

    const filePath = payload.filePath || '';
    const fileName = payload.fileName || filePath.split(/[\\/]/).pop() || 'file';
    const sLine = Number(payload.startLine || 0);
    const eLine = Number(payload.endLine || sLine);
    const lineTag = sLine > 0 ? (eLine > sLine ? `:L${sLine}-L${eLine}` : `:L${sLine}`) : '';
    const compactPath = filePath ? formatCompactQuotePath(filePath) : fileName;
    const body = formatBlockquoteText(payload.selectedText || '');
    const text = body ? `> [${compactPath}${lineTag}]\n${body}` : `> [${compactPath}${lineTag}]`;
    return { text, metaLabel: `${fileName}${lineTag}` };
  }

  async function dispatchQuoteToChat(formattedText, { preserveClipboard = false, metaLabel = '', trailingNewline = true, showDelivery = false } = {}) {
    if (!formattedText && !preserveClipboard) return;
    const outText = (!preserveClipboard && formattedText && trailingNewline)
      ? `${formattedText.replace(/\n+$/, '')}\n`
      : (formattedText || '');
    const payload = { text: outText };
    try {
      await window.__agcfSendToAgent(payload);
      showToast('已放入主 Agent 输入框');
    } catch (error) {
      const message = error.message || '引用未送达，请重试。';
      if (showDelivery && window.__agcfDeliveryNotice) {
        window.__agcfDeliveryNotice(message, payload, true);
        return;
      }
      showToast(message);
      throw error;
    }
  }

  function renderQuoteTray() {
    const count = state.quoteQueue.length;
    try { scopedStorage.setItem('agcf-quote-queue', JSON.stringify(state.quoteQueue)); } catch {}
    if (!el.quoteTray) return;
    el.quoteTray.style.display = count ? 'flex' : 'none';
    if (el.qtCount) el.qtCount.textContent = '待加入主对话草稿 · ' + count + ' 条';
    if (!el.quoteItems) return;
    el.quoteItems.replaceChildren();
    state.quoteQueue.forEach((item, index) => {
      const row = document.createElement('article');
      const content = document.createElement('pre');
      content.textContent = item;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '移除这条';
      remove.onclick = () => { state.quoteQueue.splice(index, 1); renderQuoteTray(); };
      row.append(content, remove);
      el.quoteItems.append(row);
    });
  }

  function hideDocSelectionPill() {
    state.activeDocSelection = null;
    if (el.selectionPill) el.selectionPill.style.display = 'none';
  }

  function showDocSelectionPill(anchorRect) {
    if (!el.selectionPill || !anchorRect) return;
    el.selectionPill.style.display = 'inline-flex';
    el.selectionPill.style.visibility = 'hidden';
    const pillRect = el.selectionPill.getBoundingClientRect();
    const pillW = pillRect.width || 180;
    const pillH = pillRect.height || 32;
    const margin = 10;
    let top = anchorRect.bottom + 8;
    if (top + pillH > window.innerHeight - margin) {
      top = anchorRect.top - pillH - 8;
    }
    top = Math.max(margin, Math.min(window.innerHeight - pillH - margin, top));
    let left = anchorRect.left + (anchorRect.width - pillW) / 2;
    left = Math.max(margin, Math.min(window.innerWidth - pillW - margin, left));
    el.selectionPill.style.left = `${Math.round(left)}px`;
    el.selectionPill.style.top = `${Math.round(top)}px`;
    el.selectionPill.style.visibility = 'visible';
  }

  function elementOfNode(node) {
    if (!node) return null;
    return node.nodeType === 1 ? node : node.parentElement;
  }

  function extractCleanCodeSelection(range) {
    const startEl = elementOfNode(range.startContainer);
    const endEl = elementOfNode(range.endContainer);
    const startRow = startEl?.closest?.('tr[data-line]');
    const endRow = endEl?.closest?.('tr[data-line]');
    const startLine = Number(startRow?.dataset?.line || 0);
    const endLine = Number(endRow?.dataset?.line || startLine);

    const frag = range.cloneContents();
    frag.querySelectorAll?.('.wf-ln').forEach((n) => n.remove());
    const rowEls = frag.querySelectorAll?.('tr[data-line]');
    let selectedText = '';
    if (rowEls && rowEls.length > 0) {
      selectedText = Array.from(rowEls)
        .map((tr) => tr.textContent || '')
        .join('\n')
        .trim();
    } else {
      selectedText = (frag.textContent || '').trim();
    }
    return {
      selectedText,
      startLine: startLine && endLine ? Math.min(startLine, endLine) : 0,
      endLine: startLine && endLine ? Math.max(startLine, endLine) : 0,
    };
  }

  function extractMdLineRange(range) {
    const startEl = elementOfNode(range.startContainer);
    const endEl = elementOfNode(range.endContainer);
    const startBlock = startEl?.closest?.('[data-line-start]');
    const endBlock = endEl?.closest?.('[data-line-start]');
    const s1 = Number(startBlock?.dataset?.lineStart || 0);
    const e1 = Number(startBlock?.dataset?.lineEnd || s1);
    const s2 = Number(endBlock?.dataset?.lineStart || s1);
    const e2 = Number(endBlock?.dataset?.lineEnd || s2 || e1);
    const valid = [s1, e1, s2, e2].filter((n) => n > 0);
    if (valid.length === 0) return { startLine: 0, endLine: 0 };
    return { startLine: Math.min(...valid), endLine: Math.max(...valid) };
  }

  function visibleSelectionRect(rect, boundary) {
    const left = Math.max(0, boundary.left, rect.left);
    const right = Math.min(window.innerWidth, boundary.right, rect.right);
    const top = Math.max(0, boundary.top, rect.top);
    const bottom = Math.min(window.innerHeight, boundary.bottom, rect.bottom);
    if (right < left || bottom <= top) return null;
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  }

  function textareaSelectionRect(editor, start, end, pointer) {
    const rect = editor.getBoundingClientRect();
    const style = getComputedStyle(editor);
    const lineHeight = parseFloat(style.lineHeight) || 20;
    const viewport = {
      left: rect.left + editor.clientLeft,
      top: rect.top + editor.clientTop,
      right: rect.left + editor.clientLeft + editor.clientWidth,
      bottom: rect.top + editor.clientTop + editor.clientHeight,
    };
    if (pointer && pointer.x >= viewport.left && pointer.x <= viewport.right &&
        pointer.y >= viewport.top && pointer.y <= viewport.bottom) {
      return visibleSelectionRect({
        left: pointer.x, right: pointer.x, top: pointer.y - lineHeight / 2,
        bottom: pointer.y + lineHeight / 2,
      }, viewport);
    }

    // A textarea selection has offsets but no DOM Range. Measure the selected
    // endpoint in a hidden box with the same wrapping and scroll position.
    const mirror = document.createElement('div');
    Object.assign(mirror.style, {
      position: 'fixed', visibility: 'hidden', pointerEvents: 'none',
      left: `${viewport.left - editor.scrollLeft}px`,
      top: `${viewport.top - editor.scrollTop}px`,
      width: `${editor.clientWidth}px`, boxSizing: 'border-box', padding: style.padding,
      font: style.font, letterSpacing: style.letterSpacing, lineHeight: style.lineHeight,
      tabSize: style.tabSize, direction: style.direction, textAlign: style.textAlign,
      whiteSpace: editor.wrap === 'off' ? 'pre' : 'pre-wrap',
      overflowWrap: editor.wrap === 'off' ? 'normal' : 'break-word',
    });
    const content = document.createTextNode(editor.value);
    mirror.append(content);
    document.body.append(mirror);
    try {
      const backward = editor.selectionDirection === 'backward';
      const offset = backward ? start : end - 1;
      const range = document.createRange();
      range.setStart(content, offset);
      range.setEnd(content, offset + 1);
      const endpoint = range.getBoundingClientRect();
      return visibleSelectionRect(endpoint, viewport);
    } finally {
      mirror.remove();
    }
  }

  function captureActiveDocSelection(pointer) {
    // 1. Check inline editor textarea selection first
    const activeEl = document.activeElement;
    if (activeEl && activeEl.tagName === 'TEXTAREA' && activeEl.classList.contains('wf-editor')) {
      const sStart = activeEl.selectionStart || 0;
      const sEnd = activeEl.selectionEnd || 0;
      if (sEnd > sStart) {
        const selectedText = activeEl.value.slice(sStart, sEnd).trim();
        if (selectedText) {
          const paneEl = activeEl.closest('.wf-pane');
          const pid = normalizePaneId(paneEl?.dataset?.pane);
          const tab = getActiveTab(pid);
          if (tab) {
            const startLine = activeEl.value.slice(0, sStart).split(/\r?\n/).length;
            const endLine = activeEl.value.slice(0, sEnd).split(/\r?\n/).length;
            return {
              source: 'doc',
              paneId: pid,
              filePath: tab.path,
              fileName: tab.name,
              startLine,
              endLine,
              selectedText,
              anchorRect: textareaSelectionRect(activeEl, sStart, sEnd, pointer),
            };
          }
        }
      }
      // A focused editor with no selected text must not block a visible document selection.
    }

    // 2. Check DOM selection in Markdown or Source code table
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const anchorEl = elementOfNode(range.commonAncestorContainer);
    const paneEl = anchorEl?.closest?.('.wf-pane');
    if (!paneEl) return null;
    const pid = normalizePaneId(paneEl.dataset?.pane);
    const tab = getActiveTab(pid);
    if (!tab) return null;

    const codeWrap = anchorEl?.closest?.('[data-wf-el="code-wrap"]');
    const mdBody = anchorEl?.closest?.('[data-wf-el="md-body"]');
    const documentBody=anchorEl?.closest?.('.wf-doc-stage');
    if (!codeWrap && !mdBody && !documentBody) return null;

    let selectedText = '';
    let startLine = 0;
    let endLine = 0;

    if (codeWrap) {
      const info = extractCleanCodeSelection(range);
      selectedText = info.selectedText;
      startLine = info.startLine;
      endLine = info.endLine;
    } else if (mdBody || documentBody) {
      selectedText = sel.toString().trim();
      const lr = mdBody?extractMdLineRange(range):{startLine:0,endLine:0};
      startLine = lr.startLine;
      endLine = lr.endLine;
    }

    if (!selectedText) return null;
    if (selectedText.length > 1400) selectedText = `${selectedText.slice(0, 1400)}…`;
    const scrollArea = codeWrap || documentBody || paneEl;
    const boundary = scrollArea.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects())
      .filter(rect => rect.width > 1 && rect.height > 1)
      .map(rect => visibleSelectionRect(rect, boundary))
      .filter(Boolean);
    const backward = sel.focusNode === range.startContainer && sel.focusOffset === range.startOffset;
    const anchorRect = backward ? clientRects[0] : clientRects.at(-1);

    return {
      source: 'doc',
      paneId: pid,
      filePath: tab.path,
      fileName: tab.name,
      startLine,
      endLine,
      selectedText,
      anchorRect,
    };
  }

  async function triggerDocQuote({ appendOnly = false } = {}) {
    const payload = state.activeDocSelection || captureActiveDocSelection();
    if (!payload) return;
    hideDocSelectionPill();
    try { window.getSelection?.()?.removeAllRanges(); } catch {}
    const formatted = formatQuoteBlock(payload);
    if (!formatted.text) return;
    if (appendOnly) {
      const comment=await window.__agcfAskComment(payload.selectedText);if(comment===null)return;
      state.quoteQueue.push(formatted.text+(comment?'\n附注：'+comment:''));
      renderQuoteTray();
      showToast(`已暂存引用与附注，可在下方查看内容（${state.quoteQueue.length} 条）`);
      return;
    }
    await dispatchQuoteToChat(formatted.text, { showDelivery: true });
  }

  window.addEventListener('message', (e) => {
    const ownerFrame=[...document.querySelectorAll('.wf-pdf-frame,.wf-html-iframe')].find(frame=>frame.contentWindow===e.source);
    if(!ownerFrame || (e.origin!==window.location.origin && !(e.origin==='null'&&ownerFrame.matches('.wf-html-iframe'))))return;
    if (e.data?.payload) {const tab=ownerFrame.closest('.wf-pane')?.querySelector('.wf-tab.active');if(tab?.dataset.path)e.data.payload.filePath=tab.dataset.path;}
    if (e.data?.type === 'ag-pdf-quote-to-chat' && e.data.payload) {
      const p = e.data.payload;
      const formatted = formatQuoteBlock({ source: 'pdf', ...p });
      if (!formatted.text && p.kind !== 'area') return;
      void dispatchQuoteToChat(formatted.text, {
        preserveClipboard: p.kind === 'area',
        metaLabel: formatted.metaLabel,
      });
      return;
    }
    if (e.data?.type === 'wf-html-selection' && e.data.payload) {
      suppressExternalSelectionPopover(1500, { force: true });
      state.activeDocSelection = e.data.payload;
      showDocSelectionPill(e.data.payload.anchorRect);
      return;
    }
    if (e.data?.type === 'wf-html-selection-clear') {
      if (state.activeDocSelection?.source === 'html') {
        hideDocSelectionPill();
      }
      return;
    }
    if (e.data?.type === 'wf-html-quote-now' && e.data.payload) {
      state.activeDocSelection = e.data.payload;
      void triggerDocQuote({ appendOnly: false });
    }
  });

  if (el.selectionPill) {
    el.selectionPill.addEventListener('mousedown', (e) => e.preventDefault());
  }
  el.selAskBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const payload=window.__agcfCurrentDocument?.();
    hideDocSelectionPill();
    void window.__agcfAskCurrentFile?.(payload,el.selAskBtn).catch(error => showToast(error.message));
  });
  el.selQuoteBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void triggerDocQuote({ appendOnly: false });
  });
  el.selAppendBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void triggerDocQuote({ appendOnly: true });
  });
  el.qtSendBtn?.addEventListener('click', async () => {
    if (!state.quoteQueue.length) return;
    const joined = state.quoteQueue.join('\n\n');
    const count = state.quoteQueue.length;
    el.qtSendBtn.disabled=true;
    try{await dispatchQuoteToChat(joined, { preserveClipboard: false, metaLabel: `${count} 条引用` });state.quoteQueue.splice(0,count);renderQuoteTray();}catch(error){showToast(error.message);}finally{el.qtSendBtn.disabled=false;}
  });
  el.qtCopyBtn?.addEventListener('click', async () => {
    if (!state.quoteQueue.length) return;
    const joined = `${state.quoteQueue.join('\n\n').replace(/\n+$/, '')}\n`;
    await copyTextSafe(joined);
    showToast(`已复制 ${state.quoteQueue.length} 条暂存引用（Ctrl+V 粘贴）`);
  });
  el.qtClearBtn?.addEventListener('click', () => {
    state.quoteQueue = [];
    renderQuoteTray();
  });
  renderQuoteTray();

  let selectionFrame = 0;
  let selectingWithPointer = false;
  function scheduleDocSelection(pointer) {
    cancelAnimationFrame(selectionFrame);
    selectionFrame = requestAnimationFrame(() => {
      selectionFrame = 0;
      const captured = captureActiveDocSelection(pointer);
      if (captured?.anchorRect) {
        state.activeDocSelection = captured;
        showDocSelectionPill(captured.anchorRect);
      } else if (state.activeDocSelection?.source !== 'html') {
        hideDocSelectionPill();
      }
    });
  }

  el.workbench?.addEventListener('pointerdown', (e) => {
    suppressExternalSelectionPopover(900);
    if (!e.target?.closest?.('#wf-selection-pill')) {
      selectingWithPointer = e.button === 0;
      cancelAnimationFrame(selectionFrame);
      hideDocSelectionPill();
    }
  }, true);

  document.addEventListener('mouseup', (e) => {
    selectingWithPointer = false;
    if (e.target?.closest?.('#wf-selection-pill, #wf-quote-tray, #wf-ctx-menu, #wf-quick-popover, .wf-tabbar, .wf-subbar, .wf-tree-pane')) {
      return;
    }
    suppressExternalSelectionPopover(1200, { force: true });
    scheduleDocSelection({ x: e.clientX, y: e.clientY });
  });

  document.addEventListener('selectionchange', () => {
    if (selectingWithPointer) return;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.tagName === 'TEXTAREA' && activeEl.classList.contains('wf-editor')) {
      return;
    }
    if (!selectionFrame) scheduleDocSelection();
  });

  document.addEventListener('select', event => {
    if (!selectingWithPointer && !selectionFrame && event.target.matches?.('.wf-editor')) scheduleDocSelection();
  });
  window.addEventListener('pointercancel', () => { selectingWithPointer = false; });
  window.addEventListener('blur', () => { selectingWithPointer = false; });

  document.addEventListener('scroll', () => {
    cancelAnimationFrame(selectionFrame);
    selectionFrame = 0;
    if (el.selectionPill && el.selectionPill.style.display !== 'none') {
      hideDocSelectionPill();
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.selectionPill && el.selectionPill.style.display !== 'none') {
      hideDocSelectionPill();
      return;
    }
    const lower = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && lower === 'l') {
      const activeEl = document.activeElement;
      const isOtherInput = activeEl && (activeEl.tagName === 'INPUT' || (activeEl.tagName === 'TEXTAREA' && !activeEl.classList.contains('wf-editor')));
      if (isOtherInput) return;
      const captured = state.activeDocSelection || captureActiveDocSelection();
      if (captured) {
        e.preventDefault();
        e.stopPropagation();
        void triggerDocQuote({ appendOnly: false });
      }
    }
  }, true);

  async function quoteCurrentActiveFile() {
    const pid = getTargetPaneId();
    const tab = getActiveTab(pid) || ALL_PANE_IDS.map((id) => getActiveTab(id)).find(Boolean);
    if (!tab || !tab.path || tab.isMemory) {
      showToast('当前没有可引用的本地文件');
      return;
    }
    const compactPath = formatCompactQuotePath(tab.path);
    await dispatchQuoteToChat(`${compactPath}\n`, {
      preserveClipboard: false,
      metaLabel: tab.name,
      trailingNewline: false,
    });
  }

  function closeMorePopover() {
    if (!el.morePopover) return;
    el.morePopover.style.display = 'none';
    el.moreBtn?.setAttribute('aria-expanded', 'false');
    el.moreBtn?.classList.remove('active');
  }

  function openMorePopover() {
    if (!el.morePopover || !el.moreBtn) return;
    const isOpen = el.morePopover.style.display !== 'none';
    closeAllFloatingMenus();
    if (isOpen) return;
    el.morePopover.style.display = 'flex';
    el.morePopover.style.visibility = 'hidden';
    const btnRect = el.moreBtn.getBoundingClientRect();
    const popRect = el.morePopover.getBoundingClientRect();
    const w = popRect.width || 290;
    const h = popRect.height || 320;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, btnRect.right - w));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, btnRect.bottom + 6));
    el.morePopover.style.left = `${Math.round(left)}px`;
    el.morePopover.style.top = `${Math.round(top)}px`;
    el.morePopover.style.visibility = 'visible';
    el.moreBtn.setAttribute('aria-expanded', 'true');
    el.moreBtn.classList.add('active');
  }

  let activeTabListPaneId = null;
  function closeTabListPopover() {
    if (!el.tabListPopover) return;
    el.tabListPopover.style.display = 'none';
    el.tabListPopover.innerHTML = '';
    activeTabListPaneId = null;
  }

  function openTabListPopover(paneId, anchorBtn) {
    if (!el.tabListPopover || !anchorBtn) return;
    const wasSame = el.tabListPopover.style.display !== 'none' && activeTabListPaneId === paneId;
    closeAllFloatingMenus();
    if (wasSame) return;

    const pState = panes[paneId];
    if (!pState || pState.openTabs.length === 0) return;
    activeTabListPaneId = paneId;
    const activeK = normKey(pState.activeTabPath);
    const icons = globalThis.WorkspaceFileIcons;

    el.tabListPopover.innerHTML = `<div class="wf-bc-dd-list"></div>`;
    const listEl = el.tabListPopover.querySelector('.wf-bc-dd-list');
    const frag = document.createDocumentFragment();
    for (const tab of pState.openTabs) {
      const row = document.createElement('div');
      row.className = 'wf-tab-dd-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      const isAct = normKey(tab.path) === activeK;
      btn.className = `wf-bc-dd-item${isAct ? ' active' : ''}`;
      btn.title = tab.path;
      const iconHtml = icons?.getFileIconSvg ? icons.getFileIconSvg(tab.ext || tab.name, 14) : '';
      btn.innerHTML = `
        <span class="wf-bc-dd-icon">${iconHtml}</span>
        <span class="wf-bc-dd-name">${Viewers.escapeHtml?.(tab.name) || tab.name}</span>
        ${tab.pinned ? '<span class="wf-bc-dd-chev" title="Pinned">📌</span>' : ''}
      `;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTabListPopover();
        setActivePane(paneId);
        void activateTab(tab.path, paneId);
      });
      row.appendChild(btn);

      if (!tab.pinned) {
        const cls = document.createElement('button');
        cls.type = 'button';
        cls.className = 'wf-tab-dd-close';
        cls.title = 'Close Tab';
        cls.textContent = '×';
        cls.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.path, paneId);
          if (panes[paneId].openTabs.length === 0) {
            closeTabListPopover();
          } else {
            openTabListPopover(paneId, anchorBtn);
          }
        });
        row.appendChild(cls);
      }
      frag.appendChild(row);
    }
    listEl.appendChild(frag);

    el.tabListPopover.style.display = 'flex';
    el.tabListPopover.style.visibility = 'hidden';
    const aRect = anchorBtn.getBoundingClientRect();
    const pRect = el.tabListPopover.getBoundingClientRect();
    const w = Math.min(340, Math.max(240, pRect.width || 260));
    const h = Math.min(360, pRect.height || 260);
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, aRect.right - w));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, aRect.bottom + 6));
    el.tabListPopover.style.left = `${Math.round(left)}px`;
    el.tabListPopover.style.top = `${Math.round(top)}px`;
    el.tabListPopover.style.maxHeight = `${Math.min(380, window.innerHeight - top - 12)}px`;
    el.tabListPopover.style.visibility = 'visible';
  }

  let layoutHoverOpenTimer = null;
  let layoutHoverCloseTimer = null;

  function clearLayoutHoverTimers() {
    clearTimeout(layoutHoverOpenTimer);
    layoutHoverOpenTimer = null;
    clearTimeout(layoutHoverCloseTimer);
    layoutHoverCloseTimer = null;
  }

  function closeLayoutPopover() {
    clearLayoutHoverTimers();
    if (!el.layoutPopover) return;
    el.layoutPopover.style.display = 'none';
    el.splitLayoutBtn?.setAttribute('aria-expanded', 'false');
    if (el.layoutHint) el.layoutHint.textContent = '点击任意区域切换或贴靠';
  }

  function openLayoutPopover({ toggle = false } = {}) {
    if (!el.layoutPopover || !el.splitLayoutBtn) return;
    const isOpen = el.layoutPopover.style.display !== 'none';
    if (toggle && isOpen) {
      closeLayoutPopover();
      return;
    }
    if (!toggle && isOpen) return;
    closeAllFloatingMenus();
    applyLayoutPrefs();
    el.layoutPopover.style.display = 'flex';
    el.layoutPopover.style.visibility = 'hidden';
    const btnRect = el.splitLayoutBtn.getBoundingClientRect();
    const popRect = el.layoutPopover.getBoundingClientRect();
    const w = popRect.width || 320;
    const h = popRect.height || 246;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, btnRect.right - w));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, btnRect.bottom + 6));
    el.layoutPopover.style.left = `${Math.round(left)}px`;
    el.layoutPopover.style.top = `${Math.round(top)}px`;
    el.layoutPopover.style.visibility = 'visible';
    el.splitLayoutBtn.setAttribute('aria-expanded', 'true');
  }

  el.splitLayoutBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    clearLayoutHoverTimers();
    openLayoutPopover({ toggle: true });
  });
  el.splitLayoutBtn?.addEventListener('mouseenter', () => {
    clearTimeout(layoutHoverCloseTimer);
    layoutHoverCloseTimer = null;
    if (el.layoutPopover?.style.display === 'none') {
      layoutHoverOpenTimer = setTimeout(() => {
        layoutHoverOpenTimer = null;
        openLayoutPopover({ toggle: false });
      }, 170);
    }
  });
  el.splitLayoutBtn?.addEventListener('mouseleave', () => {
    clearTimeout(layoutHoverOpenTimer);
    layoutHoverOpenTimer = null;
    layoutHoverCloseTimer = setTimeout(() => {
      layoutHoverCloseTimer = null;
      closeLayoutPopover();
    }, 200);
  });
  el.layoutPopover?.addEventListener('mouseenter', () => {
    clearTimeout(layoutHoverCloseTimer);
    layoutHoverCloseTimer = null;
  });
  el.layoutPopover?.addEventListener('mouseleave', () => {
    layoutHoverCloseTimer = setTimeout(() => {
      layoutHoverCloseTimer = null;
      closeLayoutPopover();
    }, 200);
  });
  el.layoutPopover?.querySelectorAll('.wf-snap-zone').forEach((zone) => {
    const showHint = () => {
      if (el.layoutHint && zone.dataset.zoneLabel) {
        el.layoutHint.textContent = zone.dataset.zoneLabel;
      }
    };
    const resetHint = () => {
      if (el.layoutHint) el.layoutHint.textContent = '点击任意区域切换或贴靠';
    };
    zone.addEventListener('mouseenter', showHint);
    zone.addEventListener('focus', showHint);
    zone.addEventListener('mouseleave', resetHint);
    zone.addEventListener('blur', resetHint);
    zone.addEventListener('click', async (e) => {
      e.stopPropagation();
      const targetLayout = zone.dataset.layout || 'none';
      const targetZone = normalizePaneId(zone.dataset.zone || 'a');
      const ratio = Number(zone.dataset.ratio || 50);
      const ratioSub = Number(zone.dataset.ratioSub || 50);
      const prevPane = getTargetPaneId();
      const prevTab = getActiveTab(prevPane);
      const shouldMove =
        targetLayout !== 'none' &&
        targetZone !== prevPane &&
        prevTab &&
        (panes[prevPane].openTabs.length >= 2 || e.shiftKey);

      closeLayoutPopover();
      await setSplitMode(targetLayout, { ratio, ratioSub, focusPane: targetZone, silent: true });
      if (shouldMove) {
        await moveTabToOtherPane(prevTab.path, prevPane, targetLayout, targetZone);
      }
      showToast(`${SPLIT_MODE_LABELS[targetLayout] || '分栏'} · 已聚焦${getPaneDisplayName(targetLayout, targetZone)}`);
    });
  });

  el.moreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openMorePopover();
  });
  for (const pid of ALL_PANE_IDS) {
    const dom = paneDom[pid];
    dom?.tabListBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      openTabListPopover(pid, dom.tabListBtn);
    });
    dom?.tabsBar?.addEventListener('wheel', (e) => {
      if (layoutPrefs.tabWrap) return;
      if (dom.tabsBar.scrollWidth <= dom.tabsBar.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        dom.tabsBar.scrollLeft += e.deltaY;
      }
    }, { passive: false });
  }

  el.quoteCurrentFileBtn?.addEventListener('click', async () => {
    closeMorePopover();
    await quoteCurrentActiveFile();
  });

  const triggerCalibrationPrompt = async () => {
    closeMorePopover();
    try {
      const res = await apiPostJson('/api/wf/quote/calibrate', {});
      if (res?.ok) {
        showToast('请点击一下左侧 Antigravity 对话框输入框完成校准');
      } else {
        showToast(res?.error || '仅支持在 Windows 桌面上校准');
      }
    } catch (err) {
      showToast(err?.message || '启动输入框校准失败');
    }
  };
  el.quoteCalibrateBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    void triggerCalibrationPrompt();
  });

  el.tabWrapToggleBtn?.addEventListener('click', () => {
    layoutPrefs.tabWrap = !layoutPrefs.tabWrap;
    void saveWorkbenchDefault({ multiRowTabs: layoutPrefs.tabWrap }).catch(error => showToast('默认设置保存失败：' + error.message));
    applyLayoutPrefs();
    persistLayoutPrefs();
    showToast(layoutPrefs.tabWrap ? '多行标签页：已开启' : '多行标签页：紧凑单行自适应');
  });

  el.quotePasteBtn?.addEventListener('click', async () => {
    try {
      const status = await apiPostJson('/api/wf/quote/config', { autoPasteToChat: !state.autoPasteToChat });
      syncQuotePasteUi(status);
      showToast(status?.autoPasteToChat ? '自动直塞对话：已开启' : '自动直塞对话：仅复制引用');
    } catch (err) {
      showToast(err?.message || '切换引用模式失败');
    }
  });

  el.quotePasteBtn?.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    await triggerCalibrationPrompt();
  });

  el.popoverToggleBtn?.addEventListener('click', async () => {
    try {
      const status = await apiPostJson('/api/wf/popover/toggle', { enabled: !state.popoverEnabled });
      syncPopoverUi(status);
      if (status?.lastError && status?.enabled) {
        showToast(`划词浮窗启动异常: ${status.lastError}`);
      } else {
        showToast(status?.enabled ? '划词确认浮窗：已开启' : '划词确认浮窗：已暂停');
      }
    } catch (err) {
      showToast(err?.message || '切换划词浮窗失败');
    }
  });
  const syncAutoFollowUi = () => {
    if (!el.autoFollowBtn) return;
    el.autoFollowBtn.classList.toggle('active', state.autoFollow);
    el.autoFollowBtn.setAttribute('aria-pressed', state.autoFollow ? 'true' : 'false');
    if (el.autoFollowPill) {
      el.autoFollowPill.textContent = state.autoFollow ? 'ON' : 'OFF';
      el.autoFollowPill.classList.toggle('active', state.autoFollow);
    }
    updateMoreDot();
  };
  syncAutoFollowUi();
  el.autoFollowBtn?.addEventListener('click', () => {
    state.autoFollow = !state.autoFollow;
    void saveWorkbenchDefault({ autoFollowOutputs: state.autoFollow }).catch(error => showToast('默认设置保存失败：' + error.message));
    try { scopedStorage.setItem(AUTO_FOLLOW_KEY, state.autoFollow ? '1' : '0'); } catch {}
    syncAutoFollowUi();
    scheduleSessionSave(300);
    showToast(state.autoFollow ? 'Auto-follow new outputs: ON' : 'Auto-follow new outputs: OFF');
  });

  el.splitHBtn?.addEventListener('click', () => void setSplitMode('h', { fromToggleBtn: true }));
  el.splitVBtn?.addEventListener('click', () => void setSplitMode('v', { fromToggleBtn: true }));
  el.splitSwapPanesBtn?.addEventListener('click', () => void swapSplitPanes());
  document.querySelectorAll('.wf-pane-close-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const pid = btn.dataset.closePane || 'b';
      void closeSinglePane(pid);
    });
  });
  for (const pid of ALL_PANE_IDS) {
    paneDom[pid]?.subbarRefresh?.addEventListener('click', () => void reloadPaneTab(pid, { silent: false }));
    paneDom[pid]?.pane?.addEventListener('pointerdown', () => setActivePane(pid));
  }

  el.swapLayoutBtn?.addEventListener('click', () => {
    layoutPrefs.treeSide = layoutPrefs.treeSide === 'left' ? 'right' : 'left';
    void saveWorkbenchDefault({ fileTreeSide: layoutPrefs.treeSide }).catch(error => showToast('默认设置保存失败：' + error.message));
    applyLayoutPrefs();
    persistLayoutPrefs();
  });

  el.toggleTreeBtn?.addEventListener('click', () => {
    layoutPrefs.treeCollapsed = !layoutPrefs.treeCollapsed;
    applyLayoutPrefs();
    persistLayoutPrefs();
    if (!layoutPrefs.treeCollapsed && !state.chatSectionCollapsed) {
      void refreshChatLinks();
    }
  });

  document.querySelectorAll('.wf-pane-quick-open-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetPid = btn.dataset.openPane || 'a';
      const isOpen = el.quickPopover?.style.display !== 'none';
      if (isOpen && quickPopoverPaneId === targetPid) {
        closeQuickPopover();
      } else {
        openQuickPopover(targetPid, btn);
      }
    });
  });

  el.qpOpenBtn?.addEventListener('click', () => void openLocalPath(el.qpPathInput?.value || '', { paneId: getQuickPopoverPaneId() }));
  el.qpPathInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void openLocalPath(el.qpPathInput.value, { paneId: getQuickPopoverPaneId() });
    } else if (e.key === 'Escape') {
      closeQuickPopover();
    }
  });
  el.qpClipBtn?.addEventListener('click', async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        showToast('Clipboard is empty');
        return;
      }
      if (el.qpPathInput) el.qpPathInput.value = clip;
      await openLocalPath(clip, { paneId: getQuickPopoverPaneId() });
    } catch {
      showToast('Clipboard access restricted; press Ctrl+V into the input box');
      el.qpPathInput?.focus();
    }
  });
  const switchQpTab = (tab) => {
    state.qpTab = tab;
    el.qpTabZotero?.classList.toggle('active', tab === 'zotero');
    el.qpTabRecent?.classList.toggle('active', tab === 'recent');
    void renderQuickList();
  };
  el.qpTabZotero?.addEventListener('click', () => switchQpTab('zotero'));
  el.qpTabRecent?.addEventListener('click', () => switchQpTab('recent'));
  el.qpSearchInput?.addEventListener('input', () => {
    clearTimeout(qpSearchTimer);
    qpSearchTimer = setTimeout(() => void renderQuickList(), 200);
  });

  el.scopeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scope = btn.dataset.scope || 'all';
      el.scopeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      scheduleSessionSave(350);
      if (state.searchQuery.trim()) void runSearch();
      else renderTree();
    });
  });

  let searchTimer = null;
  el.searchInput?.addEventListener('input', () => {
    state.searchQuery = el.searchInput.value;
    el.searchClearBtn?.classList.toggle('show', Boolean(state.searchQuery));
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void runSearch(), 180);
  });
  el.searchClearBtn?.addEventListener('click', () => {
    if (el.searchInput) el.searchInput.value = '';
    state.searchQuery = '';
    el.searchClearBtn?.classList.remove('show');
    renderTree();
  });

  el.refreshBtn?.addEventListener('click', async () => {
    await Promise.all([refreshRoots(true), refreshChatLinks()]);
    showToast('Refreshed workspaces, artifacts, and chat links');
  });

  el.revealClipBtn?.addEventListener('click', async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        showToast('Clipboard is empty');
        return;
      }
      await apiPostJson('/api/wf/reveal', { path: clip });
      showToast('Revealed in File Explorer');
    } catch (err) {
      showToast(err?.message || 'Clipboard path reveal failed');
    }
  });

  function closeAllFloatingMenus() {
    closeContextMenu();
    closeBreadcrumbDropdown();
    closeQuickPopover();
    closeMorePopover();
    closeLayoutPopover();
    closeTabListPopover();
  }

  document.addEventListener('pointerdown', (e) => {
    const target = e.target;
    if (el.ctxMenu && el.ctxMenu.style.display !== 'none' && !el.ctxMenu.contains(target)) {
      closeContextMenu();
    }
    if (
      el.morePopover &&
      el.morePopover.style.display !== 'none' &&
      !el.morePopover.contains(target) &&
      !el.moreBtn?.contains(target)
    ) {
      closeMorePopover();
    }
    if (
      el.layoutPopover &&
      el.layoutPopover.style.display !== 'none' &&
      !el.layoutPopover.contains(target) &&
      !el.splitLayoutBtn?.contains(target)
    ) {
      closeLayoutPopover();
    }
    if (
      el.tabListPopover &&
      el.tabListPopover.style.display !== 'none' &&
      !el.tabListPopover.contains(target) &&
      !ALL_PANE_IDS.some((pid) => paneDom[pid]?.tabListBtn?.contains(target))
    ) {
      closeTabListPopover();
    }
    if (
      el.quickPopover &&
      el.quickPopover.style.display !== 'none' &&
      !el.quickPopover.contains(target) &&
      !target?.closest?.('.wf-pane-quick-open-btn')
    ) {
      closeQuickPopover();
    }
  }, true);

  document.addEventListener('click', (e) => {
    if (el.ctxMenu && !el.ctxMenu.contains(e.target)) closeContextMenu();
    if (
      el.morePopover &&
      el.morePopover.style.display !== 'none' &&
      !el.morePopover.contains(e.target) &&
      !el.moreBtn?.contains(e.target)
    ) {
      closeMorePopover();
    }
    if (
      el.layoutPopover &&
      el.layoutPopover.style.display !== 'none' &&
      !el.layoutPopover.contains(e.target) &&
      !el.splitLayoutBtn?.contains(e.target)
    ) {
      closeLayoutPopover();
    }
    if (
      el.tabListPopover &&
      el.tabListPopover.style.display !== 'none' &&
      !el.tabListPopover.contains(e.target) &&
      !ALL_PANE_IDS.some((pid) => paneDom[pid]?.tabListBtn?.contains(e.target))
    ) {
      closeTabListPopover();
    }
    if (
      el.quickPopover &&
      el.quickPopover.style.display !== 'none' &&
      !el.quickPopover.contains(e.target) &&
      !e.target?.closest?.('.wf-pane-quick-open-btn')
    ) {
      closeQuickPopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllFloatingMenus();
    }
  });
  window.addEventListener('blur', () => {
    closeAllFloatingMenus();
  });
  window.addEventListener('message', (ev) => {
    if (ev.origin !== window.location.origin) return;
    if (ev.data?.type === 'wf-frame-interact') {
      closeAllFloatingMenus();
      suppressExternalSelectionPopover(Number(ev.data?.suppressMs) || 1500, { force: Boolean(ev.data?.forceSuppress) });
    } else if (ev.data?.type === 'wf-suppress-popover') {
      suppressExternalSelectionPopover(Number(ev.data?.ms) || 1500, { force: Boolean(ev.data?.force) });
    }
  });

  async function boot() {
    initNativeThemeSync(apiGetJson);
    const restored = await restoreSessionFromDisk();
    try {
      const defaults = await apiGetJson('/api/wf/defaults');
      syncTexLayout = defaults.syncTexLayout || 'auto';
      const signature = JSON.stringify([defaults.autoFollowOutputs, defaults.multiRowTabs, defaults.fileTreeSide]);
      const previous = scopedStorage.getItem('agcf-workbench-defaults-applied');
      const preserveLegacy = previous === null && scopedStorage.getItem(LAYOUT_STORAGE_KEY) !== null;
      if (!preserveLegacy && previous !== signature) {
        state.autoFollow = Boolean(defaults.autoFollowOutputs);
        layoutPrefs.tabWrap = Boolean(defaults.multiRowTabs);
        layoutPrefs.treeSide = defaults.fileTreeSide === 'left' ? 'left' : 'right';
      }
      scopedStorage.setItem('agcf-workbench-defaults-applied', signature);
    } catch (error) { showToast('工作台默认设置读取失败：' + error.message); }
    syncAutoFollowUi();
    applyLayoutPrefs();
    initSplitter();
    initSplitDivider();
    for (const pid of ALL_PANE_IDS) {
      renderTabs(pid);
    }
    Viewers.setOnViewStateChange?.(() => scheduleSessionSave(750));

    await refreshRoots(false);
    await refreshChatLinks();

    const visibleOnBoot = getVisiblePaneIds();
    for (const pid of visibleOnBoot) {
      if (panes[pid].openTabs.length > 0) {
        const savedTarget = restored.savedActive?.[pid];
        const targetPath = savedTarget && panes[pid].openTabs.some((t) => normKey(t.path) === normKey(savedTarget))
          ? savedTarget
          : panes[pid].openTabs[0].path;
        await activateTab(targetPath, pid);
      } else {
        renderEmptyStage(pid);
      }
    }

    setActivePane(restored.savedActivePaneId || 'a');
    sessionHydrated = true;
    window.__agcfResearchReady=true;

    await refreshPopoverStatus();
    await pollPushEvents();
    const scheduleLoop = (fn, delayMs) => {
      const tick = async () => {
        try {
          if (!document.hidden) await fn();
        } catch {}
        setTimeout(tick, delayMs);
      };
      setTimeout(tick, delayMs);
    };
    scheduleLoop(() => pollPushEvents(), 1200);
    scheduleLoop(() => {
      if (layoutPrefs.treeCollapsed || state.chatSectionCollapsed) return;
      return refreshChatLinks();
    }, 30000);
    scheduleLoop(async () => {
      const nextWs = await detectWorkspaceUris();
      if (nextWs === null || JSON.stringify(nextWs) !== JSON.stringify(state.hostWorkspaceUris)) {
        await refreshRoots(false);
        if (!state.chatSectionCollapsed) await refreshChatLinks();
      }
    }, 20000);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        globalThis.WorkspaceFilesViewers?.flushAllPdfReadingStates?.();
        void flushSessionSave({ keepalive: true });
      } else {
        for (const pid of getVisiblePaneIds()) {
          Viewers.restorePaneScrollIfReset?.(pid, paneDom[pid]?.docStage, panes[pid]?.activeTabPath);
        }
        void pollPushEvents();
        void pollActiveTabsDiskChanges();
      }
    });
    window.addEventListener('pagehide', () => {
      globalThis.WorkspaceFilesViewers?.flushAllPdfReadingStates?.();
      void flushSessionSave({ keepalive: true });
    });
    window.addEventListener('beforeunload', event => {
      if(Object.values(panes).some(pane=>pane.openTabs.some(tab=>tab.dirty))){event.preventDefault();event.returnValue='';}
      globalThis.WorkspaceFilesViewers?.flushAllPdfReadingStates?.();
      void flushSessionSave({ keepalive: true });
    });
  }

  void boot();
})();
