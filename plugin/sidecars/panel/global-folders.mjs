import {readFile,writeFile,mkdir,rename,realpath,stat} from 'node:fs/promises';
import {join,dirname,isAbsolute,basename,normalize} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
const target=()=>join(process.env.AGCF_RESEARCH_DATA_DIR||join(homedir(),'.gemini','antigravity','sidecar_data','antigravity-core-fixes-panel'),'global-folders.json');
let writes=Promise.resolve();
const pathKey=path=>{const key=normalize(path).replace(/[\\/]+$/,'');return process.platform==='win32'?key.toLowerCase():key;};
async function readRoots(file){
 try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return [];throw error;}
}
export async function globalFolders(input={}){
 const file=target();
 if(!input.action){
  await writes.catch(()=>{});
  return {roots:(await readRoots(file)).map(root=>({root,name:basename(root)||root,kind:'global'}))};
 }
 const run=writes.catch(()=>{}).then(async()=>{
  if(!['add','remove'].includes(input.action)||typeof input.path!=='string'||!isAbsolute(input.path)||input.path.includes('\0'))throw Error('请选择本地目录。');
  const current=await readRoots(file);
  const key=pathKey(input.path);
  // Stored roots are canonical. Remove an exact stored path without resolving it
  // again: it may now be missing, inaccessible, or a symlink to another root.
  let path=input.path;
  if(input.action==='add'||!current.some(item=>pathKey(item)===key)){
   path=await realpath(input.path).catch(error=>{
    if(input.action==='remove'&&['ENOENT','ENOTDIR'].includes(error.code))return input.path;
    throw error;
   });
  }
  if(input.action==='add'&&!(await stat(path)).isDirectory())throw Error('请选择文件夹。');
  const roots=input.action==='add'
   ? (current.some(item=>pathKey(item)===pathKey(path))?current:[...current,path].slice(-32))
   : current.filter(item=>pathKey(item)!==key&&pathKey(item)!==pathKey(path));
  await mkdir(dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  await writeFile(temp,JSON.stringify(roots),{mode:0o600});await rename(temp,file);
  return {ok:true,path};
 });
 writes=run;return run;
}
