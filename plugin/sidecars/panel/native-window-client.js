(() => {
 const scope=new URLSearchParams(location.search),id=scope.get('windowId'),detached=scope.get('detached')==='1';
 const operation=async(action,windowId=id,extra={})=>{
  const response=await window.__agcfResearchFetch('/api/window/'+action,{method:'POST',body:JSON.stringify({windowId,...extra})});
  const result=await response.json();if(!response.ok||result.error)throw Error(result.error||'窗口操作未完成。');return result;
 };
 const pdfOnly=location.pathname==='/pdf'||scope.get('windowMode')==='pdf';
 const documentOnly=pdfOnly||scope.get('windowMode')==='document';
 const frames=()=>[...document.querySelectorAll('.wf-pdf-frame'),...(document.querySelector('[data-agcf-workbench]')?.shadowRoot?.querySelectorAll('iframe[data-pdf]')||[])];
 if(documentOnly){const style=document.createElement('style');style.textContent='.wf-tree-pane,.wf-splitter,.agcf-workbench-menu{display:none!important}.wf-workbench{grid-template-columns:minmax(0,1fr)!important}';document.head.append(style);}
 const say=text=>{let status=document.getElementById('agcf-window-notice');if(!status){status=document.createElement('div');status.id='agcf-window-notice';status.setAttribute('role','status');document.body.append(status);const style=document.createElement('style');style.textContent='#agcf-window-notice{position:fixed;bottom:12px;left:12px;z-index:50000;max-width:calc(100vw - 48px);padding:9px 12px;border:1px solid #8885;border-radius:6px;background:var(--wf-content,var(--background,#fff));color:var(--wf-text,var(--foreground,#222));font:13px/1.5 system-ui;box-shadow:0 3px 12px #0002}';document.head.append(style);}status.textContent=text;};
 window.__agcfWindowNotice=say;
 const captureReadings=()=>frames().flatMap(frame=>{const app=frame.contentWindow?.PDFViewerApplication,pdf=frame.contentWindow?.__agcfPdf;return app?.pdfDocument?[{path:pdf.path,viewId:new URL(frame.src).searchParams.get('viewId')||'a',page:app.page,scale:app.pdfViewer.currentScaleValue,top:app.pdfViewer.container.scrollTop,left:app.pdfViewer.container.scrollLeft}]:[];});
 const waitForContent=async(source='',paneId)=>{
  for(let attempt=0;attempt<300;attempt++){
   const status=source?window.__agcfDocumentLoadState?.(source,paneId):null;
   if(status?.status==='error')throw Error(status.message||'文件加载失败，请重试。');
   if(window.__agcfResearchReady&&(!source||status?.status==='ready'))return;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('文件内容尚未加载，原窗口已保留，请重试。');
 };


 const restoreReturningReadings=async(windowId,{remapDocument=false}={})=>{
  const context=await operation('context',windowId);
  const original=[...document.querySelectorAll('.wf-pane')].map(pane=>({path:pane.querySelector('.wf-tab.active')?.dataset.path,paneId:pane.id.replace('wf-pane-',''),active:pane.classList.contains('active-pane')})).filter(tab=>tab.path).sort((a,b)=>Number(a.active)-Number(b.active));
  for(const reading of context.readings||[]){
   const paneId=remapDocument?'a':reading.viewId;
   const find=()=>frames().find(frame=>frame.contentWindow?.__agcfPdf?.path===reading.path&&(new URL(frame.src).searchParams.get('viewId')||'a')===paneId);
   if(!find())await window.__agcfOpenResearchFile?.(reading.path,0,paneId);
   let frame;
   for(let attempt=0;attempt<300;attempt++){
    frame=find();if(frame?.contentWindow?.__agcfPdf?.ready)break;
    const state=window.__agcfDocumentLoadState?.(reading.path,paneId);if(state?.status==='error')throw Error(state.message||'返回位置的 PDF 加载失败。');
    await new Promise(resolve=>setTimeout(resolve,100));
   }
   if(!frame?.contentWindow?.__agcfPdf?.ready)throw Error('返回位置的 PDF 尚未就绪，原窗口已保留。');
   const app=frame.contentWindow.PDFViewerApplication;app.pdfViewer.currentScaleValue=reading.scale;app.page=reading.page;
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   app.pdfViewer.container.scrollTo(reading.left,reading.top);
  }
  for(const tab of original){await window.__agcfOpenResearchFile?.(tab.path,0,tab.paneId);await waitForContent(tab.path,tab.paneId);}
 };
 window.__agcfCanCloseWindow=()=>![...document.querySelectorAll('.wf-tab.dirty')].length&&!frames().some(frame=>frame.contentWindow?.__agcfPdf?.isDirty());
 if(detached&&id){
  window.__agcfDockWorkbench=async()=>{if(!window.__agcfCanCloseWindow())throw Error('请先保存未保存的文件和批注。');await window.__agcfPrepareMove?.();await operation('dock',id,{readings:captureReadings(),source:window.__agcfCurrentDocument?.()?.path||scope.get('source')||''});say('正在放回反重力…');};
  (async()=>{
   for(let i=0;i<300&&!(pdfOnly?frames().some(frame=>frame.contentWindow?.__agcfPdf?.ready):window.__agcfResearchReady);i++)await new Promise(resolve=>setTimeout(resolve,100));
   if(!(pdfOnly?frames().some(frame=>frame.contentWindow?.__agcfPdf?.ready):window.__agcfResearchReady))throw Error('工作台加载未完成。');
   if(documentOnly)await waitForContent(scope.get('source'));
   await restoreReturningReadings(id,{remapDocument:documentOnly});
   await operation('ready');
  })().catch(error=>say(error.message));
  const poll=setInterval(async()=>{try{const status=await operation('state');if(status.state==='dock-requested'){if(window.__agcfCanCloseWindow())await window.__agcfDockWorkbench();else{await operation('dock-cancelled');say('请先保存未保存的文件和批注，再放回侧栏。');}}if((status.state==='docked'||status.state==='failed'&&window.__agcfCanCloseWindow())&&window.pywebview?.api?.close_window){const closed=await window.pywebview.api.close_window();if(closed!==false)clearInterval(poll);}}catch{}},800);
  addEventListener('pagehide',()=>clearInterval(poll),{once:true});
 }else{
  const returning=scope.get('returnWindowId');if(returning)(async()=>{await waitForContent(scope.get('source')||'');await restoreReturningReadings(returning);await operation('docked',returning);const clean=new URL(location.href);clean.searchParams.delete('returnWindowId');history.replaceState(null,'',clean);})().catch(error=>say(error.message));
  const moving=new Set();
  window.__agcfOpenDocumentWindow=async reading=>{
   if(moving.has(reading.path))return;moving.add(reading.path);
   try{
    const result=await window.__agcfPanelRpc('openReaderWindow',[{route:reading.isPdf?'/pdf':'/workbench',windowMode:'document',source:reading.path,readings:reading.isPdf?[reading]:[],workspace:scope.get('workspace')||''}]);
    if(window.__agcfCloseResearchFile){const closed=window.__agcfCloseResearchFile(reading.path,reading.viewId);if(!closed?.closed){await operation('cancel',result.windowId);throw Error(closed?.reason||'原文件已有新修改，已取消移出并保留原窗口。');}}else{const query=new URLSearchParams(location.search);query.set('windowId',result.windowId);query.set('source',reading.path);location.replace('/window-docked?'+query);return;}
    let restoring=false;const poll=setInterval(async()=>{if(restoring)return;restoring=true;try{const state=await operation('state',result.windowId);if(!['docking','closed'].includes(state.state))return;await window.__agcfOpenResearchFile?.(reading.path,0,reading.viewId);await waitForContent(reading.path,reading.viewId);if(state.state==='docking')await restoreReturningReadings(result.windowId);if(state.state==='docking')await operation('docked',result.windowId);clearInterval(poll);moving.delete(reading.path);}catch(error){say(error.message);}finally{restoring=false;}},800);
    addEventListener('pagehide',()=>clearInterval(poll),{once:true});
   }catch(error){moving.delete(reading.path);throw error;}
  };
  window.__agcfOpenPdfWindow=reading=>window.__agcfOpenDocumentWindow({...reading,isPdf:true});
  let workbenchMove;
  window.__agcfMoveWorkbench=extra=>{if(workbenchMove)return workbenchMove;workbenchMove=(async()=>{
   const move=await window.__agcfPrepareMove?.()||{};
   const readings=[...document.querySelectorAll('.wf-pdf-frame')].map(frame=>{const app=frame.contentWindow?.PDFViewerApplication;if(!app?.pdfDocument)return null;return {path:frame.contentWindow.__agcfPdf.path,viewId:new URL(frame.src).searchParams.get('viewId'),page:app.page,scale:app.pdfViewer.currentScaleValue,top:app.pdfViewer.container.scrollTop,left:app.pdfViewer.container.scrollLeft};}).filter(Boolean);
   say('正在准备插件窗口…');
   const result=await window.__agcfPanelRpc('openReaderWindow',[{route:'/workbench',source:move.source||extra?.source||'',workspace:scope.get('workspace')||'',readings}]);
   if(!window.__agcfCanCloseWindow()){await operation('cancel',result.windowId);throw Error('工作台已有新修改，已取消移动并保留原窗口。');}
   const query=new URLSearchParams(location.search);query.set('windowId',result.windowId);location.replace('/window-docked?'+query);
  })().finally(()=>{workbenchMove=null;});return workbenchMove;};
 }
})();
