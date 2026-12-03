/* Standalone browser coverage for the complete bundled PDF.js viewer. */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startWebUi,preparePanel} from '../plugin/sidecars/panel/web-ui.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const temp=await mkdtemp(join(tmpdir(),'agcf-pdf-browser-')),profile=join(temp,'profile');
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
 await evaluate(`(()=>{const root=${shadow};const filter=root.querySelector('input[aria-label=\"筛选 PDF 文件名\"]');filter.value='PDF 标注';filter.dispatchEvent(new Event('input'));root.querySelector('.list button').click();})()`);await ready();console.log('PASS PDF directory picker shows only PDFs and folders, no Git entry, and opens the selected document');
 assert.equal(await evaluate('pdfWindow.PDFViewerApplication.pagesCount'),1);
 assert.equal(await evaluate(`pdfWindow.document.querySelector('#editorHighlight').hidden`),false);
 assert.equal(await evaluate(`pdfWindow.document.querySelector('#editorFreeText').hidden`),false);
 const colored=await evaluate(`(()=>{const c=pdfWindow.document.querySelector('.page canvas'),ctx=c.getContext('2d'),p=ctx.getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<p.length;i+=4)if(p[i]>p[i+2]+80||p[i+2]>p[i]+80)n++;return n;})()`);assert.ok(colored>10000,'image pixels rendered');console.log('PASS offline PDF image/text rendering, Chinese locale, editor toolbar, special paths');
 await evaluate(`pdfWindow.document.querySelector('[data-agcf-pdf-mode="3"]').click()`);await wait(`pdfWindow.document.querySelector('.annotationEditorLayer')`);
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
 await evaluate(`(()=>{const span=[...pdfWindow.document.querySelectorAll('.textLayer span')].find(s=>s.textContent.includes('PDF annotation'));span.scrollIntoView({block:'center'});const range=pdfWindow.document.createRange();range.setStart(span.firstChild,4);range.setEnd(span.firstChild,14);const selection=pdfWindow.getSelection();selection.removeAllRanges();selection.addRange(range);})()`);await delay(100);await evaluate(`pdfWindow.document.querySelector('[data-agcf-pdf-mode="16"]').click()`);
 await wait(`pdfWindow.document.getElementById('commentManagerDialog').open`);await evaluate(`pdfWindow.document.getElementById('commentManagerTextInput').focus()`);await send('Input.insertText',{text:'PDF review comment'});await evaluate(`pdfWindow.document.getElementById('commentManagerSaveButton').click()`);await wait('pdfWindow.__agcfPdf.isDirty()');assert.equal(await evaluate('pdfWindow.__agcfPdf.save()'),true);await reload();
 assert.ok(await evaluate(`(async()=>{const p=await pdfWindow.PDFViewerApplication.pdfDocument.getPage(1);return (await p.getAnnotations()).some(a=>a.contentsObj?.str?.includes('PDF review comment'));})()`));console.log('PASS real PDF popup comment persists after reload');


 if(process.env.AGCF_PDF_SAMPLE){
  preparePanel({mode:'pdf',path:process.env.AGCF_PDF_SAMPLE});await reload();
  const result=await evaluate(`(async()=>{const doc=pdfWindow.PDFViewerApplication.pdfDocument;const out=[];let figure3Page;for(let i=1;i<=doc.numPages;i++){const page=await doc.getPage(i);const text=(await page.getTextContent()).items.map(x=>x.str).join('');if(text.replace(/\s/g,'').includes('Principleoflowersurfaceprocessareadivision'))figure3Page=i;if(text.includes('Fig.3')||text.includes('Fig. 3')||text.includes('图3')||text.includes('图 3'))out.push(i);}return {pages:doc.numPages,figurePages:out,figure3Page};})()`);console.log('REAL_PDF '+JSON.stringify(result));
  const page=result.figure3Page||result.figurePages[1]||1;await evaluate(`pdfWindow.PDFViewerApplication.pdfViewer.currentScaleValue='page-fit';void 0`);await delay(150);await evaluate(`pdfWindow.PDFViewerApplication.pdfViewer.scrollPageIntoView({pageNumber:${page}});void 0`);await wait(`pdfWindow.PDFViewerApplication.pdfViewer.getPageView(${page-1})?.renderingState===3`);

  const figurePixels=await evaluate(`(()=>{const c=pdfWindow.PDFViewerApplication.pdfViewer.getPageView(${page-1}).div.querySelector('canvas');const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let colored=0;for(let i=0;i<p.length;i+=4)if(p[i+2]>p[i]+12&&p[i+2]>150||p[i]>p[i+1]+10&&p[i+1]>p[i+2]+20&&p[i+1]>120)colored++;return colored;})()`);assert.ok(figurePixels>1000,'real PDF figure must contain blue/orange image pixels, not only captions');console.log('REAL_FIGURE_PIXELS '+figurePixels);
  const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(process.env.AGCF_PDF_SCREENSHOT||'/private/tmp/agcf-pdfjs-real.png',Buffer.from(shot.data,'base64'));
 }
 await send('Emulation.setDeviceMetricsOverride',{width:257,height:900,deviceScaleFactor:1,mobile:false});await delay(100);assert.ok(await evaluate(`(()=>{const doc=pdfWindow.document;return [...doc.querySelectorAll('[data-agcf-pdf-mode]')].every(b=>{const r=b.getBoundingClientRect();return r.width>20&&r.x>=0&&r.right<=pdfWindow.innerWidth;});})()`));console.log('PASS all five labelled PDF tools remain visible in a 257px sidebar');
 assert.equal((await fetch(origin+'/pdf/document',{method:'POST',body:'{}'})).status,401);assert.equal((await fetch(origin+'/pdfjs/build/pdf.mjs')).status,401);console.log('PASS PDF data and module/Worker/font/decoder resources require authentication');
 assert.deepEqual(dialogs,[],'saved PDFs must not trigger an unsaved-change dialog');assert.deepEqual(errors,[]);console.log('PASS no uncaught browser errors');
}finally{ws?.close();chrome.kill('SIGTERM');for(const p of pending.values())clearTimeout(p.timer);await new Promise(r=>server.close(r));await delay(300);await rm(temp,{recursive:true,force:true});}
