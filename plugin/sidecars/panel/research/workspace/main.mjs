import {readTextDocument,writeTextDocument} from '../../text-documents.mjs';
import {localFilePath} from '../../preview-files.mjs';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { basename, dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertToSessionPdf } from './office-com.mjs';
import { createPopoverManager } from './popover-manager.mjs';
import { createSmartResolver, extractPageHint } from './smart-resolver.mjs';

export { extractPageHint };

const HERE = dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);

const HOME_DIR = os.homedir();
const BRAIN_ROOT = join(HOME_DIR, '.gemini', 'antigravity', 'brain');
const DATA_ROOT=process.env.AGCF_RESEARCH_DATA_DIR||join(HOME_DIR,'.gemini','antigravity','sidecar_data','antigravity-core-fixes-panel');
const PDF_DATA_DIR=join(DATA_ROOT,'pdf');
const DOC_DATA_DIR=join(DATA_ROOT,'documents');
const WF_DATA_DIR=join(DATA_ROOT,'workspace');
const WF_RECENT_EXT_FILE = join(WF_DATA_DIR, 'recent-external.json');
const WF_SESSION_FILE = join(WF_DATA_DIR, 'workbench-session.json');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  '.cache',
  '.system_generated',
  '.user_uploaded',
  '.user_uploaded_hd',
]);

const BLOCKED_OPEN_EXTS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.msi',
  '.com',
  '.scr',
  '.pif',
  '.js',
  '.jse',
  '.wsf',
  '.hta',
]);

const OFFICE_EXTS = new Set(['.docx', '.xlsx', '.xls', '.csv', '.pptx']);
const LEGACY_OFFICE_EXTS = new Set(['.doc', '.ppt']);
const MEDIA_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.mp4', '.webm', '.mp3', '.wav', '.ogg', '.m4a']);
const DOC_PREVIEW_EXTS = new Set([...OFFICE_EXTS, ...MEDIA_EXTS]);
const allowedHtmlBases = new Set();

const HTML_ASSET_MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3':'audio/mpeg',
  '.wav':'audio/wav',
  '.ogg':'audio/ogg',
  '.m4a':'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const MIME_MAP = {
  '.mp4':'video/mp4', '.webm':'video/webm', '.mp3':'audio/mpeg', '.wav':'audio/wav', '.ogg':'audio/ogg', '.m4a':'audio/mp4',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv; charset=utf-8',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

const MAX_DIR_ENTRIES = 500;
const MAX_SEARCH_PER_ROOT = 300;
const MAX_SEARCH_DEPTH = 6;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const UUID_DIR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getPdfApiHandler(){
 const {researchRpc}=await import('../../research-api.mjs');
 return (route,method,data)=>researchRpc({route,method,data});
}

export function classifyFileViewKind(filePathOrExt) {
  const ext = filePathOrExt.startsWith('.') ? filePathOrExt.toLowerCase() : extname(String(filePathOrExt || '')).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (LEGACY_OFFICE_EXTS.has(ext)) return 'legacy-office';
  if (OFFICE_EXTS.has(ext)) return 'office';
  if (MEDIA_EXTS.has(ext)) return 'media';
  if (ext === '.md' || ext === '.markdown' || ext === '.mdx') return 'markdown';
  if (ext === '.html' || ext === '.htm') return 'html';
  return 'text';
}

export function extractLineHint(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return 0;
  const m = rawInput.match(/#L(\d+)(?:-L?\d+)?/i);
  return m ? Math.max(0, Number(m[1]) || 0) : 0;
}

export function normalizeFsPath(uriOrPath) {
  if (!uriOrPath || typeof uriOrPath !== 'string') return '';
  let raw = uriOrPath.trim();
  if (!raw) return '';
  if (raw.toLowerCase().startsWith('file://')) {
    const cleanUri = raw.split('#')[0].split('?')[0].replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
    try {
      raw = fileURLToPath(cleanUri);
    } catch {
      raw = cleanUri.replace(/^file:\/\/\/?/i, '');
      try {
        raw = decodeURIComponent(raw);
      } catch {}
    }
  } else {
    raw = raw.replace(/#L\d+(?:-L?\d+)?$/i, '');
  }
  if (/^\/[A-Za-z]:/.test(raw)) {
    raw = raw.slice(1);
  }
  return resolve(raw);
}

export function parseLocalPathInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  // A literal file name can contain the same suffix as a line reference.
  if (!/^file:/i.test(rawInput)) {
    try {
      const literalPath = localFilePath(rawInput);
      if (existsSync(literalPath)) return literalPath;
    } catch {}
  }
  let text = rawInput.trim();
  if (!text) return '';
  const mdMatch = text.match(/\[[^\]]*\]\((file:\/\/\/[^)]+)\)/i);
  if (mdMatch) {
    text = mdMatch[1].trim();
  } else {
    const hrefMatch = text.match(/\bhref\s*=\s*["'](file:\/\/\/[^"']+)["']/i);
    if (hrefMatch) text = hrefMatch[1].replace(/&amp;/g, '&').trim();
  }
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim();
  }
  return normalizeFsPath(text);
}

function normalizeCompareKey(fsPath) {
  const r = resolve(fsPath);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function isPathInsideRoot(targetPath, rootPath) {
  const cmpTarget = normalizeCompareKey(targetPath);
  const cmpRoot = normalizeCompareKey(rootPath);
  const prefix = cmpRoot.endsWith(sep) ? cmpRoot : `${cmpRoot}${sep}`;
  return cmpTarget === cmpRoot || cmpTarget.startsWith(prefix);
}

function isAllowedTreePath(targetPath, workspaceRoots) {
  if (!targetPath || !existsSync(targetPath)) return false;
  if (Array.isArray(workspaceRoots) && workspaceRoots.some((r) => isPathInsideRoot(targetPath, r))) {
    return true;
  }
  if (existsSync(BRAIN_ROOT) && isPathInsideRoot(targetPath, BRAIN_ROOT)) {
    return true;
  }
  return false;
}

// The native open action authorizes this file in its conversation only.
const nativeTextPaths = new Map();
export function rememberNativeTextPath(conversationId, path) {
  if (!conversationId || !path) return;
  try {
    const target = realpathSync(path);
    if (!statSync(target).isFile()) return;
    const key = JSON.stringify([conversationId, normalizeCompareKey(path)]);
    nativeTextPaths.delete(key);
    nativeTextPaths.set(key, target);
    if (nativeTextPaths.size > 256) nativeTextPaths.delete(nativeTextPaths.keys().next().value);
  } catch {}
}

function writableTextPath(path, workspaceRoots, conversationId) {
  const target = realpathSync(path);
  const key = JSON.stringify([conversationId, normalizeCompareKey(path)]);
  if (conversationId && nativeTextPaths.get(key) === target) return target;
  const roots = [...workspaceRoots, BRAIN_ROOT];
  const allowed = roots.some(root => {
    try { return isPathInsideRoot(target, realpathSync(root)); }
    catch { return false; }
  });
  return allowed ? target : null;
}

function parseWorkspaceListParam(data) {
  const list = [];
  if (Array.isArray(data?.workspaceUris)) {
    list.push(...data.workspaceUris);
  } else if (typeof data?.workspaceUris === 'string' && data.workspaceUris.trim()) {
    const raw = data.workspaceUris.trim();
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list.push(...parsed);
      } catch {
        list.push(raw);
      }
    } else {
      list.push(...raw.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean));
    }
  }
  for (const single of [data?.workspaceUri, data?.workspace]) {
    if (typeof single === 'string' && single.trim()) list.push(single.trim());
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const fsPath = parseLocalPathInput(item);
    if (!fsPath || !existsSync(fsPath)) continue;
    try {
      if (!statSync(fsPath).isDirectory()) continue;
    } catch {
      continue;
    }
    const key = normalizeCompareKey(fsPath);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fsPath);
  }
  return out;
}

function readJsonArraySafe(filePath) {
  try {
    if (!existsSync(filePath)) return [];
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.path === 'string' && existsSync(x.path)) : [];
  } catch {
    return [];
  }
}

