import {documentActivity} from './document-activity.mjs';
import {updateDocument} from './document-store.mjs';
/* PDF access is available only through authenticated Sidecar POST APIs.
 * Save needs an issued document session and an unchanged source digest. */
import {open,realpath,stat} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {extname,basename} from 'node:path';
import {localFilePath} from './preview-files.mjs';
const limit=100*1024*1024,sessions=new Map(),saving=new Set();
const digest=data=>createHash('sha256').update(data).digest('hex');
const valid=data=>data.subarray(0,1024).includes(Buffer.from('%PDF-'));
const fingerprint=info=>[info.ino,info.size,info.mtimeMs,info.ctimeMs].join(':');
async function source(path){
 const file=await open(path,'r');
 try{const info=await file.stat();if(!info.isFile()||info.size>limit)throw Error('PDF 需要是普通文件，且不超过 100 MiB。');const data=await file.readFile();if(data.length>limit||!valid(data))throw Error('文件不是有效的 PDF。');return {data,mode:info.mode,revision:fingerprint(info)};}finally{await file.close();}
}
export async function readPdfDocument({path}={}){
 path=await realpath(localFilePath(path));if(extname(path).toLowerCase()!=='.pdf')throw Error('请选择 PDF 文件。');
 const {data,revision}=await source(path),id=randomUUID();
 sessions.set(id,{path,revision,digest:digest(data),created:Date.now()});for(const [key,value] of sessions)if(Date.now()-value.created>24*3600*1000)sessions.delete(key);
 return {id,name:basename(path),data};
}
export async function checkPdfDocument({id}={}){
 const session=sessions.get(id);
 if(!session)throw Error('阅读会话已失效，请重新打开 PDF。');
 const info=await stat(session.path);
 const changed=fingerprint(info)!==session.revision;
 if(changed){
  try{const {PDFDocument}=await import('pdf-lib');await PDFDocument.load((await source(session.path)).data);}
  catch{return {changed:false,rebuilding:true};}
 }
 return {changed};
}
export async function savePdfDocument({id,base64}={}){
 const session=sessions.get(id);if(!session||Date.now()-session.created>24*3600*1000)throw Error('阅读会话已失效，请重新打开 PDF。');
 if(saving.has(session.path))throw Error('该 PDF 正在保存，请稍后重试。');
 if(typeof base64!=='string'||base64.length>Math.ceil(limit/3)*4||!base64.length||base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw Error('PDF 保存数据无效或超过 100 MiB。');
 const data=Buffer.from(base64,'base64');if(data.length>limit||!valid(data))throw Error('保存内容不是有效的 PDF。');
 saving.add(session.path);
 try{
  if(await realpath(session.path)!==session.path)throw Error('文件路径已改变，请重新打开。');
  const result=await updateDocument(session.path,session.digest,async()=>({bytes:data}));
  session.digest=result.revision;session.revision=fingerprint(await stat(session.path));session.created=Date.now();
  await documentActivity(session.path,id,false);
  try{const {listPdfComments}=await import('./research/pdf/pdf_annotations.mjs');const {saveSidecarBackup}=await import('./research/pdf/synctex.mjs');saveSidecarBackup(session.path,await listPdfComments(session.path));}catch{}
  return {saved:true,name:result.name,size:result.size};
 }finally{saving.delete(session.path);}
}

export function documentSession(id){
 const session=sessions.get(id);
 if(!session||Date.now()-session.created>24*3600*1000)throw Error('阅读会话已失效，请重新打开 PDF。');
 return {...session};
}
