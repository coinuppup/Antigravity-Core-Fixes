import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile(new URL('../plugin/sidecars/panel/research/workspace/app.js',import.meta.url),'utf8');
const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function harness(platform='MacIntel'){
 const state={workspaces:[],artifacts:[],workspaceUris:[],expanded:new Set(),dirCache:new Map(),activePaneId:'a',selectedPath:'',searchQuery:'',scope:'all'};
 const row=path=>({dataset:{path},classList:{add(){}},setAttribute(){},scrollIntoView(){this.scrolled=true;}});
 const panes=Object.fromEntries(['a','b','c','d'].map(id=>[id,{activeTabPath:'',renderSeq:0,openTabs:[]}]));
 const paneDom=Object.fromEntries(Object.keys(panes).map(id=>[id,{pane:{dataset:{},classList:{toggle(){}}},docStage:{style:{}},pdfLayer:{classList:{contains:()=>false,remove(){}},querySelector:()=>null},subbarInfo:{},subbarControls:{querySelector:()=>null}}]));
 const el={searchInput:{value:''},treeStage:{rows:[],querySelectorAll(){return this.rows;}}};
 const ctx=vm.createContext({state,panes,paneDom,el,navigator:{platform},window:{},document:{activeElement:null,querySelectorAll:()=>[]},ALL_PANE_IDS:Object.keys(panes),layoutPrefs:{},requestAnimationFrame:fn=>fn(),applyLayoutPrefs(){},detectWorkspaceUris:async()=>[],refreshRoots(){},renderTreeOrSearch(){},renderTree(){},renderSearchHits(hits){ctx.hits=hits;},captureActiveDocSelection(){throw Error('locate must not capture/alter selection');},normalizePaneId:id=>Object.keys(panes).includes(id)?id:'a',classifyViewKind:()=> 'text',syncTreeActiveHighlight(){},scheduleSessionSave(){},getVisiblePaneIds:()=>['a','b'],Viewers:{renderTextTab:async()=>{},renderPdfTab:()=>{},savePaneViewState(){},escapeHtml:String},persistTabs(){},renderEmptyStage(){},renderTabs(){},renderBreadcrumb(){},makeViewerCtx(){},scheduleDiskPoll(){},fetchTabDiskStat:async()=>null,apiGetJson:async(route,args)=>({entries:[],results:[],matches:[]}),restoredHasSession:true});
 vm.runInContext(section('  function normKey(', '  function formatBytes(')+section('  function setActivePane(', '  function persistTabs(')+section('  async function activateTab(', '  async function fetchTabDiskStat(')+section('  function closeTab(filePath,', '  function togglePinTab(')+section('  const locatedRoots=new Map();','  window.__agcfPrepareMove=')+section('  async function loadDirectory(', '  async function toggleExpand(')+'let latestSearchHits=[];let searchSequence=0;'+section('  async function runSearch(', '  async function refreshChatLinks(')+section('  let rootsSequence = 0;', '  // Quick-Open & External Open'),ctx);
 return {ctx,state,panes,paneDom,el,row,run:code=>vm.runInContext(code,ctx)};
}
for(const [name,platform,path,root] of [['Mac root','MacIntel','/outside.txt','/'],['Windows drive','Win32','C:\\paper.txt','C:/'],['UNC share','Win32','\\\\server\\share\\paper.txt','//server/share']]){
 test('reveal external '+name+' retains its absolute root',async()=>{
  const h=harness(platform);const row=h.row(path);h.el.treeStage.rows=[row];
  await h.ctx.window.__agcfRevealFileInTree(path);
  assert.equal(h.state.workspaces[0].root,root);assert.equal(h.state.selectedPath,path);assert.equal(row.scrolled,true);assert.equal(h.state.activePaneId,'a');
 });
}
test('Windows nested reveal uses the same keys as server backslash entries',async()=>{
 const h=harness('Win32');h.state.workspaces=[{root:'C:\\Work',name:'Work'}];h.el.treeStage.rows=[h.row('C:\\Work\\sub\\paper.txt')];
 await h.ctx.window.__agcfRevealFileInTree('c:/work/sub/paper.txt');
 assert.equal(h.state.expanded.has(h.ctx.normKey('C:\\Work')),true);
 assert.equal(h.state.expanded.has(h.ctx.normKey('C:\\Work\\sub')),true);
 assert.equal(h.state.dirCache.has(h.ctx.normKey('C:\\Work\\sub')),true);
 assert.equal(h.state.workspaces.length,1);
});
test('reveal chooses actual tree row and never captures selection or activates a document',async()=>{
 const h=harness();h.state.activePaneId='b';h.panes.b.activeTabPath='/project/paper.txt';h.panes.b.openTabs=[{path:'/project/paper.txt'}];
 const chat=h.row('/project/paper.txt'),tree=h.row('/project/paper.txt');h.el.treeStage.rows=[chat,tree];
 await h.ctx.window.__agcfRevealCurrentDocument();
 assert.equal(tree.scrolled,true);assert.equal(chat.scrolled,undefined);assert.equal(h.state.activePaneId,'b');assert.equal(h.panes.b.activeTabPath,'/project/paper.txt');
});
test('path membership respects directory boundary, root and UNC identity',()=>{
 const h=harness('Win32');assert.equal(h.ctx.pathWithin('C:/workspace2/a','C:/workspace'),false);assert.equal(h.ctx.pathWithin('C:/a','C:/'),true);assert.equal(h.ctx.pathWithin('/a','/'),true);assert.notEqual(h.ctx.normKey('//server/share'),h.ctx.normKey('/server/share'));
});
test('late search response cannot replace a newer query or a locate',async()=>{
 const h=harness();const old=deferred();h.ctx.apiGetJson=async(route)=>route.endsWith('search')?old.promise:{matches:[]};h.state.searchQuery='old';const pending=h.ctx.runSearch();
 h.state.searchQuery='new';h.ctx.apiGetJson=async()=>({results:[{path:'/new'}],matches:[]});await h.ctx.runSearch();old.resolve({results:[{path:'/old'}]});await pending;assert.equal(h.ctx.hits[0].path,'/new');
 const late=deferred();h.ctx.apiGetJson=async route=>route.endsWith('search')?late.promise:{entries:[],matches:[]};h.state.searchQuery='old';const search=h.ctx.runSearch();h.el.treeStage.rows=[h.row('/locate.txt')];await h.ctx.window.__agcfRevealFileInTree('/locate.txt');late.resolve({results:[{path:'/old'}]});await search;assert.equal(h.ctx.hits[0].path,'/new');
});
test('directory reads started before invalidation cannot refill cleared cache',async()=>{
 const h=harness();const data=deferred();h.ctx.apiGetJson=()=>data.promise;const pending=h.ctx.loadDirectory('/project','/project');h.run('directoryGeneration++');data.resolve({entries:[{path:'/old'}]});await pending;assert.equal(h.state.dirCache.size,0);
});
test('switching panes updates highlight; background activation does not steal it',async()=>{
 const h=harness();for(const id of ['a','b']){h.panes[id].activeTabPath='/'+id;h.panes[id].openTabs=[{path:'/'+id}];}h.ctx.setActivePane('b');assert.equal(h.state.selectedPath,'/b');await h.ctx.activateTab('/a','a');assert.equal(h.state.selectedPath,'/b');
});
test('current document never combines one file with another pane selection',()=>{
 const h=harness();h.panes.a.activeTabPath='/a';h.panes.a.openTabs=[{path:'/a'}];h.ctx.captureActiveDocSelection=()=>({filePath:'/b',selectedText:'other pane',startLine:12});const current=h.ctx.window.__agcfCurrentDocument();assert.equal(current.path,'/a');assert.equal(current.selectedText,'');assert.equal(current.startLine,0);
});
test('document load state waits for rendering, exposes failure and ignores obsolete renders',async()=>{
 const h=harness();h.panes.a.openTabs=[{path:'/first'},{path:'/second'}];const slow=deferred();h.ctx.Viewers.renderTextTab=()=>slow.promise;const pending=h.ctx.activateTab('/first','a');assert.equal(h.ctx.window.__agcfDocumentLoadState('/first','a').status,'loading');
 h.ctx.Viewers.renderTextTab=async()=>{throw Error('read failed');};await h.ctx.activateTab('/second','a');assert.equal(h.ctx.window.__agcfDocumentLoadState('/second','a').status,'error');assert.equal(h.ctx.window.__agcfDocumentLoadState('/second','a').message,'read failed');slow.resolve();await pending;assert.equal(h.ctx.window.__agcfDocumentLoadState('/second','a').status,'error');
 h.ctx.Viewers.renderTextTab=async()=>{};await h.ctx.activateTab('/second','a');assert.equal(h.ctx.window.__agcfDocumentLoadState('/second','a').status,'ready');assert.equal(h.ctx.window.__agcfDocumentLoadState('/first','a').status,'loading');
});
test('PDF readiness and failure are read from the requested pane only',async()=>{
 const h=harness();h.panes.b.openTabs=[{path:'/paper.pdf',viewKind:'pdf'}];await h.ctx.activateTab('/paper.pdf','b');assert.equal(h.ctx.window.__agcfDocumentLoadState('/paper.pdf','b').status,'loading');
 const frame={contentWindow:{__agcfPdf:{ready:false}},contentDocument:{getElementById:()=>({textContent:'PDF 加载失败：invalid pdf'})}};h.paneDom.b.pdfLayer.querySelector=()=>frame;assert.equal(h.ctx.window.__agcfDocumentLoadState('/paper.pdf','b').status,'error');frame.contentWindow.__agcfPdf.ready=true;assert.equal(h.ctx.window.__agcfDocumentLoadState('/paper.pdf','b').status,'ready');assert.equal(h.ctx.window.__agcfDocumentLoadState('/paper.pdf','a').status,'loading');
});