function writeJsonArrayCapped(filePath, entry, cap = 30) {
  mkdirSync(dirname(filePath), { recursive: true });
  const existing = readJsonArraySafe(filePath);
  const cmp = normalizeCompareKey(entry.path);
  const next = [entry, ...existing.filter((x) => normalizeCompareKey(x.path) !== cmp)].slice(0, cap);
  writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function isExplicitlyRegisteredExternal(targetPath) {
  const key = normalizeCompareKey(targetPath);
  try {
    const docEvPath = join(DOC_DATA_DIR, 'open-event.json');
    if (existsSync(docEvPath)) {
      const ev = JSON.parse(readFileSync(docEvPath, 'utf8'));
      if (ev?.file?.path && normalizeCompareKey(ev.file.path) === key) return true;
    }
  } catch {}
  try {
    const pdfEvPath = join(PDF_DATA_DIR, 'open-event.json');
    if (existsSync(pdfEvPath)) {
      const ev = JSON.parse(readFileSync(pdfEvPath, 'utf8'));
      if (ev?.pdfPath && normalizeCompareKey(ev.pdfPath) === key) return true;
    }
  } catch {}
  for (const listFile of [
    join(DOC_DATA_DIR, 'recent-files.json'),
    join(PDF_DATA_DIR, 'recent-pdfs.json'),
    WF_RECENT_EXT_FILE,
  ]) {
    if (readJsonArraySafe(listFile).some((x) => normalizeCompareKey(x.path) === key)) {
      return true;
    }
  }
  return false;
}

export function listRecentBrainRoots(limit = 6) {
  if (!existsSync(BRAIN_ROOT)) return [];
  const maxItems = Math.min(20, Math.max(1, Number(limit) || 6));
  const candidates = [];
  try {
    for (const ent of readdirSync(BRAIN_ROOT, { withFileTypes: true })) {
      if (!ent.isDirectory() || !UUID_DIR_RE.test(ent.name)) continue;
      const full = join(BRAIN_ROOT, ent.name);
      try {
        const st = statSync(full);
        const children = readdirSync(full, { withFileTypes: true });
        const hasVisibleContent = children.some(
          (c) => !SKIP_DIRS.has(c.name) && (c.name === 'scratch' || !c.name.startsWith('.'))
        );
        if (!hasVisibleContent) continue;
        candidates.push({
          root: full,
          name: `Artifacts · ${ent.name.slice(0, 8)}`,
          id: ent.name,
          kind: 'artifact',
          mtimeMs: Math.round(st.mtimeMs),
        });
      } catch {}
    }
  } catch {}
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.slice(0, maxItems);
}

export function listDirectoryEntries(dirPath, rootDir) {
  const rawEntries = readdirSync(dirPath, { withFileTypes: true });
  const dirs = [];
  const files = [];

  for (const ent of rawEntries) {
    if (ent.name.startsWith('~$')) continue;
    const full = join(dirPath, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      try {
        const st = statSync(full);
        dirs.push({
          name: ent.name,
          path: full,
          root: rootDir || dirPath,
          relPath: rootDir ? relative(rootDir, full).replace(/\\/g, '/') : ent.name,
          isDir: true,
          ext: '',
          size: 0,
          mtimeMs: Math.round(st.mtimeMs),
          previewKind: '',
          viewKind: '',
        });
      } catch {}
    } else if (ent.isFile()) {
      const ext = extname(ent.name).toLowerCase();
      const viewKind = classifyFileViewKind(ext);
      const previewKind = viewKind === 'pdf' ? 'pdf' : (viewKind === 'office' || viewKind === 'media' ? 'doc' : viewKind);
      try {
        const st = statSync(full);
        files.push({
          name: ent.name,
          path: full,
          root: rootDir || dirPath,
          relPath: rootDir ? relative(rootDir, full).replace(/\\/g, '/') : ent.name,
          isDir: false,
          ext,
          size: st.size,
          mtimeMs: Math.round(st.mtimeMs),
          previewKind,
          viewKind,
        });
      } catch {}
    }
  }

  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  dirs.sort(byName);
  files.sort(byName);
  return [...dirs, ...files].slice(0, MAX_DIR_ENTRIES);
}

export function searchAcrossRoots(roots, query, limit = 120) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const maxTotal = Math.min(300, Math.max(1, Number(limit) || 120));
  const results = [];
  const seen = new Set();

  for (const item of Array.isArray(roots) ? roots : []) {
    const rootDir = item.root;
    if (!rootDir || !existsSync(rootDir)) continue;
    const perRoot = [];

    const walk = (dir, depth) => {
      if (depth > MAX_SEARCH_DEPTH || perRoot.length >= MAX_SEARCH_PER_ROOT) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (perRoot.length >= MAX_SEARCH_PER_ROOT) break;
        if (ent.name.startsWith('~$')) continue;
        const full = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (SKIP_DIRS.has(ent.name)) continue;
          walk(full, depth + 1);
        } else if (ent.isFile()) {
          const relPath = relative(rootDir, full).replace(/\\/g, '/');
          if (!ent.name.toLowerCase().includes(q) && !relPath.toLowerCase().includes(q)) continue;
          const key = normalizeCompareKey(full);
          if (seen.has(key)) continue;
          seen.add(key);
          const ext = extname(ent.name).toLowerCase();
          const viewKind = classifyFileViewKind(ext);
          const previewKind = viewKind === 'pdf' ? 'pdf' : (viewKind === 'office' || viewKind === 'media' ? 'doc' : viewKind);
          try {
            const st = statSync(full);
            perRoot.push({
              name: ent.name,
              path: full,
              root: rootDir,
              rootName: item.name,
              kind: item.kind,
              relPath,
              isDir: false,
              ext,
              size: st.size,
              mtimeMs: Math.round(st.mtimeMs),
              previewKind,
              viewKind,
            });
          } catch {}
        }
      }
    };

    walk(rootDir, 0);
    results.push(...perRoot);
  }

  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, maxTotal);
}

export function healMissingPath(missingPath, workspaceRoots = []) {
  if (!missingPath || existsSync(missingPath)) return '';
  const targetName = basename(missingPath);
  if (!targetName) return '';
  const targetLower = targetName.toLowerCase();

  const searchRoots = [];
  const seenRoots = new Set();
  const pushRoot = (dir) => {
    if (!dir) return;
    const resolved = resolve(dir);
    if (!existsSync(resolved)) return;
    const parsedRoot = resolve(resolved, '/');
    if (normalizeCompareKey(resolved) === normalizeCompareKey(parsedRoot)) return;
    try {
      if (!statSync(resolved).isDirectory()) return;
    } catch {
      return;
    }
    const k = normalizeCompareKey(resolved);
    if (seenRoots.has(k)) return;
    seenRoots.add(k);
    searchRoots.push(resolved);
  };

  // 1. Highest existing ancestor up to 4 levels
  let cur = dirname(resolve(missingPath));
  for (let up = 0; up < 4; up += 1) {
    if (existsSync(cur)) {
      pushRoot(cur);
      break;
    }
    const parent = dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }

  // 2. Active workspaces + recent brain artifact dirs
  if (Array.isArray(workspaceRoots)) {
    for (const r of workspaceRoots) pushRoot(r);
  }
  for (const art of listRecentBrainRoots(4)) {
    pushRoot(art.root);
  }

  const hits = [];
  for (const rootDir of searchRoots) {
    let visited = 0;
    const walk = (dir, depth) => {
      if (depth > 4 || visited >= 1500) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (visited >= 1500) break;
        visited += 1;
        if (ent.name.startsWith('~$')) continue;
        const full = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (!SKIP_DIRS.has(ent.name)) walk(full, depth + 1);
        } else if (ent.isFile() && ent.name.toLowerCase() === targetLower) {
          try {
            const st = statSync(full);
            hits.push({ path: full, mtimeMs: st.mtimeMs });
          } catch {}
        }
      }
    };
    walk(rootDir, 0);
    if (hits.length > 0) break;
  }

  if (!hits.length) return '';
  hits.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return hits[0].path;
}

const CHAT_LINK_TAIL_BYTES = 1048576;
const CHAT_MD_LINK_RE = /\[([^\]\r\n\\]{1,140})\]\((file:\/\/\/[^)\s\\]{3,600})\)/g;
const convScanCache = new Map(); // `${cid}|${wantTranscript}|${wantArtifacts}|${capBytes}` -> { tSize, tMtimeMs, mdSig, rawItems }
const scanLinksResultCache = new Map(); // resKey -> { ts, value }

