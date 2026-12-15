/* Plugin-owned, shadow-isolated viewer. Native tabs/content remain untouched. */
(() => {
  window.__agcfWorkbenchCleanup?.();
  const api=window.antigravityFS, helpers=window.__agcfPreviewHelpers;
  const embedded=window.__agcfEmbedded===true;
  let pdfOnly=embedded&&/\/pdf\/?$/.test(location.pathname);
  if(!api?.inspectFile || !api?.gitRead || !helpers) return;
  let host,root,dialog,content,status,pathInput,modeInput,previousFocus;
  let generation=0,cleanup=()=>{},lastFile='',lastGit='',mode='file',disposed=false;
  let parserSource=null;
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const history=[];let historyIndex=-1;
  const el=(tag,text,attrs={})=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;for(const [key,value] of Object.entries(attrs))n.setAttribute(key,value);return n;};
  const button=(text,fn)=>{const b=el('button',text,{type:'button'});b.onclick=fn;return b;};
  const strip=()=>{generation++;cleanup();cleanup=()=>{};content?.replaceChildren();};
  const say=text=>{status.textContent=text;};
  function fail(error,retry){say(error?.message||String(error));content.replaceChildren(el('p','无法完成操作。请确认路径、权限和文件格式后重试。'));if(retry)content.append(button('重试',retry));}
  function ensure(){
    if(host)return;
    host=el('div',undefined,{'data-agcf-workbench':''});if(embedded)host.setAttribute('data-embedded','');root=host.attachShadow({mode:'open'});
    const style=el('style');style.textContent=`
      :host{color:var(--foreground,#202124);font:13px system-ui}*{box-sizing:border-box}
      dialog{width:min(1180px,calc(100vw - 24px));height:min(840px,calc(100vh - 32px));max-width:none;max-height:none;padding:0;border:1px solid var(--border,#aaa);border-radius:12px;background:var(--background,#fff);color:inherit;box-shadow:0 18px 70px #0005}
      dialog::backdrop{background:#0005}.layout{height:100%;display:flex;flex-direction:column;min-width:0}
      header,.toolbar,.tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-bottom:1px solid var(--border,#ddd)}header strong{flex:1}button,input,select{font:inherit;color:inherit;border:1px solid var(--border,#aaa);border-radius:5px;background:var(--background,#fff);padding:7px;min-height:34px}button{cursor:pointer}button:hover{background:var(--secondary,#eee)}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--ring,#2563eb);outline-offset:2px}input.path{flex:1;min-width:140px}input.search{flex:1;min-width:100px}label{display:flex;align-items:center;gap:5px}.status[data-pdf]{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.status{padding:7px 12px;border-bottom:1px solid var(--border,#ddd);overflow-wrap:anywhere;min-height:32px}main{flex:1;min-height:0;min-width:0;overflow:auto;position:relative}p{padding:12px}.list{display:flex;flex-direction:column;gap:4px;padding:8px}.list button{flex-shrink:0;text-align:left;overflow-wrap:anywhere}.split{display:grid;grid-template-columns:minmax(220px,30%) minmax(0,1fr);flex:1;min-height:0}.split>.list,.detail{overflow:auto;min-height:0}.detail{display:flex;flex-direction:column}.diff{margin:0;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 ui-monospace,monospace;user-select:text}.add{color:#137333}.del{color:#b3261e}.text{margin:0;padding:12px;white-space:pre;tab-size:4;font:13px/1.6 ui-monospace,monospace;user-select:text}.text mark{background:#ffe082;color:#202124}.fill{display:flex;flex-direction:column;height:100%;min-height:0}.scroll{flex:1;min-height:0;overflow:auto}.grid table{border-collapse:separate;border-spacing:0;font-size:12px;background:#fff;color:#202124}.grid td,.grid th{border-right:1px solid #ddd;border-bottom:1px solid #ddd;padding:5px 8px;min-width:75px;max-width:340px;white-space:pre-wrap;overflow-wrap:anywhere}.grid th{position:sticky;top:0;background:#edf0f3;z-index:1}.grid td[aria-selected=true]{outline:2px solid #2563eb;outline-offset:-2px;background:#e8f0fe}.grid td{cursor:cell}.grid tbody th{left:0;top:auto}.formula{padding:8px;font:12px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.image-scroll{overflow:auto;flex:1;min-height:0;touch-action:none;background-color:#eee;background-image:conic-gradient(#ddd 25%,transparent 0 50%,#ddd 0 75%,transparent 0);background-size:20px 20px}.image-stage{position:relative;margin:auto}.image-stage img{position:absolute;left:50%;top:50%;max-width:none;user-select:none;transform-origin:center}.office{height:100%;min-height:0;position:relative}.commit strong{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.commit{display:flex;flex-direction:column;gap:4px}.muted{font-size:11px;opacity:.8}.commit[aria-pressed=true]{background:var(--secondary,#eee);border-color:var(--ring,#2563eb)}.selected{border-color:var(--ring,#2563eb)}
      :host{--diff-add-bg:#e6ffec;--diff-del-bg:#ffebe9;--diff-add-fg:#116329;--diff-del-fg:#a40e26}
      .diff-line{display:grid;grid-template-columns:44px 44px minmax(0,1fr);min-height:1.6em;white-space:normal}.diff-line .line-text{white-space:pre-wrap;overflow-wrap:anywhere;padding:0 8px}.diff-line .line-number{text-align:right;user-select:none;opacity:.7;padding-right:8px;font-size:11px;border-right:1px solid #8883}.diff-line.add,.diff-count.add{color:var(--diff-add-fg);background:var(--diff-add-bg)}.diff-line.del,.diff-count.del{color:var(--diff-del-fg);background:var(--diff-del-bg)}.diff-line.hunk{background:var(--secondary,#eee);color:var(--foreground,#202124)}.diff-legend{display:flex;gap:8px;flex-wrap:wrap;padding:7px 12px;font:12px system-ui}.diff-count{padding:3px 8px;border-radius:4px;font-weight:600}.diff{padding:8px 0}.diff.summary{padding:12px}.view-mode{padding:4px 8px;border:1px solid var(--border,#aaa);border-radius:4px;font-size:12px}
      .pdf-reader-shell{display:flex;height:100%;overflow:hidden}
      .pdf-reader-shell iframe{flex:1;min-width:0}
      .pdf-folder{flex:0 0 clamp(128px,30%,224px);min-width:0;display:flex;flex-direction:column;overflow:hidden;border-right:1px solid var(--border,#ddd);background:var(--background,#fff)}
      .pdf-folder header{padding:5px 7px;flex-wrap:nowrap}.pdf-folder header strong{white-space:nowrap}
      .pdf-folder .folder-filter{min-width:0;margin:5px 7px}
      .pdf-folder .list{min-height:0;overflow:auto;flex:1;padding:3px 5px}
      .directory-row{display:flex;align-items:center;min-width:0;gap:3px}
      .directory-row > button:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
      .directory-row .agcf-nav-reference{width:auto;flex:none;opacity:0;font-size:11px;padding:3px 5px}
      .directory-row:is(:hover,:focus-within) .agcf-nav-reference{opacity:1}.directory-row [aria-current=true]{font-weight:600;background:var(--hover-background,#7772)}
      @media(hover:none){.directory-row .agcf-nav-reference{opacity:1}}
      @media(prefers-color-scheme:dark){:host{--diff-add-bg:#163c27;--diff-del-bg:#4a2026;--diff-add-fg:#aff5b4;--diff-del-fg:#ffdcd7}}
      @media(forced-colors:active){.diff-line.add{border-left:3px solid LinkText}.diff-line.del{border-left:3px dashed CanvasText}}
      @media(max-width:640px){.split{grid-template-columns:1fr;grid-template-rows:35% 65%}.toolbar{gap:4px;padding:6px}header,.tools{padding:6px}.path{width:100%}.tools button{padding:5px}.grid td,.grid th{min-width:60px}}
      :host([data-pdf-active]) .toolbar,:host([data-pdf-active]) .status{display:none}:host([data-embedded]){display:block;height:100vh} :host([data-embedded]) dialog{position:static;display:block;margin:0;width:100%;height:100%;border:0;border-radius:0;box-shadow:none} :host([data-embedded]) header{display:none}:host([data-embedded]) .toolbar{gap:5px} :host([data-embedded]) .split{grid-template-columns:minmax(150px,28%) minmax(0,1fr)} @media(max-width:760px){:host([data-embedded]) .split{grid-template-columns:1fr;grid-template-rows:minmax(150px,32%) minmax(0,1fr)}}
    `;root.append(style);
    dialog=el('dialog',undefined,{'aria-label':'Core Fixes 文件与 Git 查看器'});
    const layout=el('div',undefined,{class:'layout'}),header=el('header');
    header.append(el('strong',embedded?'Core Fixes':'Core Fixes 查看器'));if(!embedded)header.append(button('关闭',()=>dialog.close()));
    const toolbar=el('form',undefined,{class:'toolbar'});
    modeInput=el('select',undefined,{'aria-label':'查看类型'});
    for(const [value,label] of [['file','文件预览'],['git','Git 记录']])modeInput.append(el('option',label,{value}));
    pathInput=el('input',undefined,{class:'path','aria-label':'本地文件或仓库绝对路径',placeholder:'输入本地文件或仓库绝对路径'});
    const go=button('打开',()=>{});go.type='submit';
    const refresh=button('刷新',()=>load(pathInput.value,false)),reveal=button(embedded?'定位':'定位文件',()=>void api.revealInExplorer(pathInput.value).catch(e=>say(e.message)));
    if(embedded)toolbar.append(pathInput,go,refresh,reveal);else toolbar.append(modeInput,pathInput,go,refresh,button('原生查看',()=>nativeOpen(pathInput.value)),reveal);
    const agent=button('发给 Agent',async()=>{const selectedText=root.getSelection?.()?.toString()||window.getSelection()?.toString()||'';try{await api.sendToAgent({path:mode==='git'?lastGit:lastFile,selectedText});say('已放入主 Agent 输入框');}catch(error){say(error.message);}});toolbar.append(agent);root.addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='l'){event.preventDefault();void agent.onclick();}});
    toolbar.onsubmit=e=>{e.preventDefault();void load(pathInput.value);};
    modeInput.onchange=()=>{mode=modeInput.value;pathInput.value=mode==='git'?lastGit||lastFile:lastFile||lastGit;void load(pathInput.value,false);};
    status=el('div','选择文件或仓库。',{class:'status',role:'status','aria-live':'polite'});content=el('main');
    layout.append(header,toolbar,status,content);dialog.append(layout);root.append(dialog);document.body.append(host);
    dialog.addEventListener('close',()=>{strip();previousFocus?.focus?.({preventScroll:true});});
  }
  function nativeOpen(path){
    if(embedded && window.sidecar?.ui?.toggleAuxPane){window.sidecar.ui.toggleAuxPane({tabType:'fileView',uri:'file://'+path.split('/').map(encodeURIComponent).join('/')});return;}
    const core=window.__antigravityToolkitCore,open=core?.getOpenFileFn?.(),uri=core?.pathToCanonicalFileUri?.(path);
    if(!open||!uri){say('当前页面没有原生文件入口，请进入对话后重试。');return;}
    try{open(uri);dialog.close();}catch(e){say(e.message);}
  }
  function showLocal(view,path){
    if(disposed)return;
    ensure();
    previousFocus=document.activeElement;
    pdfOnly=view==='pdf'||embedded&&/\/pdf\/?$/.test(location.pathname);
    pathInput.placeholder=pdfOnly?'选择 PDF 文件，或输入目录后选择 PDF':'输入本地文件或仓库绝对路径';
    mode=view==='pdf'?'file':view;
    modeInput.value=mode;
    if(!dialog.open){if(embedded)dialog.show();else dialog.showModal();}
    pathInput.value=path||'';
    void load(path);
  }

  function show(view,path,options){
    if(!embedded&&api.preparePanel)return openNativePanel(view,path,options);
    showLocal(view,path);
  }

  const nativeTitle='Core Fixes';
  const seen=node=>{
    const bounds=node.getBoundingClientRect();
    return bounds.width>0&&bounds.height>0&&getComputedStyle(node).visibility==='visible';
  };
  const visible=selector=>[...document.querySelectorAll(selector)].find(seen);
  const matchesTitle=node=>[node.title,node.getAttribute('aria-label'),node.textContent?.trim()].includes(nativeTitle);
  const findNativeTab=()=>[...document.querySelectorAll('[data-testid="side-panel-tab-strip-scroller"] :is(button,[role="tab"]),[role="tab"]')]
    .find(node=>seen(node)&&matchesTitle(node)&&!node.closest('[role="menu"],.ag-floating-files,[data-agcf-workbench]'));
  const visibleReader=()=>[...document.querySelectorAll('iframe[src^="plugin://antigravity-core-fixes-panel--"]')].some(seen);
  const pluginCardSelector='[data-testid="new-tab-card-extensions"]';
  const plusSelector='[data-testid="side-panel-new-tab-button"]';

  async function activateNativeTab(){
    let startedAdd=false,askedCard,pickedEntry=false;
    const deadline=Date.now()+4500;
    while(!disposed&&Date.now()<deadline){
      if(visibleReader())return;
      const existing=findNativeTab();
      if(existing){
        existing.click();
        return;
      }
      const choices=[...document.querySelectorAll('[data-testid="plugins-submenu-item"],[role="menuitem"],[role="option"]')];
      const entry=choices.find(node=>seen(node)&&matchesTitle(node)&&!node.closest('.ag-floating-files,[data-agcf-workbench]'));
      if(entry&&!pickedEntry){
        entry.click();
        pickedEntry=true;
      }else if(!pickedEntry){
        const card=visible(pluginCardSelector)||choices.find(node=>seen(node)&&['Plugins','插件'].includes(node.textContent.trim()));
        if(card){
          if(card!==askedCard&&card.getAttribute('aria-expanded')!=='true'){
            askedCard=card;
            card.click();
          }
        }else if(!startedAdd){
          const plus=visible(plusSelector);
          if(!plus)throw Error('请先打开右侧面板，再试一次。');
          startedAdd=true;
          plus.click();
        }
      }
      await new Promise(resolve=>setTimeout(resolve,75));
    }
    throw Error('暂时无法打开 Core Fixes 标签。');
  }

  let launchNotice,noticeTimer;
  function clearLaunchNotice(){
    clearTimeout(noticeTimer);
    launchNotice?.remove();
    launchNotice=null;
  }

  function showLaunchNotice(error,{view,path}){
    clearLaunchNotice();
    const notice=el('div',undefined,{'data-agcf-native-launch-notice':'','role':'status'});
    notice.style.cssText='position:fixed;top:52px;right:14px;z-index:2147482000;max-width:min(470px,calc(100vw - 28px));display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px 9px;border:1px solid var(--border,#ddd);border-radius:8px;background:var(--background,#fff);color:var(--foreground,#222);box-shadow:0 3px 12px #0002;font:12px system-ui';
    const message=el('span',error?.message||'暂时无法打开 Core Fixes 标签。');
    const retry=button('重试',()=>void openNativePanel(view,path));
    const temporary=button('临时预览',()=>{clearLaunchNotice();showLocal(view,path);});
    const close=button('关闭',clearLaunchNotice);
    for(const control of [retry,temporary,close])control.style.cssText='padding:3px 5px;border:1px solid var(--border,#ddd);border-radius:4px;background:transparent;color:inherit;cursor:pointer';
    notice.append(message,retry,temporary,close);
    document.body.append(notice);
    launchNotice=notice;
    noticeTimer=setTimeout(clearLaunchNotice,10000);
  }

  let launchTask,activeLaunch,pendingLaunch;
  function openNativePanel(view,path,{quiet=false}={}){
    if(disposed)return Promise.resolve(false);
    const conversationId=(location.pathname.match(/\/c\/([^/]+)/)||[])[1]||'';
    const request={view,path,conversationId,quiet};
    if(view==='pdf'||view==='workbench'&&/\.pdf$/i.test(path||''))window.__agcfRequestedPdfPath=path;
    if(launchTask&&!activeLaunch)return launchTask.then(()=>openNativePanel(view,path,{quiet}));
    if(launchTask){
      const same=view===activeLaunch.view&&path===activeLaunch.path&&conversationId===activeLaunch.conversationId;
      if(same&&!quiet)activeLaunch.quiet=false;
      pendingLaunch=same?null:request;
      return launchTask;
    }
    activeLaunch=request;
    clearLaunchNotice();
    launchTask=(async()=>{
      let opened=false;
      while(activeLaunch&&!disposed){
        const current=activeLaunch;
        try{
          await api.preparePanel({mode:current.view,path:current.path,conversationId:current.conversationId});
          await activateNativeTab();
          if(disposed)return false;
          if(dialog?.open)dialog.close();
          clearLaunchNotice();
          opened=true;
        }catch(error){
          opened=false;
          if(!disposed&&!pendingLaunch&&!current.quiet)showLaunchNotice(error,current);
        }
        activeLaunch=pendingLaunch;
        pendingLaunch=null;
      }
      return opened;
    })().finally(()=>{launchTask=null;activeLaunch=null;pendingLaunch=null;});
    return launchTask;
  }
  async function load(raw,remember=true){
    const pdf=content?.querySelector('iframe[data-pdf]')?.contentWindow?.__agcfPdf;
    if(pdf?.isDirty()&&!window.confirm('当前 PDF 有未保存标注。确定离开并放弃这些标注吗？')){mode='file';modeInput.value=mode;pathInput.value=lastFile;return;}
    const path=helpers.normalizePath(raw);strip();const token=generation;
    if(!path){say('请输入有效的本地绝对路径。');pathInput.focus();return;}
    pathInput.value=path;say('正在读取…');
    if(remember&&mode==='file'&&history[historyIndex]!==path){history.splice(historyIndex+1);history.push(path);historyIndex=history.length-1;}
    try{
      if(mode==='git'){lastGit=path;await gitView(path,token);return;}
      lastFile=path;
      const info=await api.inspectFile(path);if(token!==generation)return;
      say(`${info.name} · ${info.size.toLocaleString()} 字节`);
      if(info.kind==='directory'){await directoryView(info.path,token);return;}
      if(pdfOnly&&!['directory','pdf'].includes(info.kind)){content.append(el('p','此标签用于 PDF 阅读与标注。请选择 PDF 文件，或输入目录浏览 PDF。'));say('请选择 PDF 文件。');return;}
      if(info.kind==='pdf'){
        if(!embedded){content.append(el('p','PDF 阅读与标注通过右侧插件标签提供。'),button('打开 PDF 标注标签',()=>openNativePanel('pdf',info.path)));return;}
        const viewer=el('iframe',undefined,{'data-pdf':'',title:'PDF.js 阅读与标注',src:'/pdfjs/web/viewer.html?file=&localPath='+encodeURIComponent(info.path),style:'width:100%;height:100%;border:0;display:block',allow:'clipboard-write; fullscreen'});
        host.setAttribute('data-pdf-active','');window.__agcfLastPdfPath=info.path;void api.rememberPdf?.(info.path).catch(()=>{});
        const readerShell=el('div',undefined,{class:'pdf-reader-shell'});
        readerShell.append(viewer);
        content.style.overflow='hidden';status.setAttribute('data-pdf','');status.title=info.path;content.append(readerShell);say('PDF.js · '+info.name);
        cleanup=()=>{host.removeAttribute('data-pdf-active');delete window.__agcfLastPdfPath;content.style.overflow='';status.removeAttribute('data-pdf');status.removeAttribute('title');readerShell.remove();};return;
      }
      if(info.kind==='native'){content.append(el('p','Markdown 使用官方原生查看器，保留原生标注与评论。'),button('在原生标签中打开',()=>nativeOpen(info.path)));return;}
      if(info.kind==='image'){await imageView(info,token);return;}
      if(info.kind==='text'){textView(info);return;}
      if(info.kind==='office'){
        if(['xlsx','xls','xlsm','ods','csv','tsv'].includes(info.ext.slice(1)))await tableView(info,token);
        else{const frame=el('div',undefined,{class:'office','data-agcf-office':'',tabindex:'0'});content.append(frame);const release=await window.__agcfOfficePreview(frame,info.path);if(token!==generation){release?.();return;}cleanup=release||(()=>{});frame.focus();}
        return;
      }
      content.append(el('p','此文件为二进制或不支持的预览格式。可以使用原生查看，或定位到系统中打开。'));
    }catch(e){if(token===generation)fail(e,()=>load(path,false));}
  }
  function parentFolder(path){
    const parent=path.replace(/[/\\]+$/,'').replace(/[/\\][^/\\]*$/,'')||'/';
    return /^[a-z]:$/i.test(parent)?parent+'\\':parent;
  }

  function directoryRow(item, activate) {
    const row=el('div',undefined,{class:'directory-row'});
    const open=button((item.isDirectory?'目录 · ':'')+item.name,activate);
    open.title=item.path;
    row.append(open);
    window.__agcfBindNavigationReference?.(row,open,{path:item.path});
    return row;
  }

  function togglePdfFolder(){
    const shell=content?.querySelector('.pdf-reader-shell');
    if(!shell)return;
    if(shell.querySelector('.pdf-folder')){closePdfFolder();return;}
    const aside=el('aside',undefined,{class:'pdf-folder','aria-label':'同目录文件'});
    const list=el('div',undefined,{class:'list'});
    const filter=el('input',undefined,{type:'search',class:'folder-filter','aria-label':'筛选文件',placeholder:'筛选文件'});
    const header=el('header');
    const up=button('↑',()=>void browse(parentFolder(folder)));
    up.title='上一级目录';
    const close=button('×',closePdfFolder);
    close.setAttribute('aria-label','收起文件列表');
    header.append(up,el('strong','同目录文件'),close);
    aside.append(header,filter,list);
    shell.prepend(aside);
    shell.querySelector('iframe').contentDocument?.body?.setAttribute('data-folder-open','');
    let folder,entries=[],revision=0;
    const draw=()=>{
      const query=filter.value.toLocaleLowerCase().trim();
      const visible=entries.filter(entry=>entry.name.toLocaleLowerCase().includes(query));
      list.replaceChildren();
      if(!visible.length){list.append(el('p','没有匹配的 PDF 或目录'));return;}
      let offset=0;
      const append=()=>{
        list.querySelector('[data-more]')?.remove();
        const end=Math.min(visible.length,offset+100);
        for(const item of visible.slice(offset,end)){
          const row=directoryRow(item,()=>item.isDirectory?void browse(item.path):void load(item.path));
          if(item.path===lastFile)row.firstElementChild.setAttribute('aria-current','true');
          list.append(row);
        }
        offset=end;
        if(offset<visible.length){
          const more=button('继续显示',append);
          more.setAttribute('data-more','');
          list.append(more);
        }
      };
      append();
    };
    async function browse(path){
      const current=++revision;
      up.disabled=true;
      list.replaceChildren(el('p','正在读取…'));
      try{
        const data=await api.readDirEntries(path);
        if(current!==revision||!aside.isConnected)return;
        folder=path;
        up.disabled=parentFolder(path)===path;
        entries=data.filter(item=>item.isDirectory||/\.pdf$/i.test(item.name));
        filter.value='';
        draw();
      }catch(error){if(current===revision&&aside.isConnected)list.replaceChildren(el('p',error.message));}
    }
    filter.oninput=draw;
    void browse(parentFolder(lastFile));
  }
  function closePdfFolder(){
    const shell=content?.querySelector('.pdf-reader-shell');
    shell?.querySelector('.pdf-folder')?.remove();
    shell?.querySelector('iframe')?.contentDocument?.body?.removeAttribute('data-folder-open');
  }
  window.__agcfTogglePdfFolder=togglePdfFolder;
  window.__agcfClosePdfFolder=closePdfFolder;

  async function directoryView(path,token){
    const all=await api.readDirEntries(path);if(token!==generation)return;
    const entries=pdfOnly?all.filter(item=>item.isDirectory||/\.pdf$/i.test(item.name)):all;
    const controls=el('div',undefined,{class:'tools'});
    controls.append(button('上级目录',()=>load(parentFolder(path))),button('后退',()=>{if(historyIndex>0){historyIndex--;load(history[historyIndex],false);}}),button('前进',()=>{if(historyIndex<history.length-1){historyIndex++;load(history[historyIndex],false);}}));
    if(!pdfOnly)controls.append(button('此目录 Git 记录',()=>show('git',path)));
    const list=el('div',undefined,{class:'list'});let visible=entries,offset=0,more;
    const append=()=>{more?.remove();const fragment=document.createDocumentFragment(),end=Math.min(visible.length,offset+100);for(;offset<end;offset++){const item=visible[offset];fragment.append(directoryRow(item,()=>load(item.path)));}list.append(fragment);if(offset<visible.length){more=button(`继续显示（剩余 ${visible.length-offset} 项）`,append);list.append(more);}};
    const render=()=>{list.replaceChildren();offset=0;more=null;if(!visible.length)list.append(el('p',pdfOnly?'此目录没有匹配的 PDF，请更换目录或文件名。':'（空目录）'));else append();};
    if(pdfOnly){
      content.append(el('h2','选择 PDF 文件',{style:'font:600 16px system-ui;margin:14px 12px 0'}),el('p','当前打开的是目录。点击下方 PDF 即可阅读和标注。',{style:'margin:0;padding:8px 12px'}));
      const filter=el('input',undefined,{type:'search',class:'search','aria-label':'筛选 PDF 文件名',placeholder:'筛选 PDF 文件名'});filter.oninput=()=>{const query=filter.value.trim().toLocaleLowerCase();visible=entries.filter(item=>item.name.toLocaleLowerCase().includes(query));render();};controls.append(filter);
    }
    render();content.append(controls,list);
    say(pdfOnly?`选择 PDF · ${entries.filter(item=>!item.isDirectory).length} 个 PDF · ${entries.filter(item=>item.isDirectory).length} 个目录`:`${path} · ${entries.length} 项`);
  }
  function textView(info){
    const wrap=el('div',undefined,{class:'fill'}),tools=el('div',undefined,{class:'tools'}),search=el('input',undefined,{class:'search','aria-label':'查找文本',placeholder:'查找文本'}),pre=el('pre',info.text,{class:'text'}),scroll=el('div',undefined,{class:'scroll',tabindex:'0','aria-label':'文件内容'});let offset=-1;
    const find=()=>{const query=search.value;if(!query){pre.textContent=info.text;return;}const index=info.text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase(),offset+1);offset=index>=0?index:info.text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());pre.replaceChildren();if(offset<0){pre.textContent=info.text;say('未找到文本。');return;}const mark=el('mark',info.text.slice(offset,offset+query.length));pre.append(document.createTextNode(info.text.slice(0,offset)),mark,document.createTextNode(info.text.slice(offset+query.length)));mark.scrollIntoView({block:'center'});say(`匹配位置 ${offset+1}${info.truncated?' · 仅显示前 2 MiB':''}`);};
    search.oninput=()=>{offset=-1;};search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();find();}};
    tools.append(search,button('下一个',find),button('复制内容',()=>void navigator.clipboard.writeText(info.text).then(()=>say('已复制显示的内容。')).catch(e=>say(e.message))));scroll.append(pre);wrap.append(tools,scroll);content.append(wrap);if(info.truncated)say('文件较大，仅显示前 2 MiB；请用原生查看阅读完整内容。');
  }
  async function parseWorkbook(input, options, token) {
    if(api.getOfficeViewerSource && typeof Worker==='function') {
      let worker,url;
      try {
        if(!parserSource)parserSource=api.getOfficeViewerSource('xlsx.full.min.js').catch(error=>{parserSource=null;throw error;});
        const source=await parserSource;if(token!==generation)return null;
        url=URL.createObjectURL(new Blob([source,';self.postMessage({ready:true});self.onmessage=e=>{try{const wb=XLSX.read(e.data.input,e.data.options);self.postMessage({workbook:{SheetNames:wb.SheetNames,Sheets:wb.Sheets}});}catch(error){self.postMessage({error:error.message});}};'],{type:'application/javascript'}));
        worker=new Worker(url);
      } catch { worker?.terminate(); if(url)URL.revokeObjectURL(url); }
      if(worker) {
        let stop;
        try { return await new Promise((resolve,reject)=>{
          let started=false;
          const unavailable=()=>Object.assign(Error('后台解析线程不可用'),{workerUnavailable:true});
          let timeout=setTimeout(()=>reject(unavailable()),3000);
          stop=()=>{clearTimeout(timeout);worker.terminate();reject(Error('预览已取消'));};cleanup=stop;
          worker.onmessage=event=>{
            if(event.data.ready){started=true;clearTimeout(timeout);timeout=setTimeout(()=>reject(Error('表格解析超时，请缩小文件后重试。')),30000);worker.postMessage({input,options},input instanceof Uint8Array?[input.buffer]:[]);return;}
            clearTimeout(timeout);event.data.error?reject(Error(event.data.error)):resolve(event.data.workbook);
          };
          worker.onerror=()=>{clearTimeout(timeout);reject(started?Error('后台解析失败，请重试。'):unavailable());};
        }); } catch(error) {if(!error.workerUnavailable||token!==generation)throw error;}
        finally { worker.terminate();URL.revokeObjectURL(url);if(cleanup===stop)cleanup=()=>{}; }
      }
    }
    // Compatibility fallback for hosts whose CSP disallows blob workers.
    if(!window.XLSX)await api.getOfficeViewerAsset('xlsx.full.min.js');
    if(token!==generation)return null;
    await frame();return window.XLSX.read(input,options);
  }
  async function tableView(info,token){
    let wb;
    if(['.csv','.tsv'].includes(info.ext)){
      const text=await api.readFileText(info.path);if(token!==generation)return;
      if(typeof text!=='string')throw Error('表格超过 25 MiB 或无法读取。');
      say('正在后台解析表格…');await frame();wb=await parseWorkbook(text,{type:'string',raw:false,FS:info.ext==='.tsv'?'\t':undefined},token);
    }else{
      const bytes=await api.readFileBytes(info.path);if(token!==generation)return;
      if(bytes?.__agFileError)throw Error('表格超过 25 MiB，请在外部应用打开。');
      if(!bytes)throw Error('无法读取表格。');say('正在后台解析表格…');await frame();wb=await parseWorkbook(bytes,{type:'array',cellFormula:true},token);
    }
    if(token!==generation||!wb)return;
    if(!wb.SheetNames.length)throw Error('工作簿没有可显示的工作表。');
    const X={utils:helpers.tableCoordinates},wrap=el('div',undefined,{class:'fill'}),tools=el('div',undefined,{class:'tools'}),sheetSelect=el('select',undefined,{'aria-label':'工作表'}),search=el('input',undefined,{class:'search','aria-label':'查找工作表单元格',placeholder:'查找当前 Sheet（值或公式）'}),formula=el('div','选择单元格查看值与公式。',{class:'formula',role:'status'}),grid=el('div',undefined,{class:'scroll grid',tabindex:'0','aria-label':'表格内容'}),pageLabel=el('span');
    let sheet=wb.Sheets[wb.SheetNames[0]],range,rowStart=0,colStart=0,selected={r:0,c:0},matches=[],matchIndex=-1,lastQuery='';
    for(const name of wb.SheetNames)sheetSelect.append(el('option',name,{value:name}));
    const cellText=cell=>cell?String(cell.w??cell.v??''):'';
    const selectCell=(r,c)=>{selected={r,c};const address=X.utils.encode_cell(selected),cell=sheet[address];formula.textContent=`${address} · ${cell?.f?'='+cell.f+' · ':''}${cellText(cell)}`;grid.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected','false');const td=grid.querySelector(`[data-address="${address}"]`);td?.setAttribute('aria-selected','true');};
    const draw=()=>{
      const table=el('table'),head=el('thead'),tr=el('tr');tr.append(el('th','',{scope:'col'}));
      const endRow=Math.min(range.e.r,rowStart+99),endCol=Math.min(range.e.c,colStart+29);
      for(let c=colStart;c<=endCol;c++)tr.append(el('th',X.utils.encode_col(c),{scope:'col'}));head.append(tr);table.append(head);const body=el('tbody');
      const merges=sheet['!merges']||[],mergeIndex=new Map();
      for(const merge of merges){const firstRow=Math.max(rowStart,merge.s.r),lastRow=Math.min(endRow,merge.e.r),firstCol=Math.max(colStart,merge.s.c),lastCol=Math.min(endCol,merge.e.c);for(let r=firstRow;r<=lastRow;r++)for(let c=firstCol;c<=lastCol;c++)mergeIndex.set(r+':'+c,merge);}
      for(let r=rowStart;r<=endRow;r++){
        const row=el('tr');row.append(el('th',String(r+1),{scope:'row'}));
        for(let c=colStart;c<=endCol;c++){
          const merge=mergeIndex.get(r+':'+c);
          if(merge&&(r!==Math.max(rowStart,merge.s.r)||c!==Math.max(colStart,merge.s.c)))continue;
          const address=X.utils.encode_cell({r,c}),cell=sheet[merge?X.utils.encode_cell(merge.s):address];
          const td=el('td',cellText(cell),{'data-address':address,'aria-selected':String(r===selected.r&&c===selected.c)});
          if(merge){td.rowSpan=Math.min(endRow,merge.e.r)-Math.max(rowStart,merge.s.r)+1;td.colSpan=Math.min(endCol,merge.e.c)-Math.max(colStart,merge.s.c)+1;}
          td.onclick=()=>{selectCell(merge?merge.s.r:r,merge?merge.s.c:c);grid.focus();};row.append(td);
        }body.append(row);
      }
      table.append(body);grid.replaceChildren(table);pageLabel.textContent=`行 ${rowStart+1}–${endRow+1}/${range.e.r+1} · 列 ${X.utils.encode_col(colStart)}–${X.utils.encode_col(endCol)}/${X.utils.encode_col(range.e.c)}`;
      for(const [b,disabled] of [[prevRow,rowStart<=range.s.r],[nextRow,endRow>=range.e.r],[prevCol,colStart<=range.s.c],[nextCol,endCol>=range.e.c]])b.disabled=disabled;
      selectCell(selected.r,selected.c);
    };
    const prevRow=button('上一页行',()=>{rowStart=Math.max(range.s.r,rowStart-100);draw();}),nextRow=button('下一页行',()=>{rowStart+=100;draw();}),prevCol=button('前 30 列',()=>{colStart=Math.max(range.s.c,colStart-30);draw();}),nextCol=button('后 30 列',()=>{colStart+=30;draw();});
    const find=()=>{
      const query=search.value.toLocaleLowerCase();if(!query)return;
      if(query!==lastQuery){lastQuery=query;matchIndex=-1;matches=[];for(const key of Object.keys(sheet)){if(key.startsWith('!'))continue;const cell=sheet[key];if((cellText(cell)+' '+(cell?.f||'')).toLocaleLowerCase().includes(query))matches.push(key);}}
      if(!matches.length){say('当前工作表没有匹配内容。');return;}
      const target=X.utils.decode_cell(matches[++matchIndex%matches.length]);rowStart=range.s.r+Math.floor((target.r-range.s.r)/100)*100;colStart=range.s.c+Math.floor((target.c-range.s.c)/30)*30;selected=target;draw();grid.querySelector(`[data-address="${X.utils.encode_cell(target)}"]`)?.scrollIntoView({block:'center'});say(`匹配 ${matchIndex%matches.length+1}/${matches.length} · 查找覆盖整个 Sheet`);
    };
    const choose=()=>{sheet=wb.Sheets[sheetSelect.value];range=X.utils.decode_range(sheet['!ref']||'A1');rowStart=range.s.r;colStart=range.s.c;selected={...range.s};lastQuery='';matches=[];draw();};
    sheetSelect.onchange=choose;search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();find();}};
    tools.append(sheetSelect,search,button('下一个匹配',find),button('复制单元格',()=>void navigator.clipboard.writeText(cellText(sheet[X.utils.encode_cell(selected)])).then(()=>say('已复制单元格。')).catch(e=>say(e.message))));
    const pages=el('div',undefined,{class:'tools'});pages.append(prevRow,nextRow,prevCol,nextCol,pageLabel);
    grid.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='c'){e.preventDefault();navigator.clipboard.writeText(cellText(sheet[X.utils.encode_cell(selected)])).catch(error=>say(error.message));return;}const delta={ArrowDown:[1,0],ArrowUp:[-1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[e.key];if(!delta)return;e.preventDefault();selected={r:Math.max(range.s.r,Math.min(range.e.r,selected.r+delta[0])),c:Math.max(range.s.c,Math.min(range.e.c,selected.c+delta[1]))};const nextRow=range.s.r+Math.floor((selected.r-range.s.r)/100)*100,nextCol=range.s.c+Math.floor((selected.c-range.s.c)/30)*30;if(rowStart===nextRow&&colStart===nextCol)selectCell(selected.r,selected.c);else{rowStart=nextRow;colStart=nextCol;draw();}grid.querySelector(`[data-address="${X.utils.encode_cell(selected)}"]`)?.scrollIntoView({block:'nearest'});};
    wrap.append(tools,formula,pages,grid);content.append(wrap);choose();say(`${info.name} · ${wb.SheetNames.length} 个 Sheet · 只读；分页可访问全部行列`);
  }
  async function imageView(info,token){
    const bytes=Uint8Array.from(atob(info.base64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:info.mime}));
    const wrap=el('div',undefined,{class:'fill'}),tools=el('div',undefined,{class:'tools'}),viewport=el('div',undefined,{class:'image-scroll',tabindex:'0','aria-label':'图片；滚轮缩放，拖动平移'}),stage=el('div',undefined,{class:'image-stage'}),img=el('img',undefined,{alt:info.name,draggable:'false'}),label=el('span');
    let fit=true,zoom=1,rotation=0,pan=null,imageFrame=null,anchor=null,displayedScale=1,cancelImageLoad=()=>{};stage.append(img);viewport.append(stage);
    const draw=()=>{const m=helpers.computeImageDisplayMetrics({naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,rotation,viewportWidth:viewport.clientWidth,viewportHeight:viewport.clientHeight,fitMode:fit,zoom});zoom=m.scale;displayedScale=zoom;stage.style.width=m.rotatedWidth+32+'px';stage.style.height=m.rotatedHeight+32+'px';stage.style.minWidth='100%';stage.style.minHeight='100%';img.style.width=m.boxWidth+'px';img.style.height=m.boxHeight+'px';img.style.transform=`translate(-50%,-50%) rotate(${rotation}deg)`;label.textContent=`${Math.round(zoom*100)}% · ${img.naturalWidth} × ${img.naturalHeight}`;};
    const scheduleImageDraw=()=>{if(imageFrame!==null)return;imageFrame=requestAnimationFrame(()=>{imageFrame=null;if(token!==generation)return;draw();if(anchor){viewport.scrollLeft=anchor.x*zoom-anchor.px;viewport.scrollTop=anchor.y*zoom-anchor.py;anchor=null;}});};
    const change=factor=>{fit=false;zoom=Math.max(.1,Math.min(8,zoom*factor));draw();};
    tools.append(button('缩小',()=>change(1/1.25)),label,button('放大',()=>change(1.25)),button('适应窗口',()=>{fit=true;draw();}),button('1:1',()=>{fit=false;zoom=1;draw();}),button('旋转 90°',()=>{rotation=(rotation+90)%360;draw();}));
    const background=el('select',undefined,{'aria-label':'图片背景'});for(const [value,text]of [['checker','透明棋盘格'],['white','浅色背景'],['#202124','深色背景']])background.append(el('option',text,{value}));background.onchange=()=>{viewport.style.backgroundImage=background.value==='checker'?'':'none';viewport.style.backgroundColor=background.value==='checker'?'':background.value;};tools.append(background);
    wrap.append(tools,viewport);content.append(wrap);
    const observer=new ResizeObserver(()=>{if(img.complete&&img.naturalWidth)scheduleImageDraw();});observer.observe(viewport);
    cleanup=()=>{cancelImageLoad();img.onload=img.onerror=null;observer.disconnect();if(imageFrame!==null)cancelAnimationFrame(imageFrame);URL.revokeObjectURL(url);img.removeAttribute('src');};
    viewport.onwheel=e=>{e.preventDefault();const rect=viewport.getBoundingClientRect(),px=e.clientX-rect.left,py=e.clientY-rect.top,x=(viewport.scrollLeft+px)/Math.max(displayedScale,.001),y=(viewport.scrollTop+py)/Math.max(displayedScale,.001);fit=false;zoom=Math.max(.1,Math.min(8,zoom*(e.deltaY<0?1.1:1/1.1)));anchor={x,y,px,py};scheduleImageDraw();};
    viewport.onpointerdown=e=>{if(e.button!==0&&e.button!==1)return;e.preventDefault();pan={id:e.pointerId,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.setPointerCapture(e.pointerId);};
    viewport.onpointermove=e=>{if(pan?.id===e.pointerId){viewport.scrollLeft=pan.left-e.clientX+pan.x;viewport.scrollTop=pan.top-e.clientY+pan.y;}};
    viewport.onpointerup=viewport.onpointercancel=()=>{pan=null;};viewport.ondblclick=()=>{fit=!fit;if(!fit)zoom=1;draw();};
    viewport.onkeydown=e=>{if(e.key==='+'||e.key==='='){e.preventDefault();change(1.25);}else if(e.key==='-'){e.preventDefault();change(1/1.25);}else if(e.key==='0'){e.preventDefault();fit=true;draw();}};
    await new Promise((resolve,reject)=>{cancelImageLoad=resolve;img.onload=resolve;img.onerror=()=>reject(Error('图片解码失败，请确认格式或使用原生查看。'));img.src=url;});
    if(token!==generation)return;draw();viewport.focus();
  }
  async function gitView(path,token){
    const tools=el('div',undefined,{class:'tools'}),branch=el('select',undefined,{'aria-label':'查看分支（不切换工作区）'}),filter=el('input',undefined,{class:'search','aria-label':'仓库内文件路径过滤','placeholder':'仓库内文件路径（可选）'}),split=el('div',undefined,{class:'split'}),list=el('div',undefined,{class:'list','aria-label':'提交记录'}),detail=el('div',undefined,{class:'detail'});let skip=0,chosen='HEAD',queryGeneration=0,detailGeneration=0;
    const alive=()=>token===generation;
    function diff(result){
      const wrapper=el('div'),pre=el('pre',undefined,{class:'diff','aria-label':'文件差异，绿色为新增，红色为删除'}),lines=helpers.diffLines(result.text);let offset=0;
      const added=lines.filter(line=>line.type==='add').length,deleted=lines.filter(line=>line.type==='del').length;
      const legend=el('div',undefined,{class:'diff-legend'});legend.append(el('span','文件差异',{class:'view-mode'}),el('span',`+ ${added} 新增`,{class:'diff-count add'}),el('span',`− ${deleted} 删除`,{class:'diff-count del'}));
      if(!added&&!deleted)legend.append(el('span','没有文本增删：可能为文件模式、重命名或二进制变更。'));
      const more=button('显示更多差异',append);
      function append(){if(!alive())return;const fragment=document.createDocumentFragment(),end=Math.min(lines.length,offset+400);for(;offset<end;offset++){const line=lines[offset],row=el('span',undefined,{class:'diff-line '+line.type});row.append(el('span',line.oldLine==null?'':String(line.oldLine),{class:'line-number','aria-hidden':'true'}),el('span',line.newLine==null?'':String(line.newLine),{class:'line-number','aria-hidden':'true'}),el('span',line.text||' ',{class:'line-text'}));fragment.append(row);}pre.append(fragment);more.textContent=`继续显示差异（剩余 ${lines.length-offset} 行）`;more.hidden=offset>=lines.length;}
      wrapper.append(legend,pre,more);append();return wrapper;
    }
    const commits=async()=>{const request=++queryGeneration;++detailGeneration;list.replaceChildren(el('p','正在读取提交…'));detail.replaceChildren();try{const data=await api.gitRead({action:'history',path,ref:chosen,skip,file:filter.value||undefined});if(!alive()||request!==queryGeneration)return;lastGit=data.root;say(data.empty?'仓库尚无提交。':`${data.root} · 查看历史，不切换分支`);branch.replaceChildren(el('option','HEAD（当前）',{value:'HEAD'}));for(const ref of data.refs)branch.append(el('option',ref.replace(/^refs\/(heads|remotes)\//,''),{value:ref}));branch.value=chosen;list.replaceChildren();if(!data.commits.length)list.append(el('p','没有匹配的提交。'));
      for(const commit of data.commits){const row=button('',()=>showCommit(commit));row.className='commit';row.dataset.commit=commit.id;row.setAttribute('aria-pressed','false');row.title=commit.subject;row.append(el('strong',commit.short+' · '+commit.subject),el('span',commit.author+' · '+commit.date.slice(0,16).replace('T',' '),{class:'muted'}));list.append(row);}
      const paging=el('div',undefined,{class:'tools'});const prev=button('上一页',()=>{skip=Math.max(0,skip-30);void commits();}),next=button('下一页',()=>{skip+=30;void commits();});prev.disabled=skip===0;next.disabled=!data.hasMore;paging.append(prev,next);list.append(paging);if(data.commits.length)void showCommit(data.commits[0]);
    }catch(e){if(alive()&&request===queryGeneration){list.replaceChildren(el('p',e.message),button('重试',commits));say(e.message);}}};
    const showCommit=async commit=>{
      for(const row of list.querySelectorAll('.commit'))row.setAttribute('aria-pressed',String(row.dataset.commit===commit.id));
      const request=++detailGeneration;detail.replaceChildren(el('p','正在读取提交概览…'));
      try{
        const result=await api.gitRead({action:'commit',path,commit:commit.id,summaryOnly:true});if(!alive()||request!==detailGeneration)return;
        const files=el('select',undefined,{'aria-label':'选择提交中的文件'});files.append(el('option','选择文件查看差异…',{value:''}));for(const file of result.files)files.append(el('option',file+(result.stats?.find(s=>s.file===file)?.binary?'（二进制）':''),{value:file}));
        const bar=el('div',undefined,{class:'tools'}),view=el('div',undefined,{class:'scroll'});
        const summary=()=>{++detailGeneration;const overview=el('div');overview.append(el('div','提交概览 · 点击“文件差异”查看红绿色增删',{class:'view-mode'}),el('pre',result.text,{class:'diff summary'}));view.replaceChildren(overview);say(`${commit.short} · ${result.files.length} 个变更文件 · 选择文件按需查看差异`);};
        const showSelected=async history=>{
          if(!files.value){say('请先选择一个变更文件。');return;}
          const fileRequest=++detailGeneration;view.replaceChildren(el('p',history?'正在读取历史内容…':'正在读取文件差异…'));
          try{const data=await api.gitRead({action:history?'file':'diff',path,commit:commit.id,file:files.value});if(!alive()||fileRequest!==detailGeneration)return;view.replaceChildren(history?el('pre',data.text,{class:'text','aria-label':'历史文件内容，不是差异'}):diff(data));say(files.value+(data.truncated?' · 此文件超过预览上限，已截断；可缩小查看范围。':''));}
          catch(error){if(alive()&&fileRequest===detailGeneration)view.replaceChildren(el('p',error.message));}
        };
        bar.append(button('概览',summary),files,button('文件差异',()=>showSelected(false)),button('历史内容',()=>showSelected(true)));files.onchange=()=>void showSelected(false);detail.replaceChildren(bar,view);summary();
        const firstText=result.stats?.find(stat=>!stat.binary)?.file;
        if(firstText){files.value=firstText;void showSelected(false);}else if(result.files.length)say('此提交仅有二进制变更或没有可预览的文本差异，请查看概览。');
      }catch(error){if(alive()&&request===detailGeneration)detail.replaceChildren(el('p',error.message),button('重试',()=>showCommit(commit)));}
    };
    const working=async staged=>{++queryGeneration;const request=++detailGeneration;detail.replaceChildren(el('p','正在读取工作区差异…'));try{const result=await api.gitRead({action:'working',path,staged});if(alive()&&request===detailGeneration){detail.replaceChildren(result.text?diff(result):el('p','没有此类差异；未跟踪文件不会包含在 Git diff 中。'));if(result.truncated)say('差异超过 1 MiB，已截断显示。');}}catch(e){if(alive()&&request===detailGeneration)detail.replaceChildren(el('p',e.message));}};
    let statusNotice='';
    const status=async()=>{++queryGeneration;const request=++detailGeneration;detail.replaceChildren(el('p','正在读取工作区状态…'));try{const result=await api.gitRead({action:'status',path});if(alive()&&request===detailGeneration){
      const actions=el('div',undefined,{class:'tools'});
      const message=el('input',undefined,{class:'search','aria-label':'提交说明','placeholder':'本地提交说明'});
      const feedback=el('p',statusNotice||'选择当前文件暂存，填写说明后提交已暂存文件。',{role:'status'});
      let busy=false;
      const run=async(action)=>{if(busy)return;busy=true;for(const control of actions.querySelectorAll('button'))control.disabled=true;try{const out=await api.gitWrite({action,path,file:path,message:message.value});statusNotice=action==='commit'?'本地提交成功：'+out.summary.split('\n')[0]:'已更新当前文件的暂存状态。';await status();}catch(error){statusNotice=error.message;feedback.textContent=statusNotice;for(const control of actions.querySelectorAll('button'))control.disabled=false;}finally{busy=false;}};
      if(typeof api.gitWrite==='function')actions.append(button('暂存当前文件',()=>run('stage')),button('取消暂存当前文件',()=>run('unstage')),message,button('提交已暂存文件',()=>run('commit')));
      detail.replaceChildren(el('div','工作区状态与本地提交',{class:'view-mode'}),el('pre',result.clean?'工作区干净，没有待提交文件。':result.text,{class:'text','aria-label':'Git 工作区状态'}),actions,feedback);
      say(result.root+' · Git 状态已更新');
    }}catch(error){if(alive()&&request===detailGeneration)detail.replaceChildren(el('p',error.message),button('重试',status));}};
    branch.onchange=()=>{chosen=branch.value;skip=0;void commits();};filter.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();skip=0;void commits();}};
    tools.append(branch,filter,button('筛选',()=>{skip=0;void commits();}),button('工作区状态',()=>{statusNotice='';void status();}),button('未暂存差异',()=>working(false)),button('已暂存差异',()=>working(true)));split.append(list,detail);const wrap=el('div',undefined,{class:'fill'});wrap.append(tools,split);content.append(wrap);await commits();
  }
  window.__agcfWorkbench=Object.freeze({openWorkbench:path=>openNativePanel('workbench',path),openPdf:(path,options)=>show('pdf',path,options),openFile:path=>show(/\.pdf$/i.test(path||'')?'pdf':'file',path),openGit:path=>show('git',path),isOpen:()=>!!dialog?.open,getPath:()=>lastFile,isDirty:()=>{
    const reader=content?.querySelector('iframe[data-pdf]')?.contentWindow;
    return !!(reader?.__agcfPdf?.isDirty() || reader?.__agcfPdfHasCommentDraft?.());
  }});
  window.__agcfWorkbenchCleanup=()=>{disposed=true;clearLaunchNotice();strip();dialog?.close();host?.remove();host=null;delete window.__agcfWorkbench;delete window.__agcfWorkbenchCleanup;if(window.__agcfTogglePdfFolder===togglePdfFolder)delete window.__agcfTogglePdfFolder;if(window.__agcfClosePdfFolder===closePdfFolder)delete window.__agcfClosePdfFolder;};
})();