test('migration close refuses dirty, missing or wrong-pane tabs without prompting',()=>{
 const h=harness();h.ctx.window.confirm=()=>{throw Error('must never prompt');};h.panes.b.openTabs=[{path:'/draft',dirty:true}];h.panes.b.activeTabPath='/draft';
 assert.equal(h.ctx.window.__agcfCloseResearchFile('/draft','b').closed,false);assert.equal(h.panes.b.openTabs.length,1);
 h.panes.b.openTabs[0].dirty=false;h.ctx.Viewers.hasUnsavedPdf=()=>true;assert.equal(h.ctx.window.__agcfCloseResearchFile('/draft','b').closed,false);assert.equal(h.panes.b.openTabs.length,1);
 h.ctx.Viewers.hasUnsavedPdf=()=>false;assert.equal(h.ctx.window.__agcfCloseResearchFile('/draft','a').closed,false);assert.equal(h.ctx.window.__agcfCloseResearchFile('/draft','invalid').closed,false);
 assert.equal(h.ctx.window.__agcfCloseResearchFile('/draft','b').closed,true);assert.equal(h.panes.b.openTabs.length,0);assert.equal(h.panes.b.activeTabPath,'');assert.equal(h.ctx.window.__agcfCloseResearchFile('/draft','b').closed,false);
});

