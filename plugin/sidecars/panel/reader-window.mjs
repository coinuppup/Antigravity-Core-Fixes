import {spawn,execFile} from 'node:child_process';
import {access,mkdir,writeFile,unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {resourceURL} from './resources.mjs';
import {readConnections} from './connection-settings.mjs';
const execute=promisify(execFile),windows=new Map();let preparing;
const dataRoot=()=>join(homedir(),'.gemini','antigravity','sidecar_data','antigravity-core-fixes-panel','native-window');
export function readerWindowUrl(input={},conversationId='',env=process.env){
 const port=Number(env.ANTIGRAVITY_SIDECAR_WEB_PORT);
 if(!Number.isInteger(port)||port<1||port>65535||!env.ANTIGRAVITY_SIDECAR_UI_TOKEN)throw Error('移出工作台需要从运行中的插件打开。');
 if(input.route&&!['/workbench','/pdf','/settings','/model-settings'].includes(input.route))throw Error('未知窗口。');
 const url=new URL(input.route==='/pdf'?'/workbench':input.route||'/workbench','http://127.0.0.1:'+port);if(input.route==='/pdf')url.searchParams.set('windowMode','pdf');else if(input.windowMode==='document')url.searchParams.set('windowMode','document');
 url.searchParams.set('token',env.ANTIGRAVITY_SIDECAR_UI_TOKEN);
 if(conversationId)url.searchParams.set('conversationId',conversationId);
 for(const key of ['source','workspace'])if(typeof input[key]==='string'&&input[key].length<=64000)url.searchParams.set(key,input[key]);
 if(Number.isInteger(input.page)&&input.page>0)url.searchParams.set('page',String(input.page));
 if(typeof input.scale==='string'&&/^(page-width|page-fit|auto|[0-9.]+)$/.test(input.scale))url.searchParams.set('scale',input.scale);
 if(input.route==='/pdf'&&input.source)url.searchParams.set('path',input.source);
 url.searchParams.set('detached','1');return url.href;
}
export async function ensureNativeRuntime({platform=process.platform,execute:run=execute}={}){
 if(!['darwin','win32'].includes(platform))throw Error('插件窗口支持 Windows 和 macOS。');
 const binary=platform==='win32'?'Scripts/python.exe':'bin/python';
 const candidates=[process.env.AGCF_NATIVE_WINDOW_PYTHON];
 try{candidates.push(fileURLToPath(resourceURL('.local/native-window/'+binary)));}catch{}
 candidates.push(join(dataRoot(),'runtime',binary));
 for(const candidate of candidates.filter(Boolean))try{await run(candidate,['-c','import webview'],{timeout:12000,windowsHide:true});return candidate;}catch{}
 if(preparing)return preparing;
 preparing=(async()=>{
  const base=readConnections().researchPythonExecutable||'python3',root=join(dataRoot(),'runtime'),python=join(root,binary);
  await mkdir(dirname(root),{recursive:true});
  try{await run(base,['-m','venv',root],{timeout:60000,windowsHide:true});await run(python,['-m','pip','install','--upgrade','pip'],{timeout:120000,windowsHide:true,maxBuffer:2*1024*1024});await run(python,['-m','pip','install','pywebview==6.2.1'],{timeout:180000,windowsHide:true,maxBuffer:4*1024*1024});return python;}
  catch{throw Error('插件窗口组件未准备完成，请检查 Python 和网络后重试。');}
 })();try{return await preparing;}finally{preparing=null;}
}
export async function openReaderWindow(input={},conversationId='',{env=process.env,platform=process.platform,ensure=ensureNativeRuntime,launch=spawn,readyTimeoutMs=45000,directory=dataRoot()}={}){
 const url=new URL(readerWindowUrl(input,conversationId,env)),id=randomUUID();url.searchParams.set('windowId',id);
 for(const [key,entry] of windows)if(!entry.running&&['closed','docked','failed'].includes(entry.state))windows.delete(key);
 if(windows.size>=64)throw Error('打开的插件窗口过多，请先关闭部分窗口。');
 const python=await ensure({platform});await mkdir(directory,{recursive:true});
 const configuration=join(directory,id+'.json');await writeFile(configuration,JSON.stringify({url:url.href,storage:join(directory,'webview-data')}),{mode:0o600});
 let resolveReady,rejectReady;const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 const entry={conversationId,state:'opening',input,resolveReady,running:false};windows.set(id,entry);
 const timer=setTimeout(()=>{if(entry.state==='opening'){entry.state='failed';rejectReady(Error('插件窗口尚未就绪，请关闭未完成加载的窗口后重试。'));}},readyTimeoutMs);
 try{
  const child=launch(python,[fileURLToPath(new URL('./native-window.py',import.meta.url))],{env:{...process.env,AGCF_NATIVE_WINDOW_CONFIG:configuration},stdio:['ignore','ignore','pipe'],windowsHide:false});entry.running=true;
  child.stderr?.on('data',()=>{});
  child.once('error',()=>{entry.running=false;entry.state='failed';rejectReady(Error('插件原生窗口未能启动，请检查窗口组件。'));});
  child.once('exit',()=>{entry.running=false;if(entry.state==='opening')rejectReady(Error('插件原生窗口已退出，请检查 WebView 组件。'));if(entry.state!=='docked')entry.state='closed';});child.unref?.();
  await ready;return {opened:true,mode:'plugin-window',windowId:id};
 }catch(error){if(entry.state==='opening')entry.state='failed';if(!entry.running)windows.delete(id);throw error;}
 finally{clearTimeout(timer);await unlink(configuration).catch(()=>{});}
}
export function nativeWindowOperation(action,data,conversationId){
 const entry=windows.get(data.windowId);
 if(!entry||entry.conversationId!==conversationId)throw Error('工作台窗口会话已失效，请重新打开。');
 if(action==='context')return {ok:true,readings:entry.input.readings||[],source:entry.input.source||''};
 if(action==='state')return {state:entry.state};
 const allowed={cancel:['opening','ready','dock-requested'],ready:['opening','ready'],'request-dock':['ready','dock-requested'],'dock-cancelled':['dock-requested'],dock:['ready','dock-requested','docking'],docked:['docking','docked'],closed:['opening','ready','dock-requested','docking','failed','closed']};
 if(!allowed[action])throw Error('未知窗口操作。');
 if(!allowed[action].includes(entry.state))throw Error('窗口状态已改变，请刷新后重试。');
 if(action==='cancel'){entry.state='failed';}
 else if(action==='ready'){entry.state='ready';entry.resolveReady();}
 else if(action==='request-dock')entry.state='dock-requested';
 else if(action==='dock-cancelled')entry.state='ready';
 else if(action==='dock'){
  if(Array.isArray(data.readings))entry.input.readings=data.readings.map(reading=>{const original=(entry.input.readings||[]).find(item=>item.path===reading.path);return {...reading,viewId:(entry.input.windowMode==='document'||entry.input.route==='/pdf')?original?.viewId||reading.viewId:reading.viewId};});
  if(typeof data.source==='string')entry.input.source=data.source;
  entry.state='docking';
 }else entry.state=action;
 return {ok:true};
}