export function scanRecentChatLinks({ workspaceRoots = [], maxConversations = 12, maxLinks = 40, tailBytes = CHAT_LINK_TAIL_BYTES, source = 'all', bypassResultCache = false } = {}) {
  if (!existsSync(BRAIN_ROOT)) return { links: [], aliases: [] };
  const capBytes = Math.min(8 * 1024 * 1024, Math.max(65536, Number(tailBytes) || CHAT_LINK_TAIL_BYTES));
  const limit = Math.min(2000, Math.max(1, Number(maxLinks) || 40));
  const maxConv = Math.min(25, Math.max(1, Number(maxConversations) || 12));
  const wsKey = Array.isArray(workspaceRoots) ? workspaceRoots.map((r) => normalizeCompareKey(r)).sort().join('|') : '';
  const resKey = `${wsKey}|${maxConv}|${limit}|${capBytes}|${source}`;
  const now = Date.now();
  const cachedRes = !bypassResultCache ? scanLinksResultCache.get(resKey) : null;
  if (cachedRes && now - cachedRes.ts < 10000) {
    return cachedRes.value;
  }

  const wantTranscript = source === 'all' || source === 'transcript';
  const wantArtifacts = source === 'all' || source === 'artifacts';
  const convFiles = [];
  try {
    for (const ent of readdirSync(BRAIN_ROOT, { withFileTypes: true })) {
      if (!ent.isDirectory() || !UUID_DIR_RE.test(ent.name)) continue;
      const cidDir = join(BRAIN_ROOT, ent.name);
      const tPath = join(cidDir, '.system_generated', 'logs', 'transcript.jsonl');
      let size = 0;
      let mtimeMs = 0;
      try {
        const st = statSync(tPath);
        if (st.isFile() && st.size > 0) {
          size = st.size;
          mtimeMs = Math.round(st.mtimeMs);
        }
      } catch {}
      if (!mtimeMs) {
        try {
          const cst = statSync(cidDir);
          mtimeMs = Math.round(cst.mtimeMs);
        } catch {}
      }
      if (size > 0 || wantArtifacts) {
        convFiles.push({ cid: ent.name, cidDir, path: tPath, size, mtimeMs });
      }
    }
  } catch {}

  convFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const topConvs = convFiles.slice(0, Math.min(25, Math.max(1, Number(maxConversations) || 12)));
  const perConv = [];

  for (let convIdx = 0; convIdx < topConvs.length; convIdx += 1) {
    const conv = topConvs[convIdx];

    let mdFiles = [];
    let mdSig = '';
    if (wantArtifacts && convIdx < 4 && existsSync(conv.cidDir)) {
      try {
        mdFiles = readdirSync(conv.cidDir, { withFileTypes: true })
          .filter((ent) => ent.isFile() && /\.mdx?$/i.test(ent.name))
          .map((ent) => {
            const p = join(conv.cidDir, ent.name);
            const st = statSync(p);
            return { name: ent.name, path: p, size: st.size, mtimeMs: Math.round(st.mtimeMs) };
          })
          .filter((f) => f.size > 0 && f.size <= 512 * 1024)
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 12);
        mdSig = mdFiles.map((f) => `${f.name}:${f.size}:${f.mtimeMs}`).join('|');
      } catch {
        mdFiles = [];
        mdSig = '';
      }
    }

    const cacheKey = `${conv.cid}|${wantTranscript}|${wantArtifacts && convIdx < 4}|${capBytes}`;
    const cached = convScanCache.get(cacheKey);
    let rawItems = null;

    if (cached && cached.tSize === conv.size && cached.tMtimeMs === conv.mtimeMs && cached.mdSig === mdSig) {
      rawItems = cached.rawItems;
    } else {
      rawItems = [];
      const seenInConv = new Set();

      const pushMatches = (rawMatches, sourceKind, sourceFile = '') => {
        for (let i = rawMatches.length - 1; i >= 0; i -= 1) {
          const { label: rawLabel, uri } = rawMatches[i];
          const label = String(rawLabel || '').trim();
          if (!label) continue;
          const line = extractLineHint(uri);
          const fsPath = parseLocalPathInput(uri);
          if (!fsPath || !existsSync(fsPath)) continue;

          let st;
          try {
            st = statSync(fsPath);
          } catch {
            continue;
          }
          const isDir = st.isDirectory();
          const cmpPair = `${normalizeCompareKey(fsPath)}|${label.toLowerCase()}`;
          if (seenInConv.has(cmpPair)) continue;
          seenInConv.add(cmpPair);

          const ext = isDir ? '' : extname(fsPath).toLowerCase();
          const viewKind = isDir ? '' : classifyFileViewKind(ext);
          rawItems.push({
            label,
            path: fsPath,
            name: basename(fsPath),
            ext,
            viewKind,
            isDir,
            size: isDir ? 0 : st.size,
            line,
            conversationId: conv.cid,
            mtimeMs: conv.mtimeMs,
            sourceKind,
            sourceFile,
          });
        }
      };

      if (wantTranscript && conv.size > 0 && existsSync(conv.path)) {
        let text = '';
        let fd = null;
        try {
          const readLen = Math.min(conv.size, capBytes);
          const offset = Math.max(0, conv.size - readLen);
          const buf = Buffer.alloc(readLen);
          fd = openSync(conv.path, 'r');
          readSync(fd, buf, 0, readLen, offset);
          text = buf.toString('utf8');
        } catch {
          text = '';
        } finally {
          if (fd !== null) {
            try { closeSync(fd); } catch {}
          }
        }
        if (text) {
          const rawMatches = [];
          CHAT_MD_LINK_RE.lastIndex = 0;
          let m;
          while ((m = CHAT_MD_LINK_RE.exec(text)) !== null) {
            rawMatches.push({ label: m[1], uri: m[2] });
          }
          pushMatches(rawMatches, 'transcript', '');
        }
      }

      for (const mdFile of mdFiles) {
        try {
          const mdText = readFileSync(mdFile.path, 'utf8');
          const rawMatches = [];
          CHAT_MD_LINK_RE.lastIndex = 0;
          let m;
          while ((m = CHAT_MD_LINK_RE.exec(mdText)) !== null) {
            rawMatches.push({ label: m[1], uri: m[2] });
          }
          pushMatches(rawMatches, 'artifact', mdFile.name);
        } catch {}
      }

      if (convScanCache.size > 120) convScanCache.clear();
      convScanCache.set(cacheKey, {
        tSize: conv.size,
        tMtimeMs: conv.mtimeMs,
        mdSig,
        rawItems,
      });
    }

    if (rawItems.length > 0) {
      let workspaceHits = 0;
      const convLinks = rawItems.map((item) => {
        const inWorkspace = Array.isArray(workspaceRoots) && workspaceRoots.some((r) => isPathInsideRoot(item.path, r));
        if (inWorkspace) workspaceHits += 1;
        return { ...item, inWorkspace };
      });
      perConv.push({
        cid: conv.cid,
        mtimeMs: conv.mtimeMs,
        workspaceHits,
        matchedConversation: workspaceHits > 0,
        items: convLinks,
      });
    }
  }

  perConv.sort((a, b) => {
    if (a.matchedConversation !== b.matchedConversation) return a.matchedConversation ? -1 : 1;
    if (b.workspaceHits !== a.workspaceHits && (a.workspaceHits > 0 || b.workspaceHits > 0)) {
      return b.workspaceHits - a.workspaceHits;
    }
    return b.mtimeMs - a.mtimeMs;
  });

  const byPath = new Map();
  const ordered = [];
  const aliases = [];
  const seenAlias = new Set();

  const addLinkItem = (conv, item, { allowNew = true } = {}) => {
    const k = normalizeCompareKey(item.path);
    const aliasEntry = {
      ...item,
      matchedConversation: conv.matchedConversation,
    };
    const ak = `${k}|${item.label.toLowerCase()}`;
    if (!seenAlias.has(ak)) {
      seenAlias.add(ak);
      aliases.push(aliasEntry);
    }
    let existing = byPath.get(k);
    if (!existing) {
      if (!allowNew || ordered.length >= limit) return false;
      existing = {
        ...item,
        aliases: [item.label],
        matchedConversation: conv.matchedConversation,
      };
      byPath.set(k, existing);
      ordered.push(existing);
      return true;
    }
    if (!existing.aliases.includes(item.label)) {
      existing.aliases.push(item.label);
    }
    return false;
  };

  // Pass 1: Guarantee recency quota across all scanned conversations so new non-workspace chats are not starved
  const byRecency = [...perConv].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const perConvQuota = Math.max(20, Math.floor(limit / Math.max(1, byRecency.length)));
  for (const conv of byRecency) {
    let convAdded = 0;
    for (const item of conv.items) {
      if (ordered.length >= limit || convAdded >= perConvQuota) break;
      if (addLinkItem(conv, item, { allowNew: true })) {
        convAdded += 1;
      }
    }
  }

  // Pass 2: Fill remaining capacity in workspace-matched priority order while merging aliases
  for (const conv of perConv) {
    for (const item of conv.items) {
      addLinkItem(conv, item, { allowNew: ordered.length < limit });
    }
  }

  const result = { links: ordered, aliases };
  if (scanLinksResultCache.size > 24) scanLinksResultCache.clear();
  scanLinksResultCache.set(resKey, { ts: Date.now(), value: result });
  return result;
}

