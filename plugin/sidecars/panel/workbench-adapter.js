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
  add('查看当前文件所在仓库的提交记录',()=>{const path=window.__agcfCurrentDocument?.()?.path;if(!path)throw Error('请先在工作台打开一个本地文件。');location.href='/git?path='+encodeURIComponent(path);});
  add('左右分栏',()=>document.getElementById('split-h-btn').click());
  add('上下分栏',()=>document.getElementById('split-v-btn').click());
  const detached=new URLSearchParams(location.search).get('detached')==='1';
  add(detached?'放回侧栏':'移出工作台',async()=>{if(detached)await window.__agcfDockWorkbench();else await window.__agcfMoveWorkbench();});
  add("定位 PDF", async () => {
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
  });
  add("字数统计", async () => {
    const file = window.__agcfCurrentDocument?.()?.path;
    if (!file) throw Error("请先打开文本或 LaTeX 文件。");
    const out = await rpc("/api/wordcount", { path: file });
    status.textContent = out.stats
      ? `${out.stats.wordCount} 字词 · 汉字 ${out.stats.cjkChars} · 英文/数字 ${out.stats.enWords}`
      : out.error || "未找到关联的 LaTeX 源稿";
  });
  menu.append(status);
  toolbar.addEventListener('toggle',()=>{
    if(!toolbar.open)return;
    const path=window.__agcfCurrentDocument?.()?.path||'';
    for(const button of menu.querySelectorAll('button')){
      if(button.textContent==='定位 PDF')button.hidden=!/\.tex$/i.test(path);
      if(button.textContent==='字数统计')button.hidden=!/\.(tex|md|txt)$/i.test(path);
    }
    const box=summary.getBoundingClientRect();
    menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,box.right-menu.offsetWidth))+'px';
    menu.style.top=Math.min(box.bottom+6,innerHeight-menu.offsetHeight-8)+'px';
  });
  document.addEventListener('pointerdown',event=>{if(!toolbar.contains(event.target))toolbar.open=false;});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&toolbar.open){toolbar.open=false;summary.focus();}});

  document.querySelector('#wf-pane-a .wf-tabbar-actions').append(toolbar);
  const layoutButton=document.getElementById('split-layout-btn');layoutButton.textContent='分栏';layoutButton.classList.add('agcf-layout-label');layoutButton.setAttribute('aria-label','分栏布局');
  add('发给 Agent',async()=>{const payload=window.__agcfCurrentDocument();if(!payload)throw Error('请先打开文件。');await window.__agcfSendToAgent(payload);status.textContent='已放入主 Agent 输入框';});
  window.__agcfOpenNativeFile=async path=>{
    const dirty=[...document.querySelectorAll('.wf-tab.dirty')].some(tab=>tab.dataset.path===path);
    const pdf=[...document.querySelectorAll('.wf-pdf-frame')].find(frame=>frame.contentWindow?.__agcfPdf?.path===path);
    if(dirty||pdf?.contentWindow?.__agcfPdf?.isDirty())throw Error('请先保存修改，再切换到原生查看。');
    await window.__agcfHostAction('native',{path});
  };
  window.__agcfWindowActions=true;
  window.__agcfInstallFileModes=(pane,tab)=>{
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
  const folders=document.createElement('button');folders.type='button';folders.className='wf-btn';folders.textContent='+ 目录';folders.title='添加常用目录，在其他对话中也可使用';folders.onclick=async()=>{folders.disabled=true;try{const selected=await window.__agcfHostAction('folder');if(!selected.path)return;await rpc('/api/wf/global-roots',{action:'add',path:selected.path});await window.__agcfRefreshRoots();}catch(error){status.textContent=error.message;toolbar.open=true;}finally{folders.disabled=false;}};const searchWrap=document.querySelector('.wf-search-wrap'),searchRow=document.createElement('div');searchRow.className='agcf-tree-search-row';searchWrap.before(searchRow);searchRow.append(searchWrap,locate,folders);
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
