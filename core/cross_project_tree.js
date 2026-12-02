/* Browse registered project folders without changing the active conversation. */
(() => {
  const previousState=window.__agcfTreeState;
  const previousOpen = previousState?.open ?? (document.querySelector('.ag-floating-files-drawer')?.hidden === false);
  window.__agCrossProjectTreeCleanup?.();
  const api = window.antigravityFS;
  if (!api?.listNavigationRoots || !api?.readDirEntries) return;

  const style = document.createElement('style');
  style.id = 'ag-cross-project-tree-style';
  style.textContent = `
    .ag-nav-panel{position:relative;display:flex;flex-direction:column;min-height:0;padding:0 10px;gap:8px;font:13px system-ui;color:var(--foreground)}
    .ag-nav-controls{display:flex;gap:4px;align-items:center}
    .ag-nav-controls button,.ag-nav-menu button,.ag-nav-row{border:0;background:transparent;color:inherit;cursor:pointer;border-radius:6px;text-align:left}
    .ag-nav-controls button{padding:5px 7px;background:var(--secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ag-nav-controls .ag-nav-location{flex:1;min-width:0}
    .ag-nav-controls button:hover,.ag-nav-menu button:hover,.ag-nav-row:hover{background:var(--secondary)}
    .ag-nav-menu{position:absolute;top:29px;left:8px;right:8px;z-index:30;max-height:280px;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--background);box-shadow:0 8px 24px #0003;padding:4px}
    .ag-nav-menu button{display:block;width:100%;padding:6px 8px}
    .ag-nav-menu small{display:block;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ag-nav-search{display:flex;gap:4px}
    .ag-nav-search input{min-width:0;flex:1;padding:5px 7px;border:1px solid var(--border);border-radius:6px;background:var(--background);color:var(--foreground)}
    .ag-nav-search select{max-width:90px;border:1px solid var(--border);border-radius:6px;background:var(--background);color:var(--foreground)}
    .ag-nav-tree{min-height:0;overflow:auto;flex:1;border-top:1px solid var(--border);padding-top:5px}
    .ag-nav-row{content-visibility:auto;contain-intrinsic-size:auto 32px;display:flex;align-items:center;gap:7px;width:100%;padding:5px 8px;min-width:0;min-height:32px}
    .ag-nav-row:focus-visible,.ag-floating-files-toggle:focus-visible,.ag-floating-files-close:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
    .ag-nav-row img{width:16px;height:16px;flex:none;pointer-events:none}
    .ag-nav-row .ag-nav-chevron{width:10px;flex:none;color:var(--muted-foreground);font-size:11px}
    .ag-nav-row .ag-nav-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ag-nav-children{margin-left:15px;padding-left:11px;border-left:1px solid var(--border)}
    .ag-nav-status{padding:8px;color:var(--muted-foreground)}
    .ag-floating-files{position:fixed;z-index:45;width:44px;height:44px;pointer-events:none}
    .ag-floating-files-toggle{position:relative;z-index:1;pointer-events:auto;width:44px;height:44px;display:grid;place-items:center;border:1px solid var(--border);border-radius:13px;background:var(--background);color:var(--foreground);box-shadow:0 5px 18px #0002;cursor:grab;touch-action:none}
    .ag-floating-files-toggle:active{cursor:grabbing}
    .ag-floating-files-toggle img{width:22px;height:22px;pointer-events:none}
    .ag-floating-files-drawer{position:absolute;display:flex;flex-direction:column;width:min(360px,calc(100vw - 24px));height:min(620px,calc(100vh - 24px));min-height:0;padding:10px 0;border:1px solid var(--border);border-radius:12px;background:var(--background);box-shadow:0 12px 36px #0003;pointer-events:auto}
    .ag-floating-files-drawer[hidden]{display:none}
    .ag-floating-files-heading{display:flex;align-items:center;justify-content:space-between;padding:2px 12px 10px;font-size:13px;font-weight:600}
    .ag-floating-files-hint{padding:0 12px 9px;color:var(--muted-foreground);font-size:11px}
    .ag-floating-files-close{border:0;background:transparent;color:var(--muted-foreground);border-radius:5px;cursor:pointer;font-size:20px;line-height:1}
    .ag-floating-files-drawer .ag-nav-panel{flex:1;min-height:0}
  `;
  document.head.appendChild(style);

  const panel = document.createElement('div');
  panel.className = 'ag-nav-panel';
    panel.innerHTML = '<div class="ag-nav-controls"><button class="ag-nav-location" type="button" aria-label="选择项目或目录">当前位置 ▾</button><button class="ag-nav-up" type="button" title="上级目录">↑</button></div><div class="ag-nav-menu" hidden></div><div class="ag-nav-search"><input type="search" placeholder="搜索文件" aria-label="搜索文件"><select aria-label="搜索范围"><option value="current">当前项目/目录</option><option value="all-projects">所有项目</option></select></div><div class="ag-nav-tree" role="tree"></div>';
  const actions = document.createElement('div');
  actions.className = 'ag-nav-controls';
  const preview = document.createElement('button'); preview.type='button'; preview.textContent='文件预览';
  preview.onclick=()=>window.__agcfWorkbench?.openFile(selected?.path || navigation.home);
  const historyButton = document.createElement('button'); historyButton.type='button'; historyButton.textContent='Git 记录';
  historyButton.onclick=()=>window.__agcfWorkbench?.openGit(selected?.path || navigation.home);
  const refreshButton = document.createElement('button'); refreshButton.type='button'; refreshButton.textContent='刷新';
  refreshButton.onclick=()=>{directoryCache.clear();if(selected)select(selected.path,selected.name);};
  const pdfButton=document.createElement('button');pdfButton.type='button';pdfButton.textContent='PDF 标注';pdfButton.onclick=()=>{const active=window.__antigravityActiveFilePath?.();window.__agcfWorkbench?.openPdf(/\.pdf$/i.test(active||'')?active:lastOpenedPdf||selected?.path||navigation.home);};
  actions.append(preview,historyButton,pdfButton,refreshButton); panel.prepend(actions);
  const locationButton = panel.querySelector('.ag-nav-location');
  const upButton = panel.querySelector('.ag-nav-up');
  const menu = panel.querySelector('.ag-nav-menu');
  const searchInput = panel.querySelector('input');
  const scopeSelect = panel.querySelector('select');
  const tree = panel.querySelector('.ag-nav-tree');
  const host = document.createElement('div');
  host.className = 'ag-floating-files';
  host.innerHTML = '<button type="button" class="ag-floating-files-toggle" aria-label="打开文件树" aria-expanded="false" title="文件树 · 拖动图标可移动"><img src="/symbols-icons/icons/folders/folder.svg" alt=""></button><div class="ag-floating-files-drawer" hidden><div class="ag-floating-files-heading"><span>文件树</span><button type="button" class="ag-floating-files-close" aria-label="收起文件树">×</button></div><div class="ag-floating-files-hint"></div></div>';
  const toggle = host.querySelector('.ag-floating-files-toggle');
  const drawer = host.querySelector('.ag-floating-files-drawer');
  const hint = host.querySelector('.ag-floating-files-hint');
  let navigation = {home: '', projects: []};
  let selected = null;
  let lastOpenedPdf=previousState?.lastOpenedPdf||'';
  let routeKey = '';
  let searchTimer = null;
  let activeSearch = null;
  let generation = 0;
  let attachTimer = null;
  let positionFrame = null;
  let needsRender = true;
  let navigationPromise = null;
  const directoryCache = new Map();
  const metrics = {layoutFrames:0,directoryRequests:0,renderedRows:0,attachChecks:0};
  window.__agcfTreeMetrics = metrics;
  let disposed = false;

  const projectId = () => new URL(location.href).searchParams.get('project') || '';
  if(previousState?.project===projectId())selected=previousState.selected || null;
  const defaultFolder = () => {
    const project = navigation.projects.find(item => item.id === projectId());
    const folder = project?.folders[0];
    return folder ? {path: folder.path, name: project.name + ' / ' + folder.name} :
      navigation.home ? {path: navigation.home, name: '主目录'} : null;
  };
  const folderName = value => value.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || value;
  const parentPath = value => {
    const separator = /^[a-z]:\\/i.test(value) ? '\\' : '/';
    const normalized = value.replaceAll('\\', '/');
    const parent = normalized.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
    const rooted = /^[a-z]:$/i.test(parent) ? parent + '/' : parent;
    return separator === '\\' ? rooted.replaceAll('/', '\\') : rooted;
  };

  const positionKey = 'ag-floating-files-position';
  let savedPosition = null;
  try { savedPosition = JSON.parse(localStorage.getItem(positionKey)); } catch (_) {}
  let position = {x: Number(savedPosition?.x) || innerWidth - 64, y: Number(savedPosition?.y) || 94};
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  function place() {
    position.x = clamp(position.x, 12, Math.max(12, innerWidth - 56));
    position.y = clamp(position.y, 12, Math.max(12, innerHeight - 56));
    metrics.layoutFrames++;
    host.style.left = '0'; host.style.top = '0';
    host.style.transform = `translate3d(${position.x}px,${position.y}px,0)`;
    if (drawer.hidden) return;
    const width = Math.min(360, innerWidth - 24);
    const height = Math.min(620, innerHeight - 24);
    drawer.style.left = `${clamp(position.x + 44 - width, 12, Math.max(12, innerWidth - width - 12)) - position.x}px`;
    drawer.style.top = `${clamp(position.y + 50, 12, Math.max(12, innerHeight - height - 12)) - position.y}px`;
  }
  const schedulePlace = () => { if (positionFrame === null) positionFrame = requestAnimationFrame(() => { positionFrame=null;if(!disposed)place(); }); };
  let dragging = null;
  let suppressClick = false;
  toggle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    dragging = {id: event.pointerId, x: event.clientX, y: event.clientY, left: position.x, top: position.y, moved: false};
  });
  const onPointerMove = event => {
    if (!dragging || event.pointerId !== dragging.id) return;
    const dx = event.clientX - dragging.x, dy = event.clientY - dragging.y;
    if (Math.hypot(dx, dy) > 4) dragging.moved = true;
    if (!dragging.moved) return;
    position = {x: dragging.left + dx, y: dragging.top + dy};
    schedulePlace();
  };
  const onPointerUp = event => {
    if (!dragging || event.pointerId !== dragging.id) return;
    suppressClick = dragging.moved;
    if (suppressClick) setTimeout(() => { suppressClick = false; }, 0);
    if (dragging.moved) { place(); try { localStorage.setItem(positionKey, JSON.stringify(position)); } catch (_) {} }
    dragging = null;
  };
  addEventListener('pointermove', onPointerMove, true);
  addEventListener('pointerup', onPointerUp, true);
  addEventListener('pointercancel', onPointerUp, true);
  toggle.onclick = () => {
    if (suppressClick) { suppressClick = false; return; }
    drawer.hidden = !drawer.hidden;
    toggle.setAttribute('aria-expanded', String(!drawer.hidden));
    toggle.setAttribute('aria-label', drawer.hidden ? '打开文件树' : '收起文件树');
    place();
    if (!drawer.hidden) void activate();
    else { clearTimeout(searchTimer); menu.hidden=true; }
  };
  host.querySelector('.ag-floating-files-close').onclick = () => {
    drawer.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', '打开文件树');
    toggle.focus();
  };
  addEventListener('resize', schedulePlace);

  const iconFor = (name, directory, expanded = false) => {
    if (directory) return `/symbols-icons/icons/folders/${expanded ? 'folder-open' : 'folder'}.svg`;
    const ext = name.split('.').pop().toLowerCase();
    const icons = {md:'markdown',markdown:'markdown',pdf:'pdf',py:'python',doc:'docx',docx:'docx',xls:'xlsx',xlsx:'xlsx',csv:'csv',json:'json',png:'image',jpg:'image',jpeg:'image',svg:'image',webp:'image',js:'js',jsx:'js',ts:'ts',tsx:'ts',go:'code',rs:'code',c:'code',cpp:'code',java:'code',sh:'code',txt:'document'};
    return `/symbols-icons/icons/files/${icons[ext] || 'document'}.svg`;
  };

  function row(parent, name, subtitle, onClick, directory = false, expandable = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ag-nav-row';
    button.title = subtitle || name;
    const chevron = document.createElement('span');
    chevron.className = 'ag-nav-chevron';
    chevron.textContent = expandable ? '▸' : '';
    button.appendChild(chevron);
    const icon = document.createElement('img');
    icon.src = iconFor(name, directory);
    icon.alt = '';
    icon.draggable = false; icon.loading='lazy'; icon.decoding='async';
    button.appendChild(icon);
    const label = document.createElement('span');
    label.className = 'ag-nav-name';
    label.textContent = name;
    button.appendChild(label);
    if (expandable) button.setAttribute('aria-expanded', 'false');
    button.onclick = onClick;
    parent.appendChild(button);
    metrics.renderedRows++;
    return button;
  }

  function openFile(filePath) {
    if(/\.pdf$/i.test(filePath)&&window.__agcfWorkbench?.openPdf){lastOpenedPdf=filePath;window.__agcfWorkbench.openPdf(filePath);return;}
    const core = window.__antigravityToolkitCore;
    const open = core?.getOpenFileFn?.();
    if (!open || !core?.pathToCanonicalFileUri) {
      hint.textContent = '当前页面无法预览文件，请先进入一个对话。';
      return;
    }
    open(core.pathToCanonicalFileUri(filePath));
  }

  function enablePathDrag(button, filePath) {
    const uri = window.__antigravityToolkitCore?.pathToCanonicalFileUri?.(filePath);
    if (!uri) return;
    // Reuse the existing workspace drag dispatcher and its chat mention payload.
    button.setAttribute('role', 'treeitem');
    button.setAttribute('data-uri', uri);
    button.setAttribute('data-path', filePath);
    button.draggable = true;
    // PDF uses its own reader tab. Other files keep native open; Shift+click
    // requests the plugin viewer. Own this row click so it cannot reopen a
    // different native tab through a bubbling file-link handler.
    const originalClick=button.onclick;
    button.onclick=event=>{event.preventDefault();event.stopPropagation();if(event.shiftKey){window.__agcfWorkbench?.openFile(filePath);}else originalClick?.(event);};
    button.title = `${filePath}\n拖入聊天输入框以引用文件或目录\nShift + 单击：插件预览`;
  }

  async function readDirectory(dir) {
    const cached=directoryCache.get(dir);
    if(cached && (cached.pending || Date.now()-cached.created<1500))return cached.promise;
    metrics.directoryRequests++;
    const entry={created:Date.now(),pending:true,promise:null};
    entry.promise=api.readDirEntries(dir).then(value=>{entry.pending=false;entry.created=Date.now();return value;}).catch(error=>{if(directoryCache.get(dir)===entry)directoryCache.delete(dir);throw error;});
    directoryCache.delete(dir);directoryCache.set(dir,entry);
    while(directoryCache.size>32)directoryCache.delete(directoryCache.keys().next().value);
    return entry.promise;
  }
  function appendPaged(container, entries, makeRow, token) {
    let offset=0, more=null;
    const append=()=>{
      if(disposed||token!==generation||!container.isConnected)return;
      more?.remove();
      const fragment=document.createDocumentFragment(),end=Math.min(entries.length,offset+100);
      for(;offset<end;offset++)makeRow(fragment,entries[offset]);
      container.appendChild(fragment);
      if(offset<entries.length){more=document.createElement('button');more.type='button';more.className='ag-nav-row';more.textContent=`继续显示（剩余 ${entries.length-offset} 项）`;more.onclick=append;container.appendChild(more);}
    };
    append();
  }
  async function children(container, dir, depth, token) {
    if(drawer.hidden){needsRender=true;return;}
    const loading=document.createElement('div');loading.className='ag-nav-status';loading.textContent='正在读取目录…';container.appendChild(loading);
    let entries;
    try { entries = await readDirectory(dir); }
    catch (error) { if (token === generation) container.textContent = `无法读取目录：${error.message}`; return; }
    if (token !== generation || !container.isConnected || disposed) return;
    if(drawer.hidden){needsRender=true;return;}
    loading.remove();
    if (!entries.length) { const empty = document.createElement('div'); empty.className = 'ag-nav-status'; empty.textContent = '（空目录）'; container.appendChild(empty); }
    appendPaged(container,entries,(parent,entry)=>{
      const item = row(parent, entry.name, entry.path, () => {
        if (!entry.isDirectory) { openFile(entry.path); return; }
        const nested = item.nextElementSibling?.classList.contains('ag-nav-children') ? item.nextElementSibling : null;
        if (nested) { nested.hidden = !nested.hidden; item.setAttribute('aria-expanded', String(!nested.hidden)); item.querySelector('.ag-nav-chevron').textContent = nested.hidden ? '▸' : '▾'; item.querySelector('img').src = iconFor(entry.name, true, !nested.hidden); return; }
        const child = document.createElement('div');
        child.className = 'ag-nav-children';
        item.after(child);
        item.setAttribute('aria-expanded', 'true');
        item.querySelector('.ag-nav-chevron').textContent = '▾';
        item.querySelector('img').src = iconFor(entry.name, true, true);
        void children(child, entry.path, depth + 1, token);
      }, entry.isDirectory, entry.isDirectory);
      enablePathDrag(item, entry.path);
      if (entry.isDirectory) item.ondblclick = event => { event.preventDefault(); event.stopPropagation(); select(entry.path, entry.name); };
    },token);
  }

  function syncVisibility() {
    locationButton.textContent = (selected?.name || '选择目录') + ' ▾';
    locationButton.title = selected?.path || '选择浏览目录';
    upButton.disabled = !selected || parentPath(selected.path) === selected.path;
  }

  function select(dir, name) {
    if (!dir) {
      const fallback = defaultFolder();
      if (fallback) { dir = fallback.path; name = fallback.name; }
    }
    selected = dir ? {path: dir, name: name || folderName(dir)} : null;
    searchInput.value = '';
    menu.hidden = true;
    const token = ++generation;
    tree.replaceChildren();
    syncVisibility();
    needsRender=drawer.hidden;
    if (selected && !drawer.hidden) {
      enablePathDrag(row(tree, selected.name, selected.path, () => {}, true), selected.path);
      void children(tree, selected.path, 0, token);
    }
  }

  function rebuildMenu() {
    menu.replaceChildren();
    const option = (name, subtitle, onClick) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      if (subtitle) { const small = document.createElement('small'); small.textContent = subtitle; button.appendChild(small); }
      button.onclick = onClick;
      menu.appendChild(button);
    };
    option('当前项目目录', '浏览当前页面所选项目', () => select(null));
    option('主目录', navigation.home, () => select(navigation.home, '主目录'));
    const root = navigation.filesystemRoot || '/';
    option('文件系统根目录', root, () => select(root, root));
    for (const project of navigation.projects) {
      for (const folder of project.folders) {
        option(`${project.name} / ${folder.name}`, folder.path, () => select(folder.path, `${project.name} / ${folder.name}`));
      }
    }
  }

  async function search() {
    const query = searchInput.value.trim();
    const token = ++generation;
    tree.replaceChildren();
    syncVisibility();
    if (!query) { if (selected) select(selected.path, selected.name); return; }
    const all = scopeSelect.value === 'all-projects';
    const scope = all ? 'all-projects' : selected ? 'directory' : 'project';
    if(activeSearch)await activeSearch.catch(()=>{});
    if(token!==generation||drawer.hidden||disposed)return;
    const request=api.searchNavigationFiles(query, scope, selected?.path, projectId());
    activeSearch=request;
    const result=await request.catch(()=>null);
    if(activeSearch===request)activeSearch=null;
    if (token !== generation || drawer.hidden || disposed) {needsRender=true;return;}
    if (!result) { tree.textContent = '搜索失败'; return; }
    if (!result.items.length) { tree.textContent = '未找到匹配文件'; return; }
    appendPaged(tree,result.items,(parent,item)=>{
      const resultRow = row(parent, `${all && item.projectName ? item.projectName + ' / ' : ''}${item.name}`, item.path, () =>
        item.isDirectory ? select(item.path, item.name) : openFile(item.path), item.isDirectory);
      enablePathDrag(resultRow, item.path);
    },token);
    if (result.truncated) row(tree, '结果已截断，请输入更具体的名称', '', () => {});
  }

  locationButton.onclick = () => { rebuildMenu(); menu.hidden = !menu.hidden; };
  upButton.onclick = () => { if (selected) { const path = parentPath(selected.path); select(path, folderName(path)); } };
  searchInput.oninput = () => { generation++; needsRender=true; clearTimeout(searchTimer); searchTimer = setTimeout(() => void search(), 300); };
  scopeSelect.onchange = () => { if (searchInput.value.trim()) void search(); };

  function attach() {
    if (disposed) return;
    metrics.attachChecks++;
    const key = projectId();
    if (routeKey !== key && navigation.home) select(null);
    routeKey = key;
    if (!host.isConnected) document.body.appendChild(host);
    if (panel.parentElement !== drawer) drawer.appendChild(panel);
    if (!selected && navigation.home) select(null);
    if (drawer.hidden) return;
    const nextHint = document.querySelector('[data-lexical-editor="true"]') ? '拖动文件或目录到当前对话输入框' : '浏览文件；进入对话后可拖入输入框';
    if (hint.textContent !== nextHint) hint.textContent = nextHint;
  }

  async function activate() {
    attach();
    if(!navigationPromise)navigationPromise=api.listNavigationRoots().then(value=>{navigation=value;rebuildMenu();}).catch(error=>{navigationPromise=null;hint.textContent='项目列表加载失败，请重试打开。';throw error;});
    try{await navigationPromise;}catch{return;}
    if(disposed||drawer.hidden)return;
    if(needsRender||!selected){needsRender=false;if(searchInput.value.trim())void search();else select(selected?.path,selected?.name);}
  }

  // Only repair removal of our root. Chat streaming and our own rows do not
  // trigger a document-wide attachment scan.
  const observer = new MutationObserver(() => {
    if(host.isConnected || attachTimer!==null)return;
    attachTimer=setTimeout(()=>{attachTimer=null;attach();schedulePlace();},100);
  });
  observer.observe(document.body,{childList:true});
  const onRoute=()=>{if(document.hidden)return;const key=projectId();if(routeKey!==key){routeKey=key;selected=null;needsRender=true;if(!drawer.hidden)void activate();}};
  const poller=setInterval(onRoute,2000);
  addEventListener('popstate',onRoute);
  attach();place();
  if(previousOpen){drawer.hidden=false;toggle.setAttribute('aria-expanded','true');toggle.setAttribute('aria-label','收起文件树');place();void activate();}
  window.__agCrossProjectTreeCleanup = () => {
    window.__agcfTreeState={open:!drawer.hidden,project:projectId(),selected,lastOpenedPdf};
    disposed = true;
    observer.disconnect();
    clearInterval(poller);
    clearTimeout(attachTimer);
    clearTimeout(searchTimer);
    if(positionFrame!==null)cancelAnimationFrame(positionFrame);
    directoryCache.clear();
    delete window.__agcfTreeMetrics;
    panel.remove();
    host.remove();
    style.remove();
    removeEventListener('resize', schedulePlace);
    removeEventListener('popstate',onRoute);
    removeEventListener('pointermove', onPointerMove, true);
    removeEventListener('pointerup', onPointerUp, true);
    removeEventListener('pointercancel', onPointerUp, true);
  };
})();
