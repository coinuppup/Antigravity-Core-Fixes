import {readConnections} from '../../connection-settings.mjs';
import {resourceURL} from '../../resources.mjs';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { SIDECAR_DATA_DIR } from './synctex.mjs';

const execFileAsync = promisify(execFile);

export const MINERU_API_BASE = 'https://mineru.net/api/v4';
export const MAX_CONTEXT_CHARS = 90000;
export const DEFAULT_MINERU_TIMEOUT_MS = 180000;
export const AUTO_CHAT_MINERU_TIMEOUT_MS = 90000;

const NOISY_CONTENT_TYPES = new Set(['header', 'footer', 'page_number', 'discarded']);

export const SOURCE_LABELS = {
  mineru_vlm: 'MinerU VLM',
  mineru_pipeline: 'MinerU Pipeline',
  mineru_local_cache: 'MinerU 本地缓存',
  pymupdf_clean: 'PyMuPDF 干净文本',
};

export function getSourceLabel(source, modelVersion = 'vlm') {
  if (source === 'mineru_vlm') return 'MinerU VLM';
  if (source === 'mineru_pipeline') return 'MinerU Pipeline';
  if (source === 'mineru_local_cache') return 'MinerU 本地缓存';
  if (source === 'pymupdf_clean') return 'PyMuPDF 干净文本';
  if (String(modelVersion || '').toLowerCase() === 'pipeline') return 'MinerU Pipeline';
  return 'PyMuPDF 干净文本';
}

export function getPythonCommand(options = {}) {
  if(options.pythonCommand||process.env.PDF_AI_PYTHON_BIN)return options.pythonCommand||process.env.PDF_AI_PYTHON_BIN;
  const configured=readConnections().researchPythonExecutable;if(configured)return configured;
  try{
    const settings=JSON.parse(readFileSync(resourceURL('runtime-settings.json'),'utf8'));
    if(settings.researchPythonExecutable&&existsSync(settings.researchPythonExecutable))return settings.researchPythonExecutable;
  }catch{}
  return process.platform==='win32'?'python':'python3';
}

export function normalizePdfPathKey(pdfPath) {
  const normalized=path.normalize(String(pdfPath || '').trim());
  return process.platform==='win32'?normalized.toLowerCase():normalized;
}

export function hashPdfPath(pdfPath) {
  return crypto.createHash('sha256').update(normalizePdfPathKey(pdfPath)).digest('hex').slice(0, 16);
}

export function computeFileFingerprint(filePath) {
  try {
    if (!filePath || !existsSync(filePath)) return '';
    const st = statSync(filePath);
    if (!st.isFile()) return '';
    return crypto.createHash('sha256').update(readFileSync(filePath)).digest('hex');
  } catch {
    return '';
  }
}

