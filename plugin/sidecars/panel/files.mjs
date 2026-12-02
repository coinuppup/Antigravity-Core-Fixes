import { open, readdir, realpath, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { basename, extname, isAbsolute, join, normalize, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import navigation from '../../runtime/navigation.cjs';
import { inspectFile } from './preview-files.mjs';
import { gitRead } from './git-reader.mjs';

const maxBytes = 25 * 1024 * 1024;
const previewTypes = new Set(['.docx', '.pptx', '.xlsx', '.xls', '.csv', '.tsv', '.pdf', '.xlsm', '.ods']);
const { listNavigationRoots, searchNavigationFiles } = navigation;

function localPath(value) {
  if (typeof value !== 'string' || value.length > 8192 || value.includes('\0')) return null;
  if (/^file:/i.test(value)) {
    try { value = fileURLToPath(value); } catch { return null; }
  }
  if (process.platform === 'win32') {
    // A drive-qualified local path avoids UNC shares and device namespaces.
    if (!/^[a-z]:[\\/]/i.test(value) || value.slice(2).includes(':')) return null;
  }
  return isAbsolute(value) ? normalize(value) : null;
}

async function readPreview(value, text = false) {
  const requested = localPath(value);
  const allowed = path => text ? /\.(csv|tsv)$/i.test(path) : previewTypes.has(extname(path).toLowerCase());
  if (!requested || !allowed(requested)) return null;
  const path = localPath(await realpath(requested));
  if (!path || !allowed(path) || !(await stat(path)).isFile()) return null;
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile()) return null;
    if (info.size > maxBytes) {
      return { __agFileError: 'OFFICE_PREVIEW_TOO_LARGE', size: info.size, maxBytes };
    }
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (!text) return { base64: data.subarray(0, offset).toString('base64') };
    const bytes = data.subarray(0, offset);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString('utf16le').replace(/^\uFEFF/,'');
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2, bytes.length - bytes.length % 2)).swap16().toString('utf16le');
    return bytes.toString('utf8').replace(/^\uFEFF/,'');
  } finally {
    await file.close();
  }
}

const operations = {
  inspectFile,
  gitRead,
  listNavigationRoots: () => {
    const roots = listNavigationRoots();
    return { ...roots, filesystemRoot: parse(roots.home).root };
  },
  async readDirEntries(value) {
    const requested = localPath(value);
    if (!requested) return [];
    const path = localPath(await realpath(requested));
    if (!path) return [];
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map(entry => ({
      name: entry.name,
      path: join(path, entry.name),
      isDirectory: entry.isDirectory(),
    })).sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  },
  async searchNavigationFiles(query, scope, selectedPath, projectId) {
    if (typeof query !== 'string' || query.length > 256) return { items: [], truncated: false };
    const { projects } = listNavigationRoots();
    if (scope === 'directory') {
      const requested = localPath(selectedPath);
      const directory = requested && localPath(await realpath(requested));
      return searchNavigationFiles(query, directory ? [{ path: directory, projectName: basename(directory) }] : []);
    }
    const selected = scope === 'all-projects' ? projects : projects.filter(project => project.id === projectId);
    const roots = selected.flatMap(project => project.folders
      .filter(folder => localPath(folder.path))
      .map(folder => ({ path: folder.path, projectName: project.name })));
    return searchNavigationFiles(query, roots);
  },
  readFileBytes: value => readPreview(value),
  readFileText: value => readPreview(value, true),
  async revealInExplorer(value) {
    const requested = localPath(value);
    if (!requested) return false;
    const path = localPath(await realpath(requested));
    if (!path) return false;
    if (process.platform === 'win32') {
      const directory = (await stat(path)).isDirectory();
      execFile('explorer.exe', directory ? [path] : ['/select,' + path], { windowsHide: true }, () => {});
    } else {
      execFile('/usr/bin/open', ['-R', path], () => {});
    }
    return true;
  },
};

export async function dispatch(method, args) {
  if (!Object.hasOwn(operations, method)) throw Error('未知的文件操作');
  return operations[method](...args);
}
