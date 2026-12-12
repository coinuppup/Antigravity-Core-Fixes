import {resolveZoteroProfile} from './zotero-profile.mjs';
import {readFile, mkdir, rename, unlink, writeFile, access,realpath,readdir,stat} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,dirname,isAbsolute,delimiter} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
export const connectionFile=()=>process.env.AGCF_CONNECTION_SETTINGS||join(homedir(),'.gemini','config','antigravity-core-fixes-connections.json');
const pluginRoot=()=>process.env.AGCF_PLUGIN_ROOT||join(homedir(),'.gemini','config','plugins','antigravity-core-fixes-panel');
export function connectionDefaults(){return {nodeExecutable:process.execPath,npmExecutable:'npm',researchPythonExecutable:'',synctexExecutable:'',zoteroAttachments:'',zoteroProfile:'',mcpEnabled:true,mcpCommand:'',mcpArgs:['./sidecars/panel/research-mcp.mjs']};}
export function readConnections(){try{return {...connectionDefaults(),...JSON.parse(readFileSync(connectionFile(),'utf8'))};}catch(error){if(error.code==='ENOENT')return connectionDefaults();throw Error('连接设置文件无效，请检查 JSON 格式。');}}
export function validateConnections(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('设置需要是 JSON 对象。');
 const defaults=connectionDefaults(),result={};
 for(const [name,value] of Object.entries(input)){
  if(!Object.hasOwn(defaults,name))throw Error('未知连接设置 '+name);
  if(name==='mcpEnabled'){if(typeof value!=='boolean')throw Error('MCP 开关需要布尔值。');}
  else if(name==='mcpArgs'){if(!Array.isArray(value)||value.length>30||value.some(arg=>typeof arg!=='string'||arg.includes('\0')||arg.length>8192))throw Error('MCP 参数需要是字符串数组。');}
  else if(typeof value!=='string'||value.length>8192||value.includes('\0')||value.includes('\n'))throw Error('配置路径或命令无效。');
  result[name]=value;
 }
 return result;
}
async function atomic(file,value){const serialized=JSON.stringify(value,null,2)+'\n';try{if(await readFile(file,'utf8')===serialized)return;}catch{}await mkdir(dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});await rename(temp,file);}finally{await unlink(temp).catch(()=>{});}}
export function mcpConfiguration(settings=readConnections()){
 const args=[...settings.mcpArgs];
 if(args[0]==='./sidecars/panel/research-mcp.mjs')args[0]=join(pluginRoot(),'sidecars','panel','research-mcp.mjs');
 return {mcpServers:settings.mcpEnabled?{core_fixes_pdf:{command:settings.mcpCommand||settings.nodeExecutable||'node',args}}:{}};
}
let writes=Promise.resolve();
export function saveConnections(patch){
 const checked=validateConnections(patch);
 const pending=writes.catch(()=>{}).then(async()=>{
  const settings={...readConnections(),...checked};
  await atomic(connectionFile(),settings);
  const target=join(pluginRoot(),'mcp_config.json');
  try{await access(join(pluginRoot(),'plugin.json'));await atomic(await realpath(target),mcpConfiguration(settings));}catch(error){if(error.code!=='ENOENT')throw error;}
  return {settings,reloadRequired:true};
 });writes=pending;return pending;
}
export async function connectionStatus(){
 const settings=readConnections();
 let globalMcp=[];try{const config=JSON.parse(await readFile(join(homedir(),'.gemini/config/mcp_config.json'),'utf8'));globalMcp=Object.keys(config.mcpServers||{});}catch{}
 return {settings,configurationFile:connectionFile(),mcpFile:join(pluginRoot(),'mcp_config.json'),mcp:mcpConfiguration(settings),globalMcp,globalMcpFile:join(homedir(),'.gemini/config/mcp_config.json')};
}
export async function testConnection(kind,patch={}){
 const settings={...readConnections(),...validateConnections(patch)};
 if(kind==='zotero'){const {loadZoteroTranslationConfigSync}=await import('./zotero-translation-config.mjs');loadZoteroTranslationConfigSync({configuredProfile:settings.zoteroProfile});return {ok:true,message:'Zotero 翻译配置可用。'};}
 if(kind==='nas'){await access(settings.zoteroAttachments);return {ok:true,message:'文献附件连接正常。'};}
 if(kind==='node'||kind==='npm'||kind==='python'||kind==='synctex'){
  const commands={node:settings.nodeExecutable,npm:settings.npmExecutable,python:settings.researchPythonExecutable||'python3',synctex:settings.synctexExecutable||'synctex'};
  let args=kind==='python'?['-c','import sys,fitz,numpy,matplotlib; print("PyMuPDF / NumPy / Matplotlib OK")']:['--version'];
  let command=commands[kind];
  if(kind==='npm'&&process.platform==='win32'&&/\.(cmd|bat)$/i.test(command)){
    const cli=join(dirname(command),'node_modules','npm','bin','npm-cli.js');
    await access(cli);command=settings.nodeExecutable||process.execPath;args=[cli,...args];
  }
  const env={...process.env};if(isAbsolute(settings.nodeExecutable))env.PATH=dirname(settings.nodeExecutable)+delimiter+(env.PATH||'');
  const result=await execute(command,args,{timeout:12000,maxBuffer:128*1024,windowsHide:true,env});
  return {ok:true,message:(result.stdout||result.stderr).trim().slice(0,2000)};
 }
 if(kind==='mcp'&&!settings.mcpEnabled)return {ok:true,message:'已关闭'};
 if(kind==='mcp')return new Promise((resolve,reject)=>{
  const child=spawn(settings.mcpCommand||settings.nodeExecutable||'node',settings.mcpArgs,{cwd:pluginRoot(),stdio:['pipe','pipe','pipe'],windowsHide:true});
  let output='',errorOutput='';
  const timer=setTimeout(()=>{child.kill();reject(Error('MCP 检测超时，请检查命令和参数。'));},12000);
  child.on('error',error=>{clearTimeout(timer);reject(error);});
  child.stderr.on('data',part=>{errorOutput=(errorOutput+part).slice(-2048);});
  child.stdout.on('data',part=>{output+=part;if(output.length>1024*1024){child.kill();clearTimeout(timer);reject(Error('MCP 返回过多数据。'));return;}for(const line of output.split('\n')){try{const result=JSON.parse(line);if(result.id===2&&Array.isArray(result.result?.tools)){clearTimeout(timer);child.kill();resolve({ok:true,message:'MCP 已连接，共 '+result.result.tools.length+' 个工具。',tools:result.result.tools.map(tool=>tool.name)});return;}}catch{}}});
  child.on('exit',code=>{clearTimeout(timer);if(!output.includes('"tools"'))reject(Error('MCP 进程退出，请检查命令和参数（'+code+'）。'));});
  child.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'Core Fixes settings',version:'1'}}})+'\n'+JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list'})+'\n');
 });
 throw Error('未知检测项目。');
}