export function resolveChatAlias(rawQuery, workspaceRoots = []) {
  const q = String(rawQuery || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/^[`"'“”‘’\[\(]+/, '')
    .replace(/[`"'“”‘’\]\)]+$/, '')
    .replace(/#L\d+(?:-L?\d+)?$/i, '')
    .replace(/:\d+(?::\d+)?$/, '')
    .trim();
  if (!q) return [];
  const qLower = q.toLowerCase();

  const stemOf = (n) => {
    const s = String(n || '');
    const dot = s.lastIndexOf('.');
    return dot > 0 ? s.slice(0, dot) : s;
  };

  const { links } = scanRecentChatLinks({ workspaceRoots, maxConversations: 15, maxLinks: 180, tailBytes: 2 * 1024 * 1024 });
  const ranked = [];

  for (const item of links) {
    const allLabels = Array.isArray(item.aliases) && item.aliases.length > 0 ? item.aliases : [item.label];
    const nameLower = item.name.toLowerCase();
    const stemLower = stemOf(item.name).toLowerCase();
    let bestTier = 99;
    let matchedLabel = item.label;

    for (const lbl of allLabels) {
      const lLower = lbl.toLowerCase();
      if (lLower === qLower) {
        bestTier = 0;
        matchedLabel = lbl;
        break;
      }
    }
    if (bestTier > 1 && (nameLower === qLower || stemLower === qLower)) {
      bestTier = 1;
    }
    if (bestTier > 2) {
      for (const lbl of allLabels) {
        const lLower = lbl.toLowerCase();
        if (lLower.includes(qLower) || (lLower.length >= 2 && qLower.includes(lLower))) {
          bestTier = 2;
          matchedLabel = lbl;
          break;
        }
      }
    }
    if (bestTier > 3 && nameLower.includes(qLower)) {
      bestTier = 3;
    }

    if (bestTier <= 3) {
      ranked.push({
        ...item,
        label: matchedLabel,
        tier: bestTier,
      });
    }
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.matchedConversation !== b.matchedConversation) return a.matchedConversation ? -1 : 1;
    return Number(b.mtimeMs || 0) - Number(a.mtimeMs || 0);
  });

  return ranked.slice(0, 12);
}

export function revealInExplorer(rawPath, { dryRun = false } = {}) {
  const targetPath = parseLocalPathInput(rawPath);
  if (!targetPath) return { ok: false, status: 400, error: 'path is required' };
  if (!existsSync(targetPath)) return { ok: false, status: 404, error: `File or directory not found: ${targetPath}` };
  if (dryRun) return { ok: true, dryRun: true, path: targetPath };

  const st = statSync(targetPath);
  if (process.platform === 'win32') {
    const args = st.isDirectory() ? [targetPath] : ['/select,', targetPath];
    spawn('explorer.exe', args, { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    const args = st.isDirectory() ? [targetPath] : ['-R', targetPath];
    spawn('open', args, { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [st.isDirectory() ? targetPath : dirname(targetPath)], { detached: true, stdio: 'ignore' }).unref();
  }
  return { ok: true, path: targetPath };
}

export async function openWithDefaultApp(rawPath, { dryRun = false } = {}) {
  let targetPath, resolvedPath;
  try {
    targetPath = localFilePath(rawPath);
    resolvedPath = realpathSync(targetPath);
    if (!statSync(resolvedPath).isFile()) {
      return { ok: false, status: 400, error: '请选择普通文件。' };
    }
  } catch (error) {
    const missing = error.code === 'ENOENT';
    return { ok: false, status: missing ? 404 : 400, error: missing ? '文件已移动或不存在。' : error.message };
  }
  if ([targetPath, resolvedPath].some(file => BLOCKED_OPEN_EXTS.has(extname(file).toLowerCase()))) {
    return { ok: false, status: 403, error: '此类型可能执行代码，请在系统中手动打开。' };
  }
  if (dryRun) return { ok: true, dryRun: true, path: targetPath };

  try {
    if (process.platform === 'win32') {
      await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
        '-Command', "Start-Process -FilePath $env:AGCF_DEFAULT_OPEN_PATH -ErrorAction Stop",
      ], { env: { ...process.env, AGCF_DEFAULT_OPEN_PATH: targetPath }, windowsHide: true, timeout: 10000 });
    } else {
      const command = process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
      await execFileAsync(command, [targetPath], { timeout: 10000 });
    }
    return { ok: true, path: targetPath };
  } catch {
    return { ok: false, status: 422, error: '系统未能打开此文件，请检查默认应用关联。' };
  }
}

export function pushToPreviewPlugin(rawPath, target) {
  const filePath = parseLocalPathInput(rawPath);
  if (!filePath) return { ok: false, status: 400, error: 'path is required' };
  if (!existsSync(filePath)) return { ok: false, status: 404, error: `File not found: ${filePath}` };
  const st = statSync(filePath);
  if (!st.isFile()) return { ok: false, status: 400, error: 'Target must be a file' };
  const ext = extname(filePath).toLowerCase();
  const normPath = normalize(filePath);

  if (target === 'pdf') {
    if (ext !== '.pdf') return { ok: false, status: 403, error: 'Target is not a .pdf file' };
    const entry = { path: normPath, name: basename(normPath), size: st.size, mtime: st.mtimeMs, openedAt: Date.now() };
    writeJsonArrayCapped(join(PDF_DATA_DIR, 'recent-pdfs.json'), entry);
    const event = { pdfPath: normPath, name: basename(normPath), page: 1, ts: Date.now() };
    writeFileSync(join(PDF_DATA_DIR, 'open-event.json'), JSON.stringify(event, null, 2), 'utf8');
    return { ok: true, target: 'pdf', event };
  }

  if (target === 'doc') {
    if (!DOC_PREVIEW_EXTS.has(ext)) {
      return { ok: false, status: 403, error: `Unsupported extension for Doc Previewer: ${ext || '(none)'}` };
    }
    const fileMeta = {
      path: normPath,
      name: basename(normPath),
      relPath: basename(normPath),
      workspaceName: '外部文件',
      ext,
      category: OFFICE_EXTS.has(ext) ? 'office' : 'media',
      size: st.size,
      mtimeMs: st.mtimeMs,
      external: true,
      openedAt: Date.now(),
    };
    writeJsonArrayCapped(join(DOC_DATA_DIR, 'recent-files.json'), fileMeta);
    const event = { file: fileMeta, ts: Date.now() };
    writeFileSync(join(DOC_DATA_DIR, 'open-event.json'), JSON.stringify(event, null, 2), 'utf8');
    return { ok: true, target: 'doc', event };
  }

  return { ok: false, status: 400, error: `Unknown target: ${target}` };
}

const openEventCache = new Map(); // filePath -> { mtimeMs, size, ev }

function readOpenEventSafe(filePath, pathAccessor, sinceTs = 0, maxAgeMs = 10 * 60 * 1000) {
  try {
    if (!existsSync(filePath)) {
      openEventCache.delete(filePath);
      return null;
    }
    const st = statSync(filePath);
    let ev = null;
    const cached = openEventCache.get(filePath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      ev = cached.ev;
    } else {
      ev = JSON.parse(readFileSync(filePath, 'utf8'));
      openEventCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, ev });
    }
    const since = Number(sinceTs || 0);
    if (!ev || !ev.ts || ev.ts <= since) return null;
    if (since === 0 && Date.now() - Number(ev.ts) > maxAgeMs) return null;
    const targetPath = pathAccessor(ev);
    if (!targetPath || !existsSync(targetPath)) return null;
    return ev;
  } catch {
    return null;
  }
}

