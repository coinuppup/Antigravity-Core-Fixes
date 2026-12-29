/* Standalone browser coverage for the complete bundled PDF.js viewer. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const temp=await mkdtemp(join(tmpdir(),'agcf-pdf-browser-')),profile=join(temp,'profile');
// Isolate configuration: never send fixture text to the user's real provider.
for(const key of ['AGCF_TRANSLATE_URL','AGCF_TRANSLATE_MODEL','AGCF_TRANSLATE_API_KEY'])delete process.env[key];
process.env.AGCF_ZOTERO_PROFILE=temp;
process.env.AGCF_RESEARCH_DATA_DIR=join(temp,'research-state');
const {startWebUi,preparePanel}=await import('../plugin/sidecars/panel/web-ui.mjs');
const file=join(temp,'PDF 标注 #1%?.pdf');
function fixture(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> /XObject << /Image 6 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 const content='BT /F1 24 Tf 60 730 Td (PDF annotation regression) Tj ET\nq 200 0 0 180 100 350 cm /Image Do Q';objects.push('<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream');
 objects.push(Buffer.concat([Buffer.from('<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n'),Buffer.from([255,0,0,0,0,255,0,255,0,0,0,0]),Buffer.from('\nendstream')]));
 let out=Buffer.from('%PDF-1.7\n'),offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(out.length);out=Buffer.concat([out,Buffer.from((i+1)+' 0 obj\n'),Buffer.isBuffer(objects[i])?objects[i]:Buffer.from(objects[i]),Buffer.from('\nendobj\n')]);}const xref=out.length;return Buffer.concat([out,Buffer.from('xref\n0 7\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer << /Size 7 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF')]);
}
await writeFile(file,fixture());
const pages=new Map(),apis=new Map();class Response{constructor(body,options){Object.assign(this,{body},options);}}class SidecarApp{page(p,h){pages.set(p,h);}api(p,h){apis.set(p,h);}async run(){}}
await startWebUi({sdk:{SidecarApp,Response}});
pages.set('/preload.js',()=>new Response(`window.sidecar={fetch:(url,options={})=>fetch(url,{...options,headers:{...options.headers,'x-sidecar-token':'test'}}),getWorkspaceUris:async()=>[]};`,{contentType:'application/javascript'}));
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');let out;if(req.method==='POST'&&apis.has(url.pathname)){if(req.headers['x-sidecar-token']!=='test'){res.writeHead(401);res.end();return;}let body='';for await(const chunk of req)body+=chunk;out=await apis.get(url.pathname)(JSON.parse(body));}else if(req.method==='GET'&&pages.has(url.pathname)){if(/\.(mjs|ftl|bcmap|wasm|pfb|ttf|icc|json)$/.test(url.pathname)&&req.headers['x-sidecar-token']!=='test'&&url.searchParams.get('token')!=='test'){res.writeHead(401);res.end();return;}out=await pages.get(url.pathname)();}else{res.writeHead(404);res.end();return;}if(out instanceof Response){res.writeHead(out.status||200,{'Content-Type':out.contentType,...out.headers});res.end(out.body);}else{res.setHeader('Content-Type',typeof out==='string'?'text/html':'application/json');res.end(typeof out==='string'?out:JSON.stringify(out));}}catch(e){res.writeHead(500);res.end(e.message);}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const chrome=spawn(process.env.AGCF_BROWSER_BINARY||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws,seq=0,navigation=0;const pending=new Map(),errors=[],dialogs=[];
async function send(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},30000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const out=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(out.exceptionDetails)throw Error(out.exceptionDetails.exception?.description||out.exceptionDetails.text);return out.result?.value;}
async function wait(expression){
 for(let i=0;i<200;i++){if(await evaluate(expression))return;await delay(100);}
 const state=await evaluate(`(()=>{const w=document.querySelector('[data-agcf-workbench]')?.shadowRoot?.querySelector('iframe[data-pdf]')?.contentWindow;return {message:w?.document.getElementById('agcf-pdf-state')?.textContent,page:w?.PDFViewerApplication?.page};})()`);
 throw Error('Timed out: '+expression+'; state='+JSON.stringify(state));
}
const shadow='document.querySelector("[data-agcf-workbench]")?.shadowRoot';
async function reload(){const before=navigation;await send('Page.reload');for(let i=0;i<100&&navigation===before;i++)await delay(50);assert.ok(navigation>before);await ready();}
async function ready(){await wait(`${shadow}?.querySelector('iframe[data-pdf]')?.contentWindow?.__agcfPdf?.ready`);await evaluate(`void(window.pdfWindow=${shadow}.querySelector('iframe[data-pdf]').contentWindow)`);await wait('pdfWindow.PDFViewerApplication.pdfViewer.getPageView(0)?.renderingState===3');}
try{
 let port;for(let i=0;i<100;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break;}catch{await delay(100);}}assert.ok(port);
 const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}}else if(m.method==='Page.frameNavigated'&&!m.params.frame.parentId){navigation++;}else if(m.method==='Page.javascriptDialogOpening'){dialogs.push(m.params.type);void send('Page.handleJavaScriptDialog',{accept:true});}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
 await writeFile(join(temp,'not-a-pdf.txt'),'not a PDF');preparePanel({mode:'pdf',path:temp});await send('Page.navigate',{url:origin+'/pdf?token=test'});
 await wait(`${shadow}?.querySelector('h2')?.textContent==='选择 PDF 文件'`);assert.equal(await evaluate(`${shadow}.querySelector('main').textContent.includes('Git')`),false);assert.equal(await evaluate(`${shadow}.querySelector('main').textContent.includes('not-a-pdf.txt')`),false);
 await evaluate(`(()=>{const root=${shadow};const filter=root.querySelector('input[aria-label=\"筛选 PDF 文件名\"]');filter.value='PDF 标注';filter.dispatchEvent(new Event('input'));root.querySelector('.list button').click();})()`);await ready();await wait('document.querySelectorAll("#agcf-shell-window-actions button").length===2');console.log('PASS PDF directory picker shows only PDFs and folders, no Git entry, and opens the selected document');
 assert.equal(await evaluate('pdfWindow.PDFViewerApplication.pagesCount'),1);
 assert.equal(await evaluate(`pdfWindow.document.querySelector('#editorHighlight').hidden`),false);
 assert.equal(await evaluate(`pdfWindow.document.querySelector('#editorFreeText').hidden`),false);
 const colored=await evaluate(`(()=>{const c=pdfWindow.document.querySelector('.page canvas'),ctx=c.getContext('2d'),p=ctx.getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<p.length;i+=4)if(p[i]>p[i+2]+80||p[i+2]>p[i]+80)n++;return n;})()`);assert.ok(colored>10000,'image pixels rendered');console.log('PASS offline PDF image/text rendering, Chinese locale, editor toolbar, special paths');
 await evaluate(`pdfWindow.document.querySelector('[data-agcf-pdf-mode="3"]').click()`);await wait(`pdfWindow.PDFViewerApplication.pdfViewer.annotationEditorMode===3&&pdfWindow.document.querySelector('.annotationEditorLayer')`);await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
 const point=await evaluate(`(()=>{const frame=${shadow}.querySelector('iframe').getBoundingClientRect(),p=pdfWindow.document.querySelector('.page').getBoundingClientRect();return {x:frame.x+p.x+180,y:frame.y+p.y+160};})()`);
 for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
 await wait(`pdfWindow.document.querySelector('.freeTextEditor [contenteditable]')`);await evaluate(`pdfWindow.document.querySelector('.freeTextEditor [contenteditable]').focus()`);await send('Input.insertText',{text:'Saved annotation regression'});
 await evaluate(`void(pdfWindow.PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.endCurrentEditing())`);await delay(150);await wait('pdfWindow.__agcfPdf.isDirty()');
 assert.equal(await evaluate('pdfWindow.__agcfPdf.save()'),true);assert.equal(await evaluate('pdfWindow.__agcfPdf.isDirty()'),false);
 assert.ok((await readFile(file)).includes(Buffer.from('/FreeText')));console.log('PASS real text annotation creation and save back to same PDF');
 await reload();
 const annotations=await evaluate(`(async()=>{const p=await pdfWindow.PDFViewerApplication.pdfDocument.getPage(1);return (await p.getAnnotations()).map(a=>({type:a.subtype,text:a.contentsObj?.str}));})()`);assert.ok(annotations.some(a=>a.type==='FreeText'&&a.text?.includes('Saved annotation')));console.log('PASS saved annotation reopens as standard PDF annotation');
 await evaluate(`pdfWindow.document.querySelector('[data-agcf-pdf-mode="9"]').click()`);
 await evaluate(`pdfWindow.document.querySelector('.textLayer span').scrollIntoView({block:'center'})`);await delay(150);
 const highlight=await evaluate(`(()=>{const frame=${shadow}.querySelector('iframe').getBoundingClientRect(),span=[...pdfWindow.document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes('PDF annotation')).getBoundingClientRect();return {x:frame.x+span.x+2,y:frame.y+span.y+span.height/2};})()`);
 await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...highlight});
 for(let i=1;i<=8;i++)await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:highlight.x+i*12,y:highlight.y});
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:highlight.x+96,y:highlight.y});
 await delay(250);await wait('pdfWindow.__agcfPdf.isDirty()');assert.equal(await evaluate('pdfWindow.__agcfPdf.save()'),true);await reload();
 assert.ok(await evaluate(`(async()=>{const p=await pdfWindow.PDFViewerApplication.pdfDocument.getPage(1);return (await p.getAnnotations()).some(a=>a.subtype==='Highlight');})()`));console.log('PASS real text highlight persists after reload');
 await evaluate(`pdfWindow.document.querySelector('[data-agcf-pdf-mode="15"]').click()`);await wait(`pdfWindow.document.querySelector('.annotationEditorLayer.inkEditing')`);
 const ink=await evaluate(`(()=>{const frame=${shadow}.querySelector('iframe').getBoundingClientRect(),p=pdfWindow.document.querySelector('.page').getBoundingClientRect();return {x:frame.x+p.x+100,y:frame.y+p.y+220};})()`);
 await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...ink});
 for(let i=1;i<=8;i++)await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:ink.x+i*12,y:ink.y+i*3});
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:ink.x+96,y:ink.y+24});
 await delay(200);await evaluate(`void(pdfWindow.PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.endCurrentEditing())`);await wait('pdfWindow.PDFViewerApplication.pdfDocument.annotationStorage.serializable.map && [...pdfWindow.PDFViewerApplication.pdfDocument.annotationStorage.serializable.map.values()].some(v=>v.annotationType===15)');await wait('pdfWindow.__agcfPdf.isDirty()');
 const original=await readFile(file),external=Buffer.concat([original,Buffer.from('\n% NAS external update\n')]);await writeFile(file,external);
 assert.equal(await evaluate('pdfWindow.__agcfPdf.save()'),false);assert.equal(await evaluate('pdfWindow.__agcfPdf.isDirty()'),true);assert.deepEqual(await readFile(file),external);console.log('PASS save conflict preserves external file and unsaved annotation state');
 await writeFile(file,original);assert.equal(await evaluate('pdfWindow.__agcfPdf.save()'),true);await reload();
 assert.ok(await evaluate(`(async()=>{const p=await pdfWindow.PDFViewerApplication.pdfDocument.getPage(1);return (await p.getAnnotations()).some(a=>a.subtype==='Ink');})()`));console.log('PASS real ink annotation persists after reload');
 await evaluate(`pdfWindow.document.querySelector('[data-agcf-pdf-mode="0"]').click()`);await delay(100);
 // A scroll intentionally closes the menu. Let the scroll settle before selecting text.
 await evaluate(`(async()=>{const span=[...pdfWindow.document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes('PDF annotation'));span.scrollIntoView({block:'center',behavior:'instant'});await new Promise(resolve=>pdfWindow.requestAnimationFrame(()=>pdfWindow.requestAnimationFrame(resolve)));const range=pdfWindow.document.createRange();range.setStart(span.firstChild,4);range.setEnd(span.firstChild,14);const selection=pdfWindow.getSelection();selection.removeAllRanges();selection.addRange(range);})()`);
 await wait(`!pdfWindow.document.getElementById('agcf-write-comment')?.hidden`);
 await wait(`!pdfWindow.document.getElementById('agcf-selection-menu')?.hidden`);
 assert.ok(await evaluate(`(()=>{const w=pdfWindow,m=w.document.getElementById('agcf-selection-menu'),r=m.getBoundingClientRect();return !m.hidden&&r.width>200&&r.left>=0&&r.right<=w.innerWidth&&m.contains(w.document.elementFromPoint(r.left+5,r.top+5));})()`),'selection menu must be visibly clickable beside the selected PDF text');
 await delay(180);
 const selectionShot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-pdf-selection-menu.png',Buffer.from(selectionShot.data,'base64'));
 assert.deepEqual(await evaluate(`[...pdfWindow.document.querySelectorAll('#agcf-selection-menu button')].map(button=>button.textContent)`),['翻译','发送给 Agent','追加评论','问这段']);
 assert.ok(await evaluate(`(()=>{const d=pdfWindow.document;return ['agcf-pdf-locate','agcf-pdf-export'].every(id=>{const e=d.getElementById(id);return e&&!e.hidden&&e.getBoundingClientRect().width>0;})&&d.getElementById('agcf-pdf-tex-locate')?.disabled;})()`));
 await evaluate(`(()=>{const w=pdfWindow;w.__agcfSavedSend=w.__agcfSendToAgent;w.__agcfSavedNotice=w.__agcfDeliveryNotice;w.__agcfSendToAgent=async payload=>{w.__agcfSentSelection=payload;return {ok:true,mode:'inserted'};};w.__agcfDeliveryNotice=()=>{};w.document.querySelector('#agcf-selection-menu button:nth-child(2)').click();})()`);
 await wait(`pdfWindow.__agcfSentSelection?.selectedText?.includes('annotation')`);
 await evaluate(`(()=>{const w=pdfWindow;w.document.dispatchEvent(new Event('selectionchange'));w.document.querySelector('#agcf-selection-menu button:nth-child(3)').click();})()`);
 await wait(`pdfWindow.document.querySelector('.agcf-comment-dialog')?.open`);
 await delay(100);const commentShot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-comment-dialog.png',Buffer.from(commentShot.data,'base64'));
 const commentSize=await evaluate(`(()=>{const d=pdfWindow.document.querySelector('.agcf-comment-dialog'),t=d.querySelector('textarea'),box=d.getBoundingClientRect(),input=t.getBoundingClientRect();return {dialogWidth:box.width,inputWidth:input.width,inputHeight:input.height,viewport:pdfWindow.innerWidth};})()`);
 assert.ok(commentSize.dialogWidth<=Math.min(720,commentSize.viewport-30)+2&&commentSize.inputWidth>=commentSize.dialogWidth-50&&commentSize.inputHeight>=170,'comment input must fill a reasonably sized dialog');
 await evaluate(`(()=>{const d=pdfWindow.document.querySelector('.agcf-comment-dialog');d.querySelector('textarea').value='请复核';[...d.querySelectorAll('button')].find(b=>b.textContent==='确认附注').click();})()`);
 await wait(`pdfWindow.__agcfSentSelection?.selectedText?.includes('请复核')`);
 await evaluate(`(()=>{const w=pdfWindow;w.__agcfSendToAgent=w.__agcfSavedSend;w.__agcfDeliveryNotice=w.__agcfSavedNotice;const span=[...w.document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes('PDF annotation'));const range=w.document.createRange();range.setStart(span.firstChild,4);range.setEnd(span.firstChild,14);w.getSelection().removeAllRanges();w.getSelection().addRange(range);w.document.dispatchEvent(new Event('selectionchange'));})()`);
 console.log('PASS PDF selection menu exposes four actions and sends source plus appended comment to main Agent draft');
 await evaluate(`pdfWindow.document.querySelector('#agcf-selection-menu button:nth-child(4)').click()`);
 await wait(`pdfWindow.document.querySelector('[data-ai-act=close-pane]')&&pdfWindow.document.getElementById('ai-chat-pane')?.style.display!=='none'`);
 await evaluate(`pdfWindow.document.querySelector('[data-ai-act=close-pane]').click()`);
 await wait(`pdfWindow.document.getElementById('ai-chat-pane')?.style.display==='none'`);
 await delay(250);
 await evaluate(`(()=>{const w=pdfWindow,span=[...w.document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes('PDF annotation')),range=w.document.createRange();range.setStart(span.firstChild,4);range.setEnd(span.firstChild,14);w.getSelection().removeAllRanges();w.getSelection().addRange(range);w.document.dispatchEvent(new Event('selectionchange'));})()`);
 console.log('PASS ask-this-paragraph opens the PDF-only side Q&A');
 await wait(`!pdfWindow.document.getElementById('agcf-write-comment')?.hidden`);
 await evaluate(`pdfWindow.document.getElementById('agcf-write-comment').click()`);
 await wait(`!pdfWindow.document.getElementById('agcf-comment-form')?.hidden`);
 await send('Input.insertText',{text:'PDF review comment'});
 await evaluate(`pdfWindow.document.querySelector('#agcf-comment-form [type=submit]').click()`);
 await wait(`[...pdfWindow.document.querySelectorAll('#agcf-review article p')].some(p=>p.textContent==='PDF review comment')`);
 await reload();
 assert.ok(await evaluate(`(async()=>{const p=await pdfWindow.PDFViewerApplication.pdfDocument.getPage(1);return (await p.getAnnotations()).some(a=>a.contentsObj?.str?.includes('PDF review comment'));})()`));console.log('PASS in-pane PDF text comment persists as an anchored standard PDF annotation');



 if(process.env.AGCF_PDF_SAMPLE){
  preparePanel({mode:'pdf',path:process.env.AGCF_PDF_SAMPLE});await reload();
  const result=await evaluate(`(async()=>{const doc=pdfWindow.PDFViewerApplication.pdfDocument;const out=[];let figure3Page;for(let i=1;i<=doc.numPages;i++){const page=await doc.getPage(i);const text=(await page.getTextContent()).items.map(x=>x.str).join('');if(text.replace(/\s/g,'').includes('Principleoflowersurfaceprocessareadivision'))figure3Page=i;if(text.includes('Fig.3')||text.includes('Fig. 3')||text.includes('图3')||text.includes('图 3'))out.push(i);}return {pages:doc.numPages,figurePages:out,figure3Page};})()`);console.log('REAL_PDF '+JSON.stringify(result));
  const page=result.figure3Page||result.figurePages[1]||1;await evaluate(`pdfWindow.PDFViewerApplication.pdfViewer.currentScaleValue='page-fit';void 0`);await delay(150);await evaluate(`pdfWindow.PDFViewerApplication.pdfViewer.scrollPageIntoView({pageNumber:${page}});void 0`);await wait(`pdfWindow.PDFViewerApplication.pdfViewer.getPageView(${page-1})?.renderingState===3`);

  const figurePixels=await evaluate(`(()=>{const c=pdfWindow.PDFViewerApplication.pdfViewer.getPageView(${page-1}).div.querySelector('canvas');const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let colored=0;for(let i=0;i<p.length;i+=4)if(p[i+2]>p[i]+12&&p[i+2]>150||p[i]>p[i+1]+10&&p[i+1]>p[i+2]+20&&p[i+1]>120)colored++;return colored;})()`);assert.ok(figurePixels>1000,'real PDF figure must contain blue/orange image pixels, not only captions');console.log('REAL_FIGURE_PIXELS '+figurePixels);
  const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(process.env.AGCF_PDF_SCREENSHOT||'/private/tmp/agcf-pdfjs-real.png',Buffer.from(shot.data,'base64'));
 }

 for(const width of [1920,960,480,257]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});await delay(100);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('#agcf-shell-window-actions button')].map(button=>button.textContent)`),['原生','移出']);
  assert.ok(await evaluate(`(()=>{const buttons=[...document.querySelectorAll('#agcf-shell-window-actions button')];return buttons.every(button=>{const r=button.getBoundingClientRect();return r.width>20&&r.left>=0&&r.right<=innerWidth&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button;});})()`),'standalone window actions must stay visible and clickable');
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 const actionChecks=await evaluate(`(async()=>{const native=document.querySelector('#agcf-shell-window-actions button'),popout=document.querySelector('#agcf-pdf-detach');const oldRpc=window.__agcfPanelRpc,oldMove=window.__agcfOpenPdfWindow;let opened,moved;try{window.__agcfPanelRpc=async(method,args)=>{opened={method,args};};window.__agcfOpenPdfWindow=async reading=>{moved=reading;};await native.onclick();await popout.onclick();return {native:opened?.method==='readerAction'&&opened.args[0].action==='native',moved:moved?.path===pdfWindow.__agcfPdf.path};}finally{window.__agcfPanelRpc=oldRpc;window.__agcfOpenPdfWindow=oldMove;}})()`);
 assert.deepEqual(actionChecks,{native:true,moved:true});console.log('PASS standalone PDF native/pop-out header stays visible at 1920/960/480/257px and both actions route to the current file');
 const redesignShot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-pdf-redesign.png',Buffer.from(redesignShot.data,'base64'));
 await evaluate(`pdfWindow.document.querySelector('#agcf-reader-actions button[aria-label="框选区域写批注"]').click()`);
 assert.ok(await evaluate(`pdfWindow.document.body.classList.contains('agcf-area-select')`));
 const crop=await evaluate(`(()=>{const frame=${shadow}.querySelector('iframe').getBoundingClientRect(),c=pdfWindow.document.querySelector('.page canvas').getBoundingClientRect();return {x:Math.max(frame.x,c.x+frame.x)+40,y:Math.max(frame.y+36,c.y+frame.y)+60};})()`);
 await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...crop});
 await send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:crop.x+85,y:crop.y+55});
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:crop.x+85,y:crop.y+55});
 await wait(`pdfWindow.document.querySelector('#agcf-comment-form img')?.naturalWidth>0`);
 await send('Input.insertText',{text:'批注图表区域'});
 await evaluate(`pdfWindow.document.querySelector('#agcf-comment-form [type=submit]').click()`);
 await wait(`[...pdfWindow.document.querySelectorAll('#agcf-review article p')].some(p=>p.textContent==='批注图表区域')`);
 await evaluate(`pdfWindow.document.querySelector('.agcf-panel-header button').click()`);
 console.log('PASS region comment shows the cropped image and saves the selected figure location');
 for(const width of [1440,760,480,361,257]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await delay(100);
  if(width===480){const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile('/private/tmp/agcf-pdf-toolbar-480.png',Buffer.from(shot.data,'base64'));}
  const toolbarLayout=await evaluate(`(()=>{const d=pdfWindow.document,t=d.getElementById('agcf-pdf-tools'),a=d.getElementById('agcf-reader-actions').getBoundingClientRect(),n=d.getElementById('agcf-reader-assist').getBoundingClientRect();return {sameRow:Math.abs(a.top-n.top)<3,scrollable:t.scrollWidth>t.clientWidth+2,height:t.clientHeight,scrollWidth:t.scrollWidth,clientWidth:t.clientWidth};})()`);
  assert.ok(toolbarLayout.sameRow&&toolbarLayout.height<=44,'PDF toolbar stays on one row at '+width);
  if(width<=480)assert.ok(toolbarLayout.scrollable,'PDF toolbar must scroll horizontally at '+width);
  if(toolbarLayout.scrollable){
   await evaluate(`pdfWindow.document.getElementById('agcf-pdf-tools').scrollLeft=100000`);await delay(50);
   assert.ok(await evaluate(`(()=>{const d=pdfWindow.document,r=d.getElementById('agcf-pdf-tex-locate').getBoundingClientRect(),b=d.getElementById('agcf-page-first').getBoundingClientRect();return r.left>=0&&r.right<=pdfWindow.innerWidth+1&&b.left>=0&&b.right<=pdfWindow.innerWidth+1;})()`),'source and page controls must be reachable in their respective bars');
   await evaluate(`pdfWindow.document.getElementById('agcf-pdf-tools').scrollLeft=0`);
  }
  await evaluate("pdfWindow.document.getElementById('agcf-zoom-fit').click();pdfWindow.document.getElementById('ai-toggle-btn').click()");
  await wait("pdfWindow.document.querySelector('[data-ai-act=close-pane]')");
  const layout=await evaluate(`(()=>{const w=pdfWindow,d=w.document,p=d.getElementById('ai-chat-pane').getBoundingClientRect(),r=d.getElementById('outerContainer').getBoundingClientRect(),b=d.querySelector('[data-ai-act=close-pane]'),c=b.getBoundingClientRect(),hit=d.elementFromPoint(c.x+c.width/2,c.y+c.height/2);return {separated:r.right<=p.left+1||r.bottom<=p.top+1,visible:p.width>0&&p.height>0,close:b.contains(hit),pane:p.toJSON(),pdf:r.toJSON(),button:c.toJSON(),hit:hit?.outerHTML.slice(0,180),inner:w.innerWidth};})()`);
  assert.ok(layout.separated&&layout.visible&&layout.close,'PDF reserves space and close control is clickable at '+width+' '+JSON.stringify(layout));
  await wait(`(()=>{const d=pdfWindow.document,r=d.querySelector('.page').getBoundingClientRect(),v=d.getElementById('viewerContainer').getBoundingClientRect();return r.width<=v.width+1;})()`);
  await evaluate("pdfWindow.document.querySelector('[data-ai-act=close-pane]').click()");
 }
 console.log('PASS single-row horizontally scrollable PDF toolbar and unobscured AI pane at 1440/760/480/361/257px');
 await evaluate(`(()=>{const doc=pdfWindow.document;const span=doc.querySelector('.textLayer span'),range=doc.createRange();range.selectNodeContents(span);const selection=pdfWindow.getSelection();selection.removeAllRanges();selection.addRange(range);doc.dispatchEvent(new Event('selectionchange'));doc.getElementById('agcf-pdf-translate').click();})()`);
 await wait(`!pdfWindow.document.getElementById('agcf-pdf-translate').disabled`);
 assert.ok(await evaluate(`!pdfWindow.document.getElementById('agcf-pdf-translation').hidden`));
 assert.ok(await evaluate(`pdfWindow.document.getElementById('agcf-pdf-translation').textContent.includes('Zotero')`));
 await evaluate(`pdfWindow.document.getElementById('agcf-pdf-translation-close').click()`);
 assert.ok(await evaluate(`pdfWindow.document.getElementById('agcf-pdf-translation').hidden`));
 console.log('PASS selection translation opens, reports missing configuration and closes in narrow sidebar');
 assert.equal((await fetch(origin+'/pdf/document',{method:'POST',body:'{}'})).status,401);assert.equal((await fetch(origin+'/pdfjs/build/pdf.mjs')).status,401);console.log('PASS PDF data and module/Worker/font/decoder resources require authentication');
 await evaluate(`pdfWindow.document.getElementById('agcf-pdf-locate').click()`);await wait(`document.querySelector('#agcf-location-list [aria-current=true]')`);
 assert.equal(await evaluate(`document.querySelector('#agcf-location').hidden`),false);assert.equal(await evaluate(`pdfWindow.__agcfPdf.ready`),true);assert.equal(await evaluate(`${shadow}.querySelector('iframe[data-pdf]').contentWindow===pdfWindow`),true);
 await evaluate(`document.querySelector('#agcf-location header button').click()`);assert.equal(await evaluate(`document.querySelector('#agcf-location').hidden`),true);console.log('PASS enhanced PDF crosshair reveals current file without replacing the reader');
 // Exercise native integration independently of the actual client and user files.
 await evaluate(`(()=>{window.__agcfWorkbenchCleanup?.();document.body.innerHTML='<div data-testid="tab-file-tree-sidebar" style="height:260px;width:480px;display:flex;flex-direction:column"><div><div><button>Workspaces</button></div></div><div role="tree" style="overflow:auto;height:220px;position:relative"><div style="height:12000px;position:relative" id="virtual-rows"></div></div></div><div style="position:relative;height:250px"><div class="jetski-pdf-viewer-host" style="height:200px;width:400px"></div></div>';
 const tree=document.querySelector('[role=tree]');window.expanded=[];tree.__reactFiber$test={memoizedProps:{directoryContents:{},onExpandUris:uris=>window.expanded=uris}};
 function render(){const rows=document.getElementById('virtual-rows');rows.replaceChildren();const first=Math.floor(tree.scrollTop/24);for(let i=first;i<Math.min(500,first+14);i++){const row=document.createElement('div');row.role='treeitem';row.textContent='file '+i;row.style.cssText='position:absolute;height:24px;top:'+(i*24)+'px';row.__reactFiber$test={memoizedProps:{entry:{uri:'file:///tmp/paper-'+i+'.pdf'}}};rows.append(row);}}tree.addEventListener('scroll',render);render();
 window.integrationState={settings:{defaultPdfReader:'native',showFileLocator:true},command:null};window.antigravityFS={readerIntegrationState:async()=>{const value={...window.integrationState};window.integrationState.command=null;return value;}};
 window.__antigravityActiveFilePath=()=>'/tmp/paper-380.pdf';window.opened=[];window.__agcfWorkbench={openPdf:path=>opened.push(path)};window.__antigravityToolkitCore={pathToCanonicalFileUri:path=>'file://'+path,getOpenFileFn:()=>path=>window.lastNative=path};})()`);
 await evaluate(await readFile(new URL('../core/cross_project_tree.js',import.meta.url),'utf8'));
 await wait(`document.querySelector('.agcf-native-locate')&&document.querySelector('.agcf-reader-switch')`);
 assert.deepEqual(await evaluate(`[...document.querySelectorAll('.agcf-reader-switch button')].map(button=>button.textContent)`),['增强阅读']);
 assert.equal(await evaluate(`document.querySelector('.agcf-native-locate').textContent`),'');assert.equal(await evaluate(`document.querySelector('.agcf-native-locate').getAttribute('aria-label')`),'定位当前文件');
 await evaluate(`window.__agcfRevealCurrentFile()`);assert.equal(await evaluate(`document.querySelector('.agcf-file-located').textContent`),'file 380');assert.ok(await evaluate('expanded.length>0'));console.log('PASS crosshair locator reveals current file outside virtualized viewport');
 assert.deepEqual(await evaluate('opened'),[]);await evaluate(`document.querySelector('.agcf-reader-switch button:last-child').click()`);assert.deepEqual(await evaluate('opened'),['/tmp/paper-380.pdf']);
 await evaluate(`window.__antigravityActiveFilePath=()=>'/tmp/paper-381.pdf';document.querySelector('.agcf-reader-switch button').click()`);assert.deepEqual(await evaluate('opened'),['/tmp/paper-380.pdf','/tmp/paper-381.pdf']);console.log('PASS reader switch follows the current PDF after the active tab changes');
 await evaluate(`integrationState.settings.defaultPdfReader='enhanced'`);await wait('opened.length===3');
 await evaluate(`integrationState.command={action:'native',path:'/tmp/paper-380.pdf'}`);await wait(`window.lastNative==='file:///tmp/paper-380.pdf'`);console.log('PASS native/enhanced switching and default-enhanced routing');
 await evaluate(`window.__agcfPdfIntegrationCleanup()`);
 const {defaults}=await import('../plugin/sidecars/panel/reader-settings.mjs');
 await evaluate('window.integrationState.settings.defaultTexEditor='+JSON.stringify(defaults.defaultTexEditor)+';window.__antigravityActiveFilePath=()=>"/tmp/chap.tex";window.__agcfWorkbench={openWorkbench:path=>opened.push(path)};document.body.innerHTML=\'<section role="region" aria-label="文件查看器"><nav aria-label="文件路径面包屑导航"><button>chap.tex</button></nav></section>\';');
 await evaluate(await readFile(new URL('../core/preview_helpers.js',import.meta.url),'utf8'));
 await evaluate(await readFile(new URL('../core/cross_project_tree.js',import.meta.url),'utf8'));
 await wait('document.querySelector(".agcf-native-workbench")?.innerText.includes("增强编辑")');
 await delay(1200);
 assert.equal(await evaluate('opened.includes("/tmp/chap.tex")'),false,'the native TeX tab must stay open across polling');
 await evaluate('document.querySelector(".agcf-native-workbench").click()');
 await wait('opened.at(-1)==="/tmp/chap.tex"');
 await evaluate('window.__agcfOpenNativePath("/tmp/chap.tex")');
 assert.equal(await evaluate('window.lastNative'),'file:///tmp/chap.tex');
 await evaluate('window.__antigravityActiveFilePath=()=>"/tmp/next.tex"');
 await delay(1200);
 assert.equal(await evaluate('opened.includes("/tmp/next.tex")'),false,'manual enhanced viewing must not become the default');
 await evaluate('integrationState.settings.defaultTexEditor="enhanced"');
 await wait('opened.at(-1)==="/tmp/next.tex"');
 await evaluate('window.__agcfOpenNativePath("/tmp/next.tex")');
 const count=await evaluate('opened.length');
 await delay(1250);
 assert.equal(await evaluate('opened.length'),count);
 await evaluate('document.querySelector(".agcf-native-workbench").click()');
 await wait('opened.length==='+String(count+1));
 await evaluate('window.__agcfPdfIntegrationCleanup()');
 console.log('PASS native TeX stays open by default, manual enhancement, opt-in automatic routing and return to native');
 const enhancer=await readFile(new URL('../core/chat_enhancer.js',import.meta.url),'utf8');const tocStart=enhancer.indexOf('(function initMarkdownTocNavigator()'),tocEnd=enhancer.indexOf('// --- Quote Shortcut Enhancer',tocStart),tocSource=enhancer.slice(tocStart,tocEnd);
 await evaluate(`(()=>{document.body.innerHTML='<section role="region" aria-label="File Viewer"><div><nav aria-label="File path breadcrumbs">paper.md</nav></div><div class="overflow-y-auto" style="height:200px;overflow:auto"><h1></h1><h2>Second section</h2></div></section>';document.querySelector('h1').textContent='<img src=x onerror="window.injected=true">';window.injected=false;window.tocListeners=new Set();const scroll=document.querySelector('.overflow-y-auto'),add=scroll.addEventListener.bind(scroll),remove=scroll.removeEventListener.bind(scroll);scroll.addEventListener=(type,fn,...args)=>{if(type==='scroll')tocListeners.add(fn);add(type,fn,...args);};scroll.removeEventListener=(type,fn,...args)=>{if(type==='scroll')tocListeners.delete(fn);remove(type,fn,...args);};})()`);
 await evaluate(tocSource);await evaluate(`document.querySelector('#ag-md-toc-pill').click()`);
 assert.equal(await evaluate(`document.querySelector('#ag-md-toc-popup img')`),null);assert.equal(await evaluate(`document.querySelector('#ag-md-toc-popup .ag-md-toc-item').textContent.includes('<img')`),true);
 await evaluate(`(()=>{for(let i=0;i<5;i++){document.querySelector('#ag-md-toc-close').click();document.querySelector('#ag-md-toc-pill').click();}})()`);assert.equal(await evaluate('tocListeners.size'),1);
 await evaluate(tocSource);assert.equal(await evaluate('tocListeners.size'),0);await evaluate(`document.querySelector('#ag-md-toc-pill').click();window.__antigravityMdTocCleanup()`);assert.equal(await evaluate('tocListeners.size'),0);assert.equal(await evaluate(`!!document.querySelector('#ag-md-toc-pill')`),false);console.log('PASS outline escapes heading HTML and tears down listeners across remounts');
 assert.deepEqual(dialogs,[],'saved PDFs must not trigger an unsaved-change dialog');assert.deepEqual(errors,[]);console.log('PASS no uncaught browser errors');
}finally{ws?.close();chrome.kill('SIGTERM');for(const p of pending.values())clearTimeout(p.timer);await new Promise(r=>server.close(r));await delay(300);await rm(temp,{recursive:true,force:true});}
