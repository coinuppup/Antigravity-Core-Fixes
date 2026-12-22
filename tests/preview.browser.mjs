/* Real Chromium smoke test; launches an isolated temporary browser profile only.
 * Run: AGCF_BROWSER_BINARY='/path/to/Chrome' node tests/preview.browser.mjs */
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {dispatch} from '../plugin/sidecars/panel/files.mjs';
const require=createRequire(import.meta.url),XLSX=require('../assets/xlsx.full.min.js'),JSZip=require('../assets/jszip.min.js');
const binary=process.env.AGCF_BROWSER_BINARY;if(!binary)throw Error('Set AGCF_BROWSER_BINARY to a Chromium executable.');
const fixture=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><html><head></head><body></body></html>'));
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const temp=await mkdtemp(join(tmpdir(),'agcf-browser-')),profile=join(temp,'profile');
const chrome=spawn(binary,['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
let ws;const errors=[];let sequence=0;const pending=new Map();
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function send(method,params={}){return new Promise((r,j)=>{const id=++sequence;const timer=setTimeout(()=>{pending.delete(id);j(Error('CDP timeout '+method));},15000);pending.set(id,{r,j,timer});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const out=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(out.exceptionDetails)throw Error(out.exceptionDetails.exception?.description||out.exceptionDetails.text);return out.result?.value;}
async function wait(expression){for(let i=0;i<80;i++){if(await evaluate(expression))return;await delay(100);}throw Error('Timed out: '+expression);}
const shadow='document.querySelector("[data-agcf-workbench]").shadowRoot';
const main=shadow+'.querySelector("main")';
async function open(path){await evaluate(`window.__agcfWorkbench.openFile(${JSON.stringify(path)})`);}
try{
 let port;for(let i=0;i<100;i++){try{port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);break;}catch{await delay(100);}}
 if(!port)throw Error('Headless browser did not start.');
 const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=async event=>{const data=JSON.parse(event.data);if(data.id){const task=pending.get(data.id);if(task){clearTimeout(task.timer);pending.delete(data.id);data.error?task.j(Error(JSON.stringify(data.error))):task.r(data.result);}return;}
  if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.exception?.description||data.params.exceptionDetails.text);
  if(data.method==='Runtime.bindingCalled'&&data.params.name==='agcfTestCall'){
   const request=JSON.parse(data.params.payload);let value,error;
   try{if(request.method==='getOfficeViewerAsset'){const asset=request.args[0];if(!['xlsx.full.min.js','jszip.min.js','docx-preview.min.js','PptxViewJS.min.js'].includes(asset))throw Error('asset rejected');if(request.args[1]==='source'){value=await readFile(new URL('../assets/'+asset,import.meta.url),'utf8');}else{if(asset==='PptxViewJS.min.js')await evaluate(await readFile(new URL('../assets/chart.umd.min.js',import.meta.url),'utf8'));await evaluate(await readFile(new URL('../assets/'+asset,import.meta.url),'utf8'));value=null;}}else value=await dispatch(request.method,request.args);}catch(e){error=e.message;}
   await evaluate(`window.agcfTestReply(${request.id},${JSON.stringify(error||null)},${JSON.stringify(value??null)})`).catch(()=>{});
  }
 };
 await send('Runtime.enable');await send('Runtime.addBinding',{name:'agcfTestCall'});
 await send('Page.navigate',{url:'http://127.0.0.1:'+fixture.address().port});await wait('location.protocol==="http:"&&document.readyState==="complete"');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await evaluate(`document.body.innerHTML='<article id="native-sentinel">Original native content</article>';window.testPending=new Map();window.testId=0;window.agcfTestReply=(id,error,value)=>{const p=testPending.get(id);if(!p)return;testPending.delete(id);error?p.reject(Error(error)):p.resolve(value);};window.testCall=(method,...args)=>new Promise((resolve,reject)=>{const id=++testId;testPending.set(id,{resolve,reject});agcfTestCall(JSON.stringify({id,method,args}));});window.antigravityFS={inspectFile:p=>testCall('inspectFile',p),gitRead:q=>testCall('gitRead',q),readDirEntries:p=>testCall('readDirEntries',p),getOfficeViewerSource:p=>testCall('getOfficeViewerAsset',p,'source'),getOfficeViewerAsset:p=>testCall('getOfficeViewerAsset',p),readFileText:p=>testCall('readFileText',p),readFileBytes:async p=>{const out=await testCall('readFileBytes',p);return out?.base64?Uint8Array.from(atob(out.base64),c=>c.charCodeAt(0)):out;},revealInExplorer:()=>Promise.resolve(true)};window.__antigravityToolkitCore={getOpenFileFn:()=>uri=>{window.testNativeUri=uri;},pathToCanonicalFileUri:path=>'file://'+path.split('/').map(encodeURIComponent).join('/')};`);
 for(const name of ['preview_helpers.js','office_router.js','preview_workbench.js'])await evaluate(await readFile(new URL('../core/'+name,import.meta.url),'utf8'));
 const treeResults=[];
 async function treeScenario(source,label){
  await evaluate(`delete window.__agcfTreeState;window.testOriginalApi=window.antigravityFS;window.testTreeReads=0;window.testTreePlace=0;window.testTreeAttach=0;window.antigravityFS={...testOriginalApi,chooseNavigationFolder:async()=>'/fixture/custom 中文',listNavigationRoots:async()=>({home:'/fixture',projects:[{id:'fixture-project',name:'演示项目',folders:[{path:'/fixture/project',name:'project'}]}]}),readDirEntries:async()=>{window.testTreeReads++;return Array.from({length:2000},(_,i)=>({name:'file-'+i+'.txt',path:'/fixture/file-'+i+'.txt',isDirectory:false}));}};`);
  const instrumented=source.replace('function place() {','function place() { window.testTreePlace++;').replace('function attach() {','function attach() { window.testTreeAttach++;');
  await evaluate(instrumented);await delay(150);
  if(label==='optimized'){
   assert.equal(await evaluate(`!!document.querySelector('.ag-floating-files')`),false);
   await evaluate(`(()=>{const dock=document.createElement('div');dock.id='test-composer-dock';dock.style.cssText='position:fixed;bottom:20px;left:80px;right:80px;display:flex;flex-direction:column';dock.innerHTML='<div id="antigravity.agentSidePanelInputBox" style="border:1px solid #aaa;border-radius:16px;padding:16px"><div data-lexical-editor="true" contenteditable="true">Draft remains intact</div></div>';document.body.append(dock);})()`);
   await wait(`!!document.querySelector('.ag-floating-files-toggle')`);
   assert.equal(await evaluate(`document.querySelector('.ag-floating-files').nextElementSibling.id`),'antigravity.agentSidePanelInputBox');
   const size=await evaluate(`(()=>{const t=document.querySelector('.ag-floating-files-toggle'),s=getComputedStyle(t),r=t.getBoundingClientRect();return {height:r.height,font:s.fontSize,icon:t.querySelector('svg').getBoundingClientRect().width,position:getComputedStyle(t.parentElement).position};})()`);
   assert.deepEqual(size,{height:23,font:'12px',icon:15,position:'relative'});
  }
  const closedReads=await evaluate('window.testTreeReads');
  await evaluate(`document.querySelector('.ag-floating-files-toggle').click()`);
  await wait(`document.querySelectorAll('.ag-nav-tree .ag-nav-row').length>1`);
  const initialRows=await evaluate(`document.querySelectorAll('.ag-nav-tree .ag-nav-row').length`);
  await evaluate(`window.testTreeAttach=0;(()=>{const native=document.getElementById('native-sentinel');for(let i=0;i<100;i++){const span=document.createElement('span');native.append(span);span.remove();}})()`);await delay(180);
  const chatMutationChecks=await evaluate('window.testTreeAttach');
  await evaluate(`window.testTreePlace=0;(()=>{const toggle=document.querySelector('.ag-floating-files-toggle');toggle.dispatchEvent(new PointerEvent('pointerdown',{button:0,pointerId:7,clientX:100,clientY:100,bubbles:true}));for(let i=0;i<300;i++)window.dispatchEvent(new PointerEvent('pointermove',{pointerId:7,clientX:100+i,clientY:110,bubbles:true}));window.dispatchEvent(new PointerEvent('pointerup',{pointerId:7,bubbles:true}));})()`);await delay(50);
  const dragLayoutWrites=await evaluate('window.testTreePlace');
  const result={label,closedReads,initialRows,chatMutationChecks,dragLayoutWrites};treeResults.push(result);
  if(label==='optimized'){
   assert.equal(closedReads,0);assert.ok(initialRows<=102);assert.equal(chatMutationChecks,0);assert.equal(dragLayoutWrites,0);
   assert.deepEqual(await evaluate(`(()=>{const r=document.querySelector('.ag-floating-files-drawer').getBoundingClientRect();return {width:r.width,height:r.height};})()`),{width:350,height:410});
   assert.equal(await evaluate(`(()=>{const d=document.querySelector('.ag-floating-files-drawer'),r=d.getBoundingClientRect(),cover=document.createElement('button');cover.style.cssText='position:fixed;inset:0;z-index:2147483647';document.body.append(cover);const clear=d.contains(document.elementFromPoint(r.left+20,r.top+20));cover.remove();return clear&&d.matches(':popover-open');})()`),true);
   await evaluate(`document.querySelector('.ag-nav-tree button:last-child').click()`);assert.ok(await evaluate(`document.querySelectorAll('.ag-nav-tree .ag-nav-row').length<=202`));
   assert.equal(await evaluate(`document.querySelector('.ag-floating-files-drawer').hidden`),false);
   const beforeReopen=await evaluate('window.testTreeReads');await evaluate(`(()=>{const t=document.querySelector('.ag-floating-files-toggle');for(let i=0;i<6;i++)t.click();})()`);await delay(100);assert.equal(await evaluate('window.testTreeReads'),beforeReopen);
   await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);assert.equal(await evaluate(`document.querySelector('.ag-floating-files-drawer').hidden`),true);
   await evaluate(`document.querySelector('.ag-floating-files-toggle').click();document.getElementById('native-sentinel').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);assert.equal(await evaluate(`document.querySelector('.ag-floating-files-drawer').hidden`),true);
   await evaluate(`document.querySelector('.ag-floating-files-toggle').click();document.querySelector('.ag-nav-add').click()`);await wait(`document.querySelector('.ag-nav-location').title==='/fixture/custom 中文'`);
   await evaluate(`document.querySelector('.ag-nav-location').click()`);assert.equal(await evaluate(`document.querySelectorAll('.ag-nav-option').length`),2);
   await evaluate(instrumented);await wait(`document.querySelector('.ag-nav-location').title==='/fixture/custom 中文'`);
   await evaluate(`document.querySelector('.ag-nav-location').click();[...document.querySelectorAll('.ag-nav-remove')].find(b=>b.title.includes('custom 中文')).click()`);
   assert.equal(await evaluate(`JSON.parse(localStorage.getItem('ag-project-files-folders')).custom.length`),0);
   await evaluate(`[...document.querySelectorAll('.ag-nav-remove')].find(b=>b.title.includes('演示项目')).click()`);assert.equal(await evaluate(`document.querySelectorAll('.ag-nav-remove').length`),0);
   await evaluate(`[...document.querySelectorAll('.ag-nav-menu button')].find(b=>b.textContent.startsWith('恢复已移除')).click()`);assert.equal(await evaluate(`document.querySelectorAll('.ag-nav-remove').length`),1);
   assert.equal(await evaluate(`antigravityFS.listNavigationRoots().then(value=>value.projects.length)`),1);
   assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem('ag-project-files-folders')).hidden`),[]);
   await evaluate(`window.testPickerRoute=location.href;window.antigravityFS.chooseNavigationFolder=()=>new Promise(resolve=>{window.testFinishPicker=resolve;});document.querySelector('.ag-nav-add').click();history.pushState({},'', '?project=fixture-project');dispatchEvent(new PopStateEvent('popstate'));window.testFinishPicker('/fixture/late folder')`);
   await wait(`!document.querySelector('.ag-nav-add').disabled`);
   assert.equal(await evaluate(`document.querySelector('.ag-nav-location').title`),'/fixture/project');
   assert.ok((await evaluate(`JSON.parse(localStorage.getItem('ag-project-files-folders')).custom`)).includes('/fixture/late folder'));
   await evaluate(`document.querySelector('.ag-nav-location').click();[...document.querySelectorAll('.ag-nav-remove')].find(b=>b.title.includes('late folder')).click()`);
   assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem('ag-project-files-folders')).hidden`),[]);
   assert.equal(await evaluate(`[...document.querySelectorAll('.ag-nav-menu button')].some(b=>b.textContent.startsWith('恢复已移除'))`),false);
   await evaluate(`history.replaceState({},'',testPickerRoute);dispatchEvent(new PopStateEvent('popstate'))`);
   await evaluate(`window.testTreeSearches=0;window.antigravityFS.searchNavigationFiles=async()=>{testTreeSearches++;return {items:[{name:'matched.txt',path:'/fixture/matched.txt',isDirectory:false}]};};(()=>{const input=document.querySelector('.ag-nav-search input');input.value='matched';input.dispatchEvent(new Event('input'));})()`);
   await wait(`document.querySelector('.ag-nav-tree').textContent.includes('matched.txt')`);
   await evaluate(`document.querySelector('.ag-floating-files-close').click();document.querySelector('.ag-floating-files-toggle').click()`);await delay(120);
   assert.equal(await evaluate(`testTreeSearches`),1);
   await evaluate(`(()=>{const input=document.querySelector('.ag-nav-search input');input.value='obsolete';input.dispatchEvent(new Event('input'));document.querySelector('.ag-nav-up').click();})()`);await delay(350);
   assert.equal(await evaluate(`testTreeSearches`),1);
   await evaluate(`(()=>{const dock=document.getElementById('test-composer-dock'),replacement=dock.cloneNode(true);replacement.querySelector('.ag-floating-files').remove();dock.replaceWith(replacement);})()`);await delay(180);
   assert.equal(await evaluate(`document.querySelectorAll('.ag-floating-files').length`),1);
   assert.equal(await evaluate(`document.querySelector('.ag-floating-files-drawer').matches(':popover-open')`),true);
   assert.equal(await evaluate(`document.querySelector('.ag-floating-files-toggle').getAttribute('aria-expanded')`),'true');
   assert.equal(await evaluate(`document.querySelector('[data-lexical-editor]').textContent`),'Draft remains intact');
   await evaluate(`document.documentElement.style.cssText='--background:#F9F9F9;--foreground:#101010;--secondary:#e9e9e9;--border:#d2d4d7;--muted-foreground:#60646b;--ring:#1476bb';document.body.style.cssText='background:var(--background);color:var(--foreground);font:14px system-ui'`);
   for(const [width,height] of [[320,640],[480,300],[768,900],[1440,900]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await delay(80);
    const bounds=await evaluate(`(()=>{const r=document.querySelector('.ag-floating-files-drawer').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};})()`);
    assert.ok(bounds.left>=7&&bounds.right<=width-7&&bounds.top>=7&&bounds.bottom<=height-7,JSON.stringify(bounds));
    assert.equal(bounds.width,Math.min(350,width-16));
    await evaluate(`if(document.querySelector('.ag-nav-menu').hidden)document.querySelector('.ag-nav-location').click()`);
    const menuBounds=await evaluate(`document.querySelector('.ag-nav-menu').getBoundingClientRect().toJSON()`);
    assert.ok(menuBounds.top>=7&&menuBounds.bottom<=Math.min(height-7,bounds.bottom),JSON.stringify(menuBounds));
    await evaluate(`document.querySelector('.ag-nav-location').click()`);
   }
   await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await delay(80);
   if(process.env.AGCF_TREE_SCREENSHOT_DIR){
    for(const theme of ['light','dark']){
     if(theme==='dark')await evaluate(`document.documentElement.style.cssText='--background:#181818;--foreground:#ededed;--secondary:#303030;--border:#494c51;--muted-foreground:#b3b6bd;--ring:#76b8eb'`);
     const shot=await send('Page.captureScreenshot',{format:'png'});await writeFile(join(process.env.AGCF_TREE_SCREENSHOT_DIR,'composer-files-'+theme+'.png'),Buffer.from(shot.data,'base64'));
    }
   }
   assert.equal(await evaluate(`getComputedStyle(document.querySelector('.ag-floating-files-toggle')).color===getComputedStyle(document.body).color`),true);
   await evaluate(`document.getElementById('test-composer-dock').remove()`);await delay(180);assert.equal(await evaluate(`!!document.querySelector('.ag-floating-files')`),false);
   console.log('PASS composer-mounted dimensions; lazy reads; pagination; no chat rescans; folder add/remove/restore; no custom tombstones; late picker isolated by route; search cache and timer cancellation; open-popover SPA remount; bounded dropdowns; themes and cleanup');
  }
  await evaluate('window.__agCrossProjectTreeCleanup();window.antigravityFS=window.testOriginalApi;delete window.testOriginalApi;');
 }
 if(process.env.AGCF_TREE_BASELINE)await treeScenario(await readFile(process.env.AGCF_TREE_BASELINE,'utf8'),'before');
 await treeScenario(await readFile(new URL('../core/cross_project_tree.js',import.meta.url),'utf8'),'optimized');
 console.log('TREE_PERFORMANCE '+JSON.stringify(treeResults));
 if(process.env.AGCF_PERFORMANCE_RESULTS)await writeFile(process.env.AGCF_PERFORMANCE_RESULTS,JSON.stringify(treeResults,null,2));
 const text=join(temp,'文本 #1?.txt');await writeFile(text,'hello <script>not executable</script> 文本');await open(text);await wait(`${main}.querySelector('.text')?.textContent.includes('文本')`);assert.equal(await evaluate('window.executable'),undefined);
 console.log('PASS text/special paths, safe text rendering');
 const wb=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([['item','value'],['sample',42],['sum',84]]);sheet.B3={t:'n',v:84,f:'B2*2'};sheet['!merges']=[{s:{r:0,c:0},e:{r:0,c:1}}];sheet.A501={t:'s',v:'beyond first page'};sheet['!ref']='A1:B501';XLSX.utils.book_append_sheet(wb,sheet,'数据');const xlsx=join(temp,'table #1?.xlsx');await writeFile(xlsx,XLSX.write(wb,{type:'buffer',bookType:'xlsx'}));
 await open(xlsx);await wait(`${main}.querySelector('table')`);assert.equal(await evaluate(`${main}.querySelector('td').colSpan`),2);
 await evaluate(`${main}.querySelector('[data-address="B3"]').click()`);assert.ok((await evaluate(`${main}.querySelector('.formula').textContent`)).includes('=B2*2'));
 await evaluate(`(()=>{const s=${main}.querySelector('input.search');s.value='beyond first page';s.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`);await wait(`${main}.querySelector('[data-address="A501"]')`);console.log('PASS XLSX formulas, merged cells, full-sheet search and pagination');
 assert.equal(await evaluate('typeof window.XLSX'),'undefined');console.log('PASS parsing runs in Worker, no SheetJS loaded in main window');
 await evaluate(`window.testTableNode=${main}.querySelector('table');${main}.querySelector('.grid').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));`);assert.equal(await evaluate(`window.testTableNode===${main}.querySelector('table')`),true);console.log('PASS same-page arrow selection preserves table DOM');
 const csv=join(temp,'table.csv');await writeFile(csv,'name,value\nhello,42');await open(csv);await wait(`${main}.querySelector('table')?.textContent.includes('42')`);console.log('PASS CSV preview');
 await evaluate('window.testSavedWorker=window.Worker;window.Worker=class {constructor(){throw Error("worker disabled by fixture");}}');await open(csv);await wait(`${main}.querySelector('table')?.textContent.includes('42')`);await evaluate('window.Worker=window.testSavedWorker;delete window.testSavedWorker');console.log('PASS Worker unavailable compatibility fallback');
 const image=join(temp,'image.png');await writeFile(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'));
 await open(image);await wait(`${main}.querySelector('img')?.naturalWidth===1`);await evaluate(`[...${main}.querySelectorAll('button')].find(b=>b.textContent==='放大').click()`);assert.ok((await evaluate(`${main}.querySelector('.tools span').textContent`)).includes('125%'));await evaluate(`[...${main}.querySelectorAll('button')].find(b=>b.textContent==='旋转 90°').click()`);assert.ok((await evaluate(`${main}.querySelector('img').style.transform`)).includes('90deg'));console.log('PASS PNG decode, zoom and rotation');
 const zip=new JSZip();zip.file('[Content_Types].xml','<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DOCX preview smoke</w:t></w:r></w:p></w:body></w:document>');const docx=join(temp,'document.docx');await writeFile(docx,await zip.generateAsync({type:'nodebuffer'}));
 await open(docx);await wait(`${main}.textContent.includes('DOCX preview smoke')`);console.log('PASS DOCX layout');
 await open(new URL('./fixtures/preview-upstream.pptx',import.meta.url).pathname);await wait(`${main}.querySelector('#pptx-total')?.textContent !== '--' && Number(${main}.querySelector('#pptx-total')?.textContent)>0`);console.log('PASS PPTX slide rendering');
 if(process.env.AGCF_PPTX_EDGE_SAMPLE){
  await open(process.env.AGCF_PPTX_EDGE_SAMPLE);
  await wait(`${main}.querySelector('#pptx-total')?.textContent !== '--' && Number(${main}.querySelector('#pptx-total')?.textContent)>0`);
  assert.equal(await evaluate(`${main}.textContent.includes('已补足底边距')`),true);
  if(process.env.AGCF_PPTX_SCREENSHOT){
   const shot=await send('Page.captureScreenshot',{format:'png'});
   await writeFile(process.env.AGCF_PPTX_SCREENSHOT,Buffer.from(shot.data,'base64'));
  }
  console.log('PASS edge-aligned PPTX text receives preview-only bottom space');
 }
 const repo=join(temp,'repo');await mkdir(repo);const env={...process.env,GIT_AUTHOR_NAME:'Preview',GIT_AUTHOR_EMAIL:'preview@example.invalid',GIT_COMMITTER_NAME:'Preview',GIT_COMMITTER_EMAIL:'preview@example.invalid'};const git=(...args)=>execFileSync('git',['-C',repo,...args],{env,encoding:'utf8'});git('init','-q');await writeFile(join(repo,'a.txt'),Array.from({length:1200},(_,i)=>'line '+i).join('\n'));git('add','.');git('commit','-qm','browser commit');
 await evaluate(`window.__agcfWorkbench.openGit(${JSON.stringify(repo)})`);await wait(`${main}.querySelector('.commit')`);await evaluate(`${main}.querySelector('.commit').click()`);await wait(`${main}.querySelector('.diff-line.add')?.textContent.includes('+line 0')`);console.log('PASS Git commit list and default colored file diff');
 assert.ok(await evaluate(`(()=>{const row=${main}.querySelector('.diff-line.add');return getComputedStyle(row).backgroundColor!=='rgba(0, 0, 0, 0)' && !!row.querySelector('.line-number');})()`));
 await evaluate(`(()=>{const select=${main}.querySelector('select[aria-label="选择提交中的文件"]');select.value='a.txt';select.dispatchEvent(new Event('change'));})()`);await wait(`${main}.querySelector('.diff')?.textContent.includes('+line 0')`);
 assert.ok(await evaluate(`${main}.querySelectorAll('.diff > .diff-line').length<=400`));await evaluate(`[...${main}.querySelectorAll('button')].find(b=>b.textContent.startsWith('继续显示差异')).click()`);assert.ok(await evaluate(`${main}.querySelectorAll('.diff > .diff-line').length<=800`));console.log('PASS large Git diff renders in bounded batches');
 await open(join(temp,'missing.txt'));await wait(`${main}.textContent.includes('重试')`);console.log('PASS recoverable missing-file state');
 await open(text);await wait(`${main}.querySelector('.text')`);
 for(const width of [320,480,768,1920]){await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});assert.ok(await evaluate(`${shadow}.querySelector('dialog').getBoundingClientRect().width<=innerWidth`));}console.log('PASS responsive dialog widths 320/480/768/1920');
 await send('Emulation.clearDeviceMetricsOverride');await evaluate(`window.__agcfWorkbench.openGit(${JSON.stringify(repo)})`);await wait(`${main}.querySelector('.commit')`);
 const screenshot=await send('Page.captureScreenshot',{format:'png'});const output=process.env.AGCF_SCREENSHOT||join(temp,'preview.png');await writeFile(output,Buffer.from(screenshot.data,'base64'));console.log('Screenshot: '+output);
 assert.equal(await evaluate('document.getElementById("native-sentinel").textContent'),'Original native content');assert.equal(errors.length,0,errors.join('\n'));
 await evaluate(`document.querySelector('[data-agcf-workbench]').shadowRoot.querySelector('dialog').close();window.testNativeTabOpened=false;window.antigravityFS.preparePanel=async request=>{window.testPreparedMode=request.mode;return {ready:true};};const plus=document.createElement('button');plus.dataset.testid='side-panel-new-tab-button';plus.onclick=()=>{const plugins=document.createElement('button');plugins.textContent='Plugins';plugins.dataset.testid='new-tab-card-extensions';plugins.onclick=()=>{const entry=document.createElement('button');entry.textContent='Core Fixes';entry.setAttribute('role','menuitem');entry.onclick=()=>{window.testNativeTabOpened=true;};document.body.append(entry);};document.body.append(plugins);};document.body.append(plus);`);
 await evaluate(`window.__agcfWorkbench.openGit(${JSON.stringify(repo)})`);await wait('window.testNativeTabOpened');assert.equal(await evaluate('window.testPreparedMode'),'git');assert.equal(await evaluate(`${shadow}.querySelector('dialog').matches(':modal')`),false);console.log('PASS floating entry opens native + / Plugins tab without a modal');
 await evaluate(`(()=>{window.testPreparedModes=[];let release;const gate=new Promise(resolve=>{release=resolve;});window.testReleaseLaunch=release;window.antigravityFS.preparePanel=async request=>{testPreparedModes.push(request.mode);if(request.mode==='git')await gate;};const tab=document.createElement('button');tab.textContent='Core Fixes';tab.setAttribute('role','tab');tab.onclick=()=>{window.testExactActiveView=window.testPreparedModes.at(-1);};document.body.append(tab);})()`);
 await evaluate(`window.__agcfWorkbench.openGit(${JSON.stringify(repo)});window.__agcfWorkbench.openPdf('/tmp/paper.pdf');window.testReleaseLaunch();`);await wait(`window.testExactActiveView==='pdf'`);assert.deepEqual(await evaluate('window.testPreparedModes'),['git','pdf']);console.log('PASS queued PDF requests reuse the unified Core Fixes tab with the latest context');

 await evaluate('window.__agcfWorkbenchCleanup();window.__agcfEmbedded=true');
 await evaluate(await readFile(new URL('../core/office_router.js',import.meta.url),'utf8'));await evaluate(await readFile(new URL('../core/preview_workbench.js',import.meta.url),'utf8'));
 await evaluate(`window.__agcfWorkbench.openGit(${JSON.stringify(repo)})`);await wait(`${main}.querySelector('.commit')`);assert.equal(await evaluate(`${shadow}.querySelector('dialog').matches(':modal')`),false);console.log('PASS official sidecar embedded layout uses no modal backdrop or focus lock');
 await evaluate('window.__agcfWorkbenchCleanup()');assert.equal(await evaluate('!!document.querySelector("[data-agcf-workbench]")'),false);console.log('PASS native content preserved, no uncaught errors, cleanup');
} finally{ws?.close();chrome.kill('SIGTERM');for(const p of pending.values()){clearTimeout(p.timer);p.j(Error('closed'));}await delay(300);await rm(temp,{recursive:true,force:true});await new Promise(resolve=>fixture.close(resolve));}
