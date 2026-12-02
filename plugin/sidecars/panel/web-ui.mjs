/* Official Sidecar SDK views. No client bundle writes or native DOM ownership. */
import {readFile} from 'node:fs/promises';
import {resourceURL} from './resources.mjs';
import {dispatch} from './files.mjs';
import {localFilePath} from './preview-files.mjs';
import {registerPdfViewer} from './pdf-viewer.mjs';
const panelMode=value=>['git','pdf'].includes(value)?value:'file';
const contexts=new Map();
let revision=0;
const assets=new Set(['xlsx.full.min.js','jszip.min.js','docx-preview.min.js','PptxViewJS.min.js','chart.umd.min.js']);
const methods=new Set(['inspectFile','gitRead','readDirEntries','readFileText','readFileBytes','listNavigationRoots','revealInExplorer']);
export function preparePanel(input={}){
  const mode=panelMode(input.mode);
  const id=typeof input.conversationId==='string'?input.conversationId:'';
  const key=id+':'+mode, value={mode,path:localFilePath(input.path),created:Date.now(),revision:++revision};
  contexts.delete(key);contexts.set(key,value);while(contexts.size>64)contexts.delete(contexts.keys().next().value);
  return {ready:true};
}
export async function panelRpc({method,args=[],conversationId,mode}={}){
  if(method==='rememberPdf'){
    if(!Array.isArray(args)||args.length!==1)throw Error('请选择 PDF 文件。');
    const info=await dispatch('inspectFile',args);if(info.kind!=='pdf')throw Error('请选择 PDF 文件。');
    const key=(typeof conversationId==='string'?conversationId:'')+':pdf';const previous=contexts.get(key);
    // In-view navigation remembers the path without issuing an external reopen.
    contexts.set(key,{mode:'pdf',path:info.path,created:Date.now(),revision:previous?.revision||0});while(contexts.size>64)contexts.delete(contexts.keys().next().value);return {remembered:true};
  }
  if(method==='context'){
    const value=contexts.get((typeof conversationId==='string'?conversationId:'')+':'+panelMode(mode));
    return value&&Date.now()-value.created<30*60*1000?value:null;
  }
  if(method==='asset'){
    if(args.length!==1||!assets.has(args[0]))throw Error('未知预览组件。');
    return readFile(resourceURL('assets/'+args[0]),'utf8');
  }
  if(!methods.has(method)||!Array.isArray(args)||args.length>4)throw Error('未知只读操作。');
  return dispatch(method,args);
}
export function panelHtml(){return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Core Fixes</title><style>:root{color-scheme:light dark;--background:#fff;--foreground:#202124;--border:#dadce0;--secondary:#f1f3f4;--ring:#2563eb}html,body{margin:0;height:100%;font:13px system-ui}#loading{padding:16px}@media(prefers-color-scheme:dark){:root{--background:#202124;--foreground:#e8eaed;--border:#5f6368;--secondary:#303134}}body{background:var(--background);color:var(--foreground)}</style></head><body><div id="loading" role="status">正在加载 Core Fixes…</div><script src="/preload.js"></script><script src="/bootstrap.js"></script><script src="/core/preview_helpers.js"></script><script src="/core/office_router.js"></script><script src="/core/preview_workbench.js"></script><script src="/start.js"></script></body></html>`;}
export const bootstrapSource=String.raw`(()=>{
  window.__agcfEmbedded=true;
  const rpc=async(method,args=[])=>{const response=await window.sidecar.fetch('/rpc',{method:'POST',body:JSON.stringify({method,args,conversationId:window.sidecar.conversationId||''})});const out=await response.json();if(!response.ok||out.error)throw Error(out.error||'插件请求失败');return out.value;};
  const loaded=new Map();
  function loadAsset(name){if(loaded.has(name))return loaded.get(name);const pending=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/assets/'+name;script.onload=()=>resolve(null);script.onerror=()=>{loaded.delete(name);reject(Error('预览组件加载失败，请刷新标签。'));};document.head.append(script);});loaded.set(name,pending);return pending;}
  window.antigravityFS={
    rememberPdf:path=>rpc('rememberPdf',[path]),inspectFile:path=>rpc('inspectFile',[path]),gitRead:request=>rpc('gitRead',[request]),readDirEntries:path=>rpc('readDirEntries',[path]),readFileText:path=>rpc('readFileText',[path]),
    readFileBytes:async path=>{const value=await rpc('readFileBytes',[path]);return value?.base64?Uint8Array.from(atob(value.base64),c=>c.charCodeAt(0)):value;},
    getOfficeViewerSource:name=>rpc('asset',[name]),getOfficeViewerAsset:async name=>{if(name==='PptxViewJS.min.js')await loadAsset('chart.umd.min.js');return loadAsset(name);},revealInExplorer:path=>rpc('revealInExplorer',[path]),listNavigationRoots:()=>rpc('listNavigationRoots'),
  };
  window.__agcfPanelRpc=rpc;
})();`;
export const startSource=String.raw`(async()=>{
  let active=false,ready;
  const visible=new Promise(resolve=>{ready=resolve;});
  const observer=new IntersectionObserver(entries=>{active=entries.some(entry=>entry.isIntersecting);if(active)ready();});observer.observe(document.documentElement);
  try{
    await visible;
    const route=location.pathname.replace(/\/+$/,'');const mode=route.endsWith('/git')?'git':route.endsWith('/pdf')?'pdf':'file';
    async function context(){const response=await window.sidecar.fetch('/rpc',{method:'POST',body:JSON.stringify({method:'context',mode,conversationId:window.sidecar.conversationId||''})});if(!response.ok)throw Error('上下文读取失败');return (await response.json()).value;}
    const initial=await context();let revision=initial?.revision||0;
    const query=new URL(location.href).searchParams;
    let path=query.get('path')||initial?.path;
    if(!path){const uris=await window.sidecar.getWorkspaceUris();path=uris?.[0];}
    if(!path){const roots=await window.antigravityFS.listNavigationRoots();path=roots.projects[0]?.folders[0]?.path||roots.home;}
    document.getElementById('loading')?.remove();
    const open=path=>{if(mode==='git')window.__agcfWorkbench.openGit(path);else if(mode==='pdf')window.__agcfWorkbench.openPdf(path);else window.__agcfWorkbench.openFile(path);};open(path);
    let checking=false;
    const timer=setInterval(async()=>{if(!active||document.hidden||checking)return;checking=true;try{const latest=await context();if(latest&&latest.revision!==revision){revision=latest.revision;if(mode!=='pdf'||window.__agcfLastPdfPath!==latest.path)open(latest.path);}}catch{}finally{checking=false;}},1500);
    window.addEventListener('pagehide',()=>{clearInterval(timer);observer.disconnect();window.__agcfWorkbenchCleanup?.();},{once:true});
  }catch(error){document.getElementById('loading').textContent='无法加载：'+error.message+'。请关闭并重新打开此标签。';}
})();`;
export async function startWebUi({sdk}={}){
  if(!sdk && !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT)return null;
  const {SidecarApp,Response}=sdk||await import('sidecar_sdk');
  const app=new SidecarApp();
  for(const route of ['/','/files','/git','/pdf'])app.page(route,panelHtml);
  const javascript=source=>new Response(source,{contentType:'application/javascript',headers:{'Cache-Control':'no-store'}});
  app.page('/bootstrap.js',()=>javascript(bootstrapSource));app.page('/start.js',()=>javascript(startSource));
  for(const name of ['preview_helpers.js','office_router.js','preview_workbench.js'])app.page('/core/'+name,async()=>javascript(await readFile(resourceURL('core/'+name),'utf8')));
  for(const name of assets)app.page('/assets/'+name,async()=>javascript(await readFile(resourceURL('assets/'+name),'utf8')));
  app.api('/rpc',async input=>{try{return {value:await panelRpc(input)};}catch(error){return new Response(JSON.stringify({error:error.message}),{status:400,contentType:'application/json'});}});
  await registerPdfViewer(app,Response);
  await app.run();return app;
}
