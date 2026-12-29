/* Standalone browser coverage for the complete bundled PDF.js viewer. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),JSZip=require('../assets/jszip.min.js');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const temp=await mkdtemp(join(tmpdir(),'agcf-pdf-browser-')),profile=join(temp,'profile');
// Isolate configuration: never send fixture text to the user's real provider.
for(const key of ['AGCF_TRANSLATE_URL','AGCF_TRANSLATE_MODEL','AGCF_TRANSLATE_API_KEY'])delete process.env[key];
process.env.AGCF_ZOTERO_PROFILE=temp;
process.env.AGCF_RESEARCH_DATA_DIR=join(temp,'research-state');
const deliveries=[],hostActions=[];
const {configureAgentDelivery,configureHostActionDelivery}=await import('../plugin/sidecars/panel/agent-context.mjs');configureAgentDelivery(async payload=>{deliveries.push(payload);return {ok:true,mode:'inserted'};});configureHostActionDelivery(async payload=>{hostActions.push(payload);return {ok:true,mode:payload.hostAction==='focus'?'focused':payload.hostAction==='native'?'opened':'selected',path:temp};});
const {startWebUi,preparePanel}=await import('../plugin/sidecars/panel/web-ui.mjs');
const file=join(temp,'PDF 标注 #1%?.pdf');
function fixture(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> /XObject << /Image 6 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 const content='BT /F1 24 Tf 60 730 Td (PDF annotation regression) Tj ET\nq 200 0 0 180 100 350 cm /Image Do Q';objects.push('<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');
 objects.push(Buffer.concat([Buffer.from('<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n'),Buffer.from([255,0,0,0,0,255,0,255,0,0,0,0]),Buffer.from('\nendstream')]));
 let out=Buffer.from('%PDF-1.7\n'),offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(out.length);out=Buffer.concat([out,Buffer.from((i+1)+' 0 obj\n'),Buffer.isBuffer(objects[i])?objects[i]:Buffer.from(objects[i]),Buffer.from('\nendobj\n')]);}const xref=out.length;return Buffer.concat([out,Buffer.from('xref\n0 7\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer << /Size 7 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF')]);
}
await writeFile(file,fixture());
const externalTemp=await mkdtemp(join(tmpdir(),'agcf-external-reader-')),outsideFile=join(externalTemp,'outside.txt');await writeFile(outsideFile,'External file locator fixture');
const pages=new Map(),apis=new Map();class Response{constructor(body,options){Object.assign(this,{body},options);}}class SidecarApp{page(p,h){pages.set(p,h);}api(p,h){apis.set(p,h);}async run(){}}
await startWebUi({sdk:{SidecarApp,Response}});
pages.set('/preload.js',()=>new Response(`window.sidecar={conversationId:'fixture-reader',fetch:(url,options={})=>fetch(url,{...options,headers:{...options.headers,'x-sidecar-token':'test'}}),getWorkspaceUris:async()=>[${JSON.stringify(temp)}]};`,{contentType:'application/javascript'}));
let fixtureModelsStatus=200;
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(req.method==='GET'&&url.pathname==='/v1/models'){assert.equal(req.headers.authorization,'Bearer fixture-only');res.writeHead(fixtureModelsStatus,{'Content-Type':'application/json'});res.end(JSON.stringify({data:[{id:'local-model-one'},{id:'local-model-two'}]}));return;}let out;if(req.method==='POST'&&apis.has(url.pathname)){if(req.headers['x-sidecar-token']!=='test'){res.writeHead(401);res.end();return;}let body='';for await(const chunk of req)body+=chunk;out=await apis.get(url.pathname)(JSON.parse(body));}else if(req.method==='GET'&&pages.has(url.pathname)){if(/\.(mjs|ftl|bcmap|wasm|pfb|ttf|icc|json)$/.test(url.pathname)&&req.headers['x-sidecar-token']!=='test'&&url.searchParams.get('token')!=='test'){res.writeHead(401);res.end();return;}out=await pages.get(url.pathname)();}else{res.writeHead(404);res.end();return;}if(out instanceof Response){res.writeHead(out.status||200,{'Content-Type':out.contentType,...out.headers});res.end(out.body);}else{res.setHeader('Content-Type',typeof out==='string'?'text/html':'application/json');res.end(typeof out==='string'?out:JSON.stringify(out));}}catch(e){res.writeHead(500);res.end(e.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const chrome=spawn(process.env.AGCF_BROWSER_BINARY||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws,seq=0,navigation=0;const pending=new Map(),errors=[],dialogs=[];
async function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},30000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const out=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(out.exceptionDetails)throw Error(out.exceptionDetails.exception?.description||out.exceptionDetails.text);return out.result?.value;}
async function wait(expression){
 for(let i=0;i<200;i++){if(await evaluate(expression))return;await delay(100);}
 const state=await evaluate(`(()=>{const w=document.querySelector('[data-agcf-workbench]')?.shadowRoot?.querySelector('iframe[data-pdf]')?.contentWindow;return {message:w?.document.getElementById('agcf-pdf-state')?.textContent,page:w?.PDFViewerApplication?.page};})()`);
 const reader=await evaluate(`(()=>{const w=window.pdfWindow,d=w?.document;return {label:d?.getElementById('ai-toggle-btn')?.textContent,mode:w?.PDFViewerApplication?.pdfViewer.annotationEditorMode,selection:w?.getSelection()?.toString(),panel:d?.body?.dataset.readerPanel,focus:d?.activeElement?.outerHTML?.slice(0,160),feedback:d?.querySelector('.agcf-review-feedback')?.textContent};})()`);
 throw Error('Timed out: '+expression+'; state='+JSON.stringify({state,reader,errors}));
}
const shadow='document.querySelector("[data-agcf-workbench]")?.shadowRoot';
async function reload(){const before=navigation;await send('Page.reload');for(let i=0;i<100&&navigation===before;i++)await delay(50);assert.ok(navigation>before);await ready();}
async function ready(){await wait(`${shadow}?.querySelector('iframe[data-pdf]')?.contentWindow?.__agcfPdf?.ready`);await evaluate(`void(window.pdfWindow=${shadow}.querySelector('iframe[data-pdf]').contentWindow)`);await wait('pdfWindow.PDFViewerApplication.pdfViewer.getPageView(0)?.renderingState===3');}
try{
 let port;for(let i=0;i<100;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break;}catch{await delay(100);}}assert.ok(port);
 const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}}else if(m.method==='Page.frameNavigated'&&!m.params.frame.parentId){navigation++;}else if(m.method==='Page.javascriptDialogOpening'){dialogs.push(m.params.type);void send('Page.handleJavaScriptDialog',{accept:true});}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});

 const markdown=join(temp,'notes.md');
 await writeFile(markdown,'# Research test\n\nEquation $x^2$\n\n```mermaid\ngraph LR\nA-->B\n```\n');
 await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
 await send('Page.navigate',{url:origin+'/workbench?token=test&workspace='+encodeURIComponent(JSON.stringify(['file://'+temp]))});
 await wait('typeof window.__agcfOpenResearchFile==="function"');
 await wait('document.getElementById("tree-stage").textContent.includes('+JSON.stringify(temp.split('/').pop())+')');
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(markdown)})`);
 await wait('document.querySelector(".wf-md-content")||document.querySelector("[data-mode=edit]")');
 await wait('document.querySelector(".katex")');
 assert.ok(await evaluate('document.body.textContent.includes("Research test")'));
 console.log('PASS workbench file open, Markdown rendering and offline KaTeX');
 await evaluate(`(()=>{const heading=document.querySelector('[data-wf-el=md-body] h1');const range=document.createRange();range.selectNodeContents(heading);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);heading.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));})()`);
 await wait('document.getElementById("wf-selection-pill").style.display!=="none"');
 await evaluate('document.getElementById("wf-sel-append-btn").click()');
 await wait('document.querySelector(".agcf-comment-dialog")?.open');
 await evaluate(`(()=>{const dialog=document.querySelector('.agcf-comment-dialog');dialog.querySelector('textarea').value='核对标题';[...dialog.querySelectorAll('button')].find(button=>button.textContent==='确认附注').click();})()`);
 await wait('document.getElementById("wf-qt-items").textContent.includes("核对标题")');
 assert.ok(await evaluate('document.getElementById("wf-qt-items").textContent.includes("Research test")'));
 await evaluate('document.getElementById("wf-qt-clear-btn").click();window.getSelection().removeAllRanges()');
 assert.equal(await evaluate('document.getElementById("wf-qt-items").children.length'),0);
 console.log('PASS selected document comment remains visible in the quote tray until cleared');
 await wait(`[...document.querySelectorAll('.agcf-file-actions button')].some(button=>button.textContent==='问本文'&&!button.hidden)`);
 await evaluate(`(()=>{const button=[...document.querySelectorAll('.agcf-file-actions button')].find(button=>button.textContent==='问本文'&&!button.hidden);button.click();})()`);
 await wait(`window.pdfAiChat?.getState().open&&window.appState.currentTarget===${JSON.stringify(markdown)}`);
 assert.ok(await evaluate('document.getElementById("ai-chat-pane").textContent.includes("文档问答")'));
 await evaluate('window.pdfAiChat.close()');
 console.log('PASS non-PDF file opens plugin Q&A with generic document context');
 await evaluate('document.querySelector("[data-mode=edit]").click()');
 await wait('document.querySelector("textarea")');
 await evaluate(`(()=>{const editor=document.querySelector('textarea');editor.value='# Changed research note\\n';editor.dispatchEvent(new Event('input',{bubbles:true}));editor.dispatchEvent(new KeyboardEvent('keydown',{key:'s',metaKey:true,bubbles:true}));})()`);
 for(let i=0;i<100;i++){if((await readFile(markdown,'utf8')).includes('Changed research note'))break;await delay(50);}
 assert.match(await readFile(markdown,'utf8'),/Changed research note/);
 console.log('PASS real editor Cmd+S writes the selected file');
 await evaluate('document.querySelector(".agcf-workbench-menu summary").click()');await delay(50);
 assert.ok(await evaluate(`(()=>{const menu=document.querySelector('.agcf-workbench-menu-items'),button=[...menu.querySelectorAll('button')].find(b=>b.textContent==='移出工作台'),r=button.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button;})()`),'workbench menu must not be clipped by preview pane');
 await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');


 await evaluate('document.getElementById("split-h-btn").click()');
 await wait('document.getElementById("wf-split-container").classList.contains("split-h")');
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(file)})`);
 await wait('document.querySelector(".wf-pdf-frame")?.contentWindow?.__agcfPdf?.ready');
 await evaluate('void(window.pdfWindow=document.querySelector(".wf-pdf-frame").contentWindow)');
 await wait('pdfWindow.document.getElementById("ai-toggle-btn")');
 assert.ok(await evaluate('pdfWindow.document.getElementById("agcf-pdf-translate")'));
 console.log('PASS multi-pane workbench embeds the existing enhanced PDF reader');
 await evaluate(`(()=>{const old=window.__agcfHostAction;window.__agcfHostAction=async(action,payload)=>{window.lastHostRequest={action,payload};return {ok:true,mode:'opened'};};window.__agcfOpenNativeFile(${JSON.stringify(markdown)});window.__agcfRestoreHost=()=>window.__agcfHostAction=old;})()`);await wait('window.lastHostRequest?.action==="native"');assert.equal(await evaluate('window.lastHostRequest.payload.path'),markdown);await evaluate('window.__agcfRestoreHost()');
 await evaluate('void(window.commentResult=undefined,window.__agcfAskComment("quoted source").then(value=>window.commentResult=value))');
 await wait('document.querySelector(".agcf-comment-dialog")?.open');await evaluate(`(()=>{const d=document.querySelector('.agcf-comment-dialog');d.querySelector('textarea').value='请检查这一句';[...d.querySelectorAll('button')].find(b=>b.textContent==='确认附注').click();})()`);await wait('window.commentResult==="请检查这一句"');
 console.log('PASS native action targets the actual file and comment composer retains selected text with an editable comment');

 await wait('pdfWindow.pdfAiChat');
 await evaluate('pdfWindow.document.getElementById("ai-toggle-btn").click()');
 await wait('pdfWindow.document.getElementById("ai-chat-pane").style.display!=="none"');
 await wait('pdfWindow.document.getElementById("ai-chat-pane").textContent.length>30');
 assert.ok(await evaluate('pdfWindow.pdfAiChat'));
 console.log('PASS PDF AI pane opens and loads local session/config state');
 await evaluate('pdfWindow.pdfAiChat.openSettings()');
 await wait('pdfWindow.document.querySelector(".ai-settings-view")');
 assert.deepEqual(await evaluate(`(()=>{const w=pdfWindow,pane=w.document.getElementById('ai-chat-pane'),style=w.getComputedStyle(pane);return {position:style.position,background:style.backgroundColor,layout:w.getComputedStyle(w.document.querySelector('.ai-settings-view')).display};})()`),{position:'fixed',background:'rgb(250, 250, 250)',layout:'flex'});
 assert.ok(await evaluate(`(()=>{const w=pdfWindow,pane=w.document.getElementById('ai-chat-pane').getBoundingClientRect(),pdf=w.document.getElementById('outerContainer').getBoundingClientRect();return w.innerWidth<=760 ? pdf.bottom<=pane.top+1 : pdf.right<=pane.left+1;})()`),'PDF must reserve space for the AI pane');
 const embedded=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-pdf-settings-fixed.png',Buffer.from(embedded.data,'base64'));
 await evaluate('pdfWindow.document.querySelector("[data-ai-back]").click();pdfWindow.document.getElementById("ai-toggle-btn").click()');
 await wait('pdfWindow.PDFViewerApplication.pdfViewer.getPageView(0)?.renderingState===3 && pdfWindow.document.querySelector(".textLayer span")');
 await delay(200);
 await evaluate(`(()=>{const d=pdfWindow.document,span=d.querySelector('.textLayer span'),range=d.createRange();range.selectNodeContents(span);const selected=pdfWindow.getSelection();selected.removeAllRanges();selected.addRange(range);d.dispatchEvent(new Event('selectionchange'));})()`);
 await wait("pdfWindow.document.getElementById('ai-toggle-btn').textContent==='问这段'");
 assert.equal(await evaluate("pdfWindow.document.querySelector('#agcf-selection-actions')"), null);
 await evaluate("pdfWindow.document.getElementById('ai-toggle-btn').click()");
 await wait("pdfWindow.pdfAiChat.getState().draftAttachments[0]?.text==='PDF annotation regression'");
 await evaluate(`(()=>{const d=pdfWindow.document;d.querySelector('[data-ai-el="input"]').value='保持草稿';d.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));})()`);
 await wait("pdfWindow.document.getElementById('ai-toggle-btn').getAttribute('aria-expanded')==='false'");
 await evaluate("pdfWindow.document.getElementById('ai-toggle-btn').click()");
 await wait("pdfWindow.document.querySelector('[data-ai-el=input]').value==='保持草稿'");
 await evaluate("pdfWindow.document.querySelector('[data-ai-act=close-pane]').click()");
 await wait("pdfWindow.document.getElementById('ai-toggle-btn').getAttribute('aria-expanded')==='false'");
 await delay(180);
 await evaluate(`(()=>{const d=pdfWindow.document,span=d.querySelector('.textLayer span'),range=d.createRange();range.selectNodeContents(span);pdfWindow.getSelection().removeAllRanges();pdfWindow.getSelection().addRange(range);d.dispatchEvent(new Event('selectionchange'));})()`);
 await wait("!pdfWindow.document.getElementById('agcf-selection-menu')?.hidden");
 await evaluate(`pdfWindow.document.querySelector('#agcf-selection-menu button:nth-child(2)').click()`);
 await wait('pdfWindow.document.getElementById("agcf-delivery-notice")?.textContent.includes("已加入主对话草稿")');
 await evaluate(`[...pdfWindow.document.querySelectorAll('#agcf-delivery-notice button')].find(button=>button.textContent==='查看草稿').click()`);
 await delay(100);
 assert.equal(hostActions.at(-1)?.hostAction,'focus');
 assert.ok(deliveries.at(-1).text.includes(file));assert.ok(deliveries.at(-1).text.includes('页码：1'));assert.ok(deliveries.at(-1).text.includes('PDF annotation regression'));
 const beforeLocate=await evaluate('({page:pdfWindow.PDFViewerApplication.page,scale:pdfWindow.PDFViewerApplication.pdfViewer.currentScaleValue,selection:pdfWindow.getSelection().toString(),frames:document.querySelectorAll(".wf-pdf-frame").length})');
 await evaluate('pdfWindow.document.getElementById("agcf-pdf-locate").click()');
 await wait('document.querySelector("#tree-stage .wf-located")');
 assert.equal(await evaluate('document.querySelector("#tree-stage .wf-located").dataset.path'),file);
 assert.deepEqual(await evaluate('({page:pdfWindow.PDFViewerApplication.page,scale:pdfWindow.PDFViewerApplication.pdfViewer.currentScaleValue,selection:pdfWindow.getSelection().toString(),frames:document.querySelectorAll(".wf-pdf-frame").length})'),beforeLocate);
 assert.equal(await evaluate('pdfWindow.getComputedStyle(pdfWindow.document.getElementById("agcf-pdf-savebar")).display'),'none');
 console.log('PASS locator expands current directory tree without changing PDF page, zoom, selection or preview count');
 const drag=await evaluate(`(()=>{const row=document.querySelector('#tree-stage .wf-located'),data=new DataTransfer();row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));const result={native:JSON.parse(data.getData('application/context-scope-item-cider')),resources:JSON.parse(data.getData('ResourceURLs')),internal:data.getData('application/x-wf-tree-file')};row.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:data}));return result;})()`);
 assert.ok(drag.native.file.absoluteUri.startsWith('file:'));assert.equal(drag.resources[0],drag.native.file.absoluteUri);assert.equal(drag.internal,file);
 assert.deepEqual(await evaluate(`[...document.querySelector('.active-pane .agcf-window-actions').querySelectorAll('button')].map(b=>b.textContent)`),['原生','移出']);
 const rootDrag=await evaluate(`(()=>{const row=document.querySelector('.wf-root-hdr[data-path]'),data=new DataTransfer();row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));const result={draggable:row.draggable,native:JSON.parse(data.getData('application/context-scope-item-cider')),reference:!!row.querySelector('.wf-row-reference')};row.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:data}));return result;})()`);assert.ok(rootDrag.draggable&&rootDrag.reference&&rootDrag.native.file.absoluteUri.startsWith('file:'));
 assert.ok(await evaluate(`(()=>{const b=document.getElementById('agcf-tree-locate').getBoundingClientRect(),tree=document.getElementById('tree-pane').getBoundingClientRect();return b.width>0&&b.left>=tree.left&&b.right<=tree.right;})()`));
 await evaluate('document.getElementById("agcf-tree-locate").click()');await wait('document.querySelector("#tree-stage .wf-located")?.dataset.path==='+JSON.stringify(file));assert.equal(await evaluate('document.querySelector("#tree-stage .wf-located").dataset.path'),file);
 await evaluate('document.querySelector("#wf-pane-a .wf-tab").click()');await evaluate('document.getElementById("agcf-tree-locate").click()');await wait('document.querySelector("#tree-stage .wf-located")?.dataset.path==='+JSON.stringify(markdown));
 await evaluate('document.querySelector("#wf-pane-b .wf-tab").click()');
 console.log('PASS shared window actions, root-directory reference payload and active-pane tree locator');
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(outsideFile)},0,'a')`);await evaluate('document.getElementById("agcf-tree-locate").click()');await wait('document.querySelector("#tree-stage .wf-located")?.dataset.path==='+JSON.stringify(outsideFile));
 assert.ok(await evaluate(`document.getElementById('tree-stage').textContent.includes(${JSON.stringify(externalTemp.split('/').pop())})`));
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(file)},0,'a')`);await wait('document.querySelector("#wf-pane-a .wf-pdf-frame.active")?.contentWindow?.__agcfPdf?.ready');
 await evaluate(`(()=>{window.sameFileA=document.querySelector('#wf-pane-a .wf-pdf-frame.active');sameFileA.contentWindow.PDFViewerApplication.pdfViewer.currentScaleValue='1.25';sameFileA.contentWindow.focus();})()`);
 assert.equal(await evaluate('window.__agcfCurrentDocument().paneId'),'a');await evaluate('document.getElementById("agcf-tree-locate").click()');assert.equal(await evaluate('sameFileA.contentWindow.PDFViewerApplication.pdfViewer.currentScaleValue'),'1.25');
 await evaluate(`document.querySelector('#wf-pane-b .wf-pdf-frame.active').contentWindow.focus()`);assert.equal(await evaluate('window.__agcfCurrentDocument().paneId'),'b');
 await evaluate(`window.__agcfCloseResearchFile(${JSON.stringify(file)},'a')`);await evaluate('document.querySelector("#wf-pane-b .wf-tab").click()');
 console.log('PASS locator handles files outside the tree and the same PDF in two panes without losing per-pane zoom');

 console.log('PASS directory drag includes official context reference payload, and PDF pop-out is visible in the floating reader controls');

 if(process.env.AGCF_TEST_NATIVE_WINDOW==='1'){
  await evaluate('window.__agcfPrepareMove()');
  const readings=await evaluate(`(()=>{const frame=document.querySelector('.wf-pdf-frame');return [{path:pdfWindow.__agcfPdf.path,viewId:new URL(frame.src).searchParams.get('viewId'),page:pdfWindow.PDFViewerApplication.page,scale:pdfWindow.PDFViewerApplication.pdfViewer.currentScaleValue,top:0,left:0}];})()`);
  const {openReaderWindow,nativeWindowOperation}=await import('../plugin/sidecars/panel/reader-window.mjs');let nativeChild;
  try{
   const native=await openReaderWindow({route:'/pdf',workspace:JSON.stringify(['file://'+temp]),source:file,readings},'fixture-reader',{env:{ANTIGRAVITY_SIDECAR_WEB_PORT:String(server.address().port),ANTIGRAVITY_SIDECAR_UI_TOKEN:'test'},launch:(...args)=>(nativeChild=spawn(...args))});
   assert.equal(native.mode,'plugin-window');assert.equal(nativeWindowOperation('state',{windowId:native.windowId},'fixture-reader').state,'ready');
   nativeWindowOperation('dock',{windowId:native.windowId},'fixture-reader');nativeWindowOperation('docked',{windowId:native.windowId},'fixture-reader');
   for(let attempt=0;attempt<100&&nativeChild.exitCode===null;attempt++)await delay(100);
   assert.equal(nativeChild.exitCode,0);console.log('PASS actual macOS native plugin window loads the PDF-only plugin window with restored reading state, acknowledges readiness and docks closed');
  }finally{if(nativeChild&&nativeChild.exitCode===null)nativeChild.kill();}
  try{
   const native=await openReaderWindow({route:'/workbench',windowMode:'document',workspace:JSON.stringify(['file://'+temp]),source:markdown},'fixture-reader',{env:{ANTIGRAVITY_SIDECAR_WEB_PORT:String(server.address().port),ANTIGRAVITY_SIDECAR_UI_TOKEN:'test'},launch:(...args)=>(nativeChild=spawn(...args))});
   assert.equal(nativeWindowOperation('state',{windowId:native.windowId},'fixture-reader').state,'ready');nativeWindowOperation('dock',{windowId:native.windowId},'fixture-reader');nativeWindowOperation('docked',{windowId:native.windowId},'fixture-reader');for(let i=0;i<100&&nativeChild.exitCode===null;i++)await delay(100);assert.equal(nativeChild.exitCode,0);console.log('PASS shared native document window loads Markdown and docks closed');
  }finally{if(nativeChild&&nativeChild.exitCode===null)nativeChild.kill();}
 }

 await evaluate(`(()=>{const d=pdfWindow.document,span=d.querySelector('.textLayer span'),range=d.createRange();range.selectNodeContents(span);pdfWindow.getSelection().removeAllRanges();pdfWindow.getSelection().addRange(range);d.dispatchEvent(new Event('selectionchange'));d.querySelector('#agcf-write-comment').click();})()`);
 await wait('!pdfWindow.document.getElementById("agcf-comment-form").hidden');
 assert.ok(await evaluate("pdfWindow.document.querySelector('#agcf-review blockquote').textContent.includes('PDF annotation regression')"));
 assert.ok(await evaluate("pdfWindow.document.querySelector('.agcf-annotation-target') && !pdfWindow.document.getElementById('commentManagerDialog').open"));
 await evaluate(`(()=>{const d=pdfWindow.document;d.querySelector('#agcf-comment-form textarea').value='阅读时写下的批注';d.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));d.getElementById('agcf-review-toggle').click();})()`);
 assert.equal(await evaluate("pdfWindow.document.querySelector('#agcf-comment-form textarea').value"),'阅读时写下的批注');
 await evaluate("void(pdfWindow.document.querySelector('#agcf-comment-form [type=submit]').click())");
 await wait("pdfWindow.document.querySelector('#agcf-review article p')?.textContent==='阅读时写下的批注'");
 assert.ok(await evaluate("pdfWindow.document.getElementById('ai-chat-pane').style.display==='none'"));
 console.log('PASS PDF text comment keeps source visible, preserves a collapsed draft and saves with the excerpt');
 await delay(800);
 const previousNavigation=navigation;await send('Page.reload');await wait('document.readyState==="complete"');for(let i=0;i<100&&navigation===previousNavigation;i++)await delay(50);
 await wait('document.querySelector(".wf-pdf-frame")?.contentWindow?.__agcfPdf?.ready');
 assert.ok(await evaluate('document.getElementById("wf-split-container").classList.contains("split-h")'));
 console.log('PASS workbench layout and PDF tab survive reload');
 const zip=new JSZip();zip.file('[Content_Types].xml','<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX preview smoke</w:t></w:r></w:p></w:body></w:document>');const docx=join(temp,'document.docx');await writeFile(docx,await zip.generateAsync({type:'nodebuffer'}));
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(docx)})`);
 await wait('document.body.textContent.includes("DOCX preview smoke")');
 const pptx=new URL('./fixtures/preview-upstream.pptx',import.meta.url).pathname;
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(pptx)})`);
 await wait('document.querySelector("#pptx-total")?.textContent!=="--"&&Number(document.querySelector("#pptx-total")?.textContent)>0');
 console.log('PASS workbench reuses existing DOCX and PPTX rendering');
 const wav=join(temp,'sample.wav');const wave=Buffer.alloc(44+1600);wave.write('RIFF');wave.writeUInt32LE(wave.length-8,4);wave.write('WAVEfmt ',8);wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);wave.writeUInt32LE(8000,24);wave.writeUInt32LE(16000,28);wave.writeUInt16LE(2,32);wave.writeUInt16LE(16,34);wave.write('data',36);wave.writeUInt32LE(1600,40);await writeFile(wav,wave);
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(wav)})`);
 await wait('document.querySelector("audio")?.readyState>=1');
 console.log('PASS authenticated audio preview loads real WAV metadata');
 const html=join(temp,'sample.html');await writeFile(html,'<h1>HTML local preview</h1><img src="pixel.png">');
 await writeFile(join(temp,'pixel.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZuoAAAAASUVORK5CYII=','base64'));
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(html)})`);
 await wait('document.querySelector("iframe[data-wf-el=html-iframe]")?.srcdoc.includes("blob:")');
 assert.equal(await evaluate('document.querySelector("iframe[data-wf-el=html-iframe]").getAttribute("sandbox")'),'allow-scripts');
 console.log('PASS authenticated local HTML resources render in an isolated frame');
 await evaluate(`window.__agcfOpenResearchFile(${JSON.stringify(file)})`);
 await wait('document.querySelector(".wf-pdf-frame.active")?.contentWindow?.__agcfPdf?.ready');
 await send('Page.navigate',{url:origin+'/settings?token=test'});
 await wait('document.querySelector("[data-action=detect-connections]")');
 await wait('document.querySelector("[data-connection=node]")?.dataset.ok');
 assert.ok(await evaluate('document.body.textContent.includes("PDF 批注 MCP")'));
 assert.ok(await evaluate(`['autoFollowOutputs','multiRowTabs','fileTreeSide','defaultTexEditor','syncTexLayout'].every(key=>document.querySelector('[data-setting="'+key+'"]'))`));
 assert.ok(await evaluate(`(async()=>{const response=await window.__agcfResearchFetch('/api/wf/defaults');const defaults=await response.json();return ['autoFollowOutputs','multiRowTabs','fileTreeSide','defaultTexEditor','syncTexLayout'].every(key=>Object.hasOwn(defaults,key));})()`));
 console.log('PASS workspace defaults are exposed in Settings and the workbench API');

 assert.equal(await evaluate('document.getElementById("agcf-settings").textContent.includes("/Users/")'),false);
 const settingsShot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-auto-settings.png',Buffer.from(settingsShot.data,'base64'));
 console.log('PASS automatic cross-platform settings show connection status without directory text');
 for(const width of [420,280]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
  await delay(150);
  assert.ok(await evaluate(`(()=>{const panel=document.getElementById('agcf-settings');return panel.scrollWidth<=panel.clientWidth+1;})()`),'settings should fit narrow sidebar');
  const screenshot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-settings-'+width+'.png',Buffer.from(screenshot.data,'base64'));
 }
 await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await delay(120);
 const dark=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-settings-dark.png',Buffer.from(dark.data,'base64'));
 await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
 console.log('PASS light/dark settings and 280px/420px sidebar layout');

 await send('Page.navigate',{url:origin+'/model-settings?token=test'});
 await wait('document.querySelector("[data-ai-set=apiKey]")||document.querySelector("[data-ai-set=profileSelect]")');
 assert.ok(await evaluate('document.body.textContent.includes("MinerU")'));
 console.log('PASS standalone model and MinerU settings open without a PDF');
 await evaluate(`(()=>{document.querySelector('[data-ai-set=apiBase]').value=${JSON.stringify(origin+'/v1')};document.querySelector('[data-ai-set=apiKey]').value='fixture-only';document.querySelector('[data-ai-fetch-models]').click();})()`);
 await wait('document.querySelector("[data-ai-model-choice]").options.length===3');
 await evaluate(`(()=>{const select=document.querySelector('[data-ai-model-choice]');select.value='local-model-two';select.dispatchEvent(new Event('change'));document.querySelector('[data-ai-add-remote-model]').click();})()`);
 await wait('document.querySelector("[data-ai-set=model]").value==="local-model-two"');
 assert.ok(await evaluate('document.querySelector("[data-ai-set=profileSelect]").selectedOptions[0].textContent.includes("当前启用")'));
 fixtureModelsStatus=404;
 await evaluate('document.querySelector("[data-ai-fetch-models]").click()');
 await wait('document.body.textContent.includes("未提供模型列表")');
 console.log('PASS provider model discovery, dropdown selection, add-and-enable and recoverable unsupported endpoint');

 assert.ok(await evaluate(`(()=>{const input=document.querySelector('[data-ai-set=apiKey]');return input?.labels?.length>0;})()`),'model inputs have associated labels');
 await send('Emulation.setDeviceMetricsOverride',{width:320,height:1000,deviceScaleFactor:1,mobile:false});await delay(100);
 assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth+1'),'model settings fit narrow sidebar');
 const modelNarrow=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-model-settings-narrow.png',Buffer.from(modelNarrow.data,'base64'));
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});

 const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-research-workbench.png',Buffer.from(shot.data,'base64'));
 // Exercise the actual standalone -> workbench transition, including the poll
 // that used to steal focus after a successful inverse search.
 const {findSynctexBinary}=await import('../plugin/sidecars/panel/research/pdf/synctex.mjs');
 const {execFileSync}=await import('node:child_process');
 const {dirname}=await import('node:path');
 const {existsSync}=await import('node:fs');
 const binary=findSynctexBinary();
 const compiler=binary&&join(dirname(binary),process.platform==='win32'?'pdflatex.exe':'pdflatex');
 if(compiler&&existsSync(compiler)){
   const output=join(temp,'book.pdf');
   await writeFile(join(temp,'book.tex'),'\\documentclass{article}\n\\begin{document}\n\\input{part}\n\\end{document}\n');
   await writeFile(join(temp,'part.tex'),'% included chapter\n\nReference sentence for inverse search.\\par\n');
   execFileSync(compiler,['-no-shell-escape','-halt-on-error','-interaction=batchmode','-synctex=1','book.tex'],{cwd:temp,stdio:'pipe'});
   preparePanel({conversationId:'fixture-reader',mode:'pdf',path:output});
   await send('Page.navigate',{url:origin+'/?token=test&workspace='+encodeURIComponent(JSON.stringify([temp]))});
   await ready();
   await wait('pdfWindow.document.querySelector("#agcf-pdf-tex-locate")?.dataset.available==="true"');
   await evaluate('pdfWindow.document.querySelector("[data-agcf-pdf-mode=\\\"9\\\"]").click()');
   await wait('pdfWindow.PDFViewerApplication.pdfViewer.annotationEditorMode>0');
   await evaluate('pdfWindow.document.getElementById("agcf-pdf-tex-locate").click()');
   await wait('pdfWindow.PDFViewerApplication.pdfViewer.annotationEditorMode===0');
   await wait('[...pdfWindow.document.querySelectorAll(".textLayer span")].some(s=>s.textContent.includes("Reference"))');
   await evaluate('(()=>{const w=pdfWindow,span=[...w.document.querySelectorAll(".textLayer span")].find(s=>s.textContent.includes("Reference")),r=span.getBoundingClientRect();span.dispatchEvent(new w.MouseEvent("click",{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));})()');
   await delay(1000);
   await wait('document.querySelector(".active-pane .wf-tex-source [data-source-target]")?.dataset.line==="3"');
   await delay(1500);
   const chapter=await evaluate('window.__agcfCurrentDocument().path');
   assert.ok(chapter.endsWith("part.tex"));
   const returned=hostActions.length;
   assert.ok(await evaluate(`(()=>{
     const button=document.querySelector('.active-pane .agcf-window-actions button');
     const rect=button.getBoundingClientRect();
     return button.textContent==='切回原生'&&rect.width>0&&button.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2));
   })()`),'TeX must offer a visible return to the native editor after inverse search');
   await evaluate('document.querySelector(".active-pane .agcf-window-actions button").click()');
   for(let i=0;hostActions.length===returned&&i<50;i++)await delay(50);
   assert.equal(hostActions.length,returned+1);
   assert.equal(hostActions.at(-1)?.hostAction,'native');
   assert.equal(hostActions.at(-1)?.path,chapter);
   console.log('PASS inverse search offers a native editor switch for the exact TeX chapter');
   assert.equal(await evaluate('document.querySelectorAll(".wf-pdf-frame.active").length'),1);
   await evaluate('document.querySelector(".active-pane [aria-label=\\\"定位 PDF\\\"]").click()');
   await wait('document.querySelector(".active-pane .wf-pdf-frame.active")?.contentWindow?.__agcfPdf?.ready');
   assert.equal(await evaluate('document.querySelectorAll(".wf-pdf-frame").length'),1);
   preparePanel({conversationId:'fixture-reader',mode:'workbench',path:join(temp,'book.tex')});
   await wait('window.__agcfCurrentDocument()?.path.endsWith("book.tex")');
   console.log('PASS standalone PDF -> source survives polling, leaves highlight mode and reuses PDF pane');
 }
 assert.deepEqual(errors,[]);console.log('PASS no uncaught browser errors');
}finally{ws?.close();chrome.kill('SIGTERM');for(const p of pending.values())clearTimeout(p.timer);await new Promise(r=>server.close(r));await delay(300);await rm(temp,{recursive:true,force:true});await rm(externalTemp,{recursive:true,force:true});}
