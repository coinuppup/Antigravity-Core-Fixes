/**
 * Antigravity Native Office & Data High-Fidelity Viewer Router
 * Active formats: .xlsx, .xls, .csv, .tsv, .docx, .pptx.
 * PDF is an isolated Sidecar viewer; Markdown belongs to the official renderer.
 * 100% Client-Side, In-Place Replacement for Monaco binary view.
 * 2026-10-22-pptx-jszip-fix-v2
 */
(function initializeOfficeRouter() {
  if (!document.body) {
    document.addEventListener('DOMContentLoaded', initializeOfficeRouter, {once:true});
    return;
  }
  if (typeof window.__antigravityOfficeRouterCleanup === 'function') {
    try { window.__antigravityOfficeRouterCleanup(); } catch(e) {}
  }
  const oldStylesInit = document.getElementById('ag-pdf-engine-styles');
  if (oldStylesInit) oldStylesInit.remove();
  window.__antigravityOfficeRouterInitialized = true;
  try { localStorage.removeItem('antigravity_pdf_engine_mode'); } catch(e) {}
  const oldSwitchBtn = document.getElementById('ag-pdf-switch-to-fast-btn');
  if (oldSwitchBtn) oldSwitchBtn.remove();

  console.log('[OfficeRouter] Initializing Native Office Preview Engine...');

  let _lastMountedPath = null;
  let _currentHost = null;

  function safeDecode(str) {
    if (!str || typeof str !== 'string') return '';
    try { return decodeURIComponent(str); } catch(e) { return str; }
  }

  const htmlEntities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
  const escapeHtml = value => String(value).replace(/[&<>"']/g, character => htmlEntities[character]);

  const IS_MACOS = /Mac/i.test(((navigator && navigator.platform) || '') + ' ' + ((navigator && navigator.userAgent) || ''));

  function normalizeFilePath(raw) {
    return window.__agcfPreviewHelpers?.normalizePath(raw) || null;
  }

  // --- Client-Side Smart File Path Self-Healing Engine ---
  async function smartResolveFilePath(targetPath) {
  window.__smartResolveFilePathClient = smartResolveFilePath;
    if (!targetPath) return { path: targetPath, isHealed: false, isFile: false };
    const clean = normalizeFilePath(targetPath) || '';
    const pathSeparator = clean.includes('\\') && !clean.includes('/') ? '\\' : '/';
    if (!clean) return { path: targetPath, isHealed: false, isFile: false };

    // 1. Try reading 1 byte to check if it already exists
    if (window.antigravityFS && typeof window.antigravityFS.readFileBytes === 'function') {
      try {
        const b = await window.antigravityFS.readFileBytes(clean);
        if (b && b.length > 0) return { path: clean, isHealed: false, isFile: true };
      } catch(e) {}
    }

    if (!window.antigravityFS || typeof window.antigravityFS.readDirEntries !== 'function') {
      return { path: clean, isHealed: false, isFile: false };
    }

    // 2. Extract baseKey and ext
    const parts = clean.split(pathSeparator);
    const fileName = parts.pop();
    const ext = fileName.includes('.') ? ('.' + fileName.split('.').pop().toLowerCase()) : '';
    let baseKey = fileName.slice(0, fileName.lastIndexOf('.') || fileName.length);
    const parenIdx = baseKey.search(/[（(]/);
    if (parenIdx !== -1) {
      baseKey = baseKey.slice(0, parenIdx).trim();
    }

    // 3. Find highest existing ancestor
    let ancestor = null;
    let cur = parts.join(pathSeparator);
    while (cur && cur.includes(pathSeparator)) {
      try {
        const entries = await window.antigravityFS.readDirEntries(cur);
        if (entries && entries.length > 0) {
          ancestor = cur;
          break;
        }
      } catch(e) {}
      cur = cur.substring(0, cur.lastIndexOf(pathSeparator));
    }

    if (!ancestor) return { path: clean, isHealed: false, isFile: false };

    // 4. Recursive search inside ancestor (max depth 4)
    async function searchDir(dir, depth = 0) {
      if (depth > 4) return null;
      try {
        const entries = await window.antigravityFS.readDirEntries(dir);
        if (!entries || !Array.isArray(entries)) return null;

        const tokens = baseKey.split(/[-_\s—·]+/).filter(t => t.length >= 3);
        for (const ent of entries) {
          if (!ent.isDirectory) {
            const entName = ent.name || '';
            if (ext && !entName.toLowerCase().endsWith(ext)) continue;
            if (entName.includes(baseKey) || (baseKey.length > 6 && entName.includes(baseKey.slice(0, 8)))) {
              return { path: ent.path, isHealed: true, isFile: true };
            }
            if (tokens.length > 0 && tokens.some(t => entName.includes(t))) {
              return { path: ent.path, isHealed: true, isFile: true };
            }
          }
        }
        for (const ent of entries) {
          if (ent.isDirectory) {
            const res = await searchDir(ent.path, depth + 1);
            if (res) return res;
          }
        }
      } catch(e) {}
      return null;
    }

    const match = await searchDir(ancestor, 0);
    if (match) return match;
    return { path: ancestor, isHealed: false, isFile: false, nearestDir: ancestor };
  }
  window.__smartResolveFilePathClient = smartResolveFilePath;
  async function doRevealInExplorer(targetPath) {
    if (!targetPath) return false;
    const resolved = await smartResolveFilePath(targetPath);
    let clean = (resolved && resolved.path) ? resolved.path : targetPath;
    clean = clean.split('#')[0].split('?')[0].trim();
    if (clean.startsWith('file://')) {
      try {
        clean = decodeURIComponent(clean.replace(/^file:[\/]+/i, ''));
      } catch(e) {}
    }
    let ok = false;
    if (window.antigravityFS && typeof window.antigravityFS.revealInExplorer === 'function') {
      try {
        ok = await window.antigravityFS.revealInExplorer(clean);
      } catch(e) {}
    }
    let fileUri = clean;
    if (!fileUri.startsWith('file://')) {
      let normalized = clean.replace(/\\/g, '/');
      if (!normalized.startsWith('/')) normalized = '/' + normalized;
      fileUri = 'file://' + encodeURI(normalized);
    }
    if (!ok && window.electronNative && typeof window.electronNative.revealInFilePicker === 'function') {
      try {
        await window.electronNative.revealInFilePicker(fileUri);
        ok = true;
      } catch(e) {}
    }
    return ok;
  }


  function getActiveFilePath() {
    const visible = selector => [...document.querySelectorAll(selector)].find(node =>
      node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden');
    // Tier 0: React Fiber on .jetski-pdf-viewer-host (authoritative for native PDF)
    try {
      const pdfHost = visible('.jetski-pdf-viewer-host');
      if (pdfHost) {
        for (const k in pdfHost) {
          if (k.startsWith('__reactFiber$')) {
            let f = pdfHost[k];
            while (f) {
              const props = f.memoizedProps;
              if (props) {
                for (const pk in props) {
                  const val = props[pk];
                  if (typeof val === 'string' && val.includes('.pdf')) {
                    return normalizeFilePath(val);
                  }
                }
              }
              f = f.return;
            }
          }
        }
      }
    } catch (e) {}

    // Tier 1: React Fiber on breadcrumbs navigation (authoritative in Workspace mode)
    try {
      const nav = visible(window.__agcfPreviewHelpers?.fileSelectors?.breadcrumbs || 'nav[aria-label="File path breadcrumbs"]');
      if (nav) {
        for (const k in nav) {
          if (k.startsWith('__reactFiber$')) {
            let f = nav[k];
            while (f) {
              const u = f.memoizedProps?.uri || f.memoizedProps?.fileUri;
              if (u && typeof u === 'string') {
                return normalizeFilePath(u);
              }
              f = f.return;
            }
          }
        }
      }
    } catch (e) {}

    // Tier 2: React Fiber on file viewer region
    try {
      const region = visible(window.__agcfPreviewHelpers?.fileSelectors?.viewer || '[role="region"][aria-label="File Viewer"]');
      if (region) {
        for (const k in region) {
          if (k.startsWith('__reactFiber$')) {
            let f = region[k];
            while (f) {
              const u = f.memoizedProps?.fileUri || f.memoizedProps?.uri;
              if (u && typeof u === 'string') {
                return normalizeFilePath(u);
              }
              f = f.return;
            }
          }
        }
      }
    } catch (e) {}

    // Tier 3: URL search params (Outside of project / direct link)
    try {
      const u = new URL(window.location.href);
      const tab = u.searchParams.get('tab');
      if (tab) {
        if (tab.startsWith('file__')) {
          return normalizeFilePath(tab.slice(6));
        } else if (tab.startsWith('artifact__')) {
          return normalizeFilePath(tab.slice(10));
        }
      }
    } catch (e) {}

    return null;
  }

  function getFileExt(path) {
    if (!path) return '';
    const idx = path.lastIndexOf('.');
    return idx !== -1 ? path.slice(idx + 1).toLowerCase() : '';
  }

  function isOfficeOrData(ext) {
    // Fail closed even if the compatibility profile has not loaded or changes.
    // Native selections, annotations and Markdown rendering stay with the host.
    if (['pdf', 'md', 'markdown'].includes(ext)) return false;
    return ['xlsx', 'xls', 'xlsm', 'ods', 'csv', 'tsv', 'docx', 'pptx'].includes(ext);
  }

  function execGlobal(code) {
    if (!code) return;
    try {
      const s = document.createElement('script');
      s.textContent = code;
      (document.head || document.documentElement).appendChild(s);
      s.remove();
    } catch (e) {
      (new Function(code))();
    }
  }

  async function ensureLib(name) {
    if (name === 'xlsx' && typeof XLSX !== 'undefined') return;
    if (name === 'docx' && typeof docx !== 'undefined' && typeof JSZip !== 'undefined') return;
    if (name === 'pptx' && typeof window.PptxViewJS?.PPTXViewer === 'function') return;

    if (!window.antigravityFS || !window.antigravityFS.getOfficeViewerAsset) {
      console.warn('[OfficeRouter] antigravityFS asset loader not available');
      return;
    }

    if (name === 'xlsx') {
      const code = await window.antigravityFS.getOfficeViewerAsset('xlsx.full.min.js');
      execGlobal(code);
    } else if (name === 'docx') {
      const jszipCode = await window.antigravityFS.getOfficeViewerAsset('jszip.min.js');
      execGlobal(jszipCode);
      const docxCode = await window.antigravityFS.getOfficeViewerAsset('docx-preview.min.js');
      execGlobal(docxCode);
    } else if (name === 'pptx') {
      // PptxViewJS is a browser UMD bundle whose factory receives JSZip from
      // the global object. Loading only the viewer (and a Chart placeholder)
      // leaves JSZip undefined, so the bundle aborts before exporting
      // PptxViewJS and the preview remains a blank canvas.
      if (typeof window.JSZip === 'undefined') {
        const jszipCode = await window.antigravityFS.getOfficeViewerAsset('jszip.min.js');
        execGlobal(jszipCode);
      }
      if (typeof window.Chart === 'undefined') {
        window.Chart = class Chart {
          constructor() {}
          destroy() {}
          update() {}
        };
      }
      // A prior failed bundle execution can leave an empty PptxViewJS object.
      // Remove that partial export so the corrected UMD bundle can initialize.
      if (typeof window.PptxViewJS !== 'undefined' && typeof window.PptxViewJS.PPTXViewer !== 'function') {
        try { delete window.PptxViewJS; } catch (e) { window.PptxViewJS = undefined; }
      }
      const pptxCode = await window.antigravityFS.getOfficeViewerAsset('PptxViewJS.min.js');
      execGlobal(pptxCode);
    }
  }

  // Some authoring tools place text boxes against the slide edge. Browser font
  // metrics can extend their last line past that edge, so expand only the
  // in-memory preview page. The PPTX on disk is never rewritten.
  async function preparePptxPreview(bytes) {
    const original = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    if (!window.JSZip || typeof DOMParser === 'undefined') return {buffer:original,padded:false};
    try {
      const zip = await window.JSZip.loadAsync(original);
      const presentationFile = zip.file('ppt/presentation.xml');
      if (!presentationFile) return {buffer:original,padded:false};
      const parser = new DOMParser();
      const presentation = parser.parseFromString(await presentationFile.async('string'),'application/xml');
      const pNs = 'http://schemas.openxmlformats.org/presentationml/2006/main';
      const aNs = 'http://schemas.openxmlformats.org/drawingml/2006/main';
      const size = presentation.getElementsByTagNameNS(pNs,'sldSz')[0];
      const height = Number(size?.getAttribute('cy'));
      if (!Number.isFinite(height) || height <= 0) return {buffer:original,padded:false};
      let bottom = 0;
      for (const name of Object.keys(zip.files)) {
        if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
        const slide = parser.parseFromString(await zip.file(name).async('string'),'application/xml');
        for (const shape of slide.getElementsByTagNameNS(pNs,'sp')) {
          if (!shape.getElementsByTagNameNS(aNs,'t').length) continue;
          const transform = shape.getElementsByTagNameNS(aNs,'xfrm')[0];
          const off = transform?.getElementsByTagNameNS(aNs,'off')[0];
          const ext = transform?.getElementsByTagNameNS(aNs,'ext')[0];
          const edge = Number(off?.getAttribute('y')) + Number(ext?.getAttribute('cy'));
          if (off && ext && Number.isFinite(edge)) bottom = Math.max(bottom,edge);
        }
      }
      if (bottom < height * .96) return {buffer:original,padded:false};
      size.setAttribute('cy',String(Math.ceil(Math.max(height,bottom) + height * .08)));
      zip.file('ppt/presentation.xml',new XMLSerializer().serializeToString(presentation));
      return {buffer:await zip.generateAsync({type:'arraybuffer',compression:'DEFLATE',compressionOptions:{level:1}}),padded:true};
    } catch (error) {
      console.warn('[OfficeRouter] PPTX preview padding unavailable',error);
      return {buffer:original,padded:false};
    }
  }

  function unmountOfficeHost() {
    _currentHost?.__agPreviewCleanup?.();
    _lastMountedPath = null;
    if (_currentHost && _currentHost.parentElement) {
      const root = _currentHost.parentElement;
      Array.from(root.children).forEach(c => {
        if (c !== _currentHost) c.style.display = '';
      });
      _currentHost.remove();
      _currentHost = null;
    }
  }

  function createOrGetHost(root) {
    Array.from(root.children).forEach(c => {
      if (c.id !== 'antigravity-office-host') c.style.display = 'none';
    });
    let host = document.getElementById('antigravity-office-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'antigravity-office-host';
      root.appendChild(host);
    } else if (host.parentElement !== root) {
      root.appendChild(host);
    }
    root.style.position = 'relative';
    root.style.width = '100%';
    root.style.height = '100%';
    root.style.overflow = 'hidden';

    host.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;z-index:50;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box;background:#ffffff;color:#1f1f1f;font-family:system-ui,-apple-system,sans-serif;';
    _currentHost = host;
    return host;
  }

  // --- Spreadsheet (Excel / CSV / TSV) Renderer ---
  async function readOfficePreviewBytes(host, filePath) {
    const bytes = window.antigravityFS ? await window.antigravityFS.readFileBytes(filePath) : null;
    if (bytes?.__agFileError === 'OFFICE_PREVIEW_TOO_LARGE' ||
        (/\.(docx|xlsx|xls|pptx)$/i.test(filePath) && bytes?.byteLength > 100 * 1024 * 1024)) {
      const limit = Number(bytes.maxBytes || 100 * 1024 * 1024) / (1024 * 1024);
      host.innerHTML = `<div style="padding:20px;color:#d93025;">文件超过 ${limit} MiB 的预览上限，请使用本地应用打开。</div>`;
      return null;
    }
    if (!bytes) {
      host.innerHTML = '<div style="padding:20px;color:#d93025;">无法读取 Office 文档。</div>';
      return null;
    }
    return bytes;
  }

  async function renderSpreadsheet(host, filePath, ext) {
    const fileName = filePath.split(/[/\\]/).pop();
    host.innerHTML = `
      <div style="flex:1;display:flex;align-items:center;justify-content:center;font-size:13px;color:#5f6368;background:#ffffff;height:100%;font-family:system-ui,-apple-system,sans-serif;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:16px;height:16px;border:2px solid #1a73e8;border-top-color:transparent;border-radius:50%;animation:spin 1s linear infinite;"></div>
          <span>正在加载 ${ext.toUpperCase()} 表格数据...</span>
        </div>
      </div>
      <style>@keyframes spin { 0% { transform:rotate(0deg); } 100% { transform:rotate(360deg); } }</style>
    `;

    const bytes = await readOfficePreviewBytes(host, filePath);
    if (!bytes) return;
    await ensureLib('xlsx');
    if (typeof XLSX === 'undefined') {
      host.innerHTML = `<div style="padding:20px;color:#d93025;background:#ffffff;height:100%;">SheetJS 解析引擎未能成功装载。</div>`;
      return;
    }

    let wb;
    try {
      if (ext === 'csv' || ext === 'tsv') {
        const text = await window.antigravityFS.readFileText(filePath);
        wb = XLSX.read(text, { type: 'string', raw: false });
      } else {
        wb = XLSX.read(bytes, { type: 'array' });
      }
    } catch (err) {
      host.innerHTML = `<div style="padding:20px;color:#d93025;background:#ffffff;height:100%;">解析表格失败: ${escapeHtml(err.message)}</div>`;
      return;
    }

    renderWorkbookUI(host, wb, filePath, ext);
  }

  function renderWorkbookUI(host, wb, filePath, ext) {
    const sheetNames = wb.SheetNames;
    let activeSheetIndex = 0;
    const fileName = filePath.split(/[/\\]/).pop();

    const SS_ICONS = {
      table: '<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" style="color:#107c41;flex-shrink:0;"><path d="M2 3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3zm1 1v3h4V4H3zm5 0v3h5V4H8zM3 8v4h4V8H3zm5 0v4h5V8H8z"/></svg>',
      search: '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="6.5" cy="6.5" r="4.5"/><path d="m10 10 3.5 3.5"/></svg>',
      zoomOut: '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M3 7.5h10v1H3z"/></svg>',
      zoomIn: '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M7.5 3v4.5H3v1h4.5V13h1V8.5H13v-1H8.5V3z"/></svg>',
      folder: '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M1.5 3A1.5 1.5 0 0 0 0 4.5v7A1.5 1.5 0 0 0 1.5 13h13a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 14.5 5H7.707l-1.854-1.854A.5.5 0 0 0 5.5 3z"/></svg>',
      more: '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>'
    };

    host.innerHTML = `
      <div style="display:flex;flex-direction:column;height:100%;width:100%;background:#ffffff;color:#1f1f1f;user-select:none;font-size:12px;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;position:relative;">
        <!-- Clean Light Top Toolbar (Height 34px, Matches PDF Minimalist Design) -->
        <div style="height:34px;background:#fdfdfd;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;justify-content:space-between;padding:0 8px;gap:6px;flex-shrink:0;z-index:10;">
          <!-- Left: Table icon, File title, Row x Col dimensions -->
          <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-shrink:1;">
            ${SS_ICONS.table}
            <span style="font-weight:600;color:#1f1f1f;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px;" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</span>
            <span id="sheet-dim" style="color:#5f6368;font-size:11px;flex-shrink:0;"></span>
          </div>

          <!-- Center/Right: Search, Zoom, Actions -->
          <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;position:relative;">
            <!-- Search Input -->
            <div style="position:relative;display:flex;align-items:center;">
              <input id="ss-search" type="text" placeholder="查找单元格..." style="background:#ffffff;border:1px solid #dadce0;color:#1f1f1f;border-radius:4px;padding:3px 8px 3px 22px;font-size:11.5px;outline:none;width:110px;transition:all 0.2s;" onfocus="this.style.width='160px';this.style.borderColor='#1a73e8'" onblur="if(!this.value){this.style.width='110px';this.style.borderColor='#dadce0'}"/>
              <span style="position:absolute;left:5px;color:#80868b;display:flex;align-items:center;pointer-events:none;">${SS_ICONS.search}</span>
            </div>

            <div class="ag-pdf-sep"></div>

            <!-- Zoom Controls -->
            <button id="ss-zoom-out" class="ag-pdf-tool-btn" title="缩小">${SS_ICONS.zoomOut}</button>
            <span id="ss-zoom-level" style="font-size:11.5px;font-weight:500;color:#1f1f1f;padding:0 2px;min-width:36px;text-align:center;">100%</span>
            <button id="ss-zoom-in" class="ag-pdf-tool-btn" title="放大">${SS_ICONS.zoomIn}</button>

            <div class="ag-pdf-sep"></div>

            <!-- Reveal in Explorer -->
            <button id="ss-btn-reveal" class="ag-pdf-tool-btn" title="在系统资源管理器中定位此文件">${SS_ICONS.folder}</button>

            <!-- More Actions -->
            <button id="ss-btn-more" class="ag-pdf-tool-btn" title="更多选项">${SS_ICONS.more}</button>

            <!-- More Popup Menu -->
            <div id="ss-more-menu" style="display:none;position:absolute;top:32px;right:0;background:#ffffff;border:1px solid #dadce0;border-radius:4px;box-shadow:0 4px 12px rgba(0,0,0,0.12);padding:4px 0;width:140px;z-index:100;">
              <div id="ss-menu-copy" style="padding:6px 12px;cursor:pointer;font-size:12px;color:#1f1f1f;display:flex;align-items:center;gap:8px;">
                复制文件路径
              </div>
            </div>
          </div>
        </div>

        <!-- Clean Light Formula Bar / Active Cell Indicator (Height 26px) -->
        <div style="height:26px;background:#f8f9fa;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;padding:0 8px;gap:8px;font-size:11.5px;font-family:Consolas,SFMono-Regular,Menlo,Monaco,monospace;flex-shrink:0;">
          <div id="ss-active-cell" style="min-width:44px;color:#1a73e8;font-weight:600;border-right:1px solid #e0e0e0;padding-right:6px;text-align:center;">A1</div>
          <div id="ss-cell-value" style="color:#1f1f1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;"></div>
        </div>

        <!-- Main Light Grid Area -->
        <div id="ss-grid-wrapper" style="flex:1;overflow:auto;position:relative;background:#ffffff;outline:none;" tabindex="0">
          <div id="ss-grid-inner" style="position:relative;"></div>
        </div>

        <!-- Bottom Sheet Tab Bar (Height 28px) -->
        <div id="ss-tab-bar" style="height:28px;background:#f1f3f4;border-top:1px solid #dadce0;display:flex;align-items:center;padding:0 6px;overflow-x:auto;flex-shrink:0;scrollbar-width:none;"></div>
      </div>
    `;

    let zoom = 1.0;
    let data = [];
    let rowCount = 0;
    let colCount = 0;
    let colWidths = [];
    let selectedCell = { r: 0, c: 0 };
    let searchQuery = '';

    const gridWrapper = host.querySelector('#ss-grid-wrapper');
    const gridInner = host.querySelector('#ss-grid-inner');
    const tabBar = host.querySelector('#ss-tab-bar');
    const activeCellEl = host.querySelector('#ss-active-cell');
    const cellValueEl = host.querySelector('#ss-cell-value');
    const dimEl = host.querySelector('#sheet-dim');
    const searchInput = host.querySelector('#ss-search');
    const btnReveal = host.querySelector('#ss-btn-reveal');
    const btnMore = host.querySelector('#ss-btn-more');
    const moreMenu = host.querySelector('#ss-more-menu');
    const menuCopy = host.querySelector('#ss-menu-copy');

    // More Menu
    btnMore.onclick = (e) => {
      e.stopPropagation();
      moreMenu.style.display = moreMenu.style.display === 'block' ? 'none' : 'block';
    };
    const closeSheetMenu = () => { moreMenu.style.display = 'none'; };
    document.addEventListener('click', closeSheetMenu);
    host.__agPreviewCleanup = () => document.removeEventListener('click', closeSheetMenu);
    moreMenu.onclick = (e) => e.stopPropagation();

    menuCopy.onmouseenter = () => menuCopy.style.background = '#f1f3f4';
    menuCopy.onmouseleave = () => menuCopy.style.background = 'transparent';
    menuCopy.onclick = async () => {
      moreMenu.style.display = 'none';
      try {
        await navigator.clipboard.writeText(filePath);
        menuCopy.innerText = '✓ 已复制路径';
        setTimeout(() => menuCopy.innerText = '复制文件路径', 2000);
      } catch (e) {
        console.error('Copy path failed:', e);
      }
    };

    btnReveal.onclick = async () => {
      await doRevealInExplorer(filePath);
    };

    function loadActiveSheet() {
      const name = sheetNames[activeSheetIndex];
      const sheet = wb.Sheets[name];
      data = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      rowCount = data.length;
      colCount = 0;
      data.forEach(row => { if (row.length > colCount) colCount = row.length; });
      colCount = Math.max(colCount, 1);
      dimEl.innerText = `${rowCount.toLocaleString()} 行 × ${colCount} 列`;

      // Calculate column widths
      colWidths = [];
      for (let c = 0; c < colCount; c++) {
        let maxL = 2;
        const checkRows = Math.min(rowCount, 100);
        for (let r = 0; r < checkRows; r++) {
          const val = data[r] && data[r][c] !== undefined ? String(data[r][c]) : '';
          maxL = Math.max(maxL, val.length);
        }
        colWidths.push(Math.min(Math.max(maxL * 9 + 24, 70), 320));
      }

      renderTabs();
      renderGrid();
    }

    function renderTabs() {
      tabBar.innerHTML = '';
      sheetNames.forEach((name, idx) => {
        const btn = document.createElement('button');
        const isActive = idx === activeSheetIndex;
        btn.innerText = name;
        btn.style.cssText = `
          background: ${isActive ? '#ffffff' : 'transparent'};
          color: ${isActive ? '#1f1f1f' : '#5f6368'};
          border: none;
          border-top: ${isActive ? '2px solid #107c41' : '2px solid transparent'};
          border-left: ${isActive ? '1px solid #dadce0' : '1px solid transparent'};
          border-right: ${isActive ? '1px solid #dadce0' : '1px solid transparent'};
          padding: 3px 14px;
          cursor: pointer;
          font-size: 11.5px;
          white-space: nowrap;
          font-weight: ${isActive ? '600' : 'normal'};
          height: 100%;
          display: flex;
          align-items: center;
          transition: all 0.15s;
          font-family: system-ui, -apple-system, sans-serif;
        `;
        btn.onmouseenter = () => { if (!isActive) btn.style.background = 'rgba(0,0,0,0.05)'; };
        btn.onmouseleave = () => { if (!isActive) btn.style.background = 'transparent'; };
        btn.onclick = () => {
          if (activeSheetIndex !== idx) {
            activeSheetIndex = idx;
            loadActiveSheet();
          }
        };
        tabBar.appendChild(btn);
      });
    }

    function colLabel(idx) {
      let label = '';
      idx++;
      while (idx > 0) {
        let rem = (idx - 1) % 26;
        label = String.fromCharCode(65 + rem) + label;
        idx = Math.floor((idx - 1) / 26);
      }
      return label;
    }

    const ROW_HEIGHT = 24;
    const HEADER_COL_WIDTH = 46;

    function renderGrid() {
      const totalWidth = HEADER_COL_WIDTH + colWidths.reduce((a, b) => a + b, 0);
      const totalHeight = (rowCount + 1) * ROW_HEIGHT;
      gridInner.style.width = (totalWidth * zoom) + 'px';
      gridInner.style.height = (totalHeight * zoom) + 'px';
      updateVisibleCells();
    }

    function updateVisibleCells() {
      const scrollTop = gridWrapper.scrollTop / zoom;
      const scrollLeft = gridWrapper.scrollLeft / zoom;
      const clientHeight = gridWrapper.clientHeight / zoom;
      const clientWidth = gridWrapper.clientWidth / zoom;

      const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 2);
      const endRow = Math.min(rowCount, Math.ceil((scrollTop + clientHeight) / ROW_HEIGHT) + 2);

      let xAcc = HEADER_COL_WIDTH;
      let startCol = 0;
      let endCol = colCount;
      for (let c = 0; c < colCount; c++) {
        if (xAcc + colWidths[c] > scrollLeft) {
          startCol = Math.max(0, c - 1);
          break;
        }
        xAcc += colWidths[c];
      }
      let xAcc2 = xAcc;
      for (let c = startCol; c < colCount; c++) {
        if (xAcc2 > scrollLeft + clientWidth) {
          endCol = Math.min(colCount, c + 1);
          break;
        }
        xAcc2 += colWidths[c];
      }

      // Build DOM
      let html = '';

      // Column Header Row (Sticky Top)
      let curX = HEADER_COL_WIDTH;
      let colHeadersHtml = `<div style="position:sticky;top:0;left:0;height:${ROW_HEIGHT}px;width:${HEADER_COL_WIDTH}px;background:#f1f3f4;border-right:1px solid #dadce0;border-bottom:1px solid #dadce0;z-index:20;display:flex;align-items:center;justify-content:center;color:#80868b;font-size:10px;">◢</div>`;
      for (let c = 0; c < colCount; c++) {
        const w = colWidths[c];
        if (c >= startCol && c <= endCol) {
          const isColSelected = selectedCell.c === c;
          const colHeaderBg = isColSelected ? '#dadce0' : '#f1f3f4';
          const colHeaderColor = isColSelected ? '#1a73e8' : '#444746';
          colHeadersHtml += `<div style="position:absolute;top:0;left:${curX}px;width:${w}px;height:${ROW_HEIGHT}px;background:${colHeaderBg};border-right:1px solid #dadce0;border-bottom:1px solid #dadce0;color:${colHeaderColor};font-weight:600;display:flex;align-items:center;justify-content:center;font-size:11px;z-index:10;box-sizing:border-box;">${colLabel(c)}</div>`;
        }
        curX += w;
      }
      html += `<div style="position:sticky;top:0;z-index:15;background:#f1f3f4;height:${ROW_HEIGHT}px;width:100%;">${colHeadersHtml}</div>`;

      // Data Rows
      for (let r = startRow; r < endRow; r++) {
        const topY = (r + 1) * ROW_HEIGHT;
        const isRowSelected = selectedCell.r === r;
        const rowHeaderBg = isRowSelected ? '#dadce0' : '#f1f3f4';
        const rowHeaderColor = isRowSelected ? '#1a73e8' : '#5f6368';
        let rowHtml = `<div style="position:sticky;left:0;width:${HEADER_COL_WIDTH}px;height:${ROW_HEIGHT}px;background:${rowHeaderBg};border-right:1px solid #dadce0;border-bottom:1px solid #e8eaed;color:${rowHeaderColor};display:flex;align-items:center;justify-content:center;font-size:10px;z-index:5;box-sizing:border-box;font-weight:${isRowSelected ? '600' : 'normal'};">${r + 1}</div>`;

        let cellX = HEADER_COL_WIDTH;
        for (let c = 0; c < colCount; c++) {
          const w = colWidths[c];
          if (c >= startCol && c <= endCol) {
            const rawVal = data[r] && data[r][c] !== undefined ? data[r][c] : '';
            const strVal = String(rawVal);
            const isMatch = searchQuery && strVal.toLowerCase().includes(searchQuery);
            const isSelected = selectedCell.r === r && selectedCell.c === c;

            const isNum = typeof rawVal === 'number' || (!isNaN(Number(rawVal)) && strVal.trim() !== '');
            const align = isNum ? 'right' : 'left';

            let bg = '#ffffff';
            let textColor = '#1f1f1f';
            let outlineStyle = 'none';

            if (isSelected) {
              bg = '#e8f0fe'; // Google / Antigravity subtle light blue
              textColor = '#1a73e8';
              outlineStyle = '2px solid #1a73e8; z-index: 2;';
            } else if (isMatch) {
              bg = '#fef08a'; // Soft yellow highlight
              textColor = '#713f12';
              outlineStyle = '1px solid #eab308; z-index: 1;';
            } else if (r % 2 === 1) {
              bg = '#fafafa'; // Subtle alternating rows
            }

            rowHtml += `<div data-r="${r}" data-c="${c}" style="position:absolute;top:0;left:${cellX}px;width:${w}px;height:${ROW_HEIGHT}px;background:${bg};border-right:1px solid #e8eaed;border-bottom:1px solid #e8eaed;padding:0 8px;display:flex;align-items:center;justify-content:${align === 'right' ? 'flex-end' : 'flex-start'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${textColor};box-sizing:border-box;cursor:cell;outline:${outlineStyle};">${escapeHtml(strVal)}</div>`;
          }
          cellX += w;
        }

        html += `<div style="position:absolute;top:${topY}px;left:0;height:${ROW_HEIGHT}px;width:100%;display:flex;">${rowHtml}</div>`;
      }

      gridInner.innerHTML = html;
      gridInner.style.transform = `scale(${zoom})`;
      gridInner.style.transformOrigin = '0 0';
    }

    gridWrapper.onscroll = () => updateVisibleCells();

    gridInner.onclick = (e) => {
      const cell = e.target.closest('[data-r]');
      if (cell) {
        const r = parseInt(cell.getAttribute('data-r'));
        const c = parseInt(cell.getAttribute('data-c'));
        selectedCell = { r, c };
        const val = data[r] && data[r][c] !== undefined ? String(data[r][c]) : '';
        activeCellEl.innerText = `${colLabel(c)}${r + 1}`;
        const sheet = wb.Sheets[sheetNames[activeSheetIndex]];
        const origin = XLSX.utils.decode_range(sheet['!ref'] || 'A1').s;
        const address = XLSX.utils.encode_cell({r:r+origin.r,c:c+origin.c});
        activeCellEl.innerText = address;
        cellValueEl.innerText = sheet[address]?.f ? '=' + sheet[address].f + ' · ' + val : val;
        updateVisibleCells();
      }
    };

    host.querySelector('#ss-zoom-in').onclick = () => {
      if (zoom < 2.5) {
        zoom = Math.round((zoom + 0.1) * 10) / 10;
        host.querySelector('#ss-zoom-level').innerText = Math.round(zoom * 100) + '%';
        renderGrid();
      }
    };
    host.querySelector('#ss-zoom-out').onclick = () => {
      if (zoom > 0.4) {
        zoom = Math.round((zoom - 0.1) * 10) / 10;
        host.querySelector('#ss-zoom-level').innerText = Math.round(zoom * 100) + '%';
        renderGrid();
      }
    };

    // Wheel Zooming (Ctrl / Meta + Wheel)
    gridWrapper.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (e.deltaY < 0 && zoom < 2.5) {
          zoom = Math.round((zoom + 0.1) * 10) / 10;
        } else if (e.deltaY > 0 && zoom > 0.4) {
          zoom = Math.round((zoom - 0.1) * 10) / 10;
        }
        host.querySelector('#ss-zoom-level').innerText = Math.round(zoom * 100) + '%';
        renderGrid();
      }
    }, { passive: false });

    searchInput.oninput = (e) => {
      searchQuery = e.target.value.trim().toLowerCase();
      updateVisibleCells();
    };

    loadActiveSheet();
  }

  async function renderDocx(host, filePath) {
    const fileName = filePath.split(/[/\\]/).pop();
    host.innerHTML = `
      <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:14px;color:#9aa0a6;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:16px;height:16px;border:2px solid #8ab4f8;border-top-color:transparent;border-radius:50%;animation:spin 1s linear infinite;"></div>
          <span>正在排版 Word 文档...</span>
        </div>
      </div>
    `;

    const bytes = await readOfficePreviewBytes(host, filePath);
    if (!bytes) return;
    await ensureLib('docx');
    if (typeof docx === 'undefined') {
      host.innerHTML = `<div style="padding:20px;color:#f28b82;">docx-preview 引擎未能成功装载。</div>`;
      return;
    }

    host.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;z-index:50;overflow:auto;background:#f0f2f5;display:flex;flex-direction:column;align-items:center;box-sizing:border-box;font-family:system-ui,-apple-system,sans-serif;';
    host.innerHTML = `
      <div style="width:100%;background:#ffffff;border-bottom:1px solid #e0e0e0;display:flex;justify-content:space-between;align-items:center;padding:6px 16px;color:#1f1f1f;font-size:13px;flex-shrink:0;box-sizing:border-box;position:sticky;top:0;z-index:100;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:16px;">📄</span>
          <span style="font-weight:600;color:#8ab4f8;">${escapeHtml(fileName)}</span>
        </div>
        <div style="display:flex;gap:10px;">
          <button onclick="window.print()" style="background:#f8f9fa;border:1px solid #dadce0;color:#1f1f1f;padding:4px 14px;border-radius:4px;cursor:pointer;font-size:12px;display:flex;align-items:center;gap:6px;">
            <span>🖨️</span><span>打印 / 导出PDF</span>
          </button>
        </div>
      </div>
      <div id="docx-viewport" style="flex:1;width:100%;display:flex;flex-direction:column;align-items:center;padding:24px 16px;box-sizing:border-box;"></div>
      <style>
        #docx-viewport .docx-wrapper {
          background: transparent !important;
          padding: 0 !important;
          display: flex !important;
          flex-direction: column !important;
          align-items: center !important;
          width: 100% !important;
        }
        #docx-viewport .docx-wrapper > section.docx {
          box-shadow: 0 4px 24px rgba(0,0,0,0.45) !important;
          margin-bottom: 24px !important;
          margin-left: auto !important;
          margin-right: auto !important;
          border-radius: 2px !important;
          box-sizing: border-box !important;
        }
      </style>
    `;

    const targetEl = host.querySelector('#docx-viewport');
    try {
      await docx.renderAsync(bytes.buffer, targetEl, null, {
        className: 'docx',
        inWrapper: true,
        ignoreWidth: false,
        ignoreHeight: false,
        renderAltChunks: false
      });
    } catch (err) {
      targetEl.innerHTML = `<div style="color:red;padding:20px;">渲染文档出错: ${escapeHtml(err.message)}</div>`;
    }
  }

  // --- PowerPoint (.pptx) Renderer ---
  async function renderPptx(host, filePath) {
    const fileName = filePath.split(/[/\\]/).pop();
    host.innerHTML = `
      <div style="flex:1;display:flex;align-items:center;justify-content:center;font-size:14px;color:#9aa0a6;">
        <div style="display:flex;align-items:center;gap:10px;">
          <div style="width:16px;height:16px;border:2px solid #f28b82;border-top-color:transparent;border-radius:50%;animation:spin 1s linear infinite;"></div>
          <span>正在加载幻灯片演示文稿...</span>
        </div>
      </div>
    `;

    const bytes = await readOfficePreviewBytes(host, filePath);
    if (!bytes) return;
    await ensureLib('pptx');
    if (typeof PptxViewJS === 'undefined') {
      host.innerHTML = `<div style="padding:20px;color:#f28b82;">PptxViewJS 引擎未能成功装载。</div>`;
      return;
    }

    const preview = await preparePptxPreview(bytes);

    host.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;z-index:50;overflow:hidden;background:#f0f2f5;display:flex;flex-direction:column;box-sizing:border-box;font-family:system-ui,-apple-system,sans-serif;';
    host.innerHTML = `
      <div style="height:44px;background:#ffffff;border-bottom:1px solid #e0e0e0;display:flex;align-items:center;justify-content:space-between;padding:0 12px;color:#1f1f1f;flex-shrink:0;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:16px;">📽️</span>
          <span style="font-weight:600;font-size:13px;color:#b3261e;">${escapeHtml(fileName)}</span>
          ${preview.padded ? '<span title="仅在预览中补足底边距；原始 PPTX 未修改" style="font-size:11px;color:#5f6368;">已补足底边距</span>' : ''}
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button id="pptx-zoom-out" title="缩小" style="background:#f8f9fa;border:1px solid #dadce0;color:#1f1f1f;padding:4px 9px;border-radius:4px;cursor:pointer;font-size:14px;">−</button>
          <span id="pptx-zoom-level" style="min-width:44px;text-align:center;font-size:12px;color:#3c4043;">100%</span>
          <button id="pptx-zoom-in" title="放大" style="background:#f8f9fa;border:1px solid #dadce0;color:#1f1f1f;padding:4px 9px;border-radius:4px;cursor:pointer;font-size:14px;">＋</button>
          <button id="pptx-zoom-fit" title="适合窗口" style="background:#f8f9fa;border:1px solid #dadce0;color:#1f1f1f;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:12px;">适合</button>
          <span style="width:1px;height:20px;background:#3c4043;margin:0 4px;"></span>
          <button id="pptx-prev" style="background:#f8f9fa;border:1px solid #dadce0;color:#1f1f1f;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:12px;">◀ 上一页</button>
          <span id="pptx-page-info" style="font-size:12px;color:#5f6368;">第 <b style="color:#202124;" id="pptx-curr">1</b> / <span id="pptx-total">--</span> 页</span>
          <button id="pptx-next" style="background:#f8f9fa;border:1px solid #dadce0;color:#1f1f1f;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:12px;">下一页 ▶</button>
        </div>
      </div>
      <div id="pptx-stage" style="flex:1;background:#f0f2f5;overflow:auto;display:block;padding:24px;box-sizing:border-box;">
        <canvas id="pptx-main-canvas" style="display:block;margin:0 auto;box-shadow:0 8px 30px rgba(0,0,0,0.6);border-radius:4px;background:#ffffff;"></canvas>
      </div>
    `;

    const stage = host.querySelector('#pptx-stage');
    const canvas = host.querySelector('#pptx-main-canvas');
    const viewer = new PptxViewJS.PPTXViewer({ canvas, autoChartRerenderDelayMs: 0 });

    try {
      await viewer.loadFile(preview.buffer);
      if (!host.isConnected) { viewer.destroy?.(); return; }
      const slideSize = viewer.presentation?.slideSize || {cx: 16, cy: 9};
      const aspect = (Number(slideSize.cx) > 0 && Number(slideSize.cy) > 0)
        ? Number(slideSize.cx) / Number(slideSize.cy) : 16 / 9;
      let fitWidth = 960;
      let fitHeight = fitWidth / aspect;
      let zoom = 1;
      let renderToken = 0;
      const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      const measureFit = () => {
        const availableWidth = Math.max(320, stage.clientWidth - 48);
        const availableHeight = Math.max(240, stage.clientHeight - 48);
        fitWidth = Math.max(320, Math.min(availableWidth, availableHeight * aspect));
        fitHeight = fitWidth / aspect;
      };
      const setZoomLabel = () => {
        host.querySelector('#pptx-zoom-level').innerText = `${Math.round(zoom * 100)}%`;
      };
      const renderZoom = async (nextZoom) => {
        zoom = Math.max(0.75, Math.min(3, nextZoom));
        const logicalWidth = Math.round(fitWidth * zoom);
        const logicalHeight = Math.round(fitHeight * zoom);
        canvas.style.width = `${logicalWidth}px`;
        canvas.style.height = `${logicalHeight}px`;
        canvas.width = Math.max(1, Math.round(logicalWidth * dpr));
        canvas.height = Math.max(1, Math.round(logicalHeight * dpr));
        setZoomLabel();
        const token = ++renderToken;
        await viewer.render(canvas);
        if (token !== renderToken) return;
      };
      measureFit();
      await renderZoom(1);

      const count = viewer.getSlideCount();
      host.querySelector('#pptx-total').innerText = count;
      const notifySlide=()=>{
        const index=viewer.getCurrentSlideIndex();
        host.querySelector('#pptx-curr').innerText=index+1;
        host.dispatchEvent(new CustomEvent('agcf-slide-changed',{detail:{index}}));
      };
      const moveSlide=async move=>{
        await move();
        await renderZoom(zoom);
        notifySlide();
      };
      host.__agcfSlides={
        count,
        jump:index=>moveSlide(()=>viewer.goToSlide(index)),
      };
      host.querySelector('#pptx-prev').onclick=()=>moveSlide(()=>viewer.previousSlide());
      host.querySelector('#pptx-next').onclick=()=>moveSlide(()=>viewer.nextSlide());
      host.querySelector('#pptx-zoom-in').onclick = () => renderZoom(zoom * 1.25);
      host.querySelector('#pptx-zoom-out').onclick = () => renderZoom(zoom / 1.25);
      host.querySelector('#pptx-zoom-fit').onclick = () => { measureFit(); renderZoom(1); };
      stage.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        renderZoom(zoom * (e.deltaY < 0 ? 1.1 : 0.9));
      }, {passive:false});
      const resizeObserver = new ResizeObserver(() => {
        if (zoom === 1) { measureFit(); renderZoom(1); }
      });
      resizeObserver.observe(stage);

      // Keyboard arrow shortcuts
      const handleKeyDown = async (e) => {
        if (!host.isConnected) {
          window.removeEventListener('keydown', handleKeyDown);
          return;
        }
        if (!host.contains(document.activeElement) && !host.getRootNode().activeElement?.closest?.('[data-agcf-office]')) return;
        if (e.key === '+' || e.key === '=') {
          e.preventDefault(); renderZoom(zoom * 1.25);
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault(); renderZoom(zoom / 1.25);
        } else if (e.key === '0') {
          e.preventDefault(); measureFit(); renderZoom(1);
        } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          await moveSlide(()=>viewer.nextSlide());
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          await moveSlide(()=>viewer.previousSlide());
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      host.__agPreviewCleanup = () => { resizeObserver.disconnect(); window.removeEventListener('keydown', handleKeyDown); viewer.destroy?.(); };
    } catch (err) {
      if (canvas.parentElement) canvas.parentElement.innerHTML = `<div style="color:#f28b82;padding:20px;">渲染幻灯片出错: ${escapeHtml(err.message)}</div>`;
    }
  }


  // PDF reading lives in the isolated Sidecar PDF.js view.
  window.__antigravityActiveFilePath = getActiveFilePath;

  function findMainContentRoot() {
    const fileRegion = document.querySelector('[role="region"][aria-label="File Viewer"]');
    if (fileRegion) {
      const splitCandidates = fileRegion.querySelectorAll('div[style*="container-type"], div.relative.flex.w-full.h-full');
      for (const sc of splitCandidates) {
        if (sc.children.length >= 2) {
          return sc.children[0];
        }
      }

      const firstChild = fileRegion.firstElementChild;
      if (firstChild && firstChild.firstElementChild) {
        const sc = firstChild.firstElementChild;
        if (sc.children && sc.children.length >= 2) {
          return sc.children[0];
        }
      }

      const codeArea = fileRegion.querySelector('.code-line')?.closest('.relative.h-full.w-full') ||
                       fileRegion.querySelector('.relative.h-full.w-full');
      if (codeArea) return codeArea;

      return fileRegion;
    }

    return document.querySelector('.file-viewer-root') ||
           document.querySelector('.flex.flex-col.w-full.h-full.outline-none > .flex-1');
  }

  // --- Master Router Function ---
  async function checkAndRoute() {
    if(document.hidden || window.__agcfWorkbench?.isOpen?.()) return;
    const filePath = getActiveFilePath();
    const ext = getFileExt(filePath);

    if (!filePath || !isOfficeOrData(ext)) {
      if (_lastMountedPath !== null) {
        unmountOfficeHost();
      }
      return;
    }

    const root = findMainContentRoot();
    if (!root) return;

    if (_lastMountedPath?.toLowerCase() === filePath.toLowerCase() && document.getElementById('antigravity-office-host')) {
      return; // Already cleanly mounted
    }

    console.log(`[OfficeRouter] Mounting ${ext.toUpperCase()} view for:`, filePath);
    _lastMountedPath = filePath;
    const host = createOrGetHost(root);
    try {
      if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'ods' || ext === 'csv' || ext === 'tsv') {
        await renderSpreadsheet(host, filePath, ext);
      } else if (ext === 'docx') {
        await renderDocx(host, filePath);
      } else if (ext === 'pptx') {
        await renderPptx(host, filePath);

      }
    } catch (error) {
      if (!routerDisposed && filePath === _lastMountedPath) {
        host.innerHTML = `<div style="padding:20px;color:#d93025;">无法加载预览：${escapeHtml(error.message)}</div>`;
      }
    }
  }

  window.__agcfOfficePreview = async (host, path) => {
    const ext = getFileExt(path);
    if (!isOfficeOrData(ext)) throw Error('此格式使用原生查看器。');
    if (['xlsx','xls','xlsm','ods','csv','tsv'].includes(ext)) await renderSpreadsheet(host,path,ext);
    else if (ext === 'docx') await renderDocx(host,path);
    else if (ext === 'pptx') await renderPptx(host,path);
    return () => host.__agPreviewCleanup?.();
  };

  if(window.__agcfEmbedded){window.__antigravityOfficeRouterCleanup=()=>{delete window.__agcfOfficePreview;};return;}

  // Intercept history navigation
  let routeTimer = null;
  let routerDisposed = false;
  function scheduleRoute(delay=80) {
    if (routerDisposed || routeTimer!==null) return;
    routeTimer=setTimeout(()=>{routeTimer=null;if(!routerDisposed)checkAndRoute();},delay);
  }
  const origPush = history.pushState;
  const patchedPush = function() {
    origPush.apply(this, arguments);
    scheduleRoute(20);
  };
  history.pushState=patchedPush;
  const origReplace = history.replaceState;
  const patchedReplace = function() {
    origReplace.apply(this, arguments);
    scheduleRoute(20);
  };
  history.replaceState=patchedReplace;
  const onPopState=()=>scheduleRoute(20);
  window.addEventListener('popstate', onPopState);

  // MutationObserver for DOM changes
  const observer = new MutationObserver(records => {
    // Page canvases/text layers and the translation bar cannot change the
    // active file. Do not rescan React fibers for thousands of internal nodes.
    if (records.some(record=>!record.target.closest?.('#antigravity-office-host, #ag-pdf-engine-styles'))) scheduleRoute();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // Fallback periodic poller (500ms)
  const pollTimer = setInterval(()=>scheduleRoute(), 1000);

  // Initial check
  checkAndRoute();

  window.__antigravityOfficeRouterCleanup = () => {
    delete window.__agcfOfficePreview;
    routerDisposed=true;
    if (routeTimer!==null) clearTimeout(routeTimer);
    if (history.pushState===patchedPush) history.pushState=origPush;
    if (history.replaceState===patchedReplace) history.replaceState=origReplace;
    window.removeEventListener('popstate',onPopState);
    if(window.__antigravityActiveFilePath===getActiveFilePath)delete window.__antigravityActiveFilePath;
    observer.disconnect();
    clearInterval(pollTimer);
    unmountOfficeHost();
    const oldStyles = document.getElementById('ag-pdf-engine-styles');
    if (oldStyles) oldStyles.remove();
  };
})();