async function available(paths){
 const result=[];
 for(const candidate of [...new Set(paths.filter(Boolean))]){
  if(!isAbsolute(candidate))continue;
  try{if((await stat(candidate)).isFile())result.push(candidate);}catch{}
 }
 return result;
}
function pathCandidates(name){
 const names=process.platform==='win32'?[name+'.exe',name+'.cmd',name+'.bat']:[name];
 return (process.env.PATH||'').split(delimiter).flatMap(directory=>names.map(name=>join(directory,name)));
}
export async function autoDetectConnections(){
 const current=readConnections();
 const result={...current};
 const nodes=await available([current.nodeExecutable,process.execPath,...pathCandidates('node')]);
 if(nodes.length)result.nodeExecutable=nodes[0];
 const npms=await available([current.npmExecutable,join(dirname(result.nodeExecutable),process.platform==='win32'?'npm.cmd':'npm'),...pathCandidates('npm')]);
 if(npms.length)result.npmExecutable=npms[0];
 const pythonCandidates=await available([current.researchPythonExecutable,process.env.PDF_AI_PYTHON_BIN,...pathCandidates('python3'),...pathCandidates('python'),...pathCandidates('py')]);
 for(const python of pythonCandidates){
  try{await execute(python,['-c','import fitz,numpy,matplotlib'],{timeout:8000,windowsHide:true});result.researchPythonExecutable=python;break;}catch{}
 }
 const texCandidates=[current.synctexExecutable,...pathCandidates('synctex')];
 if(process.platform==='darwin')texCandidates.push('/Library/TeX/texbin/synctex');
 const texRoots=process.platform==='win32'?[join((process.env.SystemDrive||'C:')+'\\','texlive')]:[join(homedir(),'texlive')];
 for(const root of texRoots){try{for(const year of (await readdir(root)).sort().reverse())texCandidates.push(join(root,year,'bin',process.platform==='win32'?'windows':'universal-darwin',process.platform==='win32'?'synctex.exe':'synctex'));}catch{}}
 if(process.platform==='win32')for(const root of [process.env.ProgramFiles,process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Programs')].filter(Boolean))texCandidates.push(join(root,'MiKTeX','miktex','bin','x64','synctex.exe'));
 const tex=await available(texCandidates);if(tex.length)result.synctexExecutable=tex[0];
 if(!result.zoteroAttachments){
  try{
   const profile=resolveZoteroProfile({configured:result.zoteroProfile});
   const prefs=await readFile(join(profile,'prefs.js'),'utf8');
   const match=prefs.match(/user_pref\("extensions\.zotero\.baseAttachmentPath",\s*("(?:[^"\\]|\\.)*")\)/);
   if(match){const base=JSON.parse(match[1]);try{await access(join(base,'Resources'));result.zoteroAttachments=join(base,'Resources');}catch{result.zoteroAttachments=base;}}
  }catch{}
 }
 if(!result.zoteroAttachments&&process.env.ZOTERO_STORAGE_DIR)result.zoteroAttachments=process.env.ZOTERO_STORAGE_DIR;
 if(!result.zoteroAttachments){try{await access(join(homedir(),'Zotero','storage'));result.zoteroAttachments=join(homedir(),'Zotero','storage');}catch{}}
 await saveConnections(result);
 const checks=await Promise.all(['node','npm','python','synctex','nas','zotero','mcp'].map(async kind=>{
  try{return {kind,...await testConnection(kind,result)};}catch(error){return {kind,ok:false,message:safeConnectionError(error)};}
 }));
 return {platform:process.platform,checks};
}
export function safeConnectionError(error){
 if(error.code==='ZOTERO_PROFILE')return '未确定 Zotero 配置，请重新选择。';
 if(error.code==='ENOENT')return '尚未检测到可用程序或资源。';
 if(/No module named|ModuleNotFoundError/.test(error.message||''))return 'Python 已找到，科研组件尚不完整。';
 if(error.killed||error.code==='ETIMEDOUT')return '检测超时，请确认程序可正常启动。';
 if(/MCP/.test(error.message||''))return 'MCP 尚未连接，请重新挂载后检测。';
 return '检测未通过，请检查安装或连接状态。';
}
export async function chooseConnection(kind){
 const keys={node:'nodeExecutable',npm:'npmExecutable',python:'researchPythonExecutable',synctex:'synctexExecutable',nas:'zoteroAttachments',zotero:'zoteroProfile'};
 if(!keys[kind])throw Error('不支持的选择项目。');
 let selected;
 if(process.platform==='darwin'){
  const script=kind==='nas'?'POSIX path of (choose folder with prompt "选择文献附件位置")':kind==='zotero'?'POSIX path of (choose file with prompt "选择 Zotero 的 prefs.js 配置文件")':'POSIX path of (choose file with prompt "选择运行程序")';
  selected=(await execute('/usr/bin/osascript',['-e',script],{timeout:120000})).stdout.trim();
 }else if(process.platform==='win32'){
  const script=kind==='nas'?'[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog() -eq "OK"){[Console]::Write($d.SelectedPath)}':'[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.OpenFileDialog; $d.Filter="Applications|*.exe;*.cmd;*.bat|All files|*.*"; if($d.ShowDialog() -eq "OK"){[Console]::Write($d.FileName)}';
  const selectionScript=kind==='zotero'?script.replace('Applications|*.exe;*.cmd;*.bat|All files|*.*','Zotero preferences|prefs.js|All files|*.*'):script;
  selected=(await execute('powershell.exe',['-NoProfile','-STA','-Command',selectionScript],{timeout:120000,windowsHide:true})).stdout.trim();
 }else throw Error('此选择器支持 Windows 与 macOS。');
 if(!selected)return {cancelled:true};
 if(kind==='zotero')selected=resolveZoteroProfile({env:{AGCF_ZOTERO_PROFILE:selected}});
 await saveConnections({[keys[kind]]:selected});return {ok:true};
}
