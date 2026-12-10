import {translateSelection} from './pdf-translation.mjs';
/* Keep Mozilla's distributed files unmodified. Inject only plugin-owned UI. */
import {readFile} from 'node:fs/promises';
import {resourceURL} from './resources.mjs';
import {checkPdfDocument,readPdfDocument,savePdfDocument} from './pdf-documents.mjs';
export const pdfBridgeCSS=`
:root{--ag-bg:light-dark(#fff,#202124);--ag-bar:light-dark(#fafafa,#27282b);--ag-line:light-dark(#e5e5e8,#414247);--ag-fg:light-dark(#30323a,#e4e5eb);--ag-muted:light-dark(#666a75,#b6bac5);--ag-hover:light-dark(#ededf1,#37393f);--ag-selected:light-dark(#e5e7eb,#424650)}
#agcf-pdf-savebar,#agcf-pdf-tools{position:absolute;left:0;right:0;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:0 10px;background:var(--ag-bar);color:var(--ag-fg);font:12px system-ui;border-bottom:1px solid var(--ag-line);z-index:1000}
#agcf-pdf-savebar{top:0;height:36px;background:var(--ag-bg)}
#agcf-pdf-crumb{flex:1;min-width:50px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--ag-muted)}
#agcf-pdf-crumb strong{color:var(--ag-fg);font-weight:500}
#agcf-pdf-savebar button,#agcf-pdf-tools button{height:26px;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;gap:4px;border:1px solid transparent;border-radius:5px;padding:0 7px;background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap}
#agcf-pdf-savebar button{color:var(--ag-muted);font-size:11px;padding:0 5px}
[data-density=comfortable] #agcf-pdf-tools{min-height:44px}[data-density=comfortable] #outerContainer{top:80px}#agcf-pdf-tools button[hidden],#agcf-pdf-savebar button[hidden]{display:none}#agcf-pdf-tools button:hover,#agcf-pdf-savebar button:hover{background:var(--ag-hover)}
#agcf-pdf-tools button[aria-pressed=true]{background:var(--ag-selected);color:var(--ag-fg);border-color:var(--ag-line)}
#agcf-pdf-tools button:focus-visible,#agcf-pdf-savebar button:focus-visible,#agcf-page-number:focus-visible{outline:2px solid #5174bd;outline-offset:-2px}
#agcf-pdf-tools button:disabled,#agcf-pdf-savebar button:disabled{opacity:.4;cursor:default}
#agcf-pdf-tools{top:36px;min-height:36px;overflow-x:auto;scrollbar-width:thin}
#agcf-pdf-tools svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.agcf-separator{height:17px;width:1px;background:var(--ag-line);margin:0 4px;flex:none}.agcf-spacer{flex:1;min-width:4px}
#agcf-page-controls{display:flex;align-items:center;flex:none;font-variant-numeric:tabular-nums;border:1px solid var(--ag-line);border-radius:5px;height:26px}
#agcf-page-number{width:34px;min-width:0;padding:0;border:0;background:transparent;text-align:center;color:inherit;font:inherit;appearance:textfield}#agcf-page-number::-webkit-inner-spin-button{appearance:none}
#agcf-page-count{color:var(--ag-muted);padding-right:6px}
#agcf-pdf-state{position:absolute;bottom:0;left:0;right:0;height:22px;line-height:22px;padding:0 10px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11px/22px system-ui;background:var(--ag-bg);color:var(--ag-muted);border-top:1px solid var(--ag-line);z-index:1000}
#outerContainer{position:absolute;inset:72px 0 22px;height:auto;background:light-dark(#f1f2f5,#17181b)}
#mainContainer{min-width:0}#toolbarContainer{display:none!important}#viewerContainer{top:0}#sidebarContainer{top:0}
#secondaryOpenFile,#editorSignature,#addSignature{display:none!important}
#agcf-pdf-translation{position:fixed;right:12px;top:80px;width:min(380px,calc(100% - 24px));max-height:65%;box-sizing:border-box;overflow:auto;background:var(--ag-bg);color:var(--ag-fg);border:1px solid var(--ag-line);border-radius:8px;padding:14px;z-index:2000;box-shadow:0 6px 24px #0002;font:13px/1.65 system-ui}
#agcf-pdf-translation[hidden]{display:none}#agcf-pdf-translation header{display:flex;align-items:center;justify-content:space-between}#agcf-pdf-translation header button{border:0;border-radius:4px;background:transparent;color:var(--ag-muted);cursor:pointer;padding:4px 8px}#agcf-pdf-translation p{white-space:pre-wrap;user-select:text;margin:10px 0 0}
@media(max-width:560px){#agcf-pdf-tools{flex-wrap:wrap;overflow:visible;padding:4px 6px;gap:2px}#agcf-pdf-tools [data-agcf-pdf-mode]{flex:1;padding:0 4px}#agcf-pdf-tools .agcf-spacer{flex-basis:100%;height:0}#outerContainer{top:100px}#agcf-pdf-tools .agcf-separator{display:none}#agcf-pdf-savebar{padding:0 6px;gap:0}#agcf-pdf-crumb{min-width:30px}#agcf-pdf-savebar button{padding:0 4px;font-size:10px}#agcf-pdf-tools svg{width:12px;height:12px}#agcf-pdf-translation{top:108px}[data-density=comfortable] #outerContainer{top:108px}}
`;
const icon=path=>'<svg aria-hidden="true" viewBox="0 0 20 20">'+path+'</svg>';
const tool=(mode,label,path,title)=>'<button type="button" data-agcf-pdf-mode="'+mode+'" aria-pressed="false" disabled title="'+title+'">'+icon(path)+label+'</button>';
export const pdfReaderChrome=`<div id="agcf-pdf-savebar"><span id="agcf-pdf-crumb"></span><button id="agcf-pdf-save" disabled title="将标注写回当前 PDF，不生成副本">保存标注</button><button id="agcf-pdf-locate" title="定位当前文件" aria-label="定位当前文件"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="6.5"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg></button><button id="agcf-pdf-native" title="切换到原生 PDF 阅读器">原生阅读</button><button id="agcf-pdf-export" title="导出带标注 PDF">导出</button></div>
<div id="agcf-pdf-tools" role="toolbar" aria-label="PDF 阅读与标注工具">
${tool(0,'阅读','<path d="M2 4h6l2 2 2-2h6v12h-6l-2 2-2-2H2zM10 6v12"/>','选择与复制文字；退出标注模式')}
${tool(16,'批注','<path d="M3 3h14v11H8l-4 3v-3H3z"/>','选中文字后添加批注；无选区时查看批注列表')}
${tool(9,'高亮','<path d="m5 12 7-9 5 4-7 9H5zM3 18h10"/>','选择高亮后拖选正文')}
${tool(3,'文字','<path d="M4 4h12M10 4v13M7 17h6"/>','在页面单击添加文字')}
${tool(15,'手绘','<path d="M3 15c3-12 5-11 4-3s3-1 4-3 0 7 6 3"/>','在页面拖动绘制笔迹')}
<span class="agcf-spacer"></span><button id="agcf-pdf-translate" title="选择正文后翻译为中文">${icon('<path d="M2 4h9M6 2v2M4 5c0 4 5 7 5 7M9 4c0 4-4 7-7 8M11 17l3-9 4 9M12 14h5"/>')}翻译</button><span class="agcf-separator"></span>
<div id="agcf-page-controls"><button id="agcf-page-prev" title="上一页" aria-label="上一页">${icon('<path d="m12 5-5 5 5 5"/>')}</button><input id="agcf-page-number" aria-label="页码" type="number" min="1" value="1"><span id="agcf-page-count">/ —</span><button id="agcf-page-next" title="下一页" aria-label="下一页">${icon('<path d="m8 5 5 5-5 5"/>')}</button></div>
<button id="agcf-zoom-out" title="缩小" aria-label="缩小">${icon('<path d="M4 10h12"/>')}</button><button id="agcf-zoom-fit" title="适应页面宽度">适宽</button><button id="agcf-zoom-in" title="放大" aria-label="放大">${icon('<path d="M4 10h12M10 4v12"/>')}</button>
</div><span id="agcf-pdf-state" role="status" aria-live="polite">正在加载 PDF…</span><aside id="agcf-pdf-translation" hidden aria-label="选区翻译"><header><strong>选区翻译</strong><button id="agcf-pdf-translation-close" aria-label="关闭译文">关闭</button></header><p role="status"></p></aside>`;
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
  try{const container=app.pdfViewer.container;localStorage.setItem(viewKey,JSON.stringify({page:app.page,scale:app.pdfViewer.currentScaleValue,top:container.scrollTop,left:container.scrollLeft}));}catch{}
 }
 window.flushReadingStateNow=rememberView;
 let checking=false;
 async function checkForRefresh(){
  if(!ready||disposed||checking||saving)return;
  checking=true;
  try{
   const {changed,rebuilding}=await(await post('/pdf/check',{id:session})).json();
   if(rebuilding){say('PDF 编译输出正在更新，完成后自动刷新。');return;}
   if(!changed||disposed||saving)return;
   if(dirty){say('磁盘上的 PDF 已更新。请先导出未保存的标注。');return;}
   const container=app.pdfViewer.container;
   sessionStorage.setItem(viewKey,JSON.stringify({page:app.page,scale:app.pdfViewer.currentScaleValue,top:container.scrollTop,left:container.scrollLeft}));
   location.reload();
  }catch(error){if(error.message.includes('会话已失效')){if(dirty)say('阅读会话已失效，请先导出标注，再刷新阅读器。');else location.reload();}}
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
    if(previousView){
     sessionStorage.removeItem(viewKey);
     try{
      const {page,scale,top,left}=JSON.parse(previousView);
      if(typeof scale==='string'||typeof scale==='number')app.pdfViewer.currentScaleValue=scale;
      app.page=Math.max(1,Math.min(Number(page)||1,app.pagesCount));
      await app.pdfViewer.pagesPromise;
      if(disposed)return;
      app.pdfViewer.container.scrollTo(Number(left)||0,Number(top)||0);
     }catch{localStorage.removeItem(viewKey);}
    }
    const refreshTimer=setInterval(checkForRefresh,2500);
    window.addEventListener('pagehide',()=>clearInterval(refreshTimer),{once:true});
    ready=true;syncPage();app.eventBus.on('pagechanging',()=>{syncPage();rememberView();});app.eventBus.on('scalechanging',rememberView);const positionTimer=setInterval(rememberView,1500);window.addEventListener('pagehide',()=>clearInterval(positionTimer),{once:true});for(const button of document.querySelectorAll('[data-agcf-pdf-mode]'))button.disabled=false;modified(false);
    app.eventBus.on('annotationeditormodechanged',({mode})=>{for(const button of document.querySelectorAll('[data-agcf-pdf-mode]'))button.setAttribute('aria-pressed',String(Number(button.dataset.agcfPdfMode)===mode));});
   }catch(error){say('PDF 加载失败：'+error.message);}
  });
 };
 // The generic viewer dispatches this event on parent.document for embeds.
 parent.document.addEventListener('webviewerloaded',configure);document.addEventListener('webviewerloaded',configure);
 document.addEventListener('DOMContentLoaded',()=>{
  save().onclick=persist;
  const tools=document.getElementById('agcf-pdf-tools'),bar=document.getElementById('agcf-pdf-savebar');
  document.body.dataset.agcfWorkbench=String(!!window.frameElement?.classList.contains('wf-pdf-frame'));
  for(const id of ['agcf-pdf-crumb','agcf-pdf-save','agcf-pdf-locate'])tools.insertBefore(document.getElementById(id),tools.querySelector('.agcf-spacer'));
  save().textContent='保存';save().setAttribute('aria-label','保存标注');
  const dimensions=new ResizeObserver(()=>document.documentElement.style.setProperty('--agcf-pdf-toolbar-height',tools.getBoundingClientRect().height+'px'));dimensions.observe(tools);

  const applySettings=async()=>{try{const value=await parent.__agcfPanelRpc('readerSettings');document.documentElement.style.colorScheme=value.theme==='system'?'light dark':value.theme;document.documentElement.dataset.density=value.toolbarDensity;document.getElementById('agcf-pdf-translate').hidden=!value.showTranslation;document.getElementById('agcf-pdf-locate').hidden=!value.showFileLocator;}catch{}};void applySettings();const settingsTimer=setInterval(applySettings,3000);window.addEventListener('pagehide',()=>clearInterval(settingsTimer),{once:true});
  const crumb=document.getElementById('agcf-pdf-crumb');crumb.title=path;
  const segments=path.split(/[\\/]/).filter(Boolean),filename=segments.pop();
  crumb.append(document.createTextNode(segments.slice(-2).join('  ›  ')+'  ›  '));const name=document.createElement('strong');name.textContent=filename;crumb.append(name);
  const pageNumber=document.getElementById('agcf-page-number');
  syncPage=()=>{pageNumber.value=app.page;pageNumber.max=app.pagesCount;document.getElementById('agcf-page-count').textContent='/ '+app.pagesCount;document.getElementById('agcf-page-prev').disabled=app.page<=1;document.getElementById('agcf-page-next').disabled=app.page>=app.pagesCount;};

  pageNumber.onchange=()=>{if(ready){app.page=Math.max(1,Math.min(app.pagesCount,Number(pageNumber.value)||1));syncPage();}};
  document.getElementById('agcf-page-prev').onclick=()=>{if(ready)app.page=Math.max(1,app.page-1);};
  document.getElementById('agcf-page-next').onclick=()=>{if(ready)app.page=Math.min(app.pagesCount,app.page+1);};
  document.getElementById('agcf-zoom-out').onclick=()=>{if(ready)app.zoomOut();};
  document.getElementById('agcf-zoom-in').onclick=()=>{if(ready)app.zoomIn();};
  document.getElementById('agcf-zoom-fit').onclick=()=>{if(ready)app.pdfViewer.currentScaleValue='page-width';};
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
   const range=window.getSelection()?.rangeCount?window.getSelection().getRangeAt(0):null;
   const box=range?.getBoundingClientRect();panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,box?.left||innerWidth-panel.offsetWidth-12))+'px';panel.style.top=Math.max(40,Math.min(innerHeight-panel.offsetHeight-24,box?.bottom+8||80))+'px';panel.style.right='auto';
   translating=true;translate.disabled=true;
   try{const response=await transport.fetch('/pdf/translate',{method:'POST',body:JSON.stringify({text}),signal:translationController.signal});const result=await response.json();if(seq!==translationSeq)return;if(!response.ok||result.error)throw Error(result.error||'翻译失败，请重试。');translationOutput=result.translation;output.textContent=translationOutput;copy.disabled=false;}
   catch(error){if(seq===translationSeq&&error.name!=='AbortError'){output.textContent=error.message;retry.hidden=false;}}
   finally{if(seq===translationSeq){translating=false;translate.disabled=false;}}
  }
  window.__agcfTranslateSelection=translateText;
  translate.onclick=()=>void translateText(selectedText||window.getSelection()?.toString());
  document.getElementById('agcf-pdf-translation-close').onclick=()=>{translationSeq++;translationController?.abort();translate.disabled=false;translating=false;panel.hidden=true;};
  for(const button of document.querySelectorAll('[data-agcf-pdf-mode]')){
   button.onpointerdown=event=>{if(button.dataset.agcfPdfMode==='16')event.preventDefault();};
   button.onclick=()=>{if(!ready)return;const mode=Number(button.dataset.agcfPdfMode);
    if(mode===16&&window.getSelection()?.toString().trim()){app.pdfViewer._layerProperties.annotationEditorUIManager.commentSelection('core_fixes_toolbar');return;}
    app.eventBus.dispatch('switchannotationeditormode',{source:button,mode:mode!==0&&app.pdfViewer.annotationEditorMode===mode?0:mode});
    if(mode===16)say('批注列表 · 添加批注：先点选择，选中正文，再点批注。');
   };
  }
  document.getElementById('agcf-pdf-native').onclick=async()=>{if(dirty||saving){say('请先保存标注，再切换阅读器。');return;}await parent.__agcfPanelRpc('readerAction',[{action:'native',path}]);};
  document.getElementById('agcf-pdf-locate').title='在目录树中定位当前文件';document.getElementById('agcf-pdf-locate').setAttribute('aria-label','在目录树中定位当前文件');document.getElementById('agcf-pdf-locate').onmousedown=event=>event.preventDefault();
  document.getElementById('agcf-pdf-locate').onclick=()=>{if(parent.__agcfLocateInPanel)void Promise.resolve(parent.__agcfLocateInPanel(path)).catch(error=>say(error.message));else say('文件目录树尚未就绪，请稍后重试。');};

  document.addEventListener('input',event=>{if(event.target.closest?.('.annotationEditorLayer,.annotationLayer'))modified(true);});
  document.getElementById('agcf-pdf-export').onclick=async()=>{if(!ready)return;try{app.pdfViewer._layerProperties.annotationEditorUIManager?.endCurrentEditing();serializing=true;let bytes;try{bytes=await app.pdfDocument.saveDocument();}finally{serializing=false;}app.downloadManager.download(bytes,'',path.split(/[\\/]/).pop());say('已导出带标注 PDF；当前文件的保存状态不变。');}catch(error){say('导出失败：'+error.message);}};
 });
 void boot();
 window.__agcfPdf={isDirty:()=>dirty||saving,save:persist,path,get session(){return session;},get ready(){return ready;},reload:()=>{if(dirty||saving)return;const container=app.pdfViewer.container;sessionStorage.setItem(viewKey,JSON.stringify({page:app.page,scale:app.pdfViewer.currentScaleValue,top:container.scrollTop,left:container.scrollLeft}));location.reload();},jump:async target=>{const pdfPage=await app.pdfDocument.getPage(target.page);const box=pdfPage.view;app.page=target.page;app.pdfViewer.scrollPageIntoView({pageNumber:target.page,destArray:[null,{name:'XYZ'},box[0]+target.x,box[3]-target.y,null]});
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
