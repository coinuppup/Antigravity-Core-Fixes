import {readFile,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resourceURL} from '../resources.mjs';

const require=createRequire(import.meta.url);
const JSZip=require(fileURLToPath(resourceURL('assets/jszip.min.js')));
const textTypes=new Set(['.md','.markdown','.txt','.tex','.bib','.json','.jsonl','.yaml','.yml','.xml','.html','.htm','.css','.js','.mjs','.cjs','.ts','.tsx','.jsx','.py','.sh','.c','.h','.cpp','.hpp','.java','.rs','.go','.sql','.csv','.tsv','.svg']);
const officeTypes=new Set(['.docx','.pptx','.xlsx']);
const imageTypes=new Map([['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.webp','image/webp']]);
export const supportsDocumentContext=file=>{const ext=path.extname(file||'').toLowerCase();return textTypes.has(ext)||officeTypes.has(ext)||imageTypes.has(ext);};
const decode=value=>String(value).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
const xmlText=value=>decode(String(value).replace(/<\/(?:w:p|a:p|row|si)>/g,'\n').replace(/<[^>]*>/g,' ')).replace(/[ \t]+/g,' ').replace(/\n\s+/g,'\n').trim();

async function zipEntry(zip,name){
  const entry=zip.file(name);
  if(!entry)throw Error('Office 文件缺少必要内容。');
  const result=await entry.async('string');
  if(result.length>8*1024*1024)throw Error('Office 文档单个内容块超过 8 MB，请缩小文件。');
  return result;
}

async function officeText(file,ext){
  let zip;
  try{zip=await JSZip.loadAsync(await readFile(file));}
  catch{throw Error('无法读取 Office 文档结构。');}
  const entries=Object.keys(zip.files);
  if(ext==='.docx'){
    if(!entries.includes('word/document.xml'))throw Error('DOCX 缺少正文内容。');
    return xmlText(await zipEntry(zip,'word/document.xml'));
  }
  if(ext==='.pptx'){
    const slides=entries.filter(name=>/^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a,b)=>Number(a.match(/slide(\d+)/)[1])-Number(b.match(/slide(\d+)/)[1]));
    if(!slides.length)throw Error('PPTX 没有可读取的幻灯片。');
    const sections=[];
    for(const [index,name] of slides.slice(0,80).entries())sections.push(`[第 ${index+1} 页]\n${xmlText(await zipEntry(zip,name))}`);
    return sections.join('\n\n');
  }
  const sheets=entries.filter(name=>/^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort((a,b)=>Number(a.match(/sheet(\d+)/)[1])-Number(b.match(/sheet(\d+)/)[1]));
  if(!sheets.length)throw Error('XLSX 没有可读取的工作表。');
  const shared=entries.includes('xl/sharedStrings.xml')
    ? [...(await zipEntry(zip,'xl/sharedStrings.xml')).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(match=>xmlText(match[1])):[];
  const sections=[];
  for(const [index,name] of sheets.slice(0,20).entries()){
    const xml=await zipEntry(zip,name),cells=[];
    for(const match of xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)){
      const ref=match[1].match(/\br="([^"]+)"/)?.[1]||'?';
      const value=match[2].match(/<v>([\s\S]*?)<\/v>/)?.[1]||match[2].match(/<is>([\s\S]*?)<\/is>/)?.[1];
      if(value==null)continue;
      const text=match[1].includes('t="s"')?shared[Number(value)]||'':xmlText(value);
      if(text)cells.push(`${ref}: ${text}`);
      if(cells.length>=3000)break;
    }
    sections.push(`[工作表 ${index+1}]\n${cells.join('\n')}`);
  }
  return sections.join('\n\n');
}

export async function readDocumentContext(file){
  const ext=path.extname(file||'').toLowerCase();
  if(!supportsDocumentContext(file))throw Error('此文件暂不支持独立文档问答；可以使用“加入主对话草稿”引用文件。');
  const info=await stat(file);
  if(!info.isFile()||info.size>50*1024*1024)throw Error('文件不存在或超过文档问答的 50 MB 上限。');
  if(imageTypes.has(ext)){
    if(info.size>10*1024*1024)throw Error('图片超过独立问答的 10 MB 上限。');
    return {fileName:path.basename(file),documentText:'',imageBase64:(await readFile(file)).toString('base64'),mimeType:imageTypes.get(ext),truncated:false,sourceLabel:'原始图片',totalPages:1,effectiveRange:'图片'};
  }
  const raw=officeTypes.has(ext)?await officeText(file,ext):await readFile(file,'utf8');
  const normalized=String(raw).trim();
  if(!normalized)throw Error('此文件没有可提取的文字。');
  const limit=100000;
  return {fileName:path.basename(file),documentText:normalized.slice(0,limit),truncated:normalized.length>limit,sourceLabel:officeTypes.has(ext)?'Office 文本提取':'源文件文本',totalPages:1,effectiveRange:'全文'};
}
