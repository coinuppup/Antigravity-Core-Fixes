/* Local, read-only file inspection for the plugin-owned viewer. */
import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const IMAGE_TYPES = Object.freeze({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.bmp':'image/bmp','.ico':'image/x-icon','.avif':'image/avif','.svg':'image/svg+xml'});
export const OFFICE_TYPES = new Set(['.xlsx','.xls','.xlsm','.ods','.csv','.tsv','.docx','.pptx']);
export function localFilePath(value) {
  if (typeof value !== 'string' || value.length > 8192 || value.includes('\0')) throw Error('请选择有效的本地绝对路径。');
  if (/^file:/i.test(value)) value = fileURLToPath(value);
  if (!path.isAbsolute(value) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(value))) throw Error('请使用本地绝对路径，不支持网络路径。');
  return path.normalize(value);
}
export async function inspectFile(value) {
  const resolved = await realpath(localFilePath(value));
  const initial = await stat(resolved);
  if (initial.isDirectory()) return {path:resolved,name:path.basename(resolved)||resolved,size:initial.size,kind:'directory'};
  if (!initial.isFile()) throw Error('不支持设备或特殊文件。');
  const file = await open(resolved, 'r');
  try {
    const info = await file.stat();
    if (info.isDirectory()) return {path:resolved,name:path.basename(resolved)||resolved,size:info.size,kind:'directory'};
    if (!info.isFile()) throw Error('不支持设备或特殊文件。');
    const ext = path.extname(resolved).toLowerCase();
    const meta = {path:resolved,name:path.basename(resolved),size:info.size,modified:info.mtimeMs,ext};
    if (ext==='.pdf') return {...meta,kind:'pdf'};
    if (['.md','.markdown'].includes(ext)) return {...meta,kind:'native'};
    if (OFFICE_TYPES.has(ext)) return {...meta,kind:'office'};
    const image = IMAGE_TYPES[ext];
    const limit = image ? 25 * 1024 * 1024 : 2 * 1024 * 1024;
    if (image && info.size > limit) throw Error('图片超过 25 MiB，请用原生查看或在系统中打开。');
    const data = Buffer.alloc(Math.min(info.size, limit));
    let offset=0;
    while(offset<data.length){const {bytesRead}=await file.read(data,offset,data.length-offset,offset);if(!bytesRead)break;offset+=bytesRead;}
    const bytes=data.subarray(0,offset);
    if(image) return {...meta,kind:'image',mime:image,base64:bytes.toString('base64')};
    const utf16=bytes[0]===0xff && bytes[1]===0xfe;
    if (!utf16 && bytes.subarray(0,8192).includes(0)) return {...meta,kind:'binary'};
    return {...meta,kind:'text',text:bytes.toString(utf16?'utf16le':'utf8').replace(/^\uFEFF/,''),truncated:info.size>limit};
  } finally { await file.close(); }
}
