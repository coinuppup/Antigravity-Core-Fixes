/* Browse registered project folders without changing the active conversation. */
(() => {
  const previousDrawer=document.querySelector('.ag-floating-files-drawer');
  const previousOpen = previousDrawer ? !previousDrawer.hidden : !!window.__agcfTreeState?.open;
  window.__agCrossProjectTreeCleanup?.();
  const previousState=window.__agcfTreeState;
  const api = window.antigravityFS;
  if (!api?.listNavigationRoots || !api?.readDirEntries) return;

  const style = document.createElement('style');
  style.id = 'ag-cross-project-tree-style';
  style.textContent = `
    .ag-floating-files,.ag-floating-files *{box-sizing:border-box}
    .ag-nav-panel{position:relative;display:flex;flex-direction:column;min-height:0;padding:0 10px;gap:8px;font:13px system-ui;color:var(--foreground)}
    .ag-nav-controls{display:flex;gap:4px;align-items:center}
    .ag-nav-controls button,.ag-nav-menu button,.ag-nav-row{border:0;background:transparent;color:inherit;cursor:pointer;border-radius:6px;text-align:left;font:inherit}
    .ag-nav-controls>button{padding:5px 7px;background:var(--secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ag-nav-controls .ag-nav-location{flex:1;min-width:0}
    .ag-nav-actions-more{position:relative;margin-left:auto}
    .ag-nav-actions-more summary{list-style:none;cursor:pointer;border-radius:6px;padding:5px 7px;background:var(--secondary)}
    .ag-nav-actions-more summary::-webkit-details-marker{display:none}
    .ag-nav-actions-menu{position:absolute;top:100%;right:0;z-index:35;min-width:220px;padding:4px;border:1px solid var(--border);border-radius:8px;background:var(--background);box-shadow:0 8px 24px #0003}
    .ag-nav-actions-menu button{display:block;width:100%;padding:7px 8px;border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
    .ag-nav-actions-menu button:hover{background:var(--secondary)}
    .ag-nav-controls>button:hover,.ag-nav-menu button:hover,.ag-nav-row:hover{background:var(--secondary)}
    .ag-nav-controls button:disabled{color:var(--muted-foreground);cursor:default}
    .ag-nav-menu{position:absolute;top:100%;left:0;right:0;z-index:30;max-height:240px;overflow:auto;border:1px solid var(--border);border-radius:8px;background:var(--background);box-shadow:0 8px 24px #0003;padding:4px}
    .ag-nav-menu button{display:block;width:100%;padding:6px 8px}
    .ag-nav-menu .ag-nav-option{display:flex;align-items:center;gap:4px}
    .ag-nav-menu .ag-nav-option>button:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ag-nav-menu .ag-nav-remove{flex:none;width:28px;height:28px;padding:4px;color:var(--muted-foreground)}
    .ag-nav-remove svg,.ag-nav-add svg{width:16px;height:16px;display:block}
    .ag-nav-menu small{display:block;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ag-nav-search{display:flex;gap:4px}
    .ag-nav-search input{min-width:0;flex:1;padding:5px 7px;border:1px solid var(--border);border-radius:6px;background:var(--background);color:var(--foreground);font:inherit}
    .ag-nav-search select{max-width:90px;border:1px solid var(--border);border-radius:6px;background:var(--background);color:var(--foreground);font:inherit}
    .ag-nav-search input::placeholder{color:var(--muted-foreground);opacity:1}
    .ag-nav-menu,.ag-nav-tree{scrollbar-width:thin;scrollbar-color:var(--border) var(--background)}
    .ag-nav-tree{min-height:0;overflow:auto;flex:1;border-top:1px solid var(--border);padding-top:5px}
    .ag-nav-row{content-visibility:auto;contain-intrinsic-size:auto 29px;display:flex;align-items:center;gap:7px;width:100%;padding:4px 7px;min-width:0;min-height:29px}
    .ag-floating-files button:focus-visible,.ag-floating-files input:focus-visible,.ag-floating-files select:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}
    .ag-nav-row img{width:16px;height:16px;flex:none;pointer-events:none}
    .ag-nav-row .ag-nav-chevron{width:10px;flex:none;color:var(--muted-foreground);font-size:11px}
    .ag-nav-row .ag-nav-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ag-nav-children{margin-left:15px;padding-left:11px;border-left:1px solid var(--border)}
    .ag-nav-status{padding:8px;color:var(--muted-foreground)}
    .ag-floating-files{position:relative;flex:none;width:max-content;max-width:100%;margin:0 0 3px 6px;color:var(--foreground)}
    .ag-floating-files[hidden]{display:none}
    .ag-floating-files-toggle{display:flex;align-items:center;gap:5px;width:max-content;margin:0;padding:3px 6px;border:0;border-radius:5px;background:transparent;color:inherit;cursor:pointer;font:12px/17px system-ui}
    .ag-floating-files-toggle:hover{background:var(--secondary)}
    .ag-floating-files-toggle svg{width:15px;height:15px;flex:none;pointer-events:none}
    .ag-floating-files-drawer{position:fixed;inset:auto;margin:0;z-index:2147483004;box-sizing:border-box;display:flex;flex-direction:column;width:min(350px,calc(100vw - 16px));height:410px;min-height:0;padding:10px 0;border:1px solid var(--border);border-radius:12px;background:var(--background);color:var(--foreground);box-shadow:0 8px 30px #0003;font:13px/1.4 system-ui}
    .ag-floating-files-drawer[popover]:not(:popover-open){display:none}
    .ag-floating-files-drawer[hidden]{display:none}
    .ag-floating-files-heading{display:flex;flex-shrink:0;align-items:center;justify-content:space-between;padding:0 12px 6px;font-size:13px;font-weight:600}
    .ag-floating-files-hint{flex-shrink:0;padding:0 12px 9px;color:var(--muted-foreground);font-size:11px}
    .ag-floating-files-close{width:28px;height:26px;border:0;background:transparent;color:var(--muted-foreground);border-radius:5px;cursor:pointer;font-size:20px;line-height:1}
    .ag-floating-files-drawer .ag-nav-panel{flex:1;min-height:0}
  `;
  document.head.appendChild(style);

  const panel = document.createElement('div');
  panel.className = 'ag-nav-panel';
    panel.innerHTML = '<div class="ag-nav-controls"><button class="ag-nav-location" type="button" aria-label="选择项目或目录">当前位置 ▾</button><button class="ag-nav-up" type="button" title="上级目录">↑</button></div><div class="ag-nav-menu" hidden></div><div class="ag-nav-search"><input type="search" placeholder="搜索文件" aria-label="搜索文件"><select aria-label="搜索范围"><option value="current">当前项目/目录</option><option value="all-projects">所有项目</option></select></div><div class="ag-nav-tree" role="tree"></div>';
  const actions = document.createElement('div');
  actions.className = 'ag-nav-controls';
  const locateButton=document.createElement('button');locateButton.type='button';locateButton.innerHTML='<svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="5"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg>';locateButton.title='定位当前文件';locateButton.setAttribute('aria-label',locateButton.title);
  locateButton.onclick=async()=>{
    const path=window.__antigravityActiveFilePath?.();
    if(!path){hint.textContent='未能识别当前文件，请先激活文件标签。';return;}
    searchInput.value='';setMenuOpen(false);setOpen(true);
    const dir=parentPath(path);selected={path:dir,name:folderName(dir)};syncVisibility();
    const token=++generation;tree.replaceChildren();hint.textContent='正在定位…';
    try{const entries=await readDirectory(dir);if(disposed||token!==generation)return;
      const entry=entries.find(item=>item.path===path);if(!entry){hint.textContent='当前目录中未找到该文件。';return;}
      // Put the target first, including files beyond the first paged batch.
      const sorted=[entry,...entries.filter(item=>item.path!==path)];
      directoryCache.set(dir,{created:Date.now(),pending:false,promise:Promise.resolve(sorted)});
      await children(tree,dir,token);if(disposed||token!==generation)return;
      const target=[...tree.querySelectorAll('[data-path]')].find(item=>item.getAttribute('data-path')===path);if(!target)return;target.setAttribute('aria-selected','true');target.style.background='var(--secondary)';
      target.scrollIntoView({block:'center'});target.focus({preventScroll:true});hint.textContent='已定位：'+entry.name;
    }catch(error){hint.textContent='定位失败：'+error.message;}
  };
  const more = document.createElement('details');
  more.className = 'ag-nav-actions-more';
  more.innerHTML = '<summary aria-label="更多文件操作">更多</summary><div class="ag-nav-actions-menu"></div>';
  const moreMenu = more.querySelector('.ag-nav-actions-menu');
  const historyButton = document.createElement('button');historyButton.type='button';historyButton.textContent='查看所在仓库的提交记录';
  historyButton.onclick=()=>{more.open=false;if(!selected?.path){hint.textContent='请先选择目录。';return;}window.__agcfWorkbench?.openGit(selected.path);};
  const refreshButton = document.createElement('button');refreshButton.type='button';refreshButton.textContent='刷新当前目录';
  refreshButton.onclick=()=>{more.open=false;if(!selected?.path){hint.textContent='请先选择目录。';return;}directoryCache.clear();select(selected.path,selected.name);};
  moreMenu.append(historyButton,refreshButton);
  actions.append(locateButton,more);panel.prepend(actions);

  const locationButton = panel.querySelector('.ag-nav-location');
  const upButton = panel.querySelector('.ag-nav-up');
  const addButton=document.createElement('button');addButton.type='button';addButton.className='ag-nav-add';addButton.title='添加文件夹';addButton.setAttribute('aria-label',addButton.title);
  addButton.innerHTML='<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M10 4v12M4 10h12"/></svg>';
  upButton.after(addButton);
  const menu = panel.querySelector('.ag-nav-menu');
  locationButton.parentElement.style.position='relative';
  locationButton.parentElement.append(menu);
  const searchInput = panel.querySelector('input');
  const scopeSelect = panel.querySelector('select');
  const tree = panel.querySelector('.ag-nav-tree');
  const host = document.createElement('div');
  host.className = 'ag-floating-files';
  host.hidden = true;
  host.innerHTML = '<button type="button" class="ag-floating-files-toggle" aria-label="打开文件树" aria-haspopup="dialog" aria-controls="ag-project-files" aria-expanded="false" title="项目文件"><svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="M2 6V4.5A1.5 1.5 0 0 1 3.5 3h4l2 2H16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6z"/></svg><span>文件</span></button><div id="ag-project-files" class="ag-floating-files-drawer" role="dialog" aria-label="项目文件" hidden><div class="ag-floating-files-heading"><span>项目文件</span><button type="button" class="ag-floating-files-close" aria-label="收起文件树">×</button></div><div class="ag-floating-files-hint"></div></div>';
  const toggle = host.querySelector('.ag-floating-files-toggle');
  const drawer = host.querySelector('.ag-floating-files-drawer');
  // Keep the anchored panel above native chat controls and ancestor clipping,
  // without introducing a modal backdrop or moving the launcher out of flow.
  if(typeof drawer.showPopover==='function')drawer.setAttribute('popover','manual');
  const hint = host.querySelector('.ag-floating-files-hint');
  let navigation = {home: '', projects: []};
  let selected = null;
  let routeKey = '';
  let searchTimer = null;
  let activeSearch = null;
  let generation = 0;
  let attachTimer = null;
  let positionFrame = null;
  let needsRender = true;
  let navigationPromise = null;
  const directoryCache = new Map();
  let disposed = false;
  const foldersKey='ag-project-files-folders';
  const maxSavedFolders=200;
  let customFolders=[],hiddenFolders=new Set();
  const validFolder=value=>typeof value==='string'&&value.length<=8192&&!/[\u0000-\u001f\u007f]/.test(value)&&(/^[a-z]:[\\/]/i.test(value)||value.startsWith('/'));
  try {
    const saved=JSON.parse(localStorage.getItem(foldersKey));
    customFolders=Array.isArray(saved?.custom)?[...new Set(saved.custom.filter(validFolder))].slice(-maxSavedFolders):[];
    hiddenFolders=new Set(Array.isArray(saved?.hidden)?saved.hidden.filter(validFolder).slice(-maxSavedFolders):[]);
  } catch (_) {}
  function saveFolders(){
    hiddenFolders=new Set([...hiddenFolders].slice(-maxSavedFolders));
    try{localStorage.setItem(foldersKey,JSON.stringify({custom:customFolders,hidden:[...hiddenFolders]}));}
    catch{hint.textContent='目录已更新，但此窗口无法保存列表设置。';}
  }

  const projectId = () => new URL(location.href).searchParams.get('project') || '';
  if(previousState?.project===projectId())selected=previousState.selected || null;
  const defaultFolder = () => {
    const project = navigation.projects.find(item => item.id === projectId());
    const folder = project?.folders.find(item=>!hiddenFolders.has(item.path));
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

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  function place() {
    if (drawer.hidden || host.hidden || !host.isConnected) return;
    const anchor = toggle.getBoundingClientRect();
    const width = Math.min(350, innerWidth - 16);
    const above = Math.max(0, anchor.top - 13);
    const below = Math.max(0, innerHeight - host.getBoundingClientRect().bottom - 13);
    const overlay = Math.max(above, below) < 210;
    const useBelow = above < 210 && below > above;
    const height = Math.max(0, Math.min(410, overlay ? innerHeight - 16 : useBelow ? below : above));
    drawer.style.height = height + 'px';
    drawer.style.left = clamp(anchor.left, 8, innerWidth - width - 8) + 'px';
    drawer.style.top = (overlay ? 8 : useBelow ? host.getBoundingClientRect().bottom + 5 : anchor.top - height - 5) + 'px';
    if(!menu.hidden){
      const bottom=Math.min(innerHeight-8,drawer.getBoundingClientRect().bottom-8);
      menu.style.maxHeight=Math.max(0,Math.min(240,bottom-menu.parentElement.getBoundingClientRect().bottom))+'px';
    }
  }
  const schedulePlace = () => { if (positionFrame === null) positionFrame = requestAnimationFrame(() => { positionFrame=null;if(!disposed)place(); }); };
  function setMenuOpen(open){
    menu.hidden=!open;
    locationButton.setAttribute('aria-expanded',String(open));
    if(open)place();
  }
  function setOpen(open, focus = false) {
    open=!!open&&host.isConnected&&!host.hidden;
    drawer.hidden = !open;
    if(drawer.hasAttribute('popover')&&drawer.isConnected){
      const shown=drawer.matches(':popover-open');
      if(open&&!shown)drawer.showPopover();
      else if(!open&&shown)drawer.hidePopover();
    }
    toggle.setAttribute('aria-expanded', String(!drawer.hidden));
    toggle.setAttribute('aria-label', drawer.hidden ? '打开文件树' : '收起文件树');
    place();
    if (!drawer.hidden) void activate();
    else { clearTimeout(searchTimer); setMenuOpen(false); }
    if (focus) (open ? searchInput : toggle).focus({preventScroll:true});
  }
  toggle.onclick = () => setOpen(drawer.hidden, true);
  host.querySelector('.ag-floating-files-close').onclick = () => setOpen(false, true);
  const onKeyDown = event => {if (!drawer.hidden && event.key === 'Escape') {event.preventDefault();event.stopPropagation();setOpen(false,true);}};
  const onOutsidePointer = event => {if (!drawer.hidden && !event.composedPath().includes(host)) setOpen(false);};
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('pointerdown', onOutsidePointer, true);
  addEventListener('resize', schedulePlace);
  addEventListener('scroll', schedulePlace, true);
  const resize = new ResizeObserver(schedulePlace);
  resize.observe(host);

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
    return button;
  }

  function openFile(filePath) {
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
    // Every row has one opening path. Alternative readers live in the current file view.
    const originalClick=button.onclick;
    button.onclick=event=>{event.preventDefault();event.stopPropagation();originalClick?.(event);};
    button.title = `${filePath}\n拖入聊天输入框以引用文件或目录`;
  }

  async function readDirectory(dir) {
    const cached=directoryCache.get(dir);
    if(cached && (cached.pending || Date.now()-cached.created<1500))return cached.promise;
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
  async function children(container, dir, token) {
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
        void children(child, entry.path, token);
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
    clearTimeout(searchTimer);
    if (!dir) {
      const fallback = defaultFolder();
      if (fallback) { dir = fallback.path; name = fallback.name; }
    }
    selected = dir ? {path: dir, name: name || folderName(dir)} : null;
    searchInput.value = '';
    setMenuOpen(false);
    const token = ++generation;
    tree.replaceChildren();
    syncVisibility();
    needsRender=drawer.hidden;
    if (selected && !drawer.hidden) {
      enablePathDrag(row(tree, selected.name, selected.path, () => {}, true), selected.path);
      void children(tree, selected.path, token);
    }
  }

  function rebuildMenu() {
    menu.replaceChildren();
    const option = (name, subtitle, onClick, removablePath='') => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.title = subtitle || name;
      if (subtitle) { const small = document.createElement('small'); small.textContent = subtitle; button.appendChild(small); }
      button.onclick = onClick;
      if(!removablePath){menu.appendChild(button);return;}
      const item=document.createElement('div');item.className='ag-nav-option';item.append(button);
      const remove=document.createElement('button');remove.type='button';remove.className='ag-nav-remove';remove.title=`从列表移除 ${name}（保留磁盘文件）`;remove.setAttribute('aria-label',remove.title);
      remove.innerHTML='<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="m5 5 10 10M15 5 5 15"/></svg>';
      remove.onclick=()=>{
        customFolders=customFolders.filter(path=>path!==removablePath);
        if(navigation.projects.some(project=>project.folders.some(folder=>folder.path===removablePath)))hiddenFolders.add(removablePath);
        else hiddenFolders.delete(removablePath);
        saveFolders();
        if(selected?.path===removablePath)select(null);
        rebuildMenu();setMenuOpen(true);
        menu.querySelector('button')?.focus({preventScroll:true});
      };
      item.append(remove);menu.append(item);
    };
    option('当前项目目录', '浏览当前页面所选项目', () => select(null));
    option('主目录', navigation.home, () => select(navigation.home, '主目录'));
    const root = navigation.filesystemRoot || '/';
    option('文件系统根目录', root, () => select(root, root));
    const seen=new Set();
    for (const project of navigation.projects) {
      for (const folder of project.folders) {
        if(hiddenFolders.has(folder.path)||seen.has(folder.path))continue;
        seen.add(folder.path);
        option(`${project.name} / ${folder.name}`, folder.path, () => select(folder.path, `${project.name} / ${folder.name}`),folder.path);
      }
    }
    for(const path of customFolders){if(hiddenFolders.has(path)||seen.has(path))continue;seen.add(path);option(folderName(path),path,()=>select(path,folderName(path)),path);}
    if(hiddenFolders.size)option('恢复已移除的项目目录','重新显示原有项目，不修改磁盘文件',()=>{hiddenFolders.clear();saveFolders();rebuildMenu();setMenuOpen(true);locationButton.focus({preventScroll:true});});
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
    if (token !== generation || disposed) return;
    if (drawer.hidden) {needsRender=true;return;}
    needsRender=false;
    if (!result) { tree.textContent = '搜索失败'; return; }
    if (!result.items.length) { tree.textContent = '未找到匹配文件'; return; }
    appendPaged(tree,result.items,(parent,item)=>{
      const resultRow = row(parent, `${all && item.projectName ? item.projectName + ' / ' : ''}${item.name}`, item.path, () =>
        item.isDirectory ? select(item.path, item.name) : openFile(item.path), item.isDirectory);
      enablePathDrag(resultRow, item.path);
    },token);
    if (result.truncated) row(tree, '结果已截断，请输入更具体的名称', '', () => {});
  }

  locationButton.setAttribute('aria-expanded','false');
  locationButton.onclick = () => { rebuildMenu(); setMenuOpen(menu.hidden); };
  addButton.onclick=async()=>{
    if(!api.chooseNavigationFolder){hint.textContent='请重新加载 Core Fixes 插件后再添加文件夹。';return;}
    const owner=location.pathname+location.search;
    addButton.disabled=true;
    try{
      const path=await api.chooseNavigationFolder();
      if(disposed||!path)return;
      if(!validFolder(path))throw Error('请选择本地文件夹');
      hiddenFolders.delete(path);
      if(!customFolders.includes(path))customFolders=[...customFolders,path].slice(-maxSavedFolders);
      saveFolders();rebuildMenu();
      if(owner===location.pathname+location.search)select(path,folderName(path));
      else hint.textContent='文件夹已添加，可在目录下拉中选择。';
    }catch(error){if(!disposed)hint.textContent=`无法添加文件夹：${error.message}`;}
    finally{if(!disposed)addButton.disabled=false;}
  };
  upButton.onclick = () => { if (selected) { const path = parentPath(selected.path); select(path, folderName(path)); } };
  searchInput.oninput = () => { generation++; needsRender=true; clearTimeout(searchTimer); searchTimer = setTimeout(() => void search(), 300); };
  scopeSelect.onchange = () => { if (searchInput.value.trim()) void search(); };

  function composerRoot() {
    for (const editor of document.querySelectorAll('[id="antigravity.agentSidePanelInputBox"], [data-lexical-editor="true"], .chat-input-container')) {
      if (editor.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
      const rect = editor.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight || getComputedStyle(editor).visibility === 'hidden') continue;
      return editor.closest('[id="antigravity.agentSidePanelInputBox"], .chat-input-container, form') || editor.parentElement;
    }
    return null;
  }

  function attach() {
    if (disposed) return;
    const key = projectId();
    if (routeKey !== key && navigation.home) select(null);
    routeKey = key;
    const composer = composerRoot();
    if (!composer?.parentElement) {
      host.hidden = true;
      if (!drawer.hidden) setOpen(false);
      host.remove();
      return;
    }
    host.hidden = false;
    if (host.parentElement !== composer.parentElement || host.nextElementSibling !== composer) composer.before(host);
    if (panel.parentElement !== drawer) drawer.appendChild(panel);
    // Removing/reparenting a composer dismisses its top-layer popover. Restore
    // it after mounting so the open state and visible panel stay in sync.
    if(!drawer.hidden&&drawer.hasAttribute('popover')&&!drawer.matches(':popover-open'))drawer.showPopover();
    if (!selected && navigation.home) select(null);
    if (drawer.hidden) return;
    const nextHint = document.querySelector('[data-lexical-editor="true"]') ? '拖动文件或目录到当前对话输入框' : '浏览文件；进入对话后可拖入输入框';
    if (hint.textContent !== nextHint) hint.textContent = nextHint;
  }

  async function activate() {
    attach();
    if(disposed||drawer.hidden||host.hidden)return;
    if(!navigationPromise)navigationPromise=api.listNavigationRoots().then(value=>{navigation=value;rebuildMenu();}).catch(error=>{navigationPromise=null;hint.textContent='项目列表加载失败，请重试打开。';throw error;});
    try{await navigationPromise;}catch{return;}
    if(disposed||drawer.hidden)return;
    if(needsRender||!selected){needsRender=false;if(searchInput.value.trim())void search();else select(selected?.path,selected?.name);}
  }

  // Only repair a removed/hidden composer mount. The subtree observation also
  // handles SPA navigation to the first conversation, without rescanning on
  // chat streaming or on our own directory rows.
  const observer = new MutationObserver(() => {
    if((host.isConnected && !host.closest('[hidden], [inert], [aria-hidden="true"]')) || attachTimer!==null)return;
    attachTimer=setTimeout(()=>{attachTimer=null;attach();schedulePlace();},100);
  });
  observer.observe(document.body,{childList:true,subtree:true});
  const onRoute=()=>{if(document.hidden)return;const composer=composerRoot();if(routeKey!==projectId()||!composer||host.nextElementSibling!==composer||host.hidden)attach();if(!drawer.hidden)schedulePlace();};
  const poller=setInterval(onRoute,2000);
  addEventListener('popstate',onRoute);
  attach();place();
  if(previousOpen && !host.hidden)setOpen(true);
  window.__agCrossProjectTreeCleanup = () => {
    window.__agcfTreeState={open:!drawer.hidden,project:projectId(),selected};
    disposed = true;
    observer.disconnect();
    resize.disconnect();
    clearInterval(poller);
    clearTimeout(attachTimer);
    clearTimeout(searchTimer);
    if(positionFrame!==null)cancelAnimationFrame(positionFrame);
    directoryCache.clear();
    panel.remove();
    host.remove();
    style.remove();
    removeEventListener('resize', schedulePlace);
    removeEventListener('scroll', schedulePlace, true);
    removeEventListener('popstate',onRoute);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('pointerdown', onOutsidePointer, true);
  };
})();

