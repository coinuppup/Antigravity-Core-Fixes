import {readFile,readdir,realpath} from 'node:fs/promises';
import {dirname,join,basename,resolve} from 'node:path';
import {forwardSearch,findSyncTexFile} from './research/pdf/synctex.mjs';

// Search nearby compiler outputs and already-open PDFs, never the whole disk.
export async function locateCompiledPdf({texFile,line=1,column=0,preferredPdfs=[]}){
 const source=resolve(texFile);
 await realpath(source);
 if(!/\.tex$/i.test(source))throw Error('请先打开 LaTeX 源稿。');
 const text=(await readFile(source,'utf8')).slice(0,65536);
 const rootMatch=text.match(/^\s*%\s*!\s*TeX\s+root\s*=\s*(.+?)\s*$/im);
 const root=rootMatch?resolve(dirname(source),rootMatch[1].replace(/^['"]|['"]$/g,'')):source;
 const candidates=new Set(Array.isArray(preferredPdfs)?preferredPdfs.filter(p=>typeof p==='string'&&/\.pdf$/i.test(p)).slice(0,8):[]);
 const folders=[dirname(root),dirname(source),dirname(dirname(source))];
 for(const folder of [...new Set(folders)])for(const output of ['', 'build','out','output']){
  const dir=join(folder,output);
  candidates.add(join(dir,basename(root).replace(/\.tex$/i,'.pdf')));
  try{for(const file of (await readdir(dir)).filter(f=>/\.pdf$/i.test(f)).slice(0,24))candidates.add(join(dir,file));}catch{}
 }
 let attempted=0;
 for(const pdfPath of candidates){
  if(!findSyncTexFile(pdfPath))continue;
  if(++attempted>16)break;
  const result=await forwardSearch(pdfPath,source,line,column);
  if(result.ok)return result;
 }
 return {ok:false,reason:'未找到对应的编译 PDF。请开启 SyncTeX 后编译，再重试。'};
}
