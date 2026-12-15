import {translateSelection} from './pdf-translation.mjs';
/* Keep Mozilla's distributed files unmodified. Inject only plugin-owned UI. */
import {readFile} from 'node:fs/promises';
import {resourceURL} from './resources.mjs';
import {checkPdfDocument,readPdfDocument,savePdfDocument} from './pdf-documents.mjs';
export const pdfBridgeCSS=`
:root{--ag-bg:light-dark(#fff,#202124);--ag-bar:light-dark(#fafafa,#27282b);--ag-line:light-dark(#e5e5e8,#414247);--ag-fg:light-dark(#30323a,#e4e5eb);--ag-muted:light-dark(#666a75,#b6bac5);--ag-hover:light-dark(#ededf1,#37393f);--ag-selected:light-dark(#e5e7eb,#424650)}
#agcf-pdf-savebar,#agcf-pdf-tools{position:absolute;left:0;right:0;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:0 10px;background:var(--ag-bar);color:var(--ag-fg);font:12px system-ui;border-bottom:1px solid var(--ag-line);z-index:1000}
#agcf-pdf-savebar{top:0;height:36px;background:var(--ag-bg)}
#agcf-pdf-savebar button,#agcf-pdf-tools button,#agcf-pdf-footer button{height:26px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;gap:4px;border:1px solid transparent;border-radius:5px;padding:0 7px;background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap}
#agcf-pdf-savebar button{color:var(--ag-muted);font-size:11px;padding:0 5px}
[data-density=comfortable] #agcf-pdf-tools{min-height:44px}#agcf-pdf-tools button[hidden],#agcf-pdf-savebar button[hidden],#agcf-pdf-footer button[hidden]{display:none}#agcf-pdf-tools button:hover,#agcf-pdf-savebar button:hover,#agcf-pdf-footer button:hover{background:var(--ag-hover)}
#agcf-pdf-tools button[aria-pressed=true],#agcf-pdf-footer button[aria-pressed=true]{background:var(--ag-selected);color:var(--ag-fg);border-color:var(--ag-line)}
#agcf-pdf-tools button:focus-visible,#agcf-pdf-savebar button:focus-visible,#agcf-pdf-footer button:focus-visible,#agcf-page-number:focus-visible{outline:2px solid #5174bd;outline-offset:-2px}
#agcf-pdf-tools button:disabled,#agcf-pdf-savebar button:disabled,#agcf-pdf-footer button:disabled{opacity:.4;cursor:default}
#agcf-pdf-tools{top:0;min-height:36px}
#agcf-pdf-tools svg,#agcf-pdf-footer svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.agcf-separator{height:17px;width:1px;background:var(--ag-line);margin:0 4px;flex:none}.agcf-spacer{flex:1;min-width:4px}
#agcf-page-controls{display:flex;align-items:center;flex:none;font-variant-numeric:tabular-nums;border:1px solid var(--ag-line);border-radius:5px;height:26px}
#agcf-page-number{width:34px;min-width:0;padding:0;border:0;background:transparent;text-align:center;color:inherit;font:inherit;appearance:textfield}#agcf-page-number::-webkit-inner-spin-button{appearance:none}
#agcf-page-count{color:var(--ag-muted);padding-right:6px}
#agcf-pdf-state{display:block;height:22px;line-height:22px;padding:0 10px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11px/22px system-ui;background:var(--ag-bg);color:var(--ag-muted);border-top:1px solid var(--ag-line);z-index:1000}
#outerContainer{position:absolute;inset:36px 0 22px;width:auto;height:auto;background:light-dark(#f1f2f5,#17181b)}
#mainContainer{min-width:0}#toolbarContainer{display:none!important}#viewerContainer{top:0}#sidebarContainer{top:0}
#secondaryOpenFile,#editorSignature,#addSignature{display:none!important}

`;
const icon=path=>'<svg aria-hidden="true" viewBox="0 0 20 20">'+path+'</svg>';
const tool=(mode,label,path,title)=>'<button type="button" data-agcf-pdf-mode="'+mode+'" aria-pressed="false" disabled title="'+title+'">'+icon(path)+label+'</button>';
const action=(id,label,path,text='')=>'<button type="button" id="'+id+'" title="'+label+'" aria-label="'+label+'">'+icon('<path d="'+path+'"/>')+text+'</button>';
const sidebarTools=[
 ['outline','目录','M4 5h2m3 0h7M4 10h2m3 0h7M4 15h2m3 0h7'],
 ['thumbs','页面缩略图','M3 3h5v6H3zM12 3h5v6h-5zM3 12h5v5H3zM12 12h5v5h-5z'],
 ['attachments','附件','M6 10l5-5a3 3 0 0 1 4 4l-6 6a4 4 0 0 1-6-6l6-6m-3 7a1.5 1.5 0 0 0 2 2l5-5'],
 ['layers','图层','m2 7 8-4 8 4-8 4zm0 4 8 4 8-4M2 15l8 4 8-4'],
];
const layouts=[['continuous','连续滚动'],['single','单页'],['double','双页'],['book','封面独立双页'],['horizontal','横向滚动'],['overview','多页鸟瞰']];
export const pdfReaderChrome=`<div id="agcf-pdf-savebar"><button id="agcf-pdf-save" disabled title="将标注写回当前 PDF，不生成副本">保存标注</button><button id="agcf-pdf-locate" title="定位当前文件" aria-label="定位当前文件"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="6.5"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg></button><button id="agcf-pdf-native" title="切换到原生 PDF 阅读器">原生阅读</button><button id="agcf-pdf-export" title="导出带标注 PDF">导出</button></div>
<div id="agcf-pdf-tools" role="toolbar" aria-label="PDF 阅读与标注工具"><div id="agcf-reader-sidebar" role="group" aria-label="文档导航">
${sidebarTools.map(([id,label,path])=>action('agcf-pdf-'+id,label,path)).join('')}
</div><div id="agcf-reader-actions" role="group" aria-label="标注">
<button id="agcf-annotation-handle" type="button" hidden aria-label="拖动标注工具栏" title="拖动标注工具栏" tabindex="-1">
${icon('<path d="M7 4h.1M13 4h.1M7 10h.1M13 10h.1M7 16h.1M13 16h.1"/>')}</button>
${tool(0,'阅读','<path d="M2 4h6l2 2 2-2h6v12h-6l-2 2-2-2H2zM10 6v12"/>','选择与复制文字；退出标注模式')}
${tool(9,'高亮','<path d="m5 12 7-9 5 4-7 9H5zM3 18h10"/>','选择高亮后拖选正文')}
${tool(3,'文字','<path d="M4 4h12M10 4v13M7 17h6"/>','在页面单击添加文字')}
${tool(15,'手绘','<path d="M3 15c3-12 5-11 4-3s3-1 4-3 0 7 6 3"/>','在页面拖动绘制笔迹')}
<button id="agcf-pdf-translate" title="翻译选区" aria-label="翻译选区">${icon('<path d="M2 4h9M6 2v2M4 5c0 4 5 7 5 7M9 4c0 4-4 7-7 8M11 17l3-9 4 9M12 14h5"/>')}</button></div>
<div id="agcf-reader-assist" role="group" aria-label="查找与问答">
${action('agcf-pdf-find','文件内查找','M12 12l4 4M13 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0')}
</div></div><footer id="agcf-pdf-footer"><div id="agcf-pdf-footer-track" role="toolbar" aria-label="PDF 底栏，可横向滚动" tabindex="0"><div id="agcf-reader-navigation" role="group" aria-label="翻页、缩放与页面布局">
<div id="agcf-page-controls">${action('agcf-page-first','首页','M5 5v10m9-10-5 5 5 5')}<button id="agcf-page-prev" title="上一页" aria-label="上一页">${icon('<path d="m12 5-5 5 5 5"/>')}</button><input id="agcf-page-number" aria-label="页码" type="number" min="1" value="1"><span id="agcf-page-count">/ —</span><button id="agcf-page-next" title="下一页" aria-label="下一页">${icon('<path d="m8 5 5 5-5 5"/>')}</button>${action('agcf-page-last','末页','M15 5v10M6 5l5 5-5 5')}</div>
<button id="agcf-zoom-out" title="缩小" aria-label="缩小">${icon('<path d="M4 10h12"/>')}</button>
<button id="agcf-zoom-fit" title="适应页面宽度">适宽</button><button id="agcf-zoom-page" title="适应整页">整页</button>
<button id="agcf-zoom-actual" title="实际大小">100%</button>
<button id="agcf-zoom-in" title="放大" aria-label="放大">${icon('<path d="M4 10h12M10 4v12"/>')}</button>
<select id="agcf-pdf-layout" aria-label="页面布局" title="页面布局">
${layouts.map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')}
</select></div><div id="agcf-reader-utilities" role="group" aria-label="文件与工具">
${action('agcf-pdf-hand','手形拖动','M6 10V5a1 1 0 0 1 2 0v4-6a1 1 0 0 1 2 0v6-5a1 1 0 0 1 2 0v5-3a1 1 0 0 1 2 0v7a5 5 0 0 1-9 3l-3-4a1.3 1.3 0 0 1 2-1z')}
${action('agcf-pdf-present','全屏演示','M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5','全屏')}
${action('agcf-pdf-rotate-cw','顺时针旋转','M16 7V3m0 4h-4a6 6 0 1 0 4 5')}
${action('agcf-pdf-rotate-ccw','逆时针旋转','M4 7V3m0 4h4a6 6 0 1 1-4 5')}
${action('agcf-pdf-print','打印 PDF','M5 7V3h10v4M5 14H3V7h14v7h-2M5 11h10v6H5z')}
${action('agcf-pdf-properties','文档属性','M10 9v6m0-10h.01M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0')}
</div><div id="agcf-tool-prefs" role="group" aria-label="标注工具栏">
<button id="agcf-annotation-placement" type="button" aria-label="浮动标注栏" aria-pressed="false" title="切换固定和浮动标注栏">固定</button>
<button id="agcf-annotation-direction" type="button" aria-label="竖向标注栏" aria-pressed="false" title="切换标注栏横向和竖向">横向</button>
</div></div><span id="agcf-pdf-state" role="status" aria-live="polite">正在加载 PDF…</span></footer><aside id="agcf-pdf-translation" hidden aria-label="选区翻译"><header><strong>选区翻译</strong><button id="agcf-pdf-translation-close" aria-label="关闭译文">关闭</button></header><p role="status"></p></aside>`;
export const pdfBridgeSource=String.raw`(()=>{
 let app,session,dirty=false,saving=false,ready=false,disposed=false,serializing=false,editRevision=0,pdfWorker;
 const query=new URLSearchParams(location.search),path=query.get('localPath');
 const transport=parent!==window&&parent.sidecar;
 const rawFetch=window.fetch.bind(window),token=parent!==window?new URLSearchParams(parent.location.search).get('token'):null;
 // The native plugin gateway authenticates module/Fetch requests separately
 // from classic scripts. Keep every reader resource on the SDK's auth path.
 window.fetch=(input,options={})=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url,location.href);return url.protocol===location.protocol&&url.host===location.host&&transport?transport.fetch(input,options):rawFetch(input,options);};
 function authenticated(path){const url=new URL(path,location.href);if(token)url.searchParams.set('token',token);return url.href;}
 async function boot(){
  try{
   if(!transport)throw Error('请从 Core Fixes 插件标签打开 PDF。');
   await import(authenticated('/pdfjs/build/pdf.mjs'));if(disposed)return;
   pdfWorker=new Worker(authenticated('/pdfjs/build/pdf.worker.mjs'),{type:'module'});
   pdfWorker.addEventListener('error',()=>say('PDF 线程加载失败，请刷新或使用原生打开。'));
   await import(authenticated('/pdfjs/web/viewer.mjs'));
  }catch(error){say('PDF 引擎加载失败：'+error.message+'。可点击原生打开。');}
 }
 let syncPage=()=>{};
 let selectedText='',translating=false,translationSeq=0,translationInput='',translationOutput='',translationController;
 document.addEventListener('selectionchange',()=>{const selection=window.getSelection();selectedText=selection?.anchorNode?.parentElement?.closest('.textLayer')?selection.toString().trim():'';});
 const state=()=>document.getElementById('agcf-pdf-state'),save=()=>document.getElementById('agcf-pdf-save');
 function say(text){if(state())state().textContent=text;}
 function modified(value){if(value)editRevision++;dirty=value;if(save())save().disabled=!ready||saving||!dirty;say(dirty?'有未保存标注 · 点击保存写回当前 PDF':'PDF.js · 标注保存在当前 PDF 中');}
 async function post(route,body){if(!transport)throw Error('请从 Core Fixes 插件标签打开 PDF。');const response=await transport.fetch(route,{method:'POST',body:JSON.stringify(body)});if(!response.ok){let out;try{out=await response.json();}catch{}throw Error(out?.error||'PDF 请求失败');}return response;}
 function base64(data){const chunks=[];for(let i=0;i<data.length;i+=32768)chunks.push(String.fromCharCode(...data.subarray(i,i+32768)));return btoa(chunks.join(''));}
 async function persist(){
  if(!ready||saving)return false;saving=true;save().disabled=true;say('正在保存标注…');
  try{
   app.pdfViewer._layerProperties.annotationEditorUIManager?.endCurrentEditing();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const savedRevision=editRevision;serializing=true;let bytes;try{bytes=await app.pdfDocument.saveDocument();}finally{serializing=false;}
   await (await post('/pdf/save',{id:session,base64:base64(bytes)})).json();
   if(savedRevision===editRevision){app.pdfDocument.annotationStorage.resetModified();delete app._annotationStorageModified;modified(false);say('标注已保存到当前 PDF');}else{modified(true);say('上一批标注已保存；新修改尚未保存。');}return true;
  }catch(error){modified(true);say('保存失败：'+error.message);return false;}
  finally{saving=false;save().disabled=!ready||!dirty;}
 }
 const viewKey='agcf-pdf-refresh:'+(parent.sidecar?.conversationId||'')+':'+path+':'+(query.get('viewId')||'main');
 function rememberView(){
  if(!app?.pdfDocument)return;
  try{localStorage.setItem(viewKey,JSON.stringify(readingPosition()));}catch{}
 }
 window.flushReadingStateNow=rememberView;
 function readingPosition(){
  const reader=app.pdfViewer;
  return {page:app.page,scale:reader.currentScaleValue,top:reader.container.scrollTop,left:reader.container.scrollLeft,scroll:reader.scrollMode,spread:reader.spreadMode,sidebar:app.viewsManager.visibleView};
 }
 let syncReadingTools=()=>{};
 let checking=false;
 async function checkForRefresh(){
  if(!ready||disposed||checking||saving)return;
  checking=true;
  try{
   const {changed,rebuilding}=await(await post('/pdf/check',{id:session})).json();
   if(rebuilding){say('PDF 编译输出正在更新，完成后自动刷新。');return;}
   if(!changed||disposed||saving)return;
   if(dirty){say('磁盘上的 PDF 已更新。请先导出未保存的标注。');return;}
   if(window.__agcfPdfHasCommentDraft?.()){say('磁盘上的 PDF 已更新。请先处理当前批注草稿。');return;}
   sessionStorage.setItem(viewKey,JSON.stringify(readingPosition()));
   location.reload();
  }catch(error){if(error.message.includes('会话已失效')){if(dirty)say('阅读会话已失效，请先导出标注，再刷新阅读器。');else if(window.__agcfPdfHasCommentDraft?.())say('阅读会话已失效。请先复制当前批注草稿。');else location.reload();}}
  finally{checking=false;}
 }
 const configure=event=>{
  if(event.detail?.source!==window)return;
  parent.document.removeEventListener('webviewerloaded',configure);document.removeEventListener('webviewerloaded',configure);
  app=window.PDFViewerApplication;
  window.PDFViewerApplicationOptions.setAll({workerPort:pdfWorker,workerSrc:authenticated('/pdfjs/build/pdf.worker.mjs'),defaultUrl:'',disablePreferences:true,enableScripting:false,isEvalSupported:false,enableComment:true,enableHighlightFloatingButton:false,enableAltTextModelDownload:false,enableGuessAltText:false,enableSignatureEditor:false,enableSplitMerge:false,externalLinkTarget:2,defaultZoomValue:'page-width',localeProperties:{lang:'zh-CN'}});
  app.initializedPromise.then(async()=>{
   try{
    const response=await post('/pdf/document',{path});if(disposed)return;
    session=response.headers.get('X-Pdf-Session');const data=new Uint8Array(await response.arrayBuffer());
    const resourceBase=new URL('/pdfjs/web/',location.href);
    await app.open({data,useWorkerFetch:false,cMapUrl:new URL('cmaps/',resourceBase).href,standardFontDataUrl:new URL('standard_fonts/',resourceBase).href,wasmUrl:new URL('wasm/',resourceBase).href,iccUrl:new URL('iccs/',resourceBase).href,filename:path.split(/[\\/]/).pop()});
    if(disposed)return;await app.pdfLoadingTask.promise;await app.pdfViewer.firstPagePromise;
    if(disposed)return;
    const storage=app.pdfDocument.annotationStorage,set=storage.onSetModified,reset=storage.onResetModified;
    storage.onSetModified=()=>{set?.();modified(true);};storage.onResetModified=()=>{reset?.();if(!serializing&&!saving)modified(false);};
    // Cmd/Ctrl+S and Mozilla's save/download button save back through the same
    // session. Explicit export remains available after conflicts.
    app.downloadOrSave=persist;
    const previousView=sessionStorage.getItem(viewKey)||localStorage.getItem(viewKey);
    const defaultSidebar=innerWidth>=600;
    let preferredSidebar;
    if(previousView){
     sessionStorage.removeItem(viewKey);
     try{
      const {page,scale,top,left,scroll,spread,sidebar}=JSON.parse(previousView);
      if([0,1,2,3].includes(scroll))app.pdfViewer.scrollMode=scroll;
      if([0,1,2].includes(spread))app.pdfViewer.spreadMode=spread;
      preferredSidebar=sidebar;
      if(typeof scale==='string'||typeof scale==='number')app.pdfViewer.currentScaleValue=scale;
      app.page=Math.max(1,Math.min(Number(page)||1,app.pagesCount));
      await app.pdfViewer.pagesPromise;
      if(disposed)return;
      app.pdfViewer.container.scrollTo(Number(left)||0,Number(top)||0);
     }catch{localStorage.removeItem(viewKey);}
    }
    const refreshTimer=setInterval(checkForRefresh,2500);
    window.addEventListener('pagehide',()=>clearInterval(refreshTimer),{once:true});
    if(preferredSidebar===1||preferredSidebar===2||preferredSidebar===undefined&&defaultSidebar)app.viewsManager.switchView(1,true);
    let chooseInitialOutline=preferredSidebar===2||preferredSidebar===undefined&&defaultSidebar;
    const sidebarChoice=()=>{chooseInitialOutline=false;};
    document.getElementById('agcf-reader-sidebar').addEventListener('click',sidebarChoice);
    const sidebarLoaded=()=>{
      if(chooseInitialOutline&&!app.viewsManager.outlineButton.disabled)app.viewsManager.switchView(2,true);
      chooseInitialOutline=false;
      for(const [button,name] of [['attachments','attachmentsButton'],['layers','layersButton']]){
        document.getElementById('agcf-pdf-'+button).hidden=app.viewsManager[name].disabled;
      }
      syncReadingTools();
    };
    for(const [event,view] of [['outlineloaded','outline'],['attachmentsloaded','attachments'],['layersloaded','layers']]){
      app.eventBus.on(event,()=>{if(view==='outline')sidebarLoaded();else {
        const index=view==='attachments'?3:4;
        if(preferredSidebar===index&&!app.viewsManager[view+'Button'].disabled)app.viewsManager.switchView(index,true);
        document.getElementById('agcf-pdf-'+view).hidden=app.viewsManager[view+'Button'].disabled;
      }});
    }
    if(app.pdfOutlineViewer._outline||app.viewsManager.outlineButton.disabled)sidebarLoaded();
    for(const event of ['sidebarviewchanged','scrollmodechanged','spreadmodechanged','scalechanging'])app.eventBus.on(event,()=>{
     syncReadingTools();
     if(ready)rememberView();
    });
    app.eventBus.on('cursortoolchanged',({tool})=>document.getElementById('agcf-pdf-hand').setAttribute('aria-pressed',String(tool===1)));
    ready=true;syncPage();syncReadingTools();app.eventBus.on('pagechanging',()=>{syncPage();rememberView();});const positionTimer=setInterval(rememberView,1500);window.addEventListener('pagehide',()=>clearInterval(positionTimer),{once:true});for(const button of document.querySelectorAll('[data-agcf-pdf-mode]'))button.disabled=false;modified(false);
    app.eventBus.on('annotationeditormodechanged',({mode})=>{for(const button of document.querySelectorAll('[data-agcf-pdf-mode]'))button.setAttribute('aria-pressed',String(Number(button.dataset.agcfPdfMode)===mode));});
   }catch(error){say('PDF 加载失败：'+error.message);}
  });
 };
 // The generic viewer dispatches this event on parent.document for embeds.
 parent.document.addEventListener('webviewerloaded',configure);document.addEventListener('webviewerloaded',configure);
 document.addEventListener('DOMContentLoaded',()=>{
  save().onclick=persist;
  const tools=document.getElementById('agcf-pdf-tools');
  const footer=document.getElementById('agcf-pdf-footer');
  const dimensions=new ResizeObserver(()=>{
   document.documentElement.style.setProperty('--agcf-pdf-toolbar-height',tools.offsetHeight+'px');
   document.documentElement.style.setProperty('--agcf-pdf-footer-height',footer.offsetHeight+'px');
  });
  dimensions.observe(tools);
  dimensions.observe(footer);
  window.addEventListener('pagehide',()=>dimensions.disconnect(),{once:true});

  const applySettings=async()=>{try{const value=await parent.__agcfPanelRpc('readerSettings');document.documentElement.style.colorScheme=value.theme==='system'?'light dark':value.theme;document.documentElement.dataset.density=value.toolbarDensity;document.getElementById('agcf-pdf-translate').hidden=!value.showTranslation;document.getElementById('agcf-pdf-locate').hidden=!value.showFileLocator;}catch{}};void applySettings();const settingsTimer=setInterval(applySettings,3000);window.addEventListener('pagehide',()=>clearInterval(settingsTimer),{once:true});
  document.getElementById('agcf-page-count').title=path;
  const pageNumber=document.getElementById('agcf-page-number');
  syncPage=()=>{pageNumber.value=app.page;pageNumber.max=app.pagesCount;document.getElementById('agcf-page-count').textContent='/ '+app.pagesCount;document.getElementById('agcf-page-prev').disabled=app.page<=1;document.getElementById('agcf-page-next').disabled=app.page>=app.pagesCount;document.getElementById('agcf-page-first').disabled=app.page<=1;document.getElementById('agcf-page-last').disabled=app.page>=app.pagesCount;};

  pageNumber.onchange=()=>{if(ready){app.page=Math.max(1,Math.min(app.pagesCount,Number(pageNumber.value)||1));syncPage();}};
  document.getElementById('agcf-page-prev').onclick=()=>{if(ready)app.pdfViewer.previousPage();};
  document.getElementById('agcf-page-next').onclick=()=>{if(ready)app.pdfViewer.nextPage();};
  document.getElementById('agcf-zoom-out').onclick=()=>{if(ready)app.zoomOut();};
  document.getElementById('agcf-zoom-in').onclick=()=>{if(ready)app.zoomIn();};
  const byId=id=>document.getElementById(id);
  const sidebar=byId('viewsManager');
  const outer=byId('outerContainer');
  outer.prepend(sidebar);
  document.getElementById('agcf-pdf-present').disabled=true;
  const buttons = {
   outline:[2,'outlineButton'],thumbs:[1,'thumbnailButton'],attachments:[3,'attachmentsButton'],layers:[4,'layersButton'],
  };
  for(const [id,[view,key]] of Object.entries(buttons)){
   const button=byId('agcf-pdf-'+id);
   button.hidden=view>=3;
   button.setAttribute('aria-controls','viewsManager');
   button.setAttribute('aria-expanded','false');
   button.onclick=()=>{
    if(!ready)return;
    const folderOpen=document.body.hasAttribute('data-folder-open');
    parent.__agcfCloseFolderNavigator?.();
    parent.__agcfClosePdfFolder?.();
    if(app.viewsManager.visibleView===view&&!folderOpen)app.viewsManager.close();
    else if(app.viewsManager[key].disabled){
     say('这份 PDF 未嵌入目录，左侧已打开页面缩略图。');
     app.viewsManager.switchView(1,true);
    }else app.viewsManager.switchView(view,true);
   };
  }
  const close=document.createElement('button');
  close.type='button';close.id='agcf-close-sidebar';close.textContent='×';close.title='收起左侧导航';close.setAttribute('aria-label',close.title);
  close.onclick=()=>{
   const button=Object.keys(buttons).find(id=>buttons[id][0]===app.viewsManager.visibleView);
   app.viewsManager.close();
   if(button)byId('agcf-pdf-'+button).focus({preventScroll:true});
  };
  byId('viewsManagerTitle').append(close);
  byId('agcf-page-first').onclick=()=>{if(ready)app.page=1;};
  byId('agcf-page-last').onclick=()=>{if(ready)app.page=app.pagesCount;};
  const modes={continuous:[0,0],single:[3,0],double:[3,1],book:[3,2],horizontal:[1,0],overview:[2,0]};
  function setLayout(mode,page=app.page){
   const reader=app.pdfViewer;
   const [scroll,spread]=modes[mode];
   if(reader.scrollMode===2)delete document.body.dataset.pdfOverview;
   reader.spreadMode=0;
   reader.scrollMode=scroll;
   reader.spreadMode=spread;
   reader.currentScaleValue=mode==='overview'?'0.25':mode==='continuous'?'page-width':'page-fit';
   reader.scrollPageIntoView({pageNumber:page});
   syncReadingTools();
  }
  const layoutSelect=byId('agcf-pdf-layout');
  layoutSelect.onchange=()=>{if(ready)setLayout(layoutSelect.value);};
  outer.addEventListener('click',event=>{
   if(document.body.dataset.pdfOverview!=='true'||app.pdfViewer.annotationEditorMode>0||document.body.classList.contains('agcf-area-select'))return;
   const page=event.target.closest('.page[data-page-number]');
   if(!page||event.target.closest('a,button,input,textarea')||window.getSelection()?.toString())return;
   setLayout('single',Number(page.dataset.pageNumber));
  });
  for(const [id,scale] of [['agcf-zoom-fit','page-width'],['agcf-zoom-page','page-fit'],['agcf-zoom-actual','page-actual']]){
   byId(id).onclick=()=>{
    if(!ready)return;
    if(app.pdfViewer.scrollMode===2)setLayout('continuous');
    app.pdfViewer.currentScaleValue=scale;
    syncReadingTools();
   };
  }
  for(const [id,event] of [['rotate-cw','rotatecw'],['rotate-ccw','rotateccw'],['present','presentationmode'],['print','print'],['properties','documentproperties']]){
   byId('agcf-pdf-'+id).onclick=()=>{if(ready)app.eventBus.dispatch(event,{source:byId('agcf-pdf-'+id)});};
  }
  const hand=byId('agcf-pdf-hand');
  hand.setAttribute('aria-pressed','false');
  hand.onclick=()=>{if(ready)app.eventBus.dispatch('switchcursortool',{source:hand,tool:hand.getAttribute('aria-pressed')==='true'?0:1});};
  syncReadingTools=()=>{
   if(!app?.pdfDocument)return;
   const reader=app.pdfViewer;
   const overview=reader.scrollMode===2;
   document.body.dataset.pdfOverview=String(overview);
   for(const [id,[value]] of Object.entries(buttons)){
    byId('agcf-pdf-'+id).setAttribute('aria-expanded',String(app.viewsManager.visibleView===value));
   }
   for(const [id,[scroll,spread]] of Object.entries(modes)){
    const option=layoutSelect.querySelector('option[value="'+id+'"]');
    if(reader.scrollMode===scroll&&reader.spreadMode===spread)layoutSelect.value=id;
    option.disabled=app.pagesCount>10000&&scroll!==3;
   }
   for(const [id,scale] of [['agcf-zoom-fit','page-width'],['agcf-zoom-page','page-fit'],['agcf-zoom-actual','page-actual']]){
    byId(id).setAttribute('aria-pressed',String(reader.currentScaleValue===scale));
   }
   byId('agcf-pdf-present').disabled=!app.pdfPresentationMode;
  };
  const annotationBar=byId('agcf-reader-actions');
  const placement=byId('agcf-annotation-placement'),direction=byId('agcf-annotation-direction');
  const handle=byId('agcf-annotation-handle');
  const annotationKey='agcf-pdf-annotation-toolbar';
  let position=null,drag,placementMode='fixed',directionMode='horizontal';
  try{
   const saved=JSON.parse(localStorage.getItem(annotationKey)||'{}');
   if(saved.placement==='floating')placementMode='floating';
   if(saved.direction==='vertical')directionMode='vertical';
   if(Number.isFinite(saved.position?.x)&&Number.isFinite(saved.position?.y))position=saved.position;
  }catch{}
  function saveAnnotationToolbar(){
   try{localStorage.setItem(annotationKey,JSON.stringify({placement:placementMode,direction:directionMode,position}));}catch{}
  }
  function placeAnnotationBar(){
   const floating=placementMode==='floating';
   const vertical=directionMode==='vertical';
   document.body.dataset.annotationPlacement=placementMode;
   document.body.dataset.annotationDirection=directionMode;
   placement.setAttribute('aria-pressed',String(floating));
   direction.setAttribute('aria-pressed',String(vertical));
   placement.textContent=floating?'浮动':'固定';
   direction.textContent=vertical?'竖向':'横向';
   handle.hidden=!floating;
   if(!floating)return;
   const frame=outer.getBoundingClientRect();
   const width=annotationBar.offsetWidth,height=annotationBar.offsetHeight;
   const x=Math.max(4,Math.min(position?.x??(frame.right-width-12),innerWidth-width-4));
   const y=Math.max(tools.offsetHeight+4,Math.min(position?.y??(frame.top+10),innerHeight-footer.offsetHeight-height-4));
   annotationBar.style.setProperty('--agcf-floating-x',x+'px');
   annotationBar.style.setProperty('--agcf-floating-y',y+'px');
  }
  placement.onclick=()=>{
   placementMode=placementMode==='floating'?'fixed':'floating';
   placeAnnotationBar();saveAnnotationToolbar();
  };
  direction.onclick=()=>{
   directionMode=directionMode==='vertical'?'horizontal':'vertical';
   placeAnnotationBar();saveAnnotationToolbar();
  };
  const bottomTrack=byId('agcf-pdf-footer-track');
  bottomTrack.addEventListener('wheel',event=>{
   if(event.ctrlKey||event.metaKey||event.shiftKey||Math.abs(event.deltaX)>=Math.abs(event.deltaY))return;
   const end=bottomTrack.scrollWidth-bottomTrack.clientWidth;
   const step=event.deltaMode===1?16:event.deltaMode===2?bottomTrack.clientWidth:1;
   const next=Math.max(0,Math.min(end,bottomTrack.scrollLeft+event.deltaY*step));
   if(next===bottomTrack.scrollLeft)return;
   event.preventDefault();
   bottomTrack.scrollLeft=next;
  },{passive:false});
  handle.addEventListener('pointerdown',event=>{
   if(event.button!==0)return;
   const rect=annotationBar.getBoundingClientRect();
   drag={id:event.pointerId,x:event.clientX-rect.left,y:event.clientY-rect.top};
   handle.setPointerCapture(event.pointerId);
   event.preventDefault();
  });
  handle.addEventListener('pointermove',event=>{
   if(drag?.id!==event.pointerId)return;
   position={x:event.clientX-drag.x,y:event.clientY-drag.y};
   placeAnnotationBar();
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']){
   handle.addEventListener(event,()=>{if(drag){drag=null;saveAnnotationToolbar();}});
  }
  const annotationBounds=new ResizeObserver(()=>{
   document.documentElement.style.setProperty('--agcf-annotation-width',annotationBar.offsetWidth+'px');
   placeAnnotationBar();
  });
  annotationBounds.observe(annotationBar);
  annotationBounds.observe(outer);
  window.addEventListener('pagehide',()=>annotationBounds.disconnect(),{once:true});
  placeAnnotationBar();
  const translate=document.getElementById('agcf-pdf-translate');
  translate.onpointerdown=event=>event.preventDefault();
  const panel=document.getElementById('agcf-pdf-translation'),output=panel.querySelector('p');
  const copy=document.createElement('button');copy.textContent='复制';copy.type='button';copy.disabled=true;copy.onclick=()=>navigator.clipboard.writeText(translationOutput).catch(error=>say('复制未完成，请重试。'));
  const retry=document.createElement('button');retry.textContent='重试';retry.type='button';retry.hidden=true;retry.onclick=()=>void translateText(translationInput);
  panel.querySelector('header').insertBefore(copy,document.getElementById('agcf-pdf-translation-close'));panel.querySelector('header').insertBefore(retry,copy);
  async function translateText(text){
   text=String(text||'').trim().replace(/\u00ad/g,'').replace(/([A-Za-z])-\s*\n\s*([a-z])/g,'$1$2');
   if(!text){say('请先选择要翻译的正文。');return;}
   translationInput=text;translationOutput='';translationController?.abort();translationController=new AbortController();const seq=++translationSeq;
   panel.hidden=false;copy.disabled=true;retry.hidden=true;output.textContent='正在翻译…';
   window.dispatchEvent(new Event('agcf-translation-open'));
   translating=true;translate.disabled=true;
   try{const response=await transport.fetch('/pdf/translate',{method:'POST',body:JSON.stringify({text}),signal:translationController.signal});const result=await response.json();if(seq!==translationSeq)return;if(!response.ok||result.error)throw Error(result.error||'翻译失败，请重试。');translationOutput=result.translation;output.textContent=translationOutput;copy.disabled=false;}
   catch(error){if(seq===translationSeq&&error.name!=='AbortError'){output.textContent=error.message;retry.hidden=false;}}
   finally{if(seq===translationSeq){translating=false;translate.disabled=false;}}
  }
  window.__agcfTranslateSelection=translateText;
  translate.onclick=()=>void translateText(selectedText||window.getSelection()?.toString());
  document.getElementById('agcf-pdf-translation-close').onclick=()=>{translationSeq++;translationController?.abort();translate.disabled=false;translating=false;panel.hidden=true;window.dispatchEvent(new Event('agcf-translation-close'));};
  for(const button of document.querySelectorAll('[data-agcf-pdf-mode]')){
   button.onclick=()=>{if(!ready)return;const mode=Number(button.dataset.agcfPdfMode);
    app.eventBus.dispatch('switchannotationeditormode',{source:button,mode:mode!==0&&app.pdfViewer.annotationEditorMode===mode?0:mode});
   };
  }
  document.getElementById('agcf-pdf-native').onclick=async()=>{if(dirty||saving){say('请先保存标注，再切换阅读器。');return;}await parent.__agcfPanelRpc('readerAction',[{action:'native',path}]);};
  document.getElementById('agcf-pdf-locate').title='在目录树中定位当前文件';document.getElementById('agcf-pdf-locate').setAttribute('aria-label','在目录树中定位当前文件');document.getElementById('agcf-pdf-locate').onmousedown=event=>event.preventDefault();
  document.getElementById('agcf-pdf-locate').onclick=()=>{if(parent.__agcfLocateInPanel)void Promise.resolve(parent.__agcfLocateInPanel(path)).catch(error=>say(error.message));else say('文件目录树尚未就绪，请稍后重试。');};

  document.addEventListener('input',event=>{if(event.target.closest?.('.annotationEditorLayer,.annotationLayer'))modified(true);});
  document.getElementById('agcf-pdf-export').onclick=async()=>{if(!ready)return;try{app.pdfViewer._layerProperties.annotationEditorUIManager?.endCurrentEditing();serializing=true;let bytes;try{bytes=await app.pdfDocument.saveDocument();}finally{serializing=false;}app.downloadManager.download(bytes,'',path.split(/[\\/]/).pop());say('已导出带标注 PDF；当前文件的保存状态不变。');}catch(error){say('导出失败：'+error.message);}};
 });
 void boot();
 window.__agcfPdf={isDirty:()=>dirty||saving,save:persist,path,get session(){return session;},get ready(){return ready;},reload:()=>{if(dirty||saving)return;sessionStorage.setItem(viewKey,JSON.stringify(readingPosition()));location.reload();},jump:async target=>{const pdfPage=await app.pdfDocument.getPage(target.page);const box=pdfPage.view;app.page=target.page;app.pdfViewer.scrollPageIntoView({pageNumber:target.page,destArray:[null,{name:'XYZ'},box[0]+target.x,box[3]-target.y,null]});
 const paint=()=>{const view=app.pdfViewer.getPageView(target.page-1);const a=view.viewport.convertToViewportPoint(box[0]+target.x,box[3]-target.y),b=view.viewport.convertToViewportPoint(box[0]+target.x+(target.width||160),box[3]-target.y-(target.height||16));const marker=document.createElement('div');marker.setAttribute('aria-label','SyncTeX 定位位置');marker.style.cssText='position:absolute;pointer-events:none;border:2px solid #2563eb;background:#2563eb22;z-index:50';Object.assign(marker.style,{left:Math.min(a[0],b[0])+'px',top:Math.min(a[1],b[1])+'px',width:Math.max(10,Math.abs(b[0]-a[0]))+'px',height:Math.max(10,Math.abs(b[1]-a[1]))+'px'});view.div.append(marker);setTimeout(()=>marker.remove(),4000);};
 const view=app.pdfViewer.getPageView(target.page-1);if(view.renderingState===3)paint();else{const rendered=event=>{if(event.pageNumber!==target.page)return;app.eventBus.off('pagerendered',rendered);paint();};app.eventBus.on('pagerendered',rendered);}
 }};
 document.addEventListener('DOMContentLoaded',()=>{
  const client=document.createElement('script');client.src='/research-client.js';client.onload=()=>{const script=document.createElement('script');script.src='/research-pdf.js';document.body.append(script);};document.body.append(client);
 });
 window.addEventListener('beforeunload',event=>{if(dirty||saving){event.preventDefault();event.returnValue='';}else event.stopImmediatePropagation();},{capture:true});
 window.addEventListener('pagehide',()=>{rememberView();disposed=true;parent.document.removeEventListener('webviewerloaded',configure);document.removeEventListener('webviewerloaded',configure);app?.pdfLoadingTask?.destroy();pdfWorker?.terminate();window.fetch=rawFetch;},{once:true});
})();`;
export async function registerPdfViewer(app,Response){
 const distribution=JSON.parse(await readFile(resourceURL('assets/pdfjs/distribution.json'),'utf8'));
 const mime={mjs:'application/javascript',js:'application/javascript',css:'text/css',html:'text/html',json:'application/json',svg:'image/svg+xml',png:'image/png',wasm:'application/wasm',ftl:'text/plain',bcmap:'application/octet-stream',pfb:'application/octet-stream',ttf:'font/ttf',icc:'application/octet-stream'};
 for(const file of distribution.files){
  if(!/^(build|web)\//.test(file)||file.includes('..')||file.includes('\\'))continue;
  app.page('/pdfjs/'+file,async()=>{
   let body=await readFile(resourceURL('assets/pdfjs/'+file));
   if(file==='web/viewer.html')body=body.toString().replace('<script src="../build/pdf.mjs" type="module"></script>','').replace('<script src="viewer.mjs" type="module"></script>','<link rel="stylesheet" href="/pdf/bridge.css"><link rel="stylesheet" href="/research-ai.css"><link rel="stylesheet" href="/research-reader.css"><script src="/pdf/bridge.js"></script>').replace('<div id="outerContainer">',pdfReaderChrome+'<div id="outerContainer">');
   return new Response(body,{contentType:mime[file.split('.').pop()]||'application/octet-stream',headers:{'Cache-Control':'no-cache'}});
  });
 }
 app.page('/pdf/bridge.js',()=>new Response(pdfBridgeSource,{contentType:'application/javascript'}));
 app.page('/pdf/bridge.css',()=>new Response(pdfBridgeCSS,{contentType:'text/css'}));
 app.api('/pdf/document',async input=>{try{const result=await readPdfDocument(input);return new Response(result.data,{contentType:'application/pdf',headers:{'X-Pdf-Session':result.id,'Cache-Control':'no-store'}});}catch(error){return new Response(JSON.stringify({error:error.message}),{status:400,contentType:'application/json'});}});
 app.api('/pdf/translate',async input=>{try{return await translateSelection(input);}catch(error){return new Response(JSON.stringify({error:error.message}),{status:400,contentType:'application/json'});}});
 app.api('/pdf/check',async input=>{try{return await checkPdfDocument(input);}catch(error){return new Response(JSON.stringify({error:error.message}),{status:409,contentType:'application/json'});}});
 app.api('/pdf/save',async input=>{try{return await savePdfDocument(input);}catch(error){return new Response(JSON.stringify({error:error.message}),{status:409,contentType:'application/json'});}});
}
