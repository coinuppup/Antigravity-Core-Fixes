/* PDF access is available only through authenticated Sidecar POST APIs.
 * Save needs an issued document session and an unchanged source digest. */
import {open,realpath,readFile,rename,unlink,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {dirname,join,extname,basename} from 'node:path';
import {localFilePath} from './preview-files.mjs';
const limit=100*1024*1024,sessions=new Map(),saving=new Set();
const digest=data=>createHash('sha256').update(data).digest('hex');
const valid=data=>data.subarray(0,1024).includes(Buffer.from('%PDF-'));
async function source(path){
 const file=await open(path,'r');
 try{const info=await file.stat();if(!info.isFile()||info.size>limit)throw Error('PDF 需要是普通文件，且不超过 100 MiB。');const data=await file.readFile();if(data.length>limit||!valid(data))throw Error('文件不是有效的 PDF。');return {data,mode:info.mode};}finally{await file.close();}
}
export async function readPdfDocument({path}={}){
 path=await realpath(localFilePath(path));if(extname(path).toLowerCase()!=='.pdf')throw Error('请选择 PDF 文件。');
 const {data}=await source(path),id=randomUUID();
 sessions.set(id,{path,digest:digest(data),created:Date.now()});while(sessions.size>32)sessions.delete(sessions.keys().next().value);
 return {id,name:basename(path),data};
}
export async function savePdfDocument({id,base64}={}){
 const session=sessions.get(id);if(!session||Date.now()-session.created>24*3600*1000)throw Error('阅读会话已失效，请重新打开 PDF。');
 if(saving.has(session.path))throw Error('该 PDF 正在保存，请稍后重试。');
 if(typeof base64!=='string'||base64.length>Math.ceil(limit/3)*4||!base64.length||base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw Error('PDF 保存数据无效或超过 100 MiB。');
 const data=Buffer.from(base64,'base64');if(data.length>limit||!valid(data))throw Error('保存内容不是有效的 PDF。');
 saving.add(session.path);let temporary;
 try{
  if(await realpath(session.path)!==session.path)throw Error('文件路径已改变，请重新打开。');
  await access(session.path,constants.W_OK);
  const current=await source(session.path);if(digest(current.data)!==session.digest)throw Error('PDF 已被 NAS 或其他应用修改。请先导出当前标注，再重新打开文件；未覆盖外部修改。');
  temporary=join(dirname(session.path),'.corefixes-'+randomUUID()+'.tmp');
  const output=await open(temporary,'wx',current.mode & 0o777);try{await output.writeFile(data);await output.sync();}finally{await output.close();}
  if(await realpath(session.path)!==session.path||digest((await source(session.path)).data)!==session.digest)throw Error('保存期间文件已被其他应用修改，请重新打开；未覆盖外部修改。');
  await rename(temporary,session.path);temporary=null;session.digest=digest(data);session.created=Date.now();
  return {saved:true,name:basename(session.path),size:data.length};
 }finally{saving.delete(session.path);if(temporary)await unlink(temporary).catch(()=>{});}
}
