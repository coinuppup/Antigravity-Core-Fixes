const assert=require('node:assert/strict');
const {readFileSync,mkdtempSync,mkdirSync,writeFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
test('native PDF and Markdown are not replaced; Office routes remain available',()=>{
 const window={};window.top=window;
 vm.runInNewContext(readFileSync(join(__dirname,'../core/desktop_compat.js'),'utf8'),{window,navigator:{userAgent:'Antigravity/2.36.0'}});
 const source=readFileSync(join(__dirname,'../core/office_router.js'),'utf8');
 const code=source.slice(source.indexOf('  function isOfficeOrData('),source.indexOf('  function execGlobal('));
 const route=vm.runInNewContext(code+'\nisOfficeOrData',{window});
 assert.equal(route('pdf'),false);assert.equal(route('md'),false);assert.equal(route('markdown'),false);
 for(const ext of ['xlsx','xls','docx','csv','tsv','pptx'])assert.equal(route(ext),true);
 assert.equal(window.__antigravityEnhancerProfile.nativePdf,true);
 assert.equal(window.__antigravityEnhancerProfile.nativeMarkdown,true);
 // A missing or hostile profile must never re-enable the legacy PDF route.
 for (const profile of [undefined,{nativePdf:false,nativeMarkdown:false}]) {
  const route=vm.runInNewContext(code+'\nisOfficeOrData',{window:{__antigravityEnhancerProfile:profile}});
  for(const ext of ['pdf','md','markdown'])assert.equal(route(ext),false);
  assert.equal(route('docx'),true);
 }
});
test('renderer bridge retains native data, clipboard and file watch callbacks',async()=>{
 const source=readFileSync(join(__dirname,'../plugin/sidecars/panel/main.mjs'),'utf8');
 const code=source.slice(source.indexOf('function rendererBridge('),source.indexOf('async function evaluate('));
 const requests=[];const window={testBinding:value=>requests.push(JSON.parse(value))};window.top=window;
 vm.runInNewContext(code+'\nrendererBridge("testBinding","https://127.0.0.1:1234");',{window,location:{origin:'https://127.0.0.1:1234'},setTimeout,clearTimeout,Map,Set,Object,Promise,Error,JSON,atob});
 const promise=window.antigravityFS.getConversationWorkspace('chat-1','project-1');
 assert.equal(requests[0].method,'getConversationWorkspace');assert.deepEqual(requests[0].args,['chat-1','project-1']);
 window.__agcfRenderer.complete(requests[0].id,null,{workspaceUri:'file:///project'});assert.equal((await promise).workspaceUri,'file:///project');
 let changed=null;const off=window.antigravityFS.onWorkspaceChanged(value=>changed=value);window.__agcfRenderer.workspaceChanged({workspacePath:'/project'});assert.equal(changed.workspacePath,'/project');off();changed=null;window.__agcfRenderer.workspaceChanged({});assert.equal(changed,null);
 for(const method of ['copyFilesToClipboard','watchWorkspace','unwatchWorkspace','getConversationTurns','resolveFilePath','focusWindow'])assert.equal(typeof window.antigravityFS[method],'function');
 window.__agcfRenderer.dispose();assert.equal(window.antigravityFS,undefined);
});
test('runtime attaches only to loopback host pages and rejects external targets',()=>{
 const source=readFileSync(join(__dirname,'../plugin/sidecars/panel/main.mjs'),'utf8');
 const code=source.slice(source.indexOf('function validTarget('),source.indexOf('async function tick('));
 const valid=vm.runInNewContext(code+'\nvalidTarget',{URL,Number});
 const target={type:'page',url:'https://127.0.0.1:1234/c/chat',webSocketDebuggerUrl:'ws://127.0.0.1:54321/devtools/page/abc-123'};
 assert.equal(valid(target,54321),true);assert.equal(valid({...target,url:'https://example.org'},54321),false);assert.equal(valid({...target,webSocketDebuggerUrl:'ws://example.org:54321/devtools/page/abc-123'},54321),false);
});
test('read-only native data restores project association and user turns',async()=>{
 const {createNativeData}=await import('../plugin/sidecars/panel/native-data.mjs');
 const home=mkdtempSync(join(tmpdir(),'agcf-data-'));const projects=join(home,'.gemini/config/projects');mkdirSync(projects,{recursive:true});writeFileSync(join(projects,'project-1.json'),JSON.stringify({projectResources:{resources:[{gitFolder:{folderUri:'file:///selected-project'}}]}}));
 const logs=join(home,'.gemini/antigravity/brain/chat-1/.system_generated/logs');mkdirSync(logs,{recursive:true});writeFileSync(join(logs,'transcript.jsonl'),JSON.stringify({type:'USER_INPUT',content:'<USER_REQUEST>原生批注\n保持原样</USER_REQUEST>',step_index:1})+'\n');
 const data=createNativeData({home});const result=await data.dispatch('getConversationWorkspace',['chat-1','project-1']);assert.equal(result.workspaceUri,'file:///selected-project');const turns=await data.dispatch('getConversationTurns',['chat-1']);assert.equal(turns[0].title,'原生批注');assert.deepEqual(await data.dispatch('getConversationTurns',['../accounts']),[]);data.dispose();
});
test('known unwanted directory rename and host-label localization remain removed',()=>{
 const source=readFileSync(join(__dirname,'../core/chat_enhancer.js'),'utf8');
 assert.ok(!source.includes("labelEl.innerText = '团队财务相关'"));assert.ok(!source.includes("filesLabel.innerText = 'Workspace (工作区)'"));
});