export function atomicWriteJson(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  try {
    writeFileSync(tmpFile, JSON.stringify(data, null, 2), {encoding:'utf8',mode:0o600});
    renameSync(tmpFile, filePath);
  } catch (err) {
    try { unlinkSync(tmpFile); } catch {}
    throw err;
  }
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function getMineruStoragePaths(dataDir = SIDECAR_DATA_DIR) {
  const base = path.resolve(dataDir || SIDECAR_DATA_DIR);
  const mineruCacheRoot = path.join(base, 'mineru_cache');
  const textCacheRoot = path.join(base, 'text_cache');
  return {
    base,
    mineruCacheRoot,
    textCacheRoot,
    pdfCacheDir: (pdfHash) => path.join(mineruCacheRoot, pdfHash),
    textCacheFile: (pdfHash) => path.join(textCacheRoot, `${pdfHash}.json`),
  };
}

export function extractZoteroStorageKey(pdfPath) {
  const normalized = String(pdfPath || '').trim();
  const match = normalized.match(/[\\/]storage[\\/]([A-Z0-9]{8})[\\/][^\\/]+\.pdf$/i);
  return match ? match[1].toUpperCase() : '';
}

export function parsePageRange(rangeStr, totalPages, maxPages = 40) {
  const raw = String(rangeStr || '').trim();
  const maxP = Math.max(1, Number(totalPages) || 1);
  if (!raw || raw.toLowerCase() === 'all') return null;
  const pages = new Set();
  for (const part of raw.split(/[,，\s]+/)) {
    if (!part) continue;
    const rangeMatch = part.match(/^(\d+)\s*[-–~至]\s*(\d+)$/);
    if (rangeMatch) {
      let a = Math.max(1, Math.min(maxP, Number(rangeMatch[1])));
      let b = Math.max(1, Math.min(maxP, Number(rangeMatch[2])));
      if (a > b) [a, b] = [b, a];
      for (let p = a; p <= b; p += 1) {
        pages.add(p);
        if (maxPages > 0 && pages.size >= maxPages) break;
      }
      continue;
    }
    const single = Number(part);
    if (Number.isInteger(single) && single >= 1 && single <= maxP) {
      pages.add(single);
      if (maxPages > 0 && pages.size >= maxPages) break;
    }
  }
  const sorted = Array.from(pages).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : null;
}

function findMineruArtifactsInDir(dirPath, maxDepth = 2) {
  const found = {
    fullMdPath: '',
    contentListPath: '',
    contentListV2Path: '',
    imagesDir: '',
  };
  if (!dirPath || !existsSync(dirPath)) return found;

  const queue = [{ dir: dirPath, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const lower = ent.name.toLowerCase();
      if (ent.isFile()) {
        if (lower === 'full.md' && !found.fullMdPath) {
          found.fullMdPath = full;
        } else if ((lower === 'content_list.json' || (lower.endsWith('_content_list.json') && !lower.endsWith('_v2.json'))) && !found.contentListPath) {
          found.contentListPath = full;
        } else if (lower.endsWith('content_list_v2.json') && !found.contentListV2Path) {
          found.contentListV2Path = full;
        }
      } else if (ent.isDirectory()) {
        if (lower === 'images' && !found.imagesDir) {
          found.imagesDir = full;
        } else if (depth < maxDepth) {
          queue.push({ dir: full, depth: depth + 1 });
        }
      }
    }
  }
  return found;
}

function formatTextArray(arr) {
  if (!Array.isArray(arr)) return typeof arr === 'string' ? arr.trim() : '';
  return arr.map((x) => String(x || '').trim()).filter(Boolean).join(' ').trim();
}

function formatFlatContentItem(item) {
  if (!item || typeof item !== 'object') return '';
  const type = String(item.type || 'text').toLowerCase();
  if (NOISY_CONTENT_TYPES.has(type)) return '';

  if (type === 'text' || type === 'title') {
    const txt = String(item.text || '').trim();
    if (!txt) return '';
    const lvl = Number(item.text_level);
    if (Number.isInteger(lvl) && lvl >= 1 && lvl <= 4) {
      return `${'#'.repeat(lvl)} ${txt}`;
    }
    return txt;
  }

  if (type === 'equation' || type === 'interline_equation') {
    return String(item.text || item.latex || '').trim();
  }

  if (type === 'table') {
    const cap = formatTextArray(item.table_caption);
    const body = String(item.table_body || item.html || item.text || '').trim();
    const foot = formatTextArray(item.table_footnote);
    return [cap, body, foot].filter(Boolean).join('\n').trim();
  }

  if (type === 'image') {
    const cap = formatTextArray(item.image_caption ?? item.img_caption);
    const foot = formatTextArray(item.image_footnote);
    return [cap, foot].filter(Boolean).join('\n').trim();
  }

  if (type === 'list') {
    if (Array.isArray(item.list_items) && item.list_items.length > 0) {
      return item.list_items.map((x) => `- ${String(x || '').trim()}`).filter((x) => x !== '- ').join('\n');
    }
    return String(item.text || '').trim();
  }

  return String(item.text || item.latex || '').trim();
}

function collectTextFromV2Node(node, out) {
  if (!node) return;
  if (typeof node === 'string') {
    const s = node.trim();
    if (s) out.push(s);
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectTextFromV2Node(child, out);
    return;
  }
  if (typeof node === 'object') {
    const type = String(node.type || '').toLowerCase();
    if (NOISY_CONTENT_TYPES.has(type)) return;
    if (typeof node.text === 'string' && node.text.trim()) out.push(node.text.trim());
    else if (typeof node.latex === 'string' && node.latex.trim()) out.push(node.latex.trim());
    else if (typeof node.html === 'string' && node.html.trim()) out.push(node.html.trim());
    else if (typeof node.content === 'string' && node.content.trim()) out.push(node.content.trim());
    else if (node.content) collectTextFromV2Node(node.content, out);
  }
}

export function buildPagesFromMineruDir(dirPath, fallbackTotalPages = 0) {
  const artifacts = findMineruArtifactsInDir(dirPath);
  let fullMarkdown = '';
  if (artifacts.fullMdPath && existsSync(artifacts.fullMdPath)) {
    try {
      fullMarkdown = readFileSync(artifacts.fullMdPath, 'utf8').trim();
    } catch {}
  }

  const byPage = new Map();
  if (artifacts.contentListPath) {
    const list = readJsonSafe(artifacts.contentListPath, null);
    if (Array.isArray(list)) {
      for (const item of list) {
        const formatted = formatFlatContentItem(item);
        if (!formatted) continue;
        const pageNum = Math.max(1, Math.floor(Number(item?.page_idx) || 0) + 1);
        if (!byPage.has(pageNum)) byPage.set(pageNum, []);
        byPage.get(pageNum).push(formatted);
      }
    }
  } else if (artifacts.contentListV2Path) {
    const v2 = readJsonSafe(artifacts.contentListV2Path, null);
    if (Array.isArray(v2)) {
      for (let i = 0; i < v2.length; i += 1) {
        const pageChunks = [];
        collectTextFromV2Node(v2[i], pageChunks);
        const joined = pageChunks.join('\n\n').trim();
        if (joined) byPage.set(i + 1, [joined]);
      }
    }
  }

  const pageNumbers = Array.from(byPage.keys()).sort((a, b) => a - b);
  if (pageNumbers.length > 0) {
    const pages = pageNumbers.map((page) => ({
      page,
      text: byPage.get(page).join('\n\n').trim(),
    }));
    const maxPage = pageNumbers[pageNumbers.length - 1];
    const totalPages = Math.max(Number(fallbackTotalPages) || 0, maxPage);
    return {
      pages,
      fullMarkdown: fullMarkdown || pages.map((p) => p.text).join('\n\n'),
      hasPageMapping: true,
      totalPages,
      artifacts,
    };
  }

  if (fullMarkdown) {
    const totalPages = Math.max(1, Number(fallbackTotalPages) || 1);
    return {
      pages: [{ page: 1, text: fullMarkdown }],
      fullMarkdown,
      hasPageMapping: false,
      totalPages,
      artifacts,
    };
  }

  return null;
}

async function lookupZoteroAttachmentId(attachmentKey, sqlitePath, options = {}) {
  if (!attachmentKey || !sqlitePath || !existsSync(sqlitePath)) return '';
  const pyScript = [
    'import sqlite3, sys',
    'db, key = sys.argv[1], sys.argv[2]',
    'conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)',
    'try:',
    '    row = conn.execute("SELECT attachment_id FROM documents WHERE attachment_key = ? LIMIT 1", (key,)).fetchone()',
    '    print(str(row[0]) if row and row[0] is not None else "")',
    'finally:',
    '    conn.close()',
  ].join('\n');
  try {
    const { stdout } = await execFileAsync(getPythonCommand(options), ['-c', pyScript, sqlitePath, attachmentKey], {
      timeout: 5000,
      maxBuffer: 256 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    return String(stdout || '').trim();
  } catch {
    return '';
  }
}

function mirrorExternalMineruCache(pdfPath, pdfHash, fingerprint, built, cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  const pages = built.pages || [];
  const charCount = pages.reduce((acc, p) => acc + (p.text?.length || 0), 0);
  const meta = {
    pdfPath,
    pdfHash,
    fingerprint,
    source: 'mineru_local_cache',
    modelVersion: 'local_cache',
    totalPages: built.totalPages || pages.length,
    pageCount: pages.length,
    charCount,
    hasPageMapping: Boolean(built.hasPageMapping),
    parsedAt: Date.now(),
  };
  atomicWriteJson(path.join(cacheDir, 'pages.json'), pages);
  atomicWriteJson(path.join(cacheDir, 'meta.json'), meta);
  if (built.fullMarkdown) {
    writeFileSync(path.join(cacheDir, 'full.md'), built.fullMarkdown, 'utf8');
  }
  return {
    found: true,
    ...meta,
    sourceLabel: getSourceLabel(meta.source, meta.modelVersion),
    pages,
    fullMarkdown: built.fullMarkdown || '',
    cacheDir,
  };
}

export async function discoverLocalMineruCache(pdfPath, options = {}) {
  const cleanPath = String(pdfPath || '').trim();
  if (!cleanPath) return { found: false };

  const pdfHash = hashPdfPath(cleanPath);
  const fingerprint = computeFileFingerprint(cleanPath);
  const storage = getMineruStoragePaths(options.dataDir);
  const cacheDir = storage.pdfCacheDir(pdfHash);

  // Tier 1a: Own sidecar mineru_cache/<pdfHash>/
  const metaPath = path.join(cacheDir, 'meta.json');
  const pagesPath = path.join(cacheDir, 'pages.json');
  if (existsSync(metaPath)) {
    const meta = readJsonSafe(metaPath, null);
    const fingerprintOk = !fingerprint || !meta?.fingerprint || meta.fingerprint === fingerprint;
    if (meta && fingerprintOk) {
      let pages = readJsonSafe(pagesPath, null);
      let fullMarkdown = '';
      try {
        if (existsSync(path.join(cacheDir, 'full.md'))) {
          fullMarkdown = readFileSync(path.join(cacheDir, 'full.md'), 'utf8').trim();
        }
      } catch {}
      if (!Array.isArray(pages) || pages.length === 0) {
        const rebuilt = buildPagesFromMineruDir(cacheDir, meta.totalPages || 0);
        if (rebuilt) {
          pages = rebuilt.pages;
          fullMarkdown = fullMarkdown || rebuilt.fullMarkdown;
          atomicWriteJson(pagesPath, pages);
        }
      }
      if (Array.isArray(pages) && pages.length > 0) {
        const charCount = pages.reduce((acc, p) => acc + (p.text?.length || 0), 0);
        return {
          found: true,
          pdfPath: cleanPath,
          pdfHash,
          fingerprint: meta.fingerprint || fingerprint,
          source: meta.source || 'mineru_vlm',
          sourceLabel: getSourceLabel(meta.source || 'mineru_vlm', meta.modelVersion),
          modelVersion: meta.modelVersion || 'vlm',
          totalPages: meta.totalPages || pages.length,
          pageCount: pages.length,
          charCount,
          hasPageMapping: meta.hasPageMapping !== false,
          parsedAt: meta.parsedAt || 0,
          pages,
          fullMarkdown: fullMarkdown || pages.map((p) => p.text).join('\n\n'),
          cacheDir,
        };
      }
    }
  }

  // Tier 1b: Optional external Zotero MinerU caches
  const zoteroKey = extractZoteroStorageKey(cleanPath);
  if (!zoteroKey) return { found: false };

  const homeDir = os.homedir();
  const extRoots = options.externalMineruRoots || {};
  const downloadsParsedDir = extRoots.mineruDownloadsParsedDir ?? path.join(homeDir, 'mineru-downloads', 'parsed');
  const zoteroMineruDir = extRoots.zoteroMineruDir ?? path.join(homeDir, 'Zotero', 'llm-for-zotero-mineru');
  const zoteroIndexSqlite = extRoots.zoteroIndexSqlite ?? path.join(homeDir, 'Zotero', 'llm-for-zotero-index.sqlite');

  if (downloadsParsedDir && existsSync(downloadsParsedDir)) {
    const keyDir = path.join(downloadsParsedDir, zoteroKey);
    if (existsSync(keyDir)) {
      const built = buildPagesFromMineruDir(keyDir);
      if (built && built.pages.length > 0) {
        return mirrorExternalMineruCache(cleanPath, pdfHash, fingerprint, built, cacheDir);
      }
    }
  }

  if (zoteroMineruDir && existsSync(zoteroMineruDir) && zoteroIndexSqlite && existsSync(zoteroIndexSqlite)) {
    const attId = await lookupZoteroAttachmentId(zoteroKey, zoteroIndexSqlite, options);
    if (attId) {
      const attDir = path.join(zoteroMineruDir, attId);
      if (existsSync(attDir)) {
        const built = buildPagesFromMineruDir(attDir);
        if (built && built.pages.length > 0) {
          return mirrorExternalMineruCache(cleanPath, pdfHash, fingerprint, built, cacheDir);
        }
      }
    }
  }

  return { found: false };
}

export async function extractCleanPdfPages(pdfPath, options = {}) {
  const cleanPath = String(pdfPath || '').trim();
  if (!cleanPath || !existsSync(cleanPath)) {
    throw new Error(`找不到 PDF 文件: ${cleanPath || '(空)'}`);
  }
  const pdfHash = hashPdfPath(cleanPath);
  const fingerprint = computeFileFingerprint(cleanPath);
  const storage = getMineruStoragePaths(options.dataDir);
  const cacheFile = storage.textCacheFile(pdfHash);

  const cached = readJsonSafe(cacheFile, null);
  if (
    cached &&
    (!fingerprint || !cached.fingerprint || cached.fingerprint === fingerprint) &&
    Array.isArray(cached.pages) &&
    cached.pages.length > 0
  ) {
    return {
      ...cached,
      source: 'pymupdf_clean',
      sourceLabel: getSourceLabel('pymupdf_clean'),
    };
  }

  const pyScript = [
    'import json, re, sys, fitz',
    'pdf_path = sys.argv[1]',
    'doc = fitz.open(pdf_path)',
    'def clean_block(raw):',
    '    s = raw.replace("\\r\\n", "\\n").replace("\\r", "\\n")',
    '    s = s.replace("\\x02m", "μm").replace("\\x02", "μ").replace("\\x00", "").replace("\\u00ad", "")',
    '    s = s.replace("\\ufb01", "fi").replace("\\ufb02", "fl").replace("\\u2010", "-").replace("\\u2011", "-")',
    '    s = re.sub(r"([A-Za-z])-\\n([a-z])", r"\\1\\2", s)',
    '    lines = [ln.strip() for ln in s.split("\\n")]',
    '    merged = []',
    '    for ln in lines:',
    '        if not ln:',
    '            if merged and merged[-1] != "":',
    '                merged.append("")',
    '            continue',
    '        if not merged or merged[-1] == "":',
    '            merged.append(ln)',
    '            continue',
    '        prev = merged[-1]',
    '        if re.search(r"[.!?。！？:;：；]$", prev) or re.match(r"^(?:\\d+(?:\\.\\d+)*\\s+|[-*•]\\s+|(?:Table|Fig\\.?|Figure|Eq\\.?)\\b)", ln):',
    '            merged.append(ln)',
    '        else:',
    '            joiner = "" if (re.search(r"[\\u4e00-\\u9fff]$", prev) and re.match(r"^[\\u4e00-\\u9fff]", ln)) else " "',
    '            merged[-1] = prev + joiner + ln',
    '    return "\\n".join(merged).strip()',
    'pages = []',
    'for idx in range(len(doc)):',
    '    page = doc[idx]',
    '    blocks = page.get_text("blocks", sort=True)',
    '    text_parts = []',
    '    for b in blocks:',
    '        if len(b) >= 7 and b[6] == 0:',
    '            cleaned = clean_block(b[4] or "")',
    '            if cleaned:',
    '                text_parts.append(cleaned)',
    '    page_text = "\\n\\n".join(text_parts).strip()',
    '    page_text = re.sub(r"([A-Za-z])-\\n+([a-z])", r"\\1\\2", page_text)',
    '    pages.append({"page": idx + 1, "text": page_text})',
    'print(json.dumps({"totalPages": len(doc), "pages": pages}, ensure_ascii=False))',
  ].join('\n');

  const { stdout } = await execFileAsync(getPythonCommand(options), ['-c', pyScript, cleanPath], {
    timeout: 45000,
    maxBuffer: 24 * 1024 * 1024,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });

  const parsed = JSON.parse(String(stdout || '{}').trim() || '{}');
  const pages = Array.isArray(parsed.pages) ? parsed.pages : [];
  const totalPages = Math.max(pages.length, Number(parsed.totalPages) || 0);
  const fullMarkdown = pages.map((p) => p.text).filter(Boolean).join('\n\n');
  const charCount = pages.reduce((acc, p) => acc + (p.text?.length || 0), 0);

  const payload = {
    pdfPath: cleanPath,
    pdfHash,
    fingerprint,
    source: 'pymupdf_clean',
    sourceLabel: getSourceLabel('pymupdf_clean'),
    totalPages,
    pageCount: pages.length,
    charCount,
    hasPageMapping: true,
    pages,
    fullMarkdown,
    cachedAt: Date.now(),
  };
  try {
    atomicWriteJson(cacheFile, payload);
  } catch {}
  return payload;
}

export async function testMineruToken(token, options = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return { ok: false, latencyMs: 0, error: 'MinerU Token 不能为空' };
  }
  const fetchFn = options.fetchFn || fetch;
  const apiBase = String(options.mineruApiBase || MINERU_API_BASE).replace(/\/+$/, '');
  const startedAt = Date.now();
  try {
    const res = await fetchFn(`${apiBase}/extract/task/probe-auth-check`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanToken}` },
      signal: options.signal || AbortSignal.timeout(15000),
    });
    const latencyMs = Date.now() - startedAt;
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 || json?.msgCode === 'A0211') {
      return { ok: false, latencyMs, error: 'MinerU Token 无效或已过期 (HTTP 401)' };
    }
    // HTTP 200 with code -60012 (task not found) or code 0 proves Bearer token passed MinerU v4 auth
    if (res.ok && (json?.code === 0 || json?.code === -60012 || json?.msgCode === 'A0202' || typeof json?.code === 'number')) {
      return { ok: true, latencyMs, message: 'MinerU v4 Token 鉴权通过' };
    }
    return {
      ok: false,
      latencyMs,
      error: json?.msg || `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err?.message || 'MinerU 连通性测试失败',
    };
  }
}

async function extractMineruZipToCache(zipBuffer, cacheDir, pdfPath, pdfHash, fingerprint, modelVersion, options = {}) {
  const tmpRoot = path.join(os.tmpdir(), `mineru-zip-${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  const zipPath = `${tmpRoot}.zip`;
  const extractDir = path.join(tmpRoot, 'raw');
  mkdirSync(extractDir, { recursive: true });
  writeFileSync(zipPath, zipBuffer);

  const pyUnzip = [
    'import os, shutil, sys, zipfile',
    'zip_path, extract_dir = sys.argv[1], sys.argv[2]',
    'extract_real = os.path.realpath(extract_dir)',
    'with zipfile.ZipFile(zip_path, "r") as zf:',
    '    for member in zf.infolist():',
    '        if member.is_dir():',
    '            continue',
    '        rel = member.filename.replace("\\\\", "/").lstrip("/")',
    '        if not rel:',
    '            continue',
    '        target = os.path.realpath(os.path.join(extract_real, rel))',
    '        if target != extract_real and not target.startswith(extract_real + os.sep):',
    '            raise ValueError(f"Unsafe zip entry path: {member.filename}")',
    '        os.makedirs(os.path.dirname(target), exist_ok=True)',
    '        with zf.open(member, "r") as src, open(target, "wb") as dst:',
    '            shutil.copyfileobj(src, dst)',
  ].join('\n');

  try {
    await execFileAsync(getPythonCommand(options), ['-c', pyUnzip, zipPath, extractDir], {
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });

    const found = findMineruArtifactsInDir(extractDir, 3);
    mkdirSync(cacheDir, { recursive: true });
    if (found.fullMdPath && existsSync(found.fullMdPath)) {
      cpSync(found.fullMdPath, path.join(cacheDir, 'full.md'));
    }
    if (found.contentListPath && existsSync(found.contentListPath)) {
      cpSync(found.contentListPath, path.join(cacheDir, path.basename(found.contentListPath)));
    }
    if (found.contentListV2Path && existsSync(found.contentListV2Path)) {
      cpSync(found.contentListV2Path, path.join(cacheDir, path.basename(found.contentListV2Path)));
    }
    if (found.imagesDir && existsSync(found.imagesDir)) {
      cpSync(found.imagesDir, path.join(cacheDir, 'images'), { recursive: true });
    }

    const built = buildPagesFromMineruDir(cacheDir);
    if (!built || !built.pages || built.pages.length === 0) {
      throw new Error('MinerU 结果压缩包中未包含有效 full.md 或 content_list.json');
    }

    const source = String(modelVersion || 'vlm').toLowerCase() === 'pipeline' ? 'mineru_pipeline' : 'mineru_vlm';
    const charCount = built.pages.reduce((acc, p) => acc + (p.text?.length || 0), 0);
    const meta = {
      pdfPath,
      pdfHash,
      fingerprint,
      source,
      modelVersion: String(modelVersion || 'vlm').toLowerCase() === 'pipeline' ? 'pipeline' : 'vlm',
      totalPages: built.totalPages || built.pages.length,
      pageCount: built.pages.length,
      charCount,
      hasPageMapping: Boolean(built.hasPageMapping),
      parsedAt: Date.now(),
    };
    atomicWriteJson(path.join(cacheDir, 'pages.json'), built.pages);
    atomicWriteJson(path.join(cacheDir, 'meta.json'), meta);

    return {
      found: true,
      ...meta,
      sourceLabel: getSourceLabel(meta.source, meta.modelVersion),
      pages: built.pages,
      fullMarkdown: built.fullMarkdown || '',
      cacheDir,
    };
  } finally {
    try { rmSync(zipPath, { force: true }); } catch {}
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

function sleepMs(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消 MinerU 解析'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('已取消 MinerU 解析'));
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export async function parsePdfWithMineruV4({
  pdfPath,
  token,
  modelVersion = 'vlm',
  dataDir = SIDECAR_DATA_DIR,
  onProgress,
  signal,
  fetchFn = fetch,
  mineruApiBase = MINERU_API_BASE,
  pollIntervalMs = 2500,
  timeoutMs = DEFAULT_MINERU_TIMEOUT_MS,
  pythonCommand,
} = {}) {
  const cleanPath = String(pdfPath || '').trim();
  const cleanToken = String(token || '').trim();
  if (!cleanPath || !existsSync(cleanPath)) {
    throw new Error(`找不到 PDF 文件: ${cleanPath || '(空)'}`);
  }
  if (!cleanToken) {
    throw new Error('未配置 MinerU v4 Token，请在设置中填写后重试');
  }

  const apiBase = String(mineruApiBase || MINERU_API_BASE).replace(/\/+$/, '');
  const version = String(modelVersion || 'vlm').toLowerCase() === 'pipeline' ? 'pipeline' : 'vlm';
  const pdfHash = hashPdfPath(cleanPath);
  const fingerprint = computeFileFingerprint(cleanPath);
  const storage = getMineruStoragePaths(dataDir);
  const cacheDir = storage.pdfCacheDir(pdfHash);
  const fileName = path.basename(cleanPath);
  const deadline = Date.now() + Math.max(5000, Number(timeoutMs) || DEFAULT_MINERU_TIMEOUT_MS);

  const buildSignal = () => {
    const rem = Math.max(1000, deadline - Date.now());
    const tSig = AbortSignal.timeout(rem);
    return signal ? AbortSignal.any([signal, tSig]) : tSig;
  };

  onProgress?.({ stage: 'uploading', state: 'uploading', message: '正在申请 MinerU v4 上传地址…' });

  const batchRes = await fetchFn(`${apiBase}/file-urls/batch`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cleanToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      enable_formula: true,
      enable_table: true,
      model_version: version,
      files: [{ name: fileName, data_id: pdfHash }],
    }),
    signal: buildSignal(),
  });
  const batchJson = await batchRes.json().catch(() => ({}));
  if (!batchRes.ok || batchJson?.code !== 0 || !batchJson?.data?.batch_id || !batchJson?.data?.file_urls?.[0]) {
    throw new Error(batchJson?.msg || `MinerU 申请上传地址失败 (HTTP ${batchRes.status})`);
  }

  const batchId = batchJson.data.batch_id;
  const uploadUrl = batchJson.data.file_urls[0];
  const pdfBytes = readFileSync(cleanPath);

  onProgress?.({ stage: 'uploading', state: 'uploading', message: '正在上传 PDF 到 MinerU 云端…' });
  // CRITICAL: Do NOT send custom Content-Type on OSS presigned PUT URL (causes HTTP 403 mismatch)
  const putRes = await fetchFn(uploadUrl, {
    method: 'PUT',
    body: pdfBytes,
    signal: buildSignal(),
  });
  if (!putRes.ok) {
    throw new Error(`MinerU 上传 PDF 失败 (HTTP ${putRes.status})`);
  }

  onProgress?.({ stage: 'parsing', state: 'pending', message: `MinerU ${version.toUpperCase()} 云端解析中…` });

  let fullZipUrl = '';
  while (Date.now() < deadline) {
    const pollRes = await fetchFn(`${apiBase}/extract-results/batch/${encodeURIComponent(batchId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanToken}` },
      signal: buildSignal(),
    });
    const pollJson = await pollRes.json().catch(() => ({}));
    if (!pollRes.ok || pollJson?.code !== 0) {
      throw new Error(pollJson?.msg || `查询 MinerU 解析进度失败 (HTTP ${pollRes.status})`);
    }
    const item = Array.isArray(pollJson?.data?.extract_result)
      ? pollJson.data.extract_result[0]
      : pollJson?.data?.extract_result;
    const state = String(item?.state || 'pending').toLowerCase();
    const extractedPages = Number(item?.extract_progress?.extracted_pages || 0);
    const totalPages = Number(item?.extract_progress?.total_pages || 0);

    if (state === 'done') {
      fullZipUrl = item?.full_zip_url || '';
      if (!fullZipUrl) throw new Error('MinerU 返回 done 但缺少 full_zip_url');
      break;
    }
    if (state === 'failed') {
      throw new Error(item?.err_msg || 'MinerU 云端解析失败');
    }

    const progSuffix = totalPages > 0 ? ` (${extractedPages}/${totalPages} 页)` : '';
    onProgress?.({
      stage: 'parsing',
      state,
      extractedPages,
      totalPages,
      message: `MinerU ${version.toUpperCase()} 解析中${progSuffix}…`,
    });

    const waitMs = Math.min(pollIntervalMs, Math.max(50, deadline - Date.now()));
    if (waitMs <= 0) break;
    await sleepMs(waitMs, signal);
  }

  if (!fullZipUrl) {
    throw new Error('MinerU 云端解析超时，已转为 PyMuPDF 干净文本继续');
  }

  onProgress?.({ stage: 'downloading', state: 'downloading', message: '正在下载并缓存 MinerU 解析结果…' });
  const zipRes = await fetchFn(fullZipUrl, { method: 'GET', signal: buildSignal() });
  if (!zipRes.ok) {
    throw new Error(`下载 MinerU 结果包失败 (HTTP ${zipRes.status})`);
  }
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());

  return await extractMineruZipToCache(zipBuf, cacheDir, cleanPath, pdfHash, fingerprint, version, { pythonCommand });
}

export function formatDocumentContextForPrompt(doc, { pageRange = '', maxChars = MAX_CONTEXT_CHARS } = {}) {
  const pages = Array.isArray(doc?.pages) ? doc.pages : [];
  const totalPages = Math.max(Number(doc?.totalPages) || 0, pages.length || 1);
  const selectedNums = parsePageRange(pageRange, totalPages, 0);
  const selectedSet = selectedNums ? new Set(selectedNums) : null;
  const filteredPages = selectedSet ? pages.filter((p) => selectedSet.has(p.page)) : pages;

  const pageBlocks = (filteredPages.length > 0 ? filteredPages : pages).map(
    (p) => `=== [P.${p.page}] ===\n${String(p.text || '').trim()}`
  );
  let combined = pageBlocks.join('\n\n').trim();
  let truncated = false;
  if (combined.length > maxChars) {
    truncated = true;
    const omittedHint =
      '\n\n...[为控制单轮上下文上限，后续页面已省略。如需阅读特定页或查找参数，请直接调用无需审批的 read_pdf_pages 或 search_pdf_text 工具。]';
    combined = `${combined.slice(0, Math.max(1000, maxChars - omittedHint.length))}${omittedHint}`;
  }

  let effectiveRange = `1-${totalPages}`;
  if (selectedNums && selectedNums.length > 0) {
    effectiveRange = String(pageRange || '').trim() || `${selectedNums[0]}-${selectedNums[selectedNums.length - 1]}`;
  } else if (filteredPages.length > 0 && doc?.hasPageMapping === false) {
    effectiveRange = `1-${totalPages}`;
  }

  return {
    documentText: combined,
    truncated,
    effectiveRange,
    includedPages: (filteredPages.length > 0 ? filteredPages : pages).map((p) => p.page),
  };
}

export function createMineruJobManager() {
  const jobsByHash = new Map();

  async function getStatus(pdfPath, cfg = {}, options = {}) {
    const cleanPath = String(pdfPath || '').trim();
    const hasMineruToken = Boolean(cfg?.mineru?.apiToken);
    if (!cleanPath) {
      return {
        ok: true,
        status: 'idle',
        source: '',
        sourceLabel: '',
        hasMineruToken,
      };
    }

    const pdfHash = hashPdfPath(cleanPath);
    const active = jobsByHash.get(pdfHash);
    if (active && (active.status === 'uploading' || active.status === 'parsing' || active.status === 'downloading')) {
      return {
        ok: true,
        status: active.status,
        source: active.source || (cfg?.mineru?.modelVersion === 'pipeline' ? 'mineru_pipeline' : 'mineru_vlm'),
        sourceLabel: getSourceLabel(active.source, cfg?.mineru?.modelVersion),
        modelVersion: active.modelVersion || cfg?.mineru?.modelVersion || 'vlm',
        progressText: active.progressText || 'MinerU 解析中…',
        extractedPages: active.extractedPages || 0,
        totalPages: active.totalPages || 0,
        hasMineruToken,
      };
    }

    const cached = await discoverLocalMineruCache(cleanPath, options);
    if (cached.found) {
      return {
        ok: true,
        status: 'cached',
        source: cached.source,
        sourceLabel: cached.sourceLabel,
        modelVersion: cached.modelVersion,
        pageCount: cached.pageCount,
        totalPages: cached.totalPages,
        charCount: cached.charCount,
        parsedAt: cached.parsedAt,
        hasMineruToken,
      };
    }

    if (active && active.status === 'error') {
      return {
        ok: true,
        status: 'error',
        error: active.error || 'MinerU 解析失败',
        source: 'pymupdf_clean',
        sourceLabel: getSourceLabel('pymupdf_clean'),
        hasMineruToken,
      };
    }

    return {
      ok: true,
      status: 'idle',
      source: 'pymupdf_clean',
      sourceLabel: getSourceLabel('pymupdf_clean'),
      modelVersion: cfg?.mineru?.modelVersion || 'vlm',
      hasMineruToken,
    };
  }

  async function startParse({ pdfPath, force = false, cfg = {}, options = {} }) {
    const cleanPath = String(pdfPath || '').trim();
    if (!cleanPath || !existsSync(cleanPath)) {
      return { status: 400, json: { ok: false, error: '找不到当前 PDF 文件' } };
    }
    const token = String(cfg?.mineru?.apiToken || '').trim();
    const pdfHash = hashPdfPath(cleanPath);

    if (!force) {
      const existingCache = await discoverLocalMineruCache(cleanPath, options);
      if (existingCache.found) {
        return {
          status: 200,
          json: {
            ok: true,
            status: 'cached',
            source: existingCache.source,
            sourceLabel: existingCache.sourceLabel,
            modelVersion: existingCache.modelVersion,
            pageCount: existingCache.pageCount,
            totalPages: existingCache.totalPages,
            charCount: existingCache.charCount,
            parsedAt: existingCache.parsedAt,
            hasMineruToken: Boolean(token),
          },
        };
      }
    }

    if (!token) {
      return { status: 400, json: { ok: false, error: '未配置 MinerU v4 Token，请在设置中填写后重试' } };
    }

    const existingJob = jobsByHash.get(pdfHash);
    if (existingJob && ['uploading', 'parsing', 'downloading'].includes(existingJob.status)) {
      return {
        status: 200,
        json: await getStatus(cleanPath, cfg, options),
      };
    }

    const modelVersion = cfg?.mineru?.modelVersion === 'pipeline' ? 'pipeline' : 'vlm';
    const jobState = {
      pdfPath: cleanPath,
      pdfHash,
      status: 'uploading',
      source: modelVersion === 'pipeline' ? 'mineru_pipeline' : 'mineru_vlm',
      modelVersion,
      progressText: '正在准备上传 MinerU v4…',
      extractedPages: 0,
      totalPages: 0,
      error: null,
      promise: null,
    };
    jobsByHash.set(pdfHash, jobState);

    jobState.promise = parsePdfWithMineruV4({
      pdfPath: cleanPath,
      token,
      modelVersion,
      dataDir: options.dataDir,
      fetchFn: options.fetchFn,
      mineruApiBase: options.mineruApiBase,
      pollIntervalMs: options.pollIntervalMs,
      timeoutMs: options.timeoutMs,
      pythonCommand: options.pythonCommand,
      onProgress: (ev) => {
        jobState.status = ev.stage || 'parsing';
        jobState.progressText = ev.message || 'MinerU 解析中…';
        if (ev.extractedPages) jobState.extractedPages = ev.extractedPages;
        if (ev.totalPages) jobState.totalPages = ev.totalPages;
      },
    })
      .then((res) => {
        jobState.status = 'done';
        jobState.progressText = 'MinerU 解析完成';
        jobState.result = res;
        return res;
      })
      .catch((err) => {
        jobState.status = 'error';
        jobState.error = err?.message || 'MinerU 解析失败';
        return null;
      });

    return {
      status: 200,
      json: {
        ok: true,
        status: jobState.status,
        source: jobState.source,
        sourceLabel: getSourceLabel(jobState.source, modelVersion),
        modelVersion,
        progressText: jobState.progressText,
        hasMineruToken: true,
      },
    };
  }

  async function awaitActiveJob(pdfPath) {
    const cleanPath = String(pdfPath || '').trim();
    if (!cleanPath) return null;
    const jobState = jobsByHash.get(hashPdfPath(cleanPath));
    if (jobState?.promise) {
      return await jobState.promise;
    }
    return null;
  }

  return { getStatus, startParse, awaitActiveJob };
}

export async function preparePdfDocumentContext({
  pdfPath,
  pageRange = '',
  currentPage = 1,
  cfg = {},
  allowAutoMineru = true,
  onStatus,
  jobManager,
  options = {},
} = {}) {
  const cleanPath = String(pdfPath || '').trim();
  if (!cleanPath || !existsSync(cleanPath)) {
    throw new Error(`找不到 PDF 文件: ${cleanPath || '(空)'}`);
  }
  const fileName = path.basename(cleanPath);
  let fallbackReason = '';

  // Tier 1: Local MinerU cache (sidecar + optional Zotero caches)
  let doc = await discoverLocalMineruCache(cleanPath, options);
  if (!doc?.found && jobManager) {
    const inFlight = await jobManager.awaitActiveJob(cleanPath);
    if (inFlight?.found) doc = inFlight;
  }

  // Tier 2: Auto-parse with MinerU v4 Cloud API on first chat (if configured)
  const mineruToken = String(cfg?.mineru?.apiToken || '').trim();
  const autoParseOnChat = cfg?.mineru?.autoParseOnChat !== false;
  if (!doc?.found && allowAutoMineru && mineruToken && autoParseOnChat) {
    try {
      const modelVersion = cfg?.mineru?.modelVersion === 'pipeline' ? 'pipeline' : 'vlm';
      onStatus?.(`正在调用 MinerU ${modelVersion.toUpperCase()} 解析当前 PDF…`);
      const parsed = await parsePdfWithMineruV4({
        pdfPath: cleanPath,
        token: mineruToken,
        modelVersion,
        dataDir: options.dataDir,
        fetchFn: options.fetchFn,
        mineruApiBase: options.mineruApiBase,
        pollIntervalMs: options.pollIntervalMs,
        timeoutMs: options.autoChatTimeoutMs || AUTO_CHAT_MINERU_TIMEOUT_MS,
        pythonCommand: options.pythonCommand,
        onProgress: (ev) => {
          if (ev?.message) onStatus?.(ev.message);
        },
      });
      if (parsed?.found) doc = parsed;
    } catch (err) {
      fallbackReason = err?.message || 'MinerU 解析异常，已自动降级为 PyMuPDF 干净文本';
    }
  }

  // Tier 3: Clean PyMuPDF block-sorted fallback
  if (!doc?.found) {
    doc = await extractCleanPdfPages(cleanPath, options);
  }

  const formatted = formatDocumentContextForPrompt(doc, {
    pageRange,
    maxChars: options.maxContextChars || MAX_CONTEXT_CHARS,
  });

  return {
    fileName,
    pdfPath: cleanPath,
    source: doc.source || 'pymupdf_clean',
    sourceLabel: doc.sourceLabel || getSourceLabel(doc.source, doc.modelVersion),
    modelVersion: doc.modelVersion || 'vlm',
    hasPageMapping: doc.hasPageMapping !== false,
    totalPages: doc.totalPages || doc.pages?.length || 1,
    pageCount: doc.pageCount || doc.pages?.length || 1,
    charCount: doc.charCount || formatted.documentText.length,
    pages: doc.pages || [],
    fullMarkdown: doc.fullMarkdown || '',
    documentText: formatted.documentText,
    truncated: formatted.truncated,
    effectiveRange: formatted.effectiveRange,
    fallbackReason,
    currentPage,
  };
}

export async function runReadPdfPagesTool({ pdfPath, startPage = 1, endPage, cfg = {} }, options = {}) {
  const docCtx = await preparePdfDocumentContext({
    pdfPath,
    cfg,
    allowAutoMineru: false,
    options,
  });

  const pages = docCtx.pages || [];
  const totalPages = Math.max(docCtx.totalPages || 1, pages.length || 1);

  if (docCtx.hasPageMapping === false && pages.length === 1 && docCtx.fullMarkdown) {
    const startIdx = Math.max(1, Math.min(totalPages, Math.floor(Number(startPage) || 1)));
    const endIdx = Math.max(startIdx, Math.min(totalPages, Math.floor(Number(endPage || startIdx) || startIdx)));
    const approxStart = Math.floor(((startIdx - 1) / totalPages) * docCtx.fullMarkdown.length);
    const approxEnd = Math.min(docCtx.fullMarkdown.length, approxStart + 24000);
    return {
      ok: true,
      source: docCtx.source,
      sourceLabel: docCtx.sourceLabel,
      totalPages,
      startPage: startIdx,
      endPage: endIdx,
      hasPageMapping: false,
      note: '该缓存仅含 full.md 缺少页码映射，按比例返回对应区段文本。',
      pages: [{ page: startIdx, text: docCtx.fullMarkdown.slice(approxStart, approxEnd) }],
      text: docCtx.fullMarkdown.slice(approxStart, approxEnd),
    };
  }

  let s = Math.max(1, Math.min(totalPages, Math.floor(Number(startPage) || 1)));
  let e = Math.max(s, Math.min(totalPages, Math.floor(Number(endPage ?? s) || s)));
  if (e - s + 1 > 10) e = s + 9;

  const selected = pages.filter((p) => p.page >= s && p.page <= e);
  let combined = selected.map((p) => `=== [P.${p.page}] ===\n${p.text}`).join('\n\n');
  let truncated = false;
  if (combined.length > 24000) {
    combined = `${combined.slice(0, 24000)}\n...[单次按页读取超出 24000 字符上限，已截断]`;
    truncated = true;
  }

  return {
    ok: true,
    source: docCtx.source,
    sourceLabel: docCtx.sourceLabel,
    totalPages,
    startPage: s,
    endPage: e,
    hasPageMapping: true,
    truncated,
    pages: selected,
    text: combined || `第 P.${s}–P.${e} 页未提取到文本（可能为纯图页）。`,
  };
}

export async function runSearchPdfTextTool(
  { pdfPath, query = '', isRegex = false, maxHits = 20, cfg = {} },
  options = {}
) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'query 不能为空', totalHits: 0, returnedHits: 0, hits: [] };

  const docCtx = await preparePdfDocumentContext({
    pdfPath,
    cfg,
    allowAutoMineru: false,
    options,
  });

  const cap = Math.min(30, Math.max(1, Number(maxHits) || 20));
  let matcher = null;
  if (isRegex) {
    try {
      matcher = new RegExp(q, 'gi');
    } catch (err) {
      return { ok: false, error: `正则表达式语法错误: ${err.message}`, totalHits: 0, returnedHits: 0, hits: [] };
    }
  } else {
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    matcher = new RegExp(escaped, 'gi');
  }

  let totalHits = 0;
  const hits = [];
  for (const p of docCtx.pages || []) {
    const text = String(p.text || '');
    if (!text) continue;
    matcher.lastIndex = 0;
    let m;
    while ((m = matcher.exec(text)) !== null) {
      totalHits += 1;
      if (hits.length < cap) {
        const start = Math.max(0, m.index - 160);
        const end = Math.min(text.length, m.index + m[0].length + 160);
        const snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
        hits.push({
          page: p.page,
          match: m[0],
          snippet: `${start > 0 ? '...' : ''}${snippet}${end < text.length ? '...' : ''}`,
        });
      }
      if (m[0].length === 0) matcher.lastIndex += 1;
    }
  }

  return {
    ok: true,
    query: q,
    isRegex: Boolean(isRegex),
    source: docCtx.source,
    sourceLabel: docCtx.sourceLabel,
    totalPages: docCtx.totalPages,
    totalHits,
    returnedHits: hits.length,
    hits,
  };
}