function readHostThemeConfig() {
  const cfgPath = join(HOME_DIR, '.gemini', 'config', 'config.json');
  try {
    if (!existsSync(cfgPath)) return {};
    const text = readFileSync(cfgPath, 'utf8');
    if (text.length > 1024 * 1024) return {};
    const settings = JSON.parse(text.replace(/^\uFEFF/, ''))?.userSettings;
    if (!settings || typeof settings !== 'object') return {};

    const modeMap = {
      THEME_MODE_DARK: 'dark',
      THEME_MODE_LIGHT: 'light',
      THEME_MODE_SYSTEM: 'system',
      THEME_MODE_INHERIT: 'system',
      dark: 'dark',
      light: 'light',
      system: 'system',
    };
    const pickFont = (keys) => {
      for (const k of keys) {
        if (typeof settings[k] === 'string' && settings[k].trim()) return settings[k].trim();
        if (typeof settings.appearance?.[k] === 'string' && settings.appearance[k].trim()) {
          return settings.appearance[k].trim();
        }
      }
      return undefined;
    };
    const pickSeeds = (obj) => {
      if (!obj || typeof obj !== 'object') return undefined;
      const out = {};
      for (const k of ['primary', 'background', 'foregroundOverride']) {
        if (typeof obj[k] === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(obj[k])) {
          out[k] = obj[k];
        }
      }
      return Object.keys(out).length ? out : undefined;
    };

    return {
      mode: modeMap[settings.themeMode] || 'system',
      fontFamily: pickFont(['fontFamily', 'uiFontFamily', 'appearanceFont', 'appearanceFontFamily', 'customFontFamily', 'font']),
      monoFontFamily: pickFont(['monoFontFamily', 'editorFontFamily', 'codeFontFamily', 'monospaceFontFamily']),
      dark: pickSeeds(settings.customThemeSeedsDark),
      light: pickSeeds(settings.customThemeSeedsLight),
    };
  } catch {
    return {};
  }
}

const smartResolver = createSmartResolver({
  parseLocalPathInput,
  healMissingPath,
  scanRecentChatLinks,
  searchAcrossRoots,
  classifyFileViewKind,
  extractLineHint,
  listRecentBrainRoots,
});

function registerAndPublishPopoverOpen(msg) {
  const targetPath = parseLocalPathInput(msg?.path || '');
  if (!targetPath || !existsSync(targetPath)) return null;
  let st;
  try {
    st = statSync(targetPath);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }
  const ext = extname(targetPath).toLowerCase();
  const viewKind = classifyFileViewKind(ext);
  const normPath = normalize(targetPath);
  const fileMeta = {
    path: normPath,
    name: basename(normPath),
    relPath: basename(normPath),
    workspaceName: 'External',
    ext,
    category: (viewKind === 'office' || viewKind === 'legacy-office') ? 'office' : (viewKind === 'media' ? 'media' : viewKind),
    size: st.size,
    mtimeMs: Math.round(st.mtimeMs),
    mtime: st.mtimeMs,
    viewKind,
    external: true,
    openedAt: Date.now(),
  };

  if (viewKind === 'pdf') {
    writeJsonArrayCapped(join(PDF_DATA_DIR, 'recent-pdfs.json'), fileMeta);
  } else if (DOC_PREVIEW_EXTS.has(ext)) {
    writeJsonArrayCapped(join(DOC_DATA_DIR, 'recent-files.json'), fileMeta);
  } else {
    writeJsonArrayCapped(WF_RECENT_EXT_FILE, fileMeta);
  }

  mkdirSync(WF_DATA_DIR, { recursive: true });
  const ev = {
    path: normPath,
    name: basename(normPath),
    line: Math.max(0, Number(msg?.line || 0) || 0),
    page: Math.max(0, Number(msg?.page || 0) || 0),
    ts: Date.now(),
  };
  writeFileSync(join(WF_DATA_DIR, 'popover-open-event.json'), JSON.stringify(ev, null, 2), 'utf8');
  return ev;
}

const MAX_SESSION_BYTES = 512 * 1024;
const SESSION_VIEW_STATE_KEYS = new Set([
  'scrollTop',
  'scrollLeft',
  'pdfScrollTop',
  'pdfScrollLeft',
  'mediaMode',
  'mediaZoom',
  'docxZoom',
  'sheetName',
  'slideIndex',
  'textMode',
  'tocOpen',
  'expandedTables',
  'expandedMermaids',
]);

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeSessionTab(raw, { filterMissingFiles = false } = {}) {
  if (!raw || typeof raw !== 'object' || raw.isMemory) return null;
  const p = typeof raw.path === 'string' ? raw.path.trim() : '';
  if (!p) return null;
  if (filterMissingFiles) {
    try {
      if (!existsSync(p) || !statSync(p).isFile()) return null;
    } catch {
      return null;
    }
  }
  const name = (typeof raw.name === 'string' && raw.name.trim()) ? raw.name.trim() : basename(p) || 'File';
  const ext = (typeof raw.ext === 'string' && raw.ext.trim()) ? raw.ext.trim().toLowerCase() : extname(name).toLowerCase();
  const allowedTextModes = new Set(['rendered', 'preview', 'source', 'edit']);
  return {
    path: p,
    name,
    relPath: (typeof raw.relPath === 'string' && raw.relPath.trim()) ? raw.relPath.trim() : name,
    ext,
    viewKind: (typeof raw.viewKind === 'string' && raw.viewKind.trim()) ? raw.viewKind.trim() : classifyFileViewKind(ext || p),
    size: Number.isFinite(Number(raw.size)) && Number(raw.size) >= 0 ? Number(raw.size) : 0,
    pinned: Boolean(raw.pinned),
    wrapLines: Boolean(raw.wrapLines),
    textMode: allowedTextModes.has(raw.textMode) ? raw.textMode : undefined,
  };
}

function sanitizeSessionPane(rawPane, { filterMissingFiles = false } = {}) {
  const srcTabs = Array.isArray(rawPane?.openTabs) ? rawPane.openTabs : [];
  const seen = new Set();
  const pinnedTabs = [];
  const regularTabs = [];
  for (const item of srcTabs) {
    const clean = sanitizeSessionTab(item, { filterMissingFiles });
    if (!clean) continue;
    const key = normalizeCompareKey(clean.path);
    if (seen.has(key)) continue;
    seen.add(key);
    if (clean.pinned) pinnedTabs.push(clean);
    else regularTabs.push(clean);
    if (pinnedTabs.length + regularTabs.length >= 12) break;
  }
  const openTabs = [...pinnedTabs, ...regularTabs].slice(0, 12);
  let activeTabPath = typeof rawPane?.activeTabPath === 'string' ? rawPane.activeTabPath.trim() : '';
  if (activeTabPath) {
    const activeKey = normalizeCompareKey(activeTabPath);
    const matched = openTabs.find((t) => normalizeCompareKey(t.path) === activeKey);
    activeTabPath = matched ? matched.path : (openTabs[0]?.path || '');
  } else {
    activeTabPath = openTabs[0]?.path || '';
  }
  return { activeTabPath, openTabs };
}

