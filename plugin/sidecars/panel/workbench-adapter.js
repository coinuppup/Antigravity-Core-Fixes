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
    const active = document.querySelector(".active-pane");
    const editor = active?.querySelector("textarea");
    const source = active?.querySelector('[data-wf-el="txt-editor"]') || editor;
    const file =
      active?.querySelector(".wf-tab.active")?.dataset.path ||
      window.__agcfActiveSource;
    if (!file) throw Error("请先在工作台打开 LaTeX 文件。");
    const line = source
      ? source.value.slice(0, source.selectionStart).split("\n").length
      : 1;
    const preferredPdfs=[...document.querySelectorAll('.wf-pdf-frame')].map(frame=>frame.contentWindow?.__agcfPdf?.path).filter(Boolean);
    const out = await rpc('/api/synctex/forward-source',{texFile:file,line,preferredPdfs});
    const pdfPath=out.pdfPath;
    if (!out.ok) throw Error(out.reason);
    await window.__agcfOpenResearchFile(pdfPath);
    const timer = setInterval(() => {
      for (const frame of document.querySelectorAll(".wf-pdf-frame")) {
        const viewer = frame.contentWindow?.__agcfPdf;
        if (viewer?.ready && viewer.path === pdfPath) {
          viewer.jump(out);
          clearInterval(timer);
          return;
        }
      }
    }, 100);
    setTimeout(() => clearInterval(timer), 15000);
  };
  const wordCount=async () => {
    const file = window.__agcfCurrentDocument?.()?.path;
    if (!file) throw Error("请先打开文本或 LaTeX 文件。");
    const out = await rpc("/api/wordcount", { path: file });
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
  function ensureDocumentAi(){
    if(documentAiLoading)return documentAiLoading;
    documentAiLoading=new Promise((resolve,reject)=>{
      const css=document.createElement('link');css.rel='stylesheet';css.href='/research-ai.css';document.head.append(css);
      const toggle=document.createElement('button');toggle.id='ai-toggle-btn';toggle.hidden=true;
      const count=document.createElement('span');count.id='ai-msg-count';count.hidden=true;
      const splitter=document.createElement('div');splitter.id='ai-chat-splitter';splitter.style.display='none';
      const pane=document.createElement('aside');pane.id='ai-chat-pane';pane.className='ai-chat-pane';pane.style.display='none';pane.setAttribute('aria-label','当前文件问答');
      document.body.append(toggle,count,splitter,pane);
      const script=document.createElement('script');script.src='/research-ai.js';script.onload=()=>resolve();script.onerror=()=>{documentAiLoading=null;reject(Error('文档问答面板加载失败，请重试。'));};document.body.append(script);
    });
    return documentAiLoading;
  }
  async function askCurrentFile(){
    const payload=window.__agcfCurrentDocument?.();
    if(!payload?.path)throw Error('请先打开一个本地文件。');
    if(/\.pdf$/i.test(payload.path)){window.pdfAiChat?.close();const frame=[...document.querySelectorAll('.wf-pdf-frame')].find(item=>item.contentWindow?.__agcfPdf?.path===payload.path);if(!frame)throw Error('PDF 阅读器尚未就绪，请稍后重试。');frame.contentDocument?.getElementById('ai-toggle-btn')?.click();return;}
    window.appState={currentTarget:payload.path,isGeneric:true};document.body.classList.add('agcf-generic-ai');
    await ensureDocumentAi();
    window.dispatchEvent(new CustomEvent('pdf-rendered',{detail:{pdfPath:payload.path}}));
    if(payload.selectedText)await window.pdfAiChat.attachFromSelection({kind:'selection',page:1,text:payload.selectedText});
    else await window.pdfAiChat.open();
  }
  window.__agcfAskCurrentFile=askCurrentFile;
  const fileActions=new Map();
  let selectionUpdate=0;
  document.addEventListener('selectionchange',()=>{
    if(selectionUpdate)return;
    selectionUpdate=requestAnimationFrame(()=>{
      selectionUpdate=0;
      const pane=document.querySelector('.wf-pane.active-pane');
      const actions=pane&&fileActions.get(pane.id);
      if(!actions||actions.hidden)return;
      const selected=Boolean(window.__agcfCurrentDocument?.()?.selectedText);
      actions.children[0].textContent=selected?'问选区':'问当前文件';
      actions.children[1].textContent=selected?'将选区加入主对话草稿':'加入主对话草稿';
    });
  });
  function installFileActions(pane,tab){
    if(!pane||!tab)return;
    let actions=fileActions.get(pane.id);
    if(!actions){
      actions=document.createElement('div');actions.className='agcf-file-actions';
      const ask=document.createElement('button');ask.type='button';ask.textContent='问当前文件';ask.title='在插件内独立问答，回答不会进入主 Agent 对话';ask.onclick=()=>askCurrentFile().catch(error=>window.__agcfDeliveryNotice?.(error.message,{},true));
      const cite=document.createElement('button');cite.type='button';cite.textContent='加入主对话草稿';cite.title='引用当前文件或选区；不会自动发送消息';
      cite.onclick=async()=>{const payload=window.__agcfCurrentDocument?.();if(!payload){status.textContent='请先打开文件。';toolbar.open=true;return;}try{await window.__agcfSendToAgent(payload);window.__agcfDeliveryNotice?.('已加入主对话草稿，尚未发送',payload);}catch(error){window.__agcfDeliveryNotice?.(error.message,payload,true);}};
      const sync=document.createElement('button');sync.type='button';sync.textContent='定位 PDF';sync.title='从当前 TeX 行定位到编译出的 PDF（需要 SyncTeX）';sync.onclick=()=>locatePdf().catch(error=>window.__agcfDeliveryNotice?.(error.message,{},true));
      const words=document.createElement('button');words.type='button';words.textContent='字数';words.title='统计当前文本或 TeX 源稿的字数';words.onclick=()=>wordCount().catch(error=>window.__agcfDeliveryNotice?.(error.message,{},true));
      actions.append(ask,cite,sync,words);pane.querySelector('.wf-subbar-controls')?.after(actions);fileActions.set(pane.id,actions);
    }
    actions.hidden=/\.pdf$/i.test(tab.path||'');
    actions.children[2].hidden=!/\.tex$/i.test(tab.path||'');
    actions.children[3].hidden=!/\.(tex|md|txt)$/i.test(tab.path||'');
  }
  window.__agcfOpenNativeFile=async path=>{
    const dirty=[...document.querySelectorAll('.wf-tab.dirty')].some(tab=>tab.dataset.path===path);
    const pdf=[...document.querySelectorAll('.wf-pdf-frame')].find(frame=>frame.contentWindow?.__agcfPdf?.path===path);
    if(dirty||pdf?.contentWindow?.__agcfPdf?.isDirty())throw Error('请先保存修改，再切换到原生查看。');
    await window.__agcfHostAction('native',{path});
  };
  window.__agcfWindowActions=true;
  window.__agcfInstallFileModes=(pane,tab)=>{
    installFileActions(pane,tab);
    if(window.appState?.isGeneric&&window.pdfAiChat?.getState()?.open){
      if(/\.pdf$/i.test(tab.path||''))window.pdfAiChat.close();
      else{window.appState.currentTarget=tab.path;window.dispatchEvent(new CustomEvent('pdf-rendered',{detail:{pdfPath:tab.path}}));}
    }
    let modes=pane.querySelector('.agcf-window-actions');
    if(!modes){modes=document.createElement('div');modes.className='agcf-window-actions';modes.innerHTML='<button type="button">原生</button><button type="button" data-action="popout">移出</button>';pane.querySelector('.wf-tabbar-actions').append(modes);}
    const native=modes.querySelector('button'),popout=modes.querySelector('[data-action=popout]');
    native.title='在反重力中打开当前文件';native.onclick=()=>window.__agcfOpenNativeFile(tab.path).catch(error=>{status.textContent=error.message;toolbar.open=true;});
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
  const workbench = document.getElementById("workbench");
  workbench.style.height = "100vh";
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
  let latestRevision = 0,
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
        await window.__agcfOpenResearchFile(
          parameters.get("source"),
          Number(parameters.get("line")) || 1,
        );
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
      if (latest?.revision && latest.revision !== latestRevision) {
        latestRevision = latest.revision;
        await window.__agcfOpenResearchFile(latest.path);
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      opening = false;
    }
  };
  const timer = setInterval(follow, 1500);
  window.addEventListener("pagehide", () => clearInterval(timer), {
    once: true,
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin) return;
    if (
      ![...document.querySelectorAll("iframe")].some(
        (frame) => frame.contentWindow === event.source,
      )
    )
      return;
    if (event.data?.type === "agcf-source-location")
      void window.__agcfOpenResearchFile(event.data.path, event.data.line);
  });
})();