/* Core Fixes native file handoff, PDF routing, and Workspaces reveal. */
(()=>{
 window.__agcfPdfIntegrationCleanup?.();const api=window.antigravityFS;if(!api?.readerIntegrationState)return;
 let disposed=false,busy=false,locating=false,lastAttempt='',settings={defaultPdfReader:'native',showFileLocator:true},nativeOverrides=new Set();
 const injected=new Set(),style=document.createElement('style');style.textContent='.agcf-reader-switch{position:absolute;top:8px;right:12px;z-index:40;display:flex;align-items:center;gap:2px;padding:2px;background:var(--background,#fff);border:1px solid var(--border,#ddd);border-radius:6px;font:12px system-ui}.agcf-reader-switch button,.agcf-native-locate{border:0;background:transparent;color:var(--foreground,#333);font:inherit;border-radius:4px;padding:4px 7px;cursor:pointer}.agcf-reader-switch button:hover,.agcf-native-locate:hover{background:var(--secondary,#eee)}.agcf-reader-switch button[aria-pressed=true]{background:var(--secondary,#eee)}.agcf-file-located{outline:2px solid var(--ring,#5174bd);outline-offset:-2px;background:var(--secondary,#eee)!important}';document.head.append(style);
 style.textContent += `
 .agcf-native-workbench{display:inline-grid;place-items:center;flex:0 0 28px;width:28px;height:28px;margin-inline:4px;padding:0;color:inherit;border:0;border-radius:5px;background:transparent;cursor:pointer}
 .agcf-native-workbench-row{display:flex;justify-content:flex-end;flex:none;padding:2px 6px}
 .agcf-native-workbench:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
 .agcf-native-workbench:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
 `;
 const workbenchButton=document.createElement('button');
 workbenchButton.type='button';
 workbenchButton.className='agcf-native-workbench';
 workbenchButton.title='在 Core Fixes 打开当前文件';
 workbenchButton.setAttribute('aria-label',workbenchButton.title);
 workbenchButton.innerHTML='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="15" height="12" rx="2"/><path d="M11 4v12M5 10h4m-2-2 2 2-2 2"/></svg>';
 function currentNativeFilePath(){
  const direct=window.__antigravityActiveFilePath?.();
  if(direct)return direct;
  const nav=[...document.querySelectorAll(window.__agcfPreviewHelpers?.fileSelectors?.breadcrumbs || 'nav[aria-label="File path breadcrumbs"]')].find(visible);
  const host=[...document.querySelectorAll('.jetski-pdf-viewer-host')].find(visible);
  const leaf=nav?.lastElementChild?.textContent?.trim()||'';
  const candidates=[];
  for(const root of [nav,host]){
   if(!root)continue;
   for(const node of [root,...root.querySelectorAll('*')]){
    for(const attribute of ['data-uri','data-file-uri','title','href']){
     const value=node.getAttribute?.(attribute);
     if(value)candidates.push(value);
    }
    const key=Object.keys(node).find(k=>k.startsWith('__reactFiber$'));
    let fiber=key&&node[key];
    for(let depth=0;fiber&&depth<12;depth++,fiber=fiber.return){
     const props=fiber.memoizedProps;
     for(const name of ['fileUri','uri','path','filePath','pdfPath']){
      if(typeof props?.[name]==='string')candidates.push(props[name]);
     }
    }
   }
  }
  for(const value of candidates){
   const path=window.__agcfPreviewHelpers?.normalizePath(value);
   if(!path)continue;
   if(leaf&&path.split(/[/\\]/).pop()===leaf)return path;
   if(!leaf&&host&&/\.pdf$/i.test(path))return path;
  }
  return null;
 }
 const texLabel=document.createElement('span');
 texLabel.textContent='增强编辑';
 workbenchButton.append(texLabel);
 workbenchButton.onclick=async()=>{
  workbenchButton.disabled=true;
  try{
   const path=currentNativeFilePath();
   if(!path)throw Error('未取得当前文件路径，请重新打开文件后重试。');
   nativeOverrides.delete(normalize(path));
   lastAttempt=normalize(path);
   await window.__agcfWorkbench?.openWorkbench(path);
  }catch(error){workbenchButton.title=error.message;window.__antigravityToolkitCore?.showToast?.(error.message);}
  finally{workbenchButton.disabled=false;}
 };
 const workbenchRow=document.createElement('div');
 workbenchRow.className='agcf-native-workbench-row';
 injected.add(workbenchButton);injected.add(workbenchRow);
 const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const visible=e=>!!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;
 const normalize=value=>{try{if(value?.startsWith('file:')){const u=new URL(value);return decodeURIComponent(u.pathname).replace(/^\/([a-z]:)/i,'$1');}return value?.replaceAll('\\','/');}catch{return value;}};
 const uri=path=>window.__antigravityToolkitCore?.pathToCanonicalFileUri?.(path)||'file://'+path.split('/').map(encodeURIComponent).join('/');
 function propsOf(node,test){const key=Object.keys(node||{}).find(k=>k.startsWith('__reactFiber$'));let f=node?.[key];for(let i=0;f&&i<24;i++,f=f.return)if(test(f.memoizedProps))return f.memoizedProps;return null;}
 function activePath(){const native=[...document.querySelectorAll('.jetski-pdf-viewer-host')].find(visible);if(native)return window.__antigravityActiveFilePath?.();const enhanced=[...document.querySelectorAll('iframe')].find(e=>visible(e)&&e.src.startsWith('plugin://antigravity-core-fixes-panel--'));if(enhanced)return window.__agcfRequestedPdfPath||window.__antigravityActiveFilePath?.();return window.__antigravityActiveFilePath?.();}
 async function reveal(path){
  if(locating||!path)return;locating=true;
  const sides=[...document.querySelectorAll('[data-testid="tab-file-tree-sidebar"]')].filter(visible),side=sides[0];
  try{
   if(!side)throw Error('请先打开 Workspaces 文件树。');
   const tree=side.querySelector('[role="tree"]');if(!tree)throw Error('当前文件树尚未加载。');
   const target=normalize(path),targetUri=uri(path),props=propsOf(tree,p=>p?.directoryContents&&p?.onExpandUris);
   if(props){const ancestors=[];let parent=targetUri.replace(/\/[^/]*$/,'');while(parent.startsWith('file:')&&parent.length>8){ancestors.unshift(parent);const next=parent.replace(/\/[^/]*$/,'');if(next===parent)break;parent=next;}props.onExpandUris(ancestors);await frame();await frame();}
   const original=tree.scrollTop;tree.scrollTop=0;await frame();
   for(let step=0;step<300&&!disposed;step++){
    const row=[...side.querySelectorAll('[role="treeitem"]')].find(e=>{const p=propsOf(e,p=>p?.entry?.uri);return normalize(e.getAttribute('data-uri')||p?.entry?.uri)===target;});
    if(row){row.scrollIntoView({block:'center'});for(const old of side.querySelectorAll('.agcf-file-located'))old.classList.remove('agcf-file-located');row.classList.add('agcf-file-located');row.tabIndex=-1;row.focus({preventScroll:true});return;}
    const previous=tree.scrollTop;tree.scrollTop+=Math.max(100,tree.clientHeight*.8);await frame();await frame();if(tree.scrollTop===previous)break;
   }
   tree.scrollTop=original;throw Error('文件不在当前工作区树中，请先将所在目录添加到 Workspaces。');
  }finally{locating=false;}
 }
 window.__agcfRevealCurrentFile=()=>reveal(activePath());
 function nativeOpen(path){nativeOverrides.add(normalize(path));lastAttempt='';const core=window.__antigravityToolkitCore,open=core?.getOpenFileFn?.();if(!open)throw Error('原生文件入口尚未就绪');open(uri(path));}
 window.__agcfOpenNativePath=nativeOpen;
 let lastQuoteId;
 async function tick(){if(disposed||busy)return;busy=true;try{
  const id=(location.pathname.match(/\/c\/([^/]+)/)||[])[1]||'',state=await api.readerIntegrationState(id);if(disposed)return;settings=state.settings;if(state.activePdf)window.__agcfRequestedPdfPath=state.activePdf;
  if(state.quote && state.quoteId!==lastQuoteId){
   const editor=[...document.querySelectorAll('[data-lexical-editor="true"], [id="antigravity.agentSidePanelInputBox"] [contenteditable="true"]')].find(visible);
   if(editor){editor.focus();const range=document.createRange();range.selectNodeContents(editor);range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);const inserted=document.execCommand('insertText',false,'\n'+state.quote+'\n');if(inserted){lastQuoteId=state.quoteId;await api.acknowledgeChatQuote?.(id,state.quoteId);}}
  }
  if(state.command){if(state.command.action==='native')nativeOpen(state.command.path);else await reveal(state.command.path);}
  for(const side of document.querySelectorAll('[data-testid="tab-file-tree-sidebar"]')){if(!visible(side))continue;let button=side.querySelector('.agcf-native-locate');if(!button){const heading=side.querySelector('button')?.parentElement?.parentElement;if(!heading)continue;button=document.createElement('button');button.className='agcf-native-locate';button.type='button';button.innerHTML='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="6.5"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg>';button.title='定位当前文件';button.setAttribute('aria-label','定位当前文件');button.onclick=async()=>{button.disabled=true;try{await reveal(activePath());button.title='已定位当前文件';}catch(error){button.title=error.message;}finally{button.disabled=false;}};heading.append(button);injected.add(button);}button.hidden=!settings.showFileLocator;}
  const native=[...document.querySelectorAll('.jetski-pdf-viewer-host')].find(visible),path=activePath();
  const breadcrumbs=[...document.querySelectorAll(window.__agcfPreviewHelpers?.fileSelectors?.breadcrumbs || 'nav[aria-label="File path breadcrumbs"]')].find(visible);
  const fileRegion=[...document.querySelectorAll(window.__agcfPreviewHelpers?.fileSelectors?.viewer || '[role="region"][aria-label="File Viewer"]')].find(visible);
  const nativePath=!native&&(breadcrumbs||fileRegion)?currentNativeFilePath():null;
  const tex=/\.tex$/i.test(nativePath||'');
  texLabel.hidden=!tex;
  workbenchButton.style.cssText=tex?'display:inline-flex;align-items:center;gap:4px;width:auto;flex-basis:auto;white-space:nowrap;padding:0 6px':'';
  workbenchButton.title=tex?'在 Core Fixes 增强编辑当前 TeX':'在 Core Fixes 打开当前文件';
  workbenchButton.setAttribute('aria-label',workbenchButton.title);
  if(breadcrumbs&&window.__agcfWorkbench?.openWorkbench){
   if(workbenchButton.previousElementSibling!==breadcrumbs)breadcrumbs.after(workbenchButton);
   workbenchRow.remove();
  }else if(!native&&fileRegion&&window.__agcfWorkbench?.openWorkbench){
   if(workbenchRow.parentElement!==fileRegion)fileRegion.prepend(workbenchRow);
   if(workbenchButton.parentElement!==workbenchRow)workbenchRow.append(workbenchButton);
  }else{
   workbenchButton.remove();
   workbenchRow.remove();
  }
  if(tex&&workbenchButton.isConnected&&settings.defaultTexEditor==='enhanced'){
   const key=normalize(nativePath);
   if(!nativeOverrides.has(key)&&lastAttempt!==key){
    lastAttempt=key;
    void window.__agcfWorkbench.openWorkbench(nativePath);
   }
  }else if(!native){lastAttempt='';}
  const showPdfFallback=!workbenchButton.isConnected&&native&&/\.pdf$/i.test(path||'');
  for(const panel of document.querySelectorAll('.agcf-reader-switch'))if(!showPdfFallback||panel.parentElement!==native.parentElement){panel.remove();injected.delete(panel);}
  if(native&&/\.pdf$/i.test(path||'')){
   if(showPdfFallback&&!native.parentElement.querySelector('.agcf-reader-switch')){const bar=document.createElement('div');bar.className='agcf-reader-switch';bar.setAttribute('aria-label','PDF 阅读方式');const enhanced=document.createElement('button');enhanced.textContent='增强阅读';enhanced.title='在增强阅读器打开当前 PDF：标注、翻译与研究';enhanced.setAttribute('aria-label','在增强阅读器打开当前 PDF');enhanced.onclick=()=>{const current=activePath();if(!/\.pdf$/i.test(current||''))return;nativeOverrides.delete(normalize(current));window.__agcfWorkbench?.openPdf(current);};bar.append(enhanced);native.parentElement.append(bar);injected.add(bar);}
   const key=normalize(path);if(settings.defaultPdfReader==='enhanced'&&!nativeOverrides.has(key)&&lastAttempt!==key){lastAttempt=key;void window.__agcfWorkbench.openPdf(path,{quiet:true});}
  }
 }catch(error){console.warn('[CoreFixes reader]',error.message);}finally{busy=false;}}
 const timer=setInterval(tick,1000);void tick();window.__agcfPdfIntegrationCleanup=()=>{disposed=true;clearInterval(timer);for(const element of injected)element.remove();style.remove();delete window.__agcfRevealCurrentFile;delete window.__agcfPdfIntegrationCleanup;};
})();