test('common roots are passed to directory reads and search; artifacts expand without errors',async()=>{
 const h=harness();const requests=[];h.ctx.apiGetJson=async(route,args)=>{
  requests.push({route,args});
  if(route.endsWith('/roots'))return {workspaces:[],artifacts:[{root:'/artifacts',name:'Artifacts'}]};
  if(route.endsWith('/global-roots'))return {roots:[{root:'/common',name:'Common',kind:'global'}]};
  return {entries:[],results:[],matches:[]};
 };await h.ctx.refreshRoots(true);assert.ok(h.state.workspaceUris.includes('/common'));assert.ok(h.state.expanded.has('/artifacts'));
 const reads=requests.filter(item=>item.route.endsWith('/dir'));assert.ok(reads.some(item=>item.args.path==='/common'));assert.ok(reads.every(item=>JSON.parse(item.args.workspaceUris).includes('/common')));
 h.state.searchQuery='paper';await h.ctx.runSearch();assert.ok(JSON.parse(requests.find(item=>item.route.endsWith('/search')).args.workspaceUris).includes('/common'));
});
test('overlapping root refreshes cannot restore a removed common root; external roots survive refresh',async()=>{
 const h=harness();const old=deferred();let calls=0;h.ctx.apiGetJson=async route=>{
  if(route.endsWith('/roots'))return ++calls===1?old.promise:{workspaces:[],artifacts:[]};
  if(route.endsWith('/global-roots'))return {roots:[]};
  return {entries:[],matches:[],results:[]};
 };
 const pending=h.ctx.refreshRoots(true);await new Promise(setImmediate);await h.ctx.refreshRoots(true);old.resolve({workspaces:[{root:'/removed'}],artifacts:[]});await pending;assert.equal(h.state.workspaces.length,0);
 h.el.treeStage.rows=[h.row('/external/paper')];await h.ctx.window.__agcfRevealFileInTree('/external/paper');await h.ctx.refreshRoots(true);assert.ok(h.state.workspaces.some(item=>item.root==='/external'));
});

test('HTML preview must receive rendered source before acknowledging readiness',async()=>{
 const h=harness();h.panes.a.openTabs=[{path:'/page.html'}];await h.ctx.activateTab('/page.html','a');let supplied=false;h.paneDom.a.docStage.querySelector=()=>({hasAttribute:()=>supplied});assert.equal(h.ctx.window.__agcfDocumentLoadState('/page.html','a').status,'loading');supplied=true;assert.equal(h.ctx.window.__agcfDocumentLoadState('/page.html','a').status,'ready');
});
test('same file in two panes does not borrow the other pane selection',()=>{
 const h=harness();h.panes.a.activeTabPath='/same';h.panes.a.openTabs=[{path:'/same'}];h.ctx.captureActiveDocSelection=()=>({paneId:'b',filePath:'/same',selectedText:'background selection'});assert.equal(h.ctx.window.__agcfCurrentDocument().selectedText,'');h.ctx.captureActiveDocSelection=()=>({paneId:'a',filePath:'/same',selectedText:'active selection'});assert.equal(h.ctx.window.__agcfCurrentDocument().selectedText,'active selection');
});