function sanitizeSessionViewStates(rawStates) {
  const out = {};
  if (!rawStates || typeof rawStates !== 'object' || Array.isArray(rawStates)) return out;
  let count = 0;
  for (const [k, raw] of Object.entries(rawStates)) {
    if (count >= 40) break;
    if (typeof k !== 'string' || !k || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = {};
    for (const [field, val] of Object.entries(raw)) {
      if (!SESSION_VIEW_STATE_KEYS.has(field)) continue;
      if (field === 'mediaMode') {
        if (val === 'fit' || val === 'manual') entry.mediaMode = val;
      } else if (field === 'textMode') {
        if (val === 'rendered' || val === 'preview' || val === 'source' || val === 'edit') entry.textMode = val;
      } else if (field === 'sheetName') {
        if (typeof val === 'string' && val) entry.sheetName = val.slice(0, 120);
      } else if (field === 'tocOpen') {
        if (typeof val === 'boolean') entry.tocOpen = val;
      } else if (field === 'expandedTables' || field === 'expandedMermaids') {
        if (Array.isArray(val)) {
          entry[field] = val.filter((n) => Number.isInteger(n) && n >= 0).slice(0, 64);
        }
      } else {
        const num = Number(val);
        if (Number.isFinite(num) && num >= 0) entry[field] = num;
      }
    }
    if (Object.keys(entry).length > 0) {
      out[k] = entry;
      count += 1;
    }
  }
  return out;
}

export function sanitizeSessionPayload(raw, { filterMissingFiles = false } = {}) {
  const rawLayout = raw?.layout && typeof raw.layout === 'object' ? raw.layout : {};
  const rawUi = raw?.ui && typeof raw.ui === 'object' ? raw.ui : {};
  const rawPanes = raw?.panes && typeof raw.panes === 'object' ? raw.panes : {};

  const VALID_SPLIT_MODES = ['none', 'h', 'v', 'left-2r', 'right-2l', 'top-2b', 'bottom-2t', 'cols-3', 'rows-3', 'grid-2x2'];
  const splitMode = VALID_SPLIT_MODES.includes(rawLayout.splitMode) ? rawLayout.splitMode : 'none';
  const visiblePaneIds = splitMode === 'none'
    ? ['a']
    : (splitMode === 'h' || splitMode === 'v')
      ? ['a', 'b']
      : (splitMode === 'grid-2x2')
        ? ['a', 'b', 'c', 'd']
        : ['a', 'b', 'c'];

  const layout = {
    treeSide: rawLayout.treeSide === 'left' ? 'left' : 'right',
    treeWidth: clampNumber(rawLayout.treeWidth, 170, 560, 276),
    treeCollapsed: Boolean(rawLayout.treeCollapsed),
    splitMode,
    splitRatio: clampNumber(rawLayout.splitRatio, 15, 85, 50),
    splitRatioSub: clampNumber(rawLayout.splitRatioSub, 15, 85, 50),
    tabWrap: Boolean(rawLayout.tabWrap),
  };

  const expandedDirs = Array.isArray(rawUi.expandedDirs)
    ? Array.from(new Set(rawUi.expandedDirs.filter((d) => typeof d === 'string' && d.trim()).map((d) => d.trim()))).slice(0, 120)
    : [];

  const mdFontSize = Math.round(clampNumber(rawUi.mdFontSize, 11.5, 17, 14) * 2) / 2;
  const ui = {
    activePaneId: visiblePaneIds.includes(rawUi.activePaneId) ? rawUi.activePaneId : 'a',
    scope: ['all', 'chat', 'workspaces', 'artifacts'].includes(rawUi.scope) ? rawUi.scope : 'all',
    chatSource: ['all', 'transcript', 'artifacts'].includes(rawUi.chatSource) ? rawUi.chatSource : 'all',
    chatSectionCollapsed: Boolean(rawUi.chatSectionCollapsed),
    autoFollow: Boolean(rawUi.autoFollow),
    mdFontSize,
    mdMaxWidth: Boolean(rawUi.mdMaxWidth),
    expandedDirs,
  };

  const panes = {
    a: sanitizeSessionPane(rawPanes.a, { filterMissingFiles }),
    b: sanitizeSessionPane(rawPanes.b, { filterMissingFiles }),
    c: sanitizeSessionPane(rawPanes.c, { filterMissingFiles }),
    d: sanitizeSessionPane(rawPanes.d, { filterMissingFiles }),
  };

  return {
    version: 1,
    updatedAt: Number.isFinite(Number(raw?.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : Date.now(),
    layout,
    ui,
    panes,
    viewStates: sanitizeSessionViewStates(raw?.viewStates),
  };
}

export function readWorkbenchSession(sessionFile = WF_SESSION_FILE) {
  try {
    if (!existsSync(sessionFile)) return { exists: false, session: null };
    const text = readFileSync(sessionFile, 'utf8');
    if (!text || text.length > MAX_SESSION_BYTES) return { exists: false, session: null };
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: false, session: null };
    }
    return {
      exists: true,
      session: sanitizeSessionPayload(parsed, { filterMissingFiles: true }),
    };
  } catch {
    return { exists: false, session: null };
  }
}

export function writeWorkbenchSession(payload, sessionFile = WF_SESSION_FILE) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid session payload');
  }
  const clean = sanitizeSessionPayload(payload, { filterMissingFiles: false });
  clean.updatedAt = Date.now();
  const serialized = JSON.stringify(clean, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_SESSION_BYTES) {
    throw new Error('Session payload exceeds 512 KB limit');
  }
  mkdirSync(dirname(sessionFile), { recursive: true });
  const tmpFile = `${sessionFile}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpFile, serialized, 'utf8');
  renameSync(tmpFile, sessionFile);
  return { ok: true, updatedAt: clean.updatedAt };
}

const popoverManager = createPopoverManager({
  dataDir: WF_DATA_DIR,
  resolver: smartResolver,
  getHostThemeMode: () => readHostThemeConfig()?.mode || 'light',
  onOpenFile: (msg) => registerAndPublishPopoverOpen(msg),
});

async function handleWfApiRoute(route, method, data = {}, ctx = {}) {
  const sessionFile = ctx?.sessionFile || WF_SESSION_FILE;
  if (route === '/api/wf/health') {
    return { status: 200, json: { ok: true, plugin: 'antigravity-core-fixes-panel', version: '2.0.0' } };
  }

  if (route === '/api/wf/session' && method === 'GET') {
    return { status: 200, json: { ok: true, ...readWorkbenchSession(sessionFile) } };
  }

  if (route === '/api/wf/session' && method === 'POST') {
    const saved = writeWorkbenchSession(data, sessionFile);
    return { status: 200, json: saved };
  }

  if (route === '/api/wf/host-theme' || route === '/api/host-theme') {
    return { status: 200, json: readHostThemeConfig() };
  }

  if (route === '/api/wf/roots' || route === '/api/roots') {
    const wsPaths = parseWorkspaceListParam(data);
    popoverManager.setWorkspaceRoots(wsPaths);
    const workspaces = wsPaths.map((r) => ({ root: r, name: basename(r), kind: 'workspace' }));
    const artifacts = listRecentBrainRoots(Number(data?.artifactLimit || 6));
    return { status: 200, json: { workspaces, artifacts } };
  }

  if (route === '/api/wf/dir' || route === '/api/dir') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetDir = parseLocalPathInput(data?.path || '');
    const rootDir = parseLocalPathInput(data?.root || '') || targetDir;
    if (!targetDir) return { status: 400, json: { error: 'path is required' } };
    if (!isAllowedTreePath(targetDir, wsRoots)) {
      return { status: 403, json: { error: 'Access denied: directory is outside active workspaces and brain root' } };
    }
    const st = statSync(targetDir);
    if (!st.isDirectory()) return { status: 400, json: { error: 'Target is not a directory' } };
    return { status: 200, json: { path: targetDir, entries: listDirectoryEntries(targetDir, rootDir) } };
  }

  if (route === '/api/wf/breadcrumb-dir') {
    let rawPath = String(data?.path || '').trim();
    if (/^[A-Za-z]:$/.test(rawPath)) rawPath += '\\';
    const parsed = parseLocalPathInput(rawPath) || (rawPath ? resolve(rawPath) : '');
    if (!parsed) return { status: 400, json: { error: 'path is required' } };
    if (!existsSync(parsed)) return { status: 404, json: { error: 'Directory not found' } };
    const st = statSync(parsed);
    if (!st.isDirectory()) return { status: 400, json: { error: 'Target is not a directory' } };
    let entries = [];
    try {
      entries = listDirectoryEntries(parsed, parsed);
    } catch {
      entries = [];
    }
    const parent = dirname(parsed);
    const parentPath = parent && normalizeCompareKey(parent) !== normalizeCompareKey(parsed) ? parent : '';
    return { status: 200, json: { path: parsed, parentPath, entries: entries.slice(0, 500) } };
  }

  if (route === '/api/wf/search' || route === '/api/search') {
    const scope = String(data?.scope || 'all');
    const wsPaths = parseWorkspaceListParam(data).map((r) => ({ root: r, name: basename(r), kind: 'workspace' }));
    const artPaths = listRecentBrainRoots(6);
    let roots = [];
    if (scope === 'workspaces') roots = wsPaths;
    else if (scope === 'artifacts') roots = artPaths;
    else roots = [...wsPaths, ...artPaths];
    const results = searchAcrossRoots(roots, String(data?.q || ''), Number(data?.limit || 120));
    return { status: 200, json: { results } };
  }

  if (route === '/api/wf/read-text') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetPath = parseLocalPathInput(data?.path || '');
    if (!targetPath) return { status: 400, json: { ok: false, error: 'path is required' } };
    if (!existsSync(targetPath)) return { status: 404, json: { ok: false, error: 'File not found' } };
    const inTree = isAllowedTreePath(targetPath, wsRoots);
    const writablePath = writableTextPath(targetPath, wsRoots, ctx.conversationId);
    if (!inTree && !writablePath && !isExplicitlyRegisteredExternal(targetPath)) {
      return { status: 403, json: { ok: false, error: 'Access denied: file is outside active workspaces' } };
    }
    try {
      return {status:200,json:{...await readTextDocument(targetPath),writable:Boolean(writablePath)}};
    } catch (error) {
      if (error.status !== 413 && error.status !== 415) throw error;
      const info = statSync(targetPath);
      return { status: error.status, json: {
        ok: false, error: error.message, name: basename(targetPath), ext: extname(targetPath),
        size: info.size, mtimeMs: info.mtimeMs, isOversized: error.status === 413,
      } };
    }
  }

  if (route === '/api/wf/write-text' && method === 'POST') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetPath = parseLocalPathInput(data?.path || '');
    if (!targetPath) return { status: 400, json: { ok: false, error: 'path is required' } };
    if (!existsSync(targetPath)) return { status: 404, json: { ok: false, error: 'File not found' } };
    const writablePath = writableTextPath(targetPath, wsRoots, ctx.conversationId);
    if (!writablePath) {
      return { status: 403, json: { ok: false, error: '请在反重力中打开此文件，再点「在 Core Fixes 打开」，或将文件所在目录添加到工作台。' } };
    }
    return {status:200,json:await writeTextDocument({...data,path:writablePath})};
  }

  if (route === '/api/wf/file') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetPath = parseLocalPathInput(data?.path || data?.filePath || '');
    if (!targetPath) return { status: 400, json: { error: 'path is required' } };
    const ext = extname(targetPath).toLowerCase();
    if (!DOC_PREVIEW_EXTS.has(ext)) {
      return { status: 403, json: { error: `Unsupported file extension: ${ext || '(none)'}` } };
    }
    const inTree = isAllowedTreePath(targetPath, wsRoots);
    if (!inTree && !isExplicitlyRegisteredExternal(targetPath)) {
      return { status: 403, json: { error: 'Access denied: file is outside active workspaces' } };
    }
    if (!existsSync(targetPath)) return { status: 404, json: { error: 'File not found' } };
    const st = statSync(targetPath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) {
      return { status: 413, json: { error: 'File exceeds 50 MB limit or is not a file' } };
    }
    return {
      status: 200,
      contentType: MIME_MAP[ext] || 'application/octet-stream',
      body: readFileSync(targetPath),
    };
  }

  if (route === '/api/wf/stat') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetPath = parseLocalPathInput(data?.path || data?.filePath || '');
    if (!targetPath) return { status: 400, json: { ok: false, error: 'path is required' } };
    const inTree = isAllowedTreePath(targetPath, wsRoots);
    if (!inTree && !isExplicitlyRegisteredExternal(targetPath)) {
      return { status: 403, json: { ok: false, error: 'Access denied: file is outside active workspaces' } };
    }
    if (!existsSync(targetPath)) {
      return { status: 200, json: { ok: true, exists: false } };
    }
    const st = statSync(targetPath);
    return {
      status: 200,
      json: {
        ok: true,
        exists: true,
        isFile: st.isFile(),
        mtimeMs: Math.round(st.mtimeMs),
        size: st.size,
      },
    };
  }

  if (route === '/api/wf/open-local' && method === 'POST') {
    const wsRoots = parseWorkspaceListParam(data);
    const rawInput = data?.path || data?.filePath || '';
    const nativeHandoff = data?.nativeHandoff === true;
    const line = nativeHandoff
      ? (Number.isSafeInteger(data.line) && data.line > 0 ? data.line : 0)
      : extractLineHint(rawInput);
    let targetPath;
    try {
      targetPath = nativeHandoff ? localFilePath(rawInput) : parseLocalPathInput(rawInput);
    } catch (error) {
      return { status: 400, json: { ok: false, error: error.message } };
    }
    let healedFrom = '';
    if (!targetPath) return { status: 400, json: { ok: false, error: 'path is required' } };
    if (!existsSync(targetPath)) {
      const healed = nativeHandoff ? null : healMissingPath(targetPath, wsRoots);
      if (healed && existsSync(healed)) {
        healedFrom = targetPath;
        targetPath = healed;
      } else {
        return { status: 404, json: { ok: false, error: `File not found: ${targetPath}` } };
      }
    }
    const st = statSync(targetPath);
    if (!st.isFile()) return { status: 400, json: { ok: false, error: 'Target is not a file' } };

    const ext = extname(targetPath).toLowerCase();
    const viewKind = classifyFileViewKind(ext);
    const fileMeta = {
      path: normalize(targetPath),
      name: basename(targetPath),
      relPath: basename(targetPath),
      workspaceName: 'External',
      ext,
      category: (viewKind === 'office' || viewKind === 'legacy-office') ? 'office' : (viewKind === 'media' ? 'media' : viewKind),
      size: st.size,
      mtimeMs: Math.round(st.mtimeMs),
      mtime: st.mtimeMs,
      viewKind,
      external: true,
      openedAt: Date.now(),
    };

    if (viewKind === 'pdf') {
      writeJsonArrayCapped(join(PDF_DATA_DIR, 'recent-pdfs.json'), fileMeta);
    } else if (DOC_PREVIEW_EXTS.has(ext)) {
      writeJsonArrayCapped(join(DOC_DATA_DIR, 'recent-files.json'), fileMeta);
    } else {
      writeJsonArrayCapped(WF_RECENT_EXT_FILE, fileMeta);
    }

    return { status: 200, json: { ok: true, file: fileMeta, line, healedFrom } };
  }

  if (route === '/api/wf/convert-legacy-office' && method === 'POST') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetPath = parseLocalPathInput(data?.path || '');
    if (!targetPath) return { status: 400, json: { ok: false, error: 'path is required' } };
    const ext = extname(targetPath).toLowerCase();
    if (!LEGACY_OFFICE_EXTS.has(ext)) {
      return { status: 400, json: { ok: false, error: `Unsupported legacy office extension: ${ext || '(none)'}` } };
    }
    const inTree = isAllowedTreePath(targetPath, wsRoots);
    if (!inTree && !isExplicitlyRegisteredExternal(targetPath)) {
      return { status: 403, json: { ok: false, error: 'Access denied: file is outside active workspaces' } };
    }
    const res = await convertToSessionPdf(targetPath);
    if (!res.ok) {
      return { status: 500, json: { ok: false, error: res.error || 'Legacy Office conversion failed' } };
    }
    try {
      const pdfHandler = await getPdfApiHandler();
      await pdfHandler('/api/open_local', 'POST', { path: res.pdfPath });
    } catch {}
    return {
      status: 200,
      json: { ok: true, pdfPath: res.pdfPath, cached: Boolean(res.cached), origPath: targetPath },
    };
  }

  if (route === '/api/wf/html-render') {
    const wsRoots = parseWorkspaceListParam(data);
    const targetPath = parseLocalPathInput(data?.path || '');
    if (!targetPath) return { status: 400, json: { error: 'path is required' } };
    const ext = extname(targetPath).toLowerCase();
    if (ext !== '.html' && ext !== '.htm') {
      return { status: 403, json: { error: 'Only .html / .htm files are supported' } };
    }
    const inTree = isAllowedTreePath(targetPath, wsRoots);
    if (!inTree && !isExplicitlyRegisteredExternal(targetPath)) {
      return { status: 403, json: { error: 'Access denied: HTML file is outside active workspaces' } };
    }
    if (!existsSync(targetPath)) return { status: 404, json: { error: 'HTML file not found' } };
    const st = statSync(targetPath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) {
      return { status: 413, json: { error: 'HTML file exceeds size limit' } };
    }
    const baseDir = dirname(targetPath);
    allowedHtmlBases.add(normalizeCompareKey(baseDir));
    const wsEnc = encodeURIComponent(JSON.stringify(wsRoots));
    const baseEnc = encodeURIComponent(baseDir);
    let htmlText = readFileSync(targetPath, 'utf8');
    htmlText = htmlText.replace(/(\b(?:src|href)\s*=\s*["'])([^"'\r\n]+)(["'])/gi, (full, p1, val, p3) => {
      const trimmed = String(val || '').trim();
      if (!trimmed || /^(?:https?:|data:|blob:|mailto:|tel:|javascript:|#|\/api\/)/i.test(trimmed)) {
        return full;
      }
      const rewritten = `/api/wf/html-asset?base=${baseEnc}&rel=${encodeURIComponent(trimmed)}&workspaceUris=${wsEnc}`;
      return `${p1}${rewritten}${p3}`;
    });
    return {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: htmlText,
    };
  }

  if (route === '/api/wf/html-asset') {
    const wsRoots = parseWorkspaceListParam(data);
    const baseDir = parseLocalPathInput(data?.base || '');
    const relRaw = String(data?.rel || '').split('#')[0].split('?')[0].trim();
    if (!baseDir || !relRaw) return { status: 400, json: { error: 'base and rel are required' } };
    const baseKey = normalizeCompareKey(baseDir);
    if (!isAllowedTreePath(baseDir, wsRoots) && !allowedHtmlBases.has(baseKey)) {
      return { status: 403, json: { error: 'Access denied: HTML base directory not authorized' } };
    }
    const cleanRel = relRaw.replace(/^[\\/]+/, '');
    const fullPath = resolve(baseDir, cleanRel);
    if (!isPathInsideRoot(fullPath, baseDir)) {
      return { status: 403, json: { error: 'Access denied: path traversal outside HTML directory' } };
    }
    if (!existsSync(fullPath)) return { status: 404, json: { error: 'Asset not found' } };
    const st = statSync(fullPath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) {
      return { status: 413, json: { error: 'Asset exceeds 50 MB limit or is not a file' } };
    }
    const ext = extname(fullPath).toLowerCase();
    return {
      status: 200,
      contentType: HTML_ASSET_MIME_MAP[ext] || 'application/octet-stream',
      body: readFileSync(fullPath),
    };
  }

  if (route === '/api/wf/poll-events') {
    const sincePdf = Number(data?.sincePdf || 0);
    const sinceDoc = Number(data?.sinceDoc || 0);
    const sinceHook = Number(data?.sinceHook || 0);
    const sincePopover = Number(data?.sincePopover || 0);
    const sinceCalibrate = Number(data?.sinceCalibrate || 0);
    const pdfEvent = readOpenEventSafe(join(PDF_DATA_DIR, 'open-event.json'), (ev) => ev.pdfPath, sincePdf);
    const docEvent = readOpenEventSafe(join(DOC_DATA_DIR, 'open-event.json'), (ev) => ev.file?.path, sinceDoc);
    const hookEvent = readOpenEventSafe(join(WF_DATA_DIR, 'hook-event.json'), (ev) => ev.path, sinceHook);
    const popoverEvent = readOpenEventSafe(join(WF_DATA_DIR, 'popover-open-event.json'), (ev) => ev.path, sincePopover);
    const calibrationEvent = popoverManager.getCalibrationEvent(sinceCalibrate);
    return { status: 200, json: { pdfEvent, docEvent, hookEvent, popoverEvent, calibrationEvent } };
  }

  if (route === '/api/wf/recent-all') {
    const merged = [
      ...readJsonArraySafe(join(PDF_DATA_DIR, 'recent-pdfs.json')).map((x) => ({
        ...x,
        ext: '.pdf',
        viewKind: 'pdf',
        mtimeMs: x.mtimeMs || Math.round(x.mtime || 0),
      })),
      ...readJsonArraySafe(join(DOC_DATA_DIR, 'recent-files.json')).map((x) => ({
        ...x,
        ext: extname(x.path).toLowerCase(),
        viewKind: classifyFileViewKind(x.path),
      })),
      ...readJsonArraySafe(WF_RECENT_EXT_FILE).map((x) => ({
        ...x,
        ext: extname(x.path).toLowerCase(),
        viewKind: classifyFileViewKind(x.path),
      })),
    ];
    const seen = new Set();
    const out = [];
    merged.sort((a, b) => Number(b.openedAt || b.mtimeMs || 0) - Number(a.openedAt || a.mtimeMs || 0));
    for (const item of merged) {
      const k = normalizeCompareKey(item.path);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
      if (out.length >= 40) break;
    }
    return { status: 200, json: { files: out } };
  }

  if (route === '/api/wf/reveal' && method === 'POST') {
    const res = revealInExplorer(data?.path || '', { dryRun: data?.dryRun === true });
    return { status: res.status || (res.ok ? 200 : 400), json: res };
  }

  if (route === '/api/wf/open-default' && method === 'POST') {
    const res = await openWithDefaultApp(data?.path || '', { dryRun: data?.dryRun === true });
    return { status: res.status || (res.ok ? 200 : 400), json: res };
  }

  if (route === '/api/wf/push-preview' && method === 'POST') {
    const res = pushToPreviewPlugin(data?.path || '', String(data?.target || ''));
  return { status: res.status || (res.ok ? 200 : 400), json: res };
  }

  if (route === '/api/wf/chat-links') {
    const wsRoots = parseWorkspaceListParam(data);
    popoverManager.setWorkspaceRoots(wsRoots);
    const limit = Math.min(150, Math.max(1, Number(data?.limit || 80)));
    const source = ['all', 'transcript', 'artifacts'].includes(String(data?.source || ''))
      ? String(data.source)
      : 'all';
    const { links } = scanRecentChatLinks({ workspaceRoots: wsRoots, maxConversations: 12, maxLinks: limit, source });
    return { status: 200, json: { links } };
  }

  if (route === '/api/wf/resolve-alias') {
    const wsRoots = parseWorkspaceListParam(data);
    const q = String(data?.q || '');
    const matches = resolveChatAlias(q, wsRoots);
    return { status: 200, json: { matches } };
  }

  if (route === '/api/wf/resolve-selection' && method === 'POST') {
    const wsRoots = parseWorkspaceListParam(data);
    if (wsRoots.length > 0) popoverManager.setWorkspaceRoots(wsRoots);
    const text = String(data?.text || data?.q || '');
    const maxResults = Math.min(8, Math.max(1, Number(data?.maxResults || 6)));
    const zoteroDir = typeof data?.zoteroDir === 'string' ? data.zoteroDir : '';
    const html = typeof data?.html === 'string' ? data.html : '';
    if (data?.invalidateCache) smartResolver.invalidateCache();
    const matches = smartResolver.resolveSelectionCandidates(text, {
      workspaceRoots: wsRoots,
      maxResults,
      zoteroDir,
      html,
    });
    return { status: 200, json: { matches } };
  }

  if (route === '/api/wf/popover/status') {
    return { status: 200, json: popoverManager.getStatus() };
  }

  if (route === '/api/wf/popover/toggle' && method === 'POST') {
    const hasExplicit = typeof data?.enabled === 'boolean';
    const next = hasExplicit ? data.enabled : !popoverManager.getStatus().enabled;
    const status = await popoverManager.setEnabled(next);
    return { status: 200, json: status };
  }

  if (route === '/api/wf/popover/suppress' && method === 'POST') {
    popoverManager.suppressSelection(Number(data?.ms || 900));
    return { status: 200, json: { ok: true } };
  }

  if (route === '/api/wf/quote/config' && method === 'POST') {
    const hasExplicit = typeof data?.autoPasteToChat === 'boolean';
    const next = hasExplicit ? data.autoPasteToChat : !popoverManager.getStatus().autoPasteToChat;
    const status = await popoverManager.setAutoPaste(next);
    return { status: 200, json: status };
  }

  if (route === '/api/wf/quote/paste' && method === 'POST') {
    const res = await popoverManager.pasteToChat({
      text: typeof data?.text === 'string' ? data.text : '',
      preserveClipboard: data?.preserveClipboard === true,
    });
    return { status: 200, json: res };
  }

  if (route === '/api/wf/quote/calibrate' && method === 'POST') {
    const res = popoverManager.startCalibration();
    return { status: 200, json: res };
  }

  return null;
}

export async function handleApiRoute(route, method, data = {}, ctx = {}) {
  try {
    const wfOut = await handleWfApiRoute(route, method, data, ctx);
    if (wfOut) return wfOut;

    if (route.startsWith('/api/ai/')||route.startsWith('/api/comments/')||route.startsWith('/api/synctex/')||route==='/api/zotero_recent') {
      const pdfHandler = await getPdfApiHandler();
      return await pdfHandler(route, method, data);
    }

    return { status: 404, json: { error: `Unknown API route: ${route} (${method})` } };
  } catch (err) {
    return { status: 500, json: { error: err?.message || 'Internal error' } };
  }
}
