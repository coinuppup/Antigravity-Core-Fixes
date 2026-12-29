(() => {
  const status = document.createElement("div");
  status.setAttribute("role", "status");
  const toolbar=document.createElement('details');toolbar.className='agcf-workbench-menu';
  const summary=document.createElement('summary');summary.textContent='工作台';summary.setAttribute('aria-label','工作台菜单');toolbar.append(summary);
  const menu=document.createElement('div');menu.className='agcf-workbench-menu-items';toolbar.append(menu);
  const settings=document.createElement('a');settings.textContent='设置';settings.href='/settings'+location.search;menu.append(settings);
  const add = (label, action) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.type = "button";
    button.className = "wf-btn";
    button.onclick = async () => {
      try {
        toolbar.open=false;await action();
      } catch (error) {
        status.textContent = error.message;toolbar.open=true;
      }
    };
    menu.append(button);
    return button;
  };
  const rpc = async (route, data, method = "POST") => {
    const res = await window.__agcfResearchFetch(route, {
      method,
      body: JSON.stringify(data),
    });
    const out = await res.json();
    if (!res.ok || out.error) throw Error(out.error || "请求失败");
    return out;
  };
  const gitButton=document.createElement('button');gitButton.type='button';gitButton.className='wf-btn agcf-git-entry';gitButton.textContent='Git';gitButton.title='查看当前文件所在仓库的状态、差异和提交记录';
  gitButton.onclick=()=>{const path=window.__agcfCurrentDocument?.()?.path;if(!path){status.textContent='请先打开仓库中的文件。';toolbar.open=true;return;}location.href='/git?path='+encodeURIComponent(path);};
  document.getElementById('split-layout-btn').after(gitButton);
  const detached=new URLSearchParams(location.search).get('detached')==='1';
  add(detached?'放回侧栏':'移出工作台',async()=>{if(detached)await window.__agcfDockWorkbench();else await window.__agcfMoveWorkbench();});
  const locatePdf=async () => {
    const active = document.querySelector('.wf-pane.active-pane');
    const source = active?.querySelector('[data-wf-el="editor"]');
    const current = window.__agcfCurrentDocument?.();
    const file = current?.path;
    if (!/\.tex$/i.test(file || '')) throw Error('请先在工作台打开 LaTeX 文件。');
    const line = source
      ? source.value.slice(0, source.selectionStart).split('\n').length
      : current.startLine || Number(active?.querySelector('tr[data-line][data-source-target]')?.dataset.line);
    if (!line) throw Error('请先选中需要定位的源码，或将光标放在编辑器的目标行。');
    const preferredPdfs=[...document.querySelectorAll('.wf-pdf-frame')].map(frame=>frame.contentWindow?.__agcfPdf?.path).filter(Boolean);
    const query={texFile:file,line,preferredPdfs,workspaceUris:window.__agcfWorkspaceRoots()};
    const out=await window.__agcfSyncRequest('/api/synctex/forward-source',query);
    if(!out.ok)throw Error(out.reason);
    const pane=await window.__agcfOpenSyncTarget(out.pdfPath,0,current.paneId);
    const deadline=Date.now()+15000;
    while(Date.now()<deadline){
      const state=window.__agcfDocumentLoadState(out.pdfPath,pane);
      if(state.status==='error')throw Error(state.message);
      const frame=document.querySelector('#wf-pane-'+pane+' .wf-pdf-frame.active');
      const viewer=frame?.contentWindow?.__agcfPdf;
      if(viewer?.ready&&viewer.path===out.pdfPath){
        await viewer.jump(out);
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('PDF 尚未加载完成，请重新定位。');
  };
  const wordCount=async () => {
    const file = window.__agcfCurrentDocument?.()?.path;
    if (!file) throw Error("请先打开文本或 LaTeX 文件。");
    const out = await rpc("/api/wordcount", { path: file, workspaceUris: window.__agcfWorkspaceRoots() });
    const message = out.stats
      ? `${out.stats.wordCount} 字词 · 汉字 ${out.stats.cjkChars} · 英文/数字 ${out.stats.enWords}`
      : out.error || "未找到关联的 LaTeX 源稿";
    window.__agcfDeliveryNotice?.(message);
  };
  menu.append(status);
  toolbar.addEventListener('toggle',()=>{
    if(!toolbar.open)return;
    const box=summary.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,box.right-menu.offsetWidth))+'px';
    menu.style.top=Math.min(box.bottom+6,innerHeight-menu.offsetHeight-8)+'px';
  });
  document.addEventListener('pointerdown',event=>{if(!toolbar.contains(event.target))toolbar.open=false;});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&toolbar.open){toolbar.open=false;summary.focus();}});

  document.querySelector('#wf-pane-a .wf-tabbar-actions').append(toolbar);
  const layoutButton=document.getElementById('split-layout-btn');layoutButton.textContent='分栏';layoutButton.classList.add('agcf-layout-label');layoutButton.setAttribute('aria-label','分栏布局');
  let documentAiLoading;
  let askSequence=0;
  let chatOpener;
  window.__agcfDocumentPaneChanged=open=>{
    document.body.classList.toggle('agcf-document-ai-open',open);
    for(const ask of document.querySelectorAll('.agcf-doc-ask'))ask.setAttribute('aria-expanded',String(open));
  };
  const findPane=document.createElement('aside');
  findPane.id='agcf-document-find';
  findPane.hidden=true;
  findPane.setAttribute('aria-label','文件内查找');
  findPane.innerHTML='<header><strong>查找</strong><button type="button" aria-label="关闭查找" title="关闭查找">×</button></header><div class="agcf-document-find-input"><input type="search" aria-label="文件内搜索" placeholder="搜索文件"><button type="button" aria-label="上一处匹配" title="上一处匹配">‹</button><button type="button" aria-label="下一处匹配" title="下一处匹配">›</button></div><p role="status" aria-live="polite"></p>';
  document.body.append(findPane);
  const findInput=findPane.querySelector('input');
  const findStatus=findPane.querySelector('[role="status"]');
  const [findClose,findPrev,findNext]=findPane.querySelectorAll('button');
  let findTarget,findOpener,findDocument,findMatches=[],findIndex=-1;
  function closeDocumentFind(restoreFocus=false){
    if(findPane.hidden)return;
    findDocument?.defaultView?.CSS.highlights?.delete('agcf-document-matches');
    findDocument?.defaultView?.CSS.highlights?.delete('agcf-document-current');
    findPane.hidden=true;
    document.body.classList.remove('agcf-document-find-open');
    findOpener?.setAttribute('aria-expanded','false');
    if(restoreFocus)findOpener?.focus({preventScroll:true});
    findTarget=findOpener=findDocument=null;
    findMatches=[];
    findIndex=-1;
  }

  function indexMatches(){
    const stage=document.querySelector('.wf-pane.active-pane .wf-doc-stage');
    const content=stage;
    if(!content)return;
    const doc=content.ownerDocument;
    findDocument=doc;
    const matches=[];
    const query=findInput.value.trim();
    if(query){
      const literal=Array.from(query,char=>'\\^$.*+?()[]{}|'.includes(char)?'\\'+char:char).join('');
      const pattern=new RegExp(literal,'giu');
      const findIn=(text,add)=>{
        for(const match of text.matchAll(pattern)){
          if(matches.length>=2000)break;
          matches.push(add(match.index,match.index+match[0].length));
        }
      };
      const editor=content.querySelector('textarea.wf-editor');
      if(editor)findIn(editor.value,(start,end)=>({editor,start,end}));
      else{
        const walk=doc.createTreeWalker(content,NodeFilter.SHOW_TEXT,{
          acceptNode:node=>node.parentElement.closest('[hidden], .wf-md-toc, .wf-xlsx-sheets, .wf-ln, .wf-binary-card, button, script, style, .katex-mathml, [aria-hidden="true"]:not(.katex-html)')
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
        });
        let block,parts=[],text='';
        const flush=()=>{
          if(!text)return;
          findIn(text,(start,end)=>{
            const a=parts.find(part=>part.end>start);
            const b=parts.find(part=>part.end>=end);
            const range=doc.createRange();
            range.setStart(a.node,start-a.start);
            range.setEnd(b.node,end-b.start);
            return range;
          });
        };
        while(walk.nextNode()&&matches.length<2000){
          const node=walk.currentNode;
          if(!node.length)continue;
          const next=node.parentElement.closest('td,th,p,h1,h2,h3,h4,h5,h6,li,pre,div,section')||content;
          if(next!==block){flush();block=next;parts=[];text='';}
          parts.push({node,start:text.length,end:text.length+node.length});
          text+=node.data;
        }
        flush();
      }
    }
    if(doc.defaultView?.Highlight){
      const supportsHighlight=matches.filter(match=>!match.editor);
      doc.defaultView.CSS.highlights.set('agcf-document-matches',new doc.defaultView.Highlight(...supportsHighlight));
      doc.defaultView.CSS.highlights.delete('agcf-document-current');
    }
    findMatches=matches;
    findIndex=-1;
    findPrev.disabled=findNext.disabled=!matches.length;
    findStatus.textContent=!query?'':matches.length?(matches.length===2000?'至少 2,000 处匹配':'找到 '+matches.length+' 处'):'没有匹配';
  }

  function stepDocumentFind(direction){
    if(!findMatches.length||findMatches.some(match=>match.editor?!match.editor.isConnected:!match.startContainer.isConnected))indexMatches();
    if(!findMatches.length)return;
    findIndex=findIndex<0?(direction>0?0:findMatches.length-1):(findIndex+direction+findMatches.length)%findMatches.length;
    const match=findMatches[findIndex];
    if(match.editor){
      match.editor.setSelectionRange(match.start,match.end);
      const rows=match.editor.value.slice(0,match.start).split('\n').length;
      match.editor.scrollTop=Math.max(0,(rows-1)*(parseFloat(getComputedStyle(match.editor).lineHeight)||20)-match.editor.clientHeight/2);
    }else{
      const view=findDocument.defaultView;
      if(view.Highlight)view.CSS.highlights.set('agcf-document-current',new view.Highlight(match));
      const element=match.startContainer.parentElement;
      for(let fold=element.closest('details');fold;fold=fold.parentElement.closest('details'))fold.open=true;
      const rect=match.getBoundingClientRect();
      const scroller=element.closest('.wf-code-wrap,.wf-md-scroll,.wf-xlsx-table-wrap,[data-agcf-office],.wf-docx-stage,.wf-doc-stage');
      if(scroller)scroller.scrollTop+=rect.top-scroller.getBoundingClientRect().top-scroller.clientHeight/2;
      else view.scrollBy(0,rect.top-view.innerHeight/2);
    }
    findStatus.textContent='第 '+(findIndex+1)+' / '+findMatches.length+(findMatches.length===2000?'+':'')+' 处';
  }

  function openDocumentFind(opener){
    const path=window.__agcfCurrentDocument?.()?.path;
    if(!path||opener.hidden)return;
    closeDocumentAi();
    const active=document.querySelector('.wf-pane.active-pane');
    if(active?.querySelector('.wf-html-iframe'))active.querySelector('[data-mode="source"]')?.click();
    findTarget=path;
    findOpener=opener;
    findPane.hidden=false;
    document.body.classList.add('agcf-document-find-open');
    opener.setAttribute('aria-expanded','true');
    indexMatches();
    findInput.focus();
    findInput.select();
  }
  findInput.addEventListener('input',()=>{indexMatches();if(findMatches.length)stepDocumentFind(1);});
  findInput.addEventListener('keydown',event=>{
    if(event.key==='Enter'){event.preventDefault();stepDocumentFind(event.shiftKey?-1:1);}
  });
  findClose.onclick=()=>closeDocumentFind(true);
  findPrev.onclick=()=>stepDocumentFind(-1);
  findNext.onclick=()=>stepDocumentFind(1);
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&!event.defaultPrevented&&!findPane.hidden){
      event.preventDefault();
      closeDocumentFind(true);
    }
    if((event.metaKey||event.ctrlKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='f'){
      const opener=fileActions.get(document.querySelector('.wf-pane.active-pane')?.id)?.find;
      if(!opener||opener.hidden||opener.closest('[hidden]'))return;
      event.preventDefault();
      openDocumentFind(opener);
    }
  });

  function closeDocumentAi(){
    void window.pdfAiChat?.close();
    if(chatOpener?.getClientRects().length)chatOpener.focus({preventScroll:true});
  }
  const aiCss=document.createElement('link');
  aiCss.rel='stylesheet';aiCss.href='/research-ai.css';
  let toggle,count,splitter,pane;
  function ensureDocumentAi(){
    if(documentAiLoading)return documentAiLoading;
    window.appState={currentTarget:'',isGeneric:true};
    if(!pane){
      document.head.append(aiCss);
      toggle=document.createElement('button');toggle.id='ai-toggle-btn';toggle.hidden=true;
      count=document.createElement('span');count.id='ai-msg-count';count.hidden=true;
      splitter=document.createElement('div');splitter.id='ai-chat-splitter';splitter.className='ai-chat-splitter';splitter.style.display='none';
      pane=document.createElement('aside');pane.id='ai-chat-pane';pane.className='ai-chat-pane';pane.style.display='none';pane.setAttribute('aria-label','当前文件问答');
      document.body.append(toggle,count,splitter,pane);
    }
    documentAiLoading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='/research-ai.js';
      script.onload=resolve;
      script.onerror=()=>{script.remove();documentAiLoading=null;reject(Error('文档问答面板加载失败，请重试。'));};
      document.body.append(script);
    });
    return documentAiLoading;
  }

  async function askCurrentFile(payload=window.__agcfCurrentDocument?.(),opener=document.activeElement){
    if(!payload?.path)throw Error('请先打开一个本地文件。');
    const attempt=++askSequence;
    if(/\.pdf$/i.test(payload.path)){
      void window.pdfAiChat?.close();
      const frame=[...document.querySelectorAll('.wf-pdf-frame.active')].find(item=>item.contentWindow?.__agcfPdf?.path===payload.path);
      const ask=frame?.contentDocument?.getElementById('ai-toggle-btn');
      if(!ask||ask.disabled)throw Error('PDF 阅读器尚未就绪，请稍后重试。');
      ask.click();return;
    }
    await ensureDocumentAi();
    if(attempt!==askSequence||window.__agcfCurrentDocument?.()?.path!==payload.path)return;
    const chat=window.pdfAiChat;
    if(chat.getState().open&&window.appState.currentTarget===payload.path&&!payload.selectedText){
      closeDocumentAi();return;
    }
    closeDocumentFind();
    chatOpener=opener;
    window.appState.currentTarget=payload.path;
    await chat.open();
    if(attempt!==askSequence||window.appState.currentTarget!==payload.path||!chat.getState().open)return;
    if(payload.selectedText){
      await chat.attachFromSelection({kind:'selection',startLine:payload.startLine,endLine:payload.endLine,text:payload.selectedText});
    }else pane.querySelector('[data-ai-el="input"]')?.focus({preventScroll:true});
  }
  window.__agcfAskCurrentFile=askCurrentFile;
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.defaultPrevented||toolbar.open||
      !window.pdfAiChat?.getState().open||document.querySelector('dialog[open]'))return;
    if(pane.querySelector('[data-ai-el="sel-quote-pill"]:not([hidden])'))return;
    event.preventDefault();
    closeDocumentAi();
  });

  function compactAction(label,path,action){
    const button=document.createElement('button');
    button.type='button';
    button.title=label;
    button.setAttribute('aria-label',label);
    if(path)button.innerHTML='<svg aria-hidden="true" viewBox="0 0 20 20"><path d="'+path+'"/></svg>';
    else button.textContent=label;
    button.addEventListener('mousedown',event=>event.preventDefault());
    button.onclick=()=>void Promise.resolve().then(action).catch(error=>window.__agcfDeliveryNotice?.(error.message,{},true));
    return button;
  }

  const fileActions=new Map();
  function updateAskLabel(actions,payload){
    actions.ask.textContent=payload?.selectedText?'问这段':'问本文';
    actions.ask.setAttribute('aria-label',actions.ask.textContent);
    actions.ask.title=payload?.selectedText?'引用所选文字，在当前文件的问答中提问':'打开或收起当前文件的问答';

  }
  let selectionUpdate=0;
  document.addEventListener('selectionchange',()=>{
    if(selectionUpdate)return;
    selectionUpdate=requestAnimationFrame(()=>{
      selectionUpdate=0;
      const active=document.querySelector('.wf-pane.active-pane');
      const actions=active&&fileActions.get(active.id);
      if(actions&&!actions.group.hidden)updateAskLabel(actions,window.__agcfCurrentDocument?.());
    });
  });
  function installFileActions(pane,tab){
    if(!pane||!tab)return;
    let actions=fileActions.get(pane.id);
    if(!actions){
      const group=document.createElement('div');
      group.className='agcf-file-actions';
      group.setAttribute('role','group');
      group.setAttribute('aria-label','当前文件操作');
      const ask=compactAction('问本文',null,()=>askCurrentFile(undefined,ask));
      ask.className='agcf-doc-ask';
      ask.setAttribute('aria-controls','ai-chat-pane');
      ask.setAttribute('aria-expanded',String(!!window.pdfAiChat?.getState().open));
      const sync=compactAction('定位 PDF','M5 2.5h7l4 4v11H5zM12 2.5v4h4M8 10h5m-5 3h5',locatePdf);
      const pdfIcon=window.WorkspaceFileIcons?.getFileIconSvg('.pdf',16);
      if(pdfIcon)sync.innerHTML=pdfIcon;
      const words=compactAction('统计字数',null,wordCount);
      words.classList.add('agcf-word-count');
      words.innerHTML='<span aria-hidden="true">字</span>';
      const find=compactAction('文件内查找','M12 12l4 4M13 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0',()=>{
        if(findPane.hidden)openDocumentFind(find);
        else closeDocumentFind(true);
      });
      find.setAttribute('aria-controls',findPane.id);
      find.setAttribute('aria-expanded','false');
      const system=compactAction('用系统默认应用打开','M10 3h7v7m0-7-8 8m-2-7H3v13h13v-4',()=>{
        const current=window.__agcfCurrentDocument?.();
        if(current?.path)return rpc('/api/wf/open-default',{path:current.path});
      });
      group.append(sync,words,system,find,ask);
      pane.querySelector('.wf-subbar-controls')?.after(group);
      actions={group,ask,sync,words,find,system};
      fileActions.set(pane.id,actions);
    }
    const isTex=/\.tex$/i.test(tab.path||'');
    actions.group.hidden=/\.pdf$/i.test(tab.path||'');
    actions.ask.hidden=isTex;
    actions.find.hidden=['media','legacy-office'].includes(pane.dataset.viewKind)||/\.pptx$/i.test(tab.path||'');
    actions.system.hidden=!!tab.isMemory;
    actions.sync.hidden=!isTex;
    actions.words.hidden=!/\.(tex|md|txt)$/i.test(tab.path||'');
    updateAskLabel(actions,null);
  }

  function followActiveDocument(path){
    if(findTarget&&findTarget!==path)closeDocumentFind();
    if(!window.pdfAiChat?.getState().open||window.appState.currentTarget===path)return;
    askSequence++;
    if(!path||/\.pdf$/i.test(path)){
      void window.pdfAiChat.close();
      return;
    }
    window.appState.currentTarget=path;
    void window.pdfAiChat.open();
  }
  window.__agcfActiveDocumentChanged=followActiveDocument;
  window.__agcfOpenNativeFile=async path=>{
    const dirty=[...document.querySelectorAll('.wf-tab.dirty')].some(tab=>tab.dataset.path===path);
    const pdf=[...document.querySelectorAll('.wf-pdf-frame')].find(frame=>frame.contentWindow?.__agcfPdf?.path===path);
    if(dirty||pdf?.contentWindow?.__agcfPdf?.isDirty())throw Error('请先保存修改，再切换到原生查看。');
    await window.__agcfHostAction('native',{path});
  };
  window.__agcfWindowActions=true;
  window.__agcfInstallFileModes=(pane,tab)=>{
    installFileActions(pane,tab);
    if(pane.classList.contains('active-pane'))followActiveDocument(tab.path);
    let modes=pane.querySelector('.agcf-window-actions');
    if(!modes){modes=document.createElement('div');modes.className='agcf-window-actions';modes.innerHTML='<button type="button">原生</button><button type="button" data-action="popout">移出</button>';pane.querySelector('.wf-tabbar-actions').append(modes);}
    const native=modes.querySelector('button'),popout=modes.querySelector('[data-action=popout]');
    const tex=/\.tex$/i.test(tab.path);
    native.textContent=tex?'切回原生':'原生';
    native.title=tex?'用反重力原生编辑器打开当前 TeX 文件':'在反重力中打开当前文件';
    native.onclick=()=>window.__agcfOpenNativeFile(tab.path).catch(error=>{status.textContent=error.message;toolbar.open=true;});
    popout.textContent=detached?'放回':'移出';popout.title=detached?'放回原来的窗格':'将当前文件移到独立插件窗口';
    popout.onclick=async()=>{popout.disabled=true;try{
      if(detached){await window.__agcfDockWorkbench();return;}
      const dirty=[...pane.querySelectorAll('.wf-tab.dirty')].some(item=>item.dataset.path===tab.path);
      const frame=[...pane.querySelectorAll('.wf-pdf-frame')].find(item=>item.contentWindow?.__agcfPdf?.path===tab.path),viewer=frame?.contentWindow?.__agcfPdf;
      if(dirty||viewer?.isDirty())throw Error('请先保存当前文件，再移出窗口。');
      if(frame&&!viewer?.ready)throw Error('请等待 PDF 加载完成，再移出窗口。');
      const paneId=pane.id.replace('wf-pane-','');
      const app=frame?.contentWindow?.PDFViewerApplication;
      if(viewer)frame.contentWindow.flushReadingStateNow?.();
      await window.__agcfOpenDocumentWindow({path:tab.path,viewId:paneId,isPdf:!!viewer,page:app?.page,scale:app?.pdfViewer.currentScaleValue,top:app?.pdfViewer.container.scrollTop||0,left:app?.pdfViewer.container.scrollLeft||0});
    }catch(error){status.textContent=error.message;toolbar.open=true;}finally{popout.disabled=false;}};
  };
  const locate=document.createElement('button');locate.id='agcf-tree-locate';locate.type='button';locate.className='wf-icon-btn';locate.title='定位当前阅读文件（跟随活动窗格）';locate.setAttribute('aria-label','定位当前阅读文件');locate.innerHTML='<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="6"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg>';
  locate.onmousedown=event=>event.preventDefault();locate.onclick=()=>window.__agcfRevealCurrentDocument().catch(error=>{status.textContent=error.message;toolbar.open=true;});document.getElementById('refresh-btn').before(locate);
  const folders=document.createElement('button');folders.type='button';folders.className='wf-btn';folders.textContent='+ 常用目录';folders.title='添加到插件常用目录，不修改 Antigravity 工作区';folders.onclick=async()=>{folders.disabled=true;try{const selected=await window.__agcfHostAction('folder');if(!selected.path)return;const added=await rpc('/api/wf/global-roots',{action:'add',path:selected.path});await window.__agcfRefreshRoots();const checked=await rpc('/api/wf/global-roots',{});if(!(checked.roots||[]).some(root=>root.root===added.path))throw Error('目录未出现在常用目录中，请刷新后重试。');window.__agcfDeliveryNotice?.('已加入插件常用目录：'+added.path);}catch(error){window.__agcfDeliveryNotice?.(error.message,{},true);}finally{folders.disabled=false;}};const searchWrap=document.querySelector('.wf-search-wrap'),searchRow=document.createElement('div');searchRow.className='agcf-tree-search-row';searchWrap.before(searchRow);searchRow.append(searchWrap,locate,folders);
  window.__agcfPanelRpc = async (method, args = []) => {
    const response = await window.sidecar.fetch("/rpc", {
      method: "POST",
      body: JSON.stringify({
        method,
        args,
        conversationId: window.sidecar.conversationId || "",
      }),
    });
    const out = await response.json();
    if (out.error) throw Error(out.error);
    return out.value;
  };
  window.__agcfLocateInPanel=path=>window.__agcfRevealFileInTree(path);
  const handoffKey = 'agcf-opened-handoff:' + (window.sidecar?.conversationId || '');
  // Skip only the request which launched the originating PDF.
  let lastRequest = new URLSearchParams(location.search).get('handled') || '',
    opening = false;
  const follow = async () => {
    if (
      opening ||
      !window.__agcfResearchReady ||
      !window.__agcfOpenResearchFile
    )
      return;
    opening = true;
    try {
      const parameters = new URLSearchParams(location.search);
      if (parameters.has("source") && !window.__agcfInitialSourceOpened) {
        window.__agcfInitialSourceOpened = true;
        if(parameters.get('layout')==='h' && !document.getElementById('wf-split-container').classList.contains('split-h'))document.getElementById('split-h-btn').click();
        const path=parameters.get("source"), line=Number(parameters.get("line"))||0;
        if(parameters.has('syncPdf') && line>0){
          const pdf=parameters.get('syncPdf');
          const opened=await window.__agcfOpenResearchFile(pdf,0,undefined,{nativeHandoff:true});
          if(!opened)throw Error('重新打开 PDF 失败，请检查文件位置。');
          await window.__agcfOpenSyncTarget(path,line,window.__agcfCurrentDocument()?.paneId);
          // A trip through settings must not replay the initial inverse search.
          const currentUrl=new URL(location.href);
          for(const name of ['syncPdf','source','line'])currentUrl.searchParams.delete(name);
          settings.href='/settings'+currentUrl.search;
          try{history.replaceState(history.state,'',currentUrl.href);}catch{}
        }else if(!await window.__agcfOpenResearchFile(path,line,undefined,{nativeHandoff:true})){
          throw Error('未能打开指定文件。');
        }
        if(parameters.has('page')){
          let attempts=0;const restore=setInterval(()=>{
            const frame=[...document.querySelectorAll('.wf-pdf-frame')].find(item=>item.contentWindow?.__agcfPdf?.path===parameters.get('source'));
            const pdf=frame?.contentWindow?.PDFViewerApplication;
            if(frame?.contentWindow?.__agcfPdf?.ready){
              const scale=parameters.get('scale');if(scale&&/^(page-width|page-fit|auto|[0-9.]+)$/.test(scale))pdf.pdfViewer.currentScaleValue=scale;
              pdf.page=Math.max(1,Math.min(pdf.pagesCount,Number(parameters.get('page'))||1));clearInterval(restore);
            }else if(++attempts>=100)clearInterval(restore);
          },100);
          window.addEventListener('pagehide',()=>clearInterval(restore),{once:true});
        }
        return;
      }
      const latest = await window.__agcfPanelRpc("latestContext");
      const stamp=latest && latest.created + ':' + latest.revision;
      if (latest?.revision && stamp !== lastRequest) {
        if (latest.mode === 'workbench') {
          if (sessionStorage.getItem(handoffKey) === stamp) { lastRequest = stamp; return; }
          if (latest.path) {
            const opened = await window.__agcfOpenResearchFile(latest.path, 0, undefined, { nativeHandoff: true });
            if (!opened) throw Error('未能加载当前文件，请检查路径后重试。');
            sessionStorage.setItem(handoffKey, stamp);
          } else {
            window.__agcfWorkbenchNotice('未取得当前文件路径，可从工作台选择文件。');
          }
        } else {
          await window.__agcfOpenResearchFile(latest.path);
        }
        lastRequest = stamp;
      }
    } catch (error) {
      status.textContent = error.message;
      window.__agcfWorkbenchNotice(error.message);
    } finally {
      opening = false;
    }
  };
  let visible = false;
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) void follow();
  });
  visibility.observe(document.documentElement);
  const timer = setInterval(() => { if (visible) void follow(); }, 600);
  window.addEventListener("pagehide", () => {
    clearInterval(timer);
    visibility.disconnect();
  }, {
    once: true,
  });
})();
