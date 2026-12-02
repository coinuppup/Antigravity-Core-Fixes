/* Keep Mozilla's distributed files unmodified. Inject only plugin-owned UI. */
import {readFile} from 'node:fs/promises';
import {resourceURL} from './resources.mjs';
import {readPdfDocument,savePdfDocument} from './pdf-documents.mjs';
export const pdfBridgeCSS=`#agcf-pdf-savebar{position:absolute;inset:0 0 auto;height:40px;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:4px 8px;background:light-dark(#f5f5f5,#292929);color:light-dark(#202124,#eee);font:12px system-ui;border-bottom:1px solid #8886;z-index:1000}#agcf-pdf-state{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#agcf-pdf-savebar button{font:inherit;border:1px solid #8888;border-radius:5px;padding:5px 9px;background:light-dark(#fff,#383838);color:inherit;cursor:pointer}#agcf-pdf-savebar button:focus-visible{outline:2px solid #4285f4}#agcf-pdf-savebar button:disabled{opacity:.5;cursor:default}#agcf-pdf-tools{position:absolute;top:40px;left:0;right:0;height:36px;display:flex;gap:4px;padding:3px 8px;box-sizing:border-box;background:light-dark(#f5f5f5,#292929);z-index:1000;border-bottom:1px solid #8886}#agcf-pdf-tools button{flex:1;min-width:0;max-width:110px;border:1px solid #8888;border-radius:4px;background:light-dark(#fff,#383838);color:light-dark(#202124,#eee);font:12px system-ui;cursor:pointer}#agcf-pdf-tools button[aria-pressed=true]{background:#dbeafe;color:#172e69;border-color:#3575d3}#agcf-pdf-tools button:focus-visible{outline:2px solid #4285f4}#outerContainer{position:absolute;inset:76px 0 0;height:auto}#secondaryOpenFile,#editorSignature,#addSignature{display:none!important}`;
export const pdfBridgeSource=String.raw`(()=>{
 let app,session,dirty=false,saving=false,ready=false,disposed=false,serializing=false,editRevision=0,pdfWorker,workerBlob;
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
   const workerSource=await (await transport.fetch('/pdfjs/build/pdf.worker.mjs')).text();
   const prelude='const __agcfRawFetch=self.fetch.bind(self);self.fetch=(input,options={})=>{const url=new URL(typeof input==="string"||input instanceof URL?input:input.url,'+JSON.stringify(location.href)+');if(url.protocol==='+JSON.stringify(location.protocol)+'&&url.host==='+JSON.stringify(location.host)+'){const headers=new Headers(options.headers||{});const token='+JSON.stringify(token)+';if(token)headers.set("X-Sidecar-Token",token);return __agcfRawFetch(input,{...options,headers});}return __agcfRawFetch(input,options);};\n';
   workerBlob=URL.createObjectURL(new Blob([prelude,workerSource],{type:'application/javascript'}));pdfWorker=new Worker(workerBlob,{type:'module'});
   await import(authenticated('/pdfjs/web/viewer.mjs'));
  }catch(error){say('PDF 引擎加载失败：'+error.message+'。可点击原生打开。');}
 }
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
 const configure=event=>{
  if(event.detail?.source!==window)return;
  parent.document.removeEventListener('webviewerloaded',configure);document.removeEventListener('webviewerloaded',configure);
  app=window.PDFViewerApplication;
  window.PDFViewerApplicationOptions.setAll({workerPort:pdfWorker,workerSrc:authenticated('/pdfjs/build/pdf.worker.mjs'),defaultUrl:'',disablePreferences:true,enableScripting:false,isEvalSupported:false,enableComment:true,enableHighlightFloatingButton:true,enableAltTextModelDownload:false,enableGuessAltText:false,enableSignatureEditor:false,enableSplitMerge:false,externalLinkTarget:2,defaultZoomValue:'page-width',localeProperties:{lang:'zh-CN'}});
  app.initializedPromise.then(async()=>{
   try{
    const response=await post('/pdf/document',{path});if(disposed)return;
    session=response.headers.get('X-Pdf-Session');const data=new Uint8Array(await response.arrayBuffer());
    await app.open({data,useWorkerFetch:false,filename:path.split(/[\\/]/).pop()});
    if(disposed)return;await app.pdfLoadingTask.promise;await app.pdfViewer.firstPagePromise;
    if(disposed)return;
    const storage=app.pdfDocument.annotationStorage,set=storage.onSetModified,reset=storage.onResetModified;
    storage.onSetModified=()=>{set?.();modified(true);};storage.onResetModified=()=>{reset?.();if(!serializing&&!saving)modified(false);};
    // Cmd/Ctrl+S and Mozilla's save/download button save back through the same
    // session. Explicit export remains available after conflicts.
    app.downloadOrSave=persist;
    ready=true;for(const button of document.querySelectorAll('[data-agcf-pdf-mode]'))button.disabled=false;modified(false);
    app.eventBus.on('annotationeditormodechanged',({mode})=>{for(const button of document.querySelectorAll('[data-agcf-pdf-mode]'))button.setAttribute('aria-pressed',String(Number(button.dataset.agcfPdfMode)===mode));});
   }catch(error){say('PDF 加载失败：'+error.message);}
  });
 };
 // The generic viewer dispatches this event on parent.document for embeds.
 parent.document.addEventListener('webviewerloaded',configure);document.addEventListener('webviewerloaded',configure);
 document.addEventListener('DOMContentLoaded',()=>{
  save().onclick=persist;
  for(const button of document.querySelectorAll('[data-agcf-pdf-mode]')){
   button.onpointerdown=event=>{if(button.dataset.agcfPdfMode==='16')event.preventDefault();};
   button.onclick=()=>{if(!ready)return;const mode=Number(button.dataset.agcfPdfMode);
    if(mode===16&&window.getSelection()?.toString().trim()){app.pdfViewer._layerProperties.annotationEditorUIManager.commentSelection('core_fixes_toolbar');return;}
    app.eventBus.dispatch('switchannotationeditormode',{source:button,mode:mode!==0&&app.pdfViewer.annotationEditorMode===mode?0:mode});
    if(mode===16)say('批注列表 · 添加批注：先点选择，选中正文，再点批注。');
   };
  }
  document.getElementById('agcf-pdf-native').onclick=()=>{const uri='file://'+path.split('/').map(encodeURIComponent).join('/');if(transport?.ui?.toggleAuxPane)transport.ui.toggleAuxPane({tabType:'fileView',uri});else say('原生入口暂不可用，可通过文件树原生打开。');};
  document.addEventListener('input',event=>{if(event.target.closest?.('.annotationEditorLayer,.annotationLayer'))modified(true);});
  document.getElementById('agcf-pdf-export').onclick=async()=>{if(!ready)return;try{app.pdfViewer._layerProperties.annotationEditorUIManager?.endCurrentEditing();serializing=true;let bytes;try{bytes=await app.pdfDocument.saveDocument();}finally{serializing=false;}app.downloadManager.download(bytes,'',path.split(/[\\/]/).pop());say('已导出带标注 PDF；当前文件的保存状态不变。');}catch(error){say('导出失败：'+error.message);}};
 });
 void boot();
 window.__agcfPdf={isDirty:()=>dirty||saving,save:persist,get ready(){return ready;}};
 window.addEventListener('beforeunload',event=>{if(dirty||saving){event.preventDefault();event.returnValue='';}else event.stopImmediatePropagation();},{capture:true});
 window.addEventListener('pagehide',()=>{disposed=true;parent.document.removeEventListener('webviewerloaded',configure);document.removeEventListener('webviewerloaded',configure);app?.pdfLoadingTask?.destroy();pdfWorker?.terminate();if(workerBlob)URL.revokeObjectURL(workerBlob);window.fetch=rawFetch;},{once:true});
})();`;
export async function registerPdfViewer(app,Response){
 const distribution=JSON.parse(await readFile(resourceURL('assets/pdfjs/distribution.json'),'utf8'));
 const mime={mjs:'application/javascript',js:'application/javascript',css:'text/css',html:'text/html',json:'application/json',svg:'image/svg+xml',png:'image/png',wasm:'application/wasm',ftl:'text/plain',bcmap:'application/octet-stream',pfb:'application/octet-stream',ttf:'font/ttf',icc:'application/octet-stream'};
 for(const file of distribution.files){
  if(!/^(build|web)\//.test(file)||file.includes('..')||file.includes('\\'))continue;
  app.page('/pdfjs/'+file,async()=>{
   let body=await readFile(resourceURL('assets/pdfjs/'+file));
   if(file==='web/viewer.html')body=body.toString().replace('<script src="../build/pdf.mjs" type="module"></script>','').replace('<script src="viewer.mjs" type="module"></script>','<link rel="stylesheet" href="/pdf/bridge.css"><script src="/pdf/bridge.js"></script>').replace('<div id="outerContainer">','<div id="agcf-pdf-savebar"><span id="agcf-pdf-state" role="status" aria-live="polite">正在加载 PDF…</span><button id="agcf-pdf-save" disabled title="将标注写回当前 PDF，不生成副本">保存标注</button><button id="agcf-pdf-native" title="使用原生 PDF 查看器打开同一文件">原生打开</button><button id="agcf-pdf-export" title="导出带标注的 PDF，用于外部修改冲突时保留当前标注">导出</button></div><div id="agcf-pdf-tools" role="toolbar" aria-label="PDF 标注工具"><button type="button" data-agcf-pdf-mode="0" aria-pressed="false" disabled title="选择与复制文字；退出标注模式">选择</button><button type="button" data-agcf-pdf-mode="9" aria-pressed="false" disabled title="选择高亮后拖选正文">高亮</button><button type="button" data-agcf-pdf-mode="3" aria-pressed="false" disabled title="在页面单击添加文字">文字</button><button type="button" data-agcf-pdf-mode="15" aria-pressed="false" disabled title="在页面拖动绘制笔迹">手绘</button><button type="button" data-agcf-pdf-mode="16" aria-pressed="false" disabled title="选中文字后添加批注；无选区时查看批注列表">批注</button></div><div id="outerContainer">');
   return new Response(body,{contentType:mime[file.split('.').pop()]||'application/octet-stream',headers:{'Cache-Control':'no-cache'}});
  });
 }
 app.page('/pdf/bridge.js',()=>new Response(pdfBridgeSource,{contentType:'application/javascript'}));
 app.page('/pdf/bridge.css',()=>new Response(pdfBridgeCSS,{contentType:'text/css'}));
 app.api('/pdf/document',async input=>{try{const result=await readPdfDocument(input);return new Response(result.data,{contentType:'application/pdf',headers:{'X-Pdf-Session':result.id,'Cache-Control':'no-store'}});}catch(error){return new Response(JSON.stringify({error:error.message}),{status:400,contentType:'application/json'});}});
 app.api('/pdf/save',async input=>{try{return await savePdfDocument(input);}catch(error){return new Response(JSON.stringify({error:error.message}),{status:409,contentType:'application/json'});}});
}
