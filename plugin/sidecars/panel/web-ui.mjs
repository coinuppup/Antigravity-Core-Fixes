import {sendAgentContext} from './agent-context.mjs';
import {openReaderWindow} from './reader-window.mjs';
import {connectionStatus,saveConnections,testConnection,autoDetectConnections,chooseConnection,safeConnectionError} from './connection-settings.mjs';
import {registerResearch} from './research-ui.mjs';
import {readReaderSettings,saveReaderSettings,readerCommand,rememberActivePdf} from './reader-settings.mjs';
/* Official Sidecar SDK views. No client bundle writes or native DOM ownership. */
import {readFile} from 'node:fs/promises';
import {resourceURL} from './resources.mjs';
import {dispatch} from './files.mjs';
import {gitWrite} from './git-reader.mjs';
import {localFilePath} from './preview-files.mjs';
import {registerPdfViewer} from './pdf-viewer.mjs';
import {rememberNativeTextPath} from './research/workspace/main.mjs';
const panelMode=value=>['git','pdf','workbench'].includes(value)?value:'file';
const contexts=new Map(),latestContexts=new Map();
let revision=0;
const assets=new Set(['xlsx.full.min.js','jszip.min.js','docx-preview.min.js','PptxViewJS.min.js','chart.umd.min.js']);
const methods=new Set(['inspectFile','gitRead','readDirEntries','readFileText','readFileBytes','listNavigationRoots','revealInExplorer']);
export function preparePanel(input={}){
  const mode=panelMode(input.mode);
  const id=typeof input.conversationId==='string'?input.conversationId:'';
  const path=mode==='workbench'&&input.path==null?'':localFilePath(input.path);
  if(path && (mode==='file'||mode==='workbench'))rememberNativeTextPath(id,path);
  const key=id+':'+mode, value={mode,path,created:Date.now(),revision:++revision};
  contexts.delete(key);contexts.set(key,value);latestContexts.set(id,value);while(latestContexts.size>64)latestContexts.delete(latestContexts.keys().next().value);while(contexts.size>64)contexts.delete(contexts.keys().next().value);
  return {ready:true};
}
export async function panelRpc({method,args=[],conversationId,mode}={}){
  if(method==='agentContext')return sendAgentContext(args[0],conversationId||'');
  if(method==='gitWrite')return gitWrite(args[0]);
  if(method==='openReaderWindow')return openReaderWindow(args[0],conversationId||'');
  if(method==='connectionStatus')return connectionStatus();
  if(method==='saveConnections')return saveConnections(args[0]);
  if(method==='testConnection'){try{return await testConnection(args[0],args[1]);}catch(error){throw Error(safeConnectionError(error));}}
  if(method==='autoDetectConnections')return autoDetectConnections();
  if(method==='chooseConnection')return chooseConnection(args[0]);
  if(method==='readerSettings')return readReaderSettings();
  if(method==='saveReaderSettings')return saveReaderSettings(args[0]);
  if(method==='readerAction')return readerCommand(conversationId||'',args[0]);
  if(method==='latestContext'){const value=latestContexts.get(conversationId||'');return value&&Date.now()-value.created<30*60*1000?value:null;}
  if(method==='rememberPdf'){
    if(!Array.isArray(args)||args.length!==1)throw Error('请选择 PDF 文件。');
    const info=await dispatch('inspectFile',args);if(info.kind!=='pdf')throw Error('请选择 PDF 文件。');
    rememberActivePdf(typeof conversationId==='string'?conversationId:'',info.path);
    const key=(typeof conversationId==='string'?conversationId:'')+':pdf';const previous=contexts.get(key);
    // In-view navigation remembers the path without issuing an external reopen.
    contexts.set(key,{mode:'pdf',path:info.path,created:Date.now(),requestCreated:previous?.requestCreated??previous?.created,revision:previous?.revision||0});while(contexts.size>64)contexts.delete(contexts.keys().next().value);return {remembered:true};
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
export function panelHtml(){return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Core Fixes</title><style>:root{color-scheme:light dark;--background:#fff;--foreground:#202124;--border:#dadce0;--secondary:#f1f3f4;--ring:#2563eb}html,body{margin:0;height:100%;font:13px system-ui}#loading{padding:16px}@media(prefers-color-scheme:dark){:root{--background:#202124;--foreground:#e8eaed;--border:#5f6368;--secondary:#303134}}:root[data-theme=light]{--background:#fff;--foreground:#202124;--border:#dadce0;--secondary:#f1f3f4}:root[data-theme=dark]{--background:#202124;--foreground:#e8eaed;--border:#5f6368;--secondary:#303134}body{background:var(--background);color:var(--foreground)}#agcf-shell{height:36px;display:flex;align-items:center;gap:4px;padding:0 8px;border-bottom:1px solid var(--border);box-sizing:border-box;background:var(--background)}#agcf-shell strong{font-size:12px;margin-right:auto}#agcf-shell button{font:12px system-ui;border:0;background:transparent;color:inherit;border-radius:5px;padding:5px 8px;cursor:pointer}#agcf-shell button[aria-pressed=true]{background:var(--secondary)}[data-agcf-workbench][data-embedded]{height:calc(100vh - 36px)!important}#agcf-settings{position:absolute;inset:36px 0 0;padding:24px;overflow:auto;background:var(--background);z-index:3000}#agcf-settings[hidden]{display:none}#agcf-settings h2{font-size:18px;margin:0 0 8px}#agcf-settings>p{color:var(--foreground);opacity:.75;font-size:12px;margin-bottom:24px}#agcf-settings label{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0;border-bottom:1px solid var(--border);font-size:13px;max-width:620px}#agcf-settings select{padding:6px;border:1px solid var(--border);border-radius:5px;background:var(--background);color:inherit}#agcf-settings input[type=checkbox]{accent-color:var(--ring)}#agcf-location{position:absolute;right:0;top:36px;bottom:0;width:min(300px,45vw);box-sizing:border-box;background:var(--background);border-left:1px solid var(--border);display:flex;flex-direction:column;z-index:2000;font-size:12px}#agcf-location[hidden]{display:none}#agcf-location header{display:flex;gap:8px;align-items:center;padding:10px;border-bottom:1px solid var(--border)}#agcf-location header strong{flex:1}#agcf-location header button{border:0;background:transparent;color:inherit;cursor:pointer}#agcf-location-path{padding:10px;overflow-wrap:anywhere;color:var(--foreground);opacity:.75}#agcf-location-list{overflow:auto;flex:1;padding:4px}#agcf-location-list button{display:block;text-align:left;width:100%;border:0;border-radius:4px;background:transparent;color:inherit;font:12px system-ui;padding:7px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}#agcf-location-list button[aria-current=true]{background:var(--secondary);outline:1px solid var(--ring);outline-offset:-1px}body[data-location-open] [data-agcf-workbench][data-embedded]{width:calc(100% - min(300px,45vw))}button:focus-visible,select:focus-visible{outline:2px solid var(--ring);outline-offset:2px}</style><link rel="stylesheet" href="/settings.css"></head><body><div id="loading" role="status">正在加载 Core Fixes…</div><script src="/preload.js"></script><script src="/bootstrap.js"></script><script src="/research-client.js"></script><script src="/native-window-client.js"></script><script src="/core/preview_helpers.js"></script><script src="/core/office_router.js"></script><script src="/core/preview_workbench.js"></script><script src="/start.js"></script><script src="/shell.js"></script><script src="/connections.js"></script></body></html>`;}
export const bootstrapSource=String.raw`(()=>{
  window.__agcfEmbedded=true;
  const rpc=async(method,args=[])=>{const response=await window.sidecar.fetch('/rpc',{method:'POST',body:JSON.stringify({method,args,conversationId:window.sidecar.conversationId||''})});const out=await response.json();if(!response.ok||out.error)throw Error(out.error||'插件请求失败');return out.value;};
  const loaded=new Map();
  function loadAsset(name){if(loaded.has(name))return loaded.get(name);const pending=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/assets/'+name;script.onload=()=>resolve(null);script.onerror=()=>{loaded.delete(name);reject(Error('预览组件加载失败，请刷新标签。'));};document.head.append(script);});loaded.set(name,pending);return pending;}
  window.antigravityFS={
    sendToAgent:payload=>rpc('agentContext',[payload]),rememberPdf:path=>rpc('rememberPdf',[path]),inspectFile:path=>rpc('inspectFile',[path]),gitRead:request=>rpc('gitRead',[request]),gitWrite:request=>rpc('gitWrite',[request]),readDirEntries:path=>rpc('readDirEntries',[path]),readFileText:path=>rpc('readFileText',[path]),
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
    const route=location.pathname.replace(/\/+$/,'');let mode=route.endsWith('/git')?'git':route.endsWith('/pdf')?'pdf':'file';const unified=route==='';
    async function context(){const response=await window.sidecar.fetch('/rpc',{method:'POST',body:JSON.stringify({method:unified?'latestContext':'context',mode,conversationId:window.sidecar.conversationId||''})});if(!response.ok)throw Error('上下文读取失败');return (await response.json()).value;}
    const initial=await context();
    const enterWorkbench=()=>location.replace('/workbench'+location.search);
    if(unified && (initial?.mode==='workbench' ||
      ((!initial||Date.now()-initial.created>15000)&&!new URL(location.href).searchParams.has('path')))){
      enterWorkbench();return;
    }
    if(unified&&initial)mode=initial.mode;
    function rememberRequest(value){
      // Transfer only the request which actually opened this reader.
      window.__agcfReaderRequest=value ? (value.requestCreated??value.created)+':'+value.revision : '';
    }
    rememberRequest(initial);
    let revision=initial?.revision||0;
    const query=new URL(location.href).searchParams;
    let path=query.get('path')||initial?.path;
    if(!path){const uris=await Promise.race([window.sidecar.getWorkspaceUris(),new Promise(resolve=>setTimeout(()=>resolve([]),1500))]);path=uris?.[0];}
    if(!path){const roots=await window.antigravityFS.listNavigationRoots();path=roots.projects[0]?.folders[0]?.path||roots.home;}
    document.getElementById('loading')?.remove();
    const open=path=>{window.__agcfSetSection?.(mode);if(mode==='git')window.__agcfWorkbench.openGit(path);else if(mode==='pdf')window.__agcfWorkbench.openPdf(path);else window.__agcfWorkbench.openFile(path);};open(path);if(location.pathname==='/settings')window.__agcfSetSection?.('settings');
    let checking=false;
    const timer=setInterval(async()=>{
      if(!active||document.hidden||checking)return;
      checking=true;
      try{
        const latest=await context();
        if(!latest||latest.revision===revision)return;
        if(unified&&latest.mode==='workbench'){
          if(window.__agcfWorkbench.isDirty()){
            const nav=document.getElementById('agcf-shell');
            if(nav&&!document.getElementById('agcf-handoff-wait')){
              const status=document.createElement('span');
              status.id='agcf-handoff-wait';status.setAttribute('role','status');
              status.textContent='先保存当前 PDF 的标注，即可打开工作台。';nav.append(status);
            }
            return;
          }
          enterWorkbench();return;
        }
        document.getElementById('agcf-handoff-wait')?.remove();
        rememberRequest(latest);revision=latest.revision;if(unified)mode=latest.mode;
        document.getElementById('agcf-settings')?.setAttribute('hidden','');
        if(mode!=='pdf'||window.__agcfLastPdfPath!==latest.path)open(latest.path);
      }catch{}finally{checking=false;}
    },600);
    window.addEventListener('pagehide',()=>{clearInterval(timer);observer.disconnect();window.__agcfWorkbenchCleanup?.();},{once:true});
  }catch(error){document.getElementById('loading').textContent='无法加载：'+error.message+'。请关闭并重新打开此标签。';}
})();`;
export const shellSource=String.raw`(()=>{
 if(location.pathname==='/pdf'&&new URLSearchParams(location.search).get('detached')==='1'){const style=document.createElement('style');style.textContent='#agcf-shell{display:none!important}[data-agcf-workbench][data-embedded]{height:100vh!important}';document.head.append(style);}
 const nav=document.createElement('nav');nav.id='agcf-shell';nav.setAttribute('aria-label','Core Fixes 功能');nav.innerHTML='<strong>Core Fixes</strong><button data-section="workbench">工作台</button><button data-section="settings">设置</button>';document.body.prepend(nav);

 const sections=document.createElement('div');sections.className='agcf-shell-sections';for(const button of [...nav.querySelectorAll('button')])sections.append(button);nav.append(sections);
 const windowActions=document.createElement('div');windowActions.id='agcf-shell-window-actions';windowActions.hidden=true;windowActions.setAttribute('role','group');windowActions.setAttribute('aria-label','当前 PDF 窗口操作');nav.append(windowActions);
 const chromeStyle=document.createElement('style');chromeStyle.textContent='#agcf-shell strong{margin-right:4px;flex:none}#agcf-shell .agcf-shell-sections{display:flex;flex:1;min-width:0;justify-content:flex-end;overflow-x:auto;scrollbar-width:none}#agcf-shell .agcf-shell-sections button{flex:none}#agcf-shell-window-actions{display:flex;flex:none;gap:3px;margin-left:6px}#agcf-shell-window-actions[hidden]{display:none!important}#agcf-shell-window-actions button{border:1px solid var(--border);padding:4px 8px;white-space:nowrap}@media(max-width:420px){#agcf-shell strong{display:none}#agcf-shell-window-actions button{padding:4px 6px}}';document.head.append(chromeStyle);
 window.__agcfInstallReaderWindowActions=(native,popout)=>{
   windowActions.replaceChildren(native,popout);windowActions.hidden=false;
   return ()=>{if(windowActions.contains(native)){windowActions.replaceChildren();windowActions.hidden=true;}};
 };
 const settings=document.createElement('section');settings.id='agcf-settings';settings.hidden=true;settings.innerHTML="<div class=\"agcf-settings-layout\"><header class=\"agcf-settings-heading\"><h1>设置</h1></header><section class=\"agcf-pref-group\" aria-labelledby=\"agcf-preferences-title\"><h2 id=\"agcf-preferences-title\">阅读与预览</h2><label>默认 PDF 阅读器<select data-setting=\"defaultPdfReader\"><option value=\"native\">原生阅读器</option><option value=\"enhanced\">增强阅读器（标注与翻译）</option></select></label><label>默认 TeX 编辑器<select data-setting=\"defaultTexEditor\"><option value=\"native\">原生编辑器</option><option value=\"enhanced\">增强编辑器</option></select></label><label>PDF 与 TeX 双向定位<select data-setting=\"syncTexLayout\"><option value=\"auto\">自动分栏</option><option value=\"adjacent\">优先已有相邻栏</option><option value=\"current\">当前栏</option></select></label><label>工具栏密度<select data-setting=\"toolbarDensity\"><option value=\"compact\">紧凑</option><option value=\"comfortable\">舒适</option></select></label><label>外观<select data-setting=\"theme\"><option value=\"system\">跟随系统</option><option value=\"light\">亮色</option><option value=\"dark\">暗色</option></select></label><label>显示选区翻译按钮<input type=\"checkbox\" role=\"switch\" data-setting=\"showTranslation\"></label><label>显示文件定位按钮<input type=\"checkbox\" role=\"switch\" data-setting=\"showFileLocator\"></label><label>默认自动跟随输出<input type=\"checkbox\" role=\"switch\" data-setting=\"autoFollowOutputs\"></label><label>默认使用多行标签页<input type=\"checkbox\" role=\"switch\" data-setting=\"multiRowTabs\"></label><label>文件树默认位置<select data-setting=\"fileTreeSide\"><option value=\"left\">左侧</option><option value=\"right\">右侧</option></select></label><p role=\"status\" id=\"agcf-settings-status\"></p></section></div>";document.body.append(settings);
 window.__agcfSetSection=section=>{windowActions.hidden=section!=='pdf'||!windowActions.childElementCount;for(const button of nav.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.section===section));};
 const rpc=(method,args=[])=>window.__agcfPanelRpc(method,args);
 const locationPanel=document.createElement('aside');locationPanel.id='agcf-location';locationPanel.hidden=true;locationPanel.setAttribute('aria-label','当前文件位置');locationPanel.innerHTML='<header><strong>文件位置</strong><button type="button" aria-label="收起文件位置">关闭</button></header><div id="agcf-location-path"></div><div id="agcf-location-list" role="list"></div>';document.body.append(locationPanel);
 locationPanel.querySelector('header button').onclick=()=>{locationPanel.hidden=true;delete document.body.dataset.locationOpen;};
 let locationRequest=0;
 window.__agcfLocateInPanel=async path=>{
  const request=++locationRequest;locationPanel.hidden=false;document.body.dataset.locationOpen='';
  const directory=path.replace(/[\\/][^\\/]+$/,'')||'/',list=locationPanel.querySelector('#agcf-location-list');locationPanel.querySelector('#agcf-location-path').textContent=directory;list.textContent='正在定位…';
  try{const entries=await window.antigravityFS.readDirEntries(directory);if(request!==locationRequest)return;list.replaceChildren();let target;
   for(const entry of entries){const button=document.createElement('button');button.type='button';button.textContent=entry.name+(entry.isDirectory?'/':'');button.title=entry.path;button.setAttribute('role','listitem');if(entry.path===path){button.setAttribute('aria-current','true');target=button;}
    button.onclick=()=>{if(entry.isDirectory){void window.__agcfLocateInPanel(entry.path+'/');return;}if(/\.pdf$/i.test(entry.path))window.__agcfWorkbench.openPdf(entry.path);else window.__agcfWorkbench.openFile(entry.path);};list.append(button);
   }if(target){requestAnimationFrame(()=>{target.scrollIntoView({block:'center'});target.focus({preventScroll:true});});}else if(!entries.length)list.textContent='此目录为空。';
  }catch(error){if(request===locationRequest)list.textContent='定位失败：'+error.message;}
 };

 async function refresh(){const value=await rpc('readerSettings');for(const control of settings.querySelectorAll('[data-setting]')){if(control.type==='checkbox')control.checked=value[control.dataset.setting];else control.value=value[control.dataset.setting];}document.documentElement.style.colorScheme=value.theme==='system'?'light dark':value.theme;document.documentElement.dataset.theme=value.theme;}
 nav.onclick=async event=>{const section=event.target.closest('button')?.dataset.section;if(!section)return;if(section==='workbench'){const query=new URLSearchParams(location.search);query.delete('workspace');try{const roots=await Promise.race([window.sidecar.getWorkspaceUris(),new Promise(resolve=>setTimeout(()=>resolve(null),1500))]);if(Array.isArray(roots)&&roots.length)query.set('workspace',JSON.stringify(roots));}catch{}location.href='/workbench?'+query.toString();return;}if(section==='settings'){settings.hidden=false;window.__agcfSetSection(section);try{await refresh();}catch(error){settings.querySelector('[role=status]').textContent=error.message;}return;}settings.hidden=true;window.__agcfSetSection(section);const path=window.__agcfWorkbench?.getPath()||'';if(section==='git')window.__agcfWorkbench.openGit(path);else if(section==='pdf')window.__agcfWorkbench.openPdf(path);else window.__agcfWorkbench.openFile(path);};
 settings.onchange=async event=>{const control=event.target;if(!control.dataset.setting)return;control.disabled=true;try{await rpc('saveReaderSettings',[{[control.dataset.setting]:control.type==='checkbox'?control.checked:control.value}]);settings.querySelector('[role=status]').textContent='已保存';await refresh();}catch(error){settings.querySelector('[role=status]').textContent=error.message;}finally{control.disabled=false;}};
})();`;
export async function startWebUi({sdk}={}){
  if(!sdk && !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT)return null;
  const {SidecarApp,Response}=sdk||await import('sidecar_sdk');
  const app=new SidecarApp();
  for(const route of ['/','/files','/git','/pdf','/settings'])app.page(route,panelHtml);
  const javascript=source=>new Response(source,{contentType:'application/javascript',headers:{'Cache-Control':'no-store'}});
  app.page('/settings.css',async()=>new Response(await readFile(new URL('./settings.css',import.meta.url),'utf8'),{contentType:'text/css'}));
  app.page('/connections.js',async()=>javascript(await readFile(new URL('./connections.js',import.meta.url),'utf8')));
  app.page('/shell.js',()=>javascript(shellSource));
  app.page('/bootstrap.js',()=>javascript(bootstrapSource));app.page('/start.js',()=>javascript(startSource));
  for(const name of ['preview_helpers.js','office_router.js','preview_workbench.js'])app.page('/core/'+name,async()=>javascript(await readFile(resourceURL('core/'+name),'utf8')));
  for(const name of assets)app.page('/assets/'+name,async()=>javascript(await readFile(resourceURL('assets/'+name),'utf8')));
  app.api('/rpc',async input=>{try{return {value:await panelRpc(input)};}catch(error){return new Response(JSON.stringify({error:error.message}),{status:400,contentType:'application/json'});}});
  await registerPdfViewer(app,Response);
  await registerResearch(app,Response);
  await app.run();return app;
}
