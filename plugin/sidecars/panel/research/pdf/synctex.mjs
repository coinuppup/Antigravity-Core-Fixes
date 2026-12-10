import {readConnections} from '../../connection-settings.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SIDECAR_DATA_DIR = path.join(process.env.AGCF_RESEARCH_DATA_DIR||path.join(os.homedir(),'.gemini','antigravity','sidecar_data','antigravity-core-fixes-panel'),'pdf');
const ANNOTATIONS_DIR = path.join(SIDECAR_DATA_DIR, 'annotations');
export const JUMP_EVENT_FILE = path.join(SIDECAR_DATA_DIR, 'jump-event.json');
export const OPEN_EVENT_FILE = path.join(SIDECAR_DATA_DIR, 'open-event.json');
export const RECENT_PDFS_FILE = path.join(SIDECAR_DATA_DIR, 'recent-pdfs.json');
export const VIEWER_STATE_FILE = path.join(SIDECAR_DATA_DIR, 'viewer.json');
export const READING_STATE_FILE = path.join(SIDECAR_DATA_DIR, 'reading-state.json');

export function decodeSynctexBuffer(buf) {
  if (typeof buf === 'string') return buf;
  if (!buf || typeof buf.length !== 'number') return '';
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf);
    } catch {
      return Buffer.from(buf).toString('utf8');
    }
  }
}

function readingStateKey(pdfPath) {
  const value=path.normalize(String(pdfPath));return process.platform==='win32'?value.toLowerCase():value;
}

export function loadReadingState(pdfPath) {
  if (!pdfPath || typeof pdfPath !== 'string') return null;
  try {
    if (!existsSync(READING_STATE_FILE)) return null;
    const raw = JSON.parse(readFileSync(READING_STATE_FILE, 'utf8'));
    const entry = raw && typeof raw === 'object' ? raw[readingStateKey(pdfPath)] : null;
    if (!entry || typeof entry !== 'object') return null;
    return entry;
  } catch {
    return null;
  }
}

export function saveReadingState(pdfPath, state) {
  if (!pdfPath || typeof pdfPath !== 'string' || !state || typeof state !== 'object') return null;
  const pageNum = Number(state.pageNum);
  if (!Number.isFinite(pageNum) || pageNum < 1) return null;
  try {
    mkdirSync(SIDECAR_DATA_DIR, { recursive: true });
    let store = {};
    if (existsSync(READING_STATE_FILE)) {
      try {
        const parsed = JSON.parse(readFileSync(READING_STATE_FILE, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) store = parsed;
      } catch {}
    }
    const key = readingStateKey(pdfPath);
    const existing = store[key];
    const entry = {
      pageNum: Math.max(1, Math.round(pageNum)),
      fractionY: Number.isFinite(Number(state.fractionY)) ? Number(state.fractionY) : 0,
      centerOffset: Number.isFinite(Number(state.centerOffset)) ? Number(state.centerOffset) : 0,
      scrollTop: Number.isFinite(Number(state.scrollTop)) ? Math.max(0, Number(state.scrollTop)) : 0,
      scale: Number.isFinite(Number(state.scale)) && Number(state.scale) > 0 ? Number(state.scale) : null,
      isFitWidth: typeof state.isFitWidth === 'boolean' ? state.isFitWidth : true,
      updatedAt: Date.now(),
    };
    if (
      entry.pageNum <= 1 &&
      entry.scrollTop <= 2 &&
      state.explicitTop !== true &&
      existing &&
      (Number(existing.pageNum) > 1 || Number(existing.scrollTop) > 100)
    ) {
      return existing;
    }
    store[key] = entry;
    const entries = Object.entries(store);
    if (entries.length > 200) {
      entries.sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0));
      store = Object.fromEntries(entries.slice(0, 200));
    }
    const tmpFile = `${READING_STATE_FILE}.tmp.${process.pid}.${Date.now()}`;
    try {
      writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
      renameSync(tmpFile, READING_STATE_FILE);
    } catch (err) {
      try { unlinkSync(tmpFile); } catch {}
      throw err;
    }
    return entry;
  } catch {
    return null;
  }
}

let cachedSynctexBin = undefined;

export function findSynctexBinary() {
  const configured=readConnections().synctexExecutable;if(configured)return configured;
  if (cachedSynctexBin !== undefined) return cachedSynctexBin;
  const candidates = [];
  if (process.platform === 'win32') {
    const tlRoot = 'C:\\texlive';
    if (existsSync(tlRoot)) {
      try {
        const years = readdirSync(tlRoot).filter((d) => /^\d{4}$/.test(d)).sort().reverse();
        for (const y of years) {
          candidates.push(path.join(tlRoot, y, 'bin', 'windows', 'synctex.exe'));
          candidates.push(path.join(tlRoot, y, 'bin', 'win32', 'synctex.exe'));
        }
      } catch {}
    }
  } else if(process.platform==='darwin') {
    candidates.push('/Library/TeX/texbin/synctex');
    const root=path.join(os.homedir(),'texlive');
    if(existsSync(root))for(const year of readdirSync(root).filter(name=>/^\d{4}$/.test(name)).sort().reverse())candidates.push(path.join(root,year,'bin','universal-darwin','synctex'));
  }
  for(const directory of (process.env.PATH||'').split(path.delimiter).filter(Boolean))candidates.push(path.join(directory,process.platform==='win32'?'synctex.exe':'synctex'));

  for (const bin of candidates) {
    if (path.isAbsolute(bin)) {
      if (existsSync(bin)) {
        cachedSynctexBin = bin;
        return bin;
      }
    } else {
      cachedSynctexBin = bin;
      return bin;
    }
  }
  cachedSynctexBin = null;
  return null;
}

export function findSyncTexFile(pdfPath) {
  if (!pdfPath || typeof pdfPath !== 'string') return null;
  const stem = pdfPath.replace(/\.pdf$/i, '');
  for (const ext of ['.synctex.gz', '.synctex']) {
    const candidate = stem + ext;
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function readTexSnippet(texFile, line, radius = 3) {
  try {
    if (!texFile || !existsSync(texFile)) return null;
    const lines = readFileSync(texFile, 'utf8').split(/\r?\n/);
    const start = Math.max(1, line - radius);
    const end = Math.min(lines.length, line + radius);
    const snippet = [];
    for (let i = start; i <= end; i++) {
      snippet.push({ line: i, text: lines[i - 1] ?? '', active: i === line });
    }
    return snippet;
  } catch {
    return null;
  }
}

function normalizeTexPath(rawPath, pdfPath) {
  if (!rawPath) return null;
  let cleaned = rawPath.trim().replace(/^"(.*)"$/, '$1');
  // synctex sometimes emits '/./' segments
  cleaned = cleaned.replace(/[\\/]\.[\\/]/g, path.sep);
  if (!path.isAbsolute(cleaned) && pdfPath) {
    cleaned = path.resolve(path.dirname(pdfPath), cleaned);
  }
  return path.normalize(cleaned);
}

/**
 * Inverse search: PDF (page, xPt, yPt from top-left) -> TeX (file, line, column, snippet).
 */
export async function inverseSearch(pdfPath, page, xPt, yPt) {
  const synctexFile = findSyncTexFile(pdfPath);
  if (!synctexFile) {
    return { ok: false, reason: 'No .synctex.gz found alongside PDF' };
  }
  const bin = findSynctexBinary();
  if (!bin) {
    return { ok: false, reason: 'synctex CLI not found in PATH or TeX Live' };
  }

  const spec = `${Number(page)}:${Number(xPt).toFixed(2)}:${Number(yPt).toFixed(2)}:${pdfPath}`;
  try {
    const { stdout: rawOut } = await execFileAsync(bin, ['edit', '-o', spec], {
      cwd: path.dirname(pdfPath),
      timeout: 8000,
      windowsHide: true,
      encoding: 'buffer',
    });
    let utf8Text = null;
    try {
      utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(rawOut);
    } catch {}
    let gbkText = null;
    try {
      gbkText = new TextDecoder('gb18030').decode(rawOut);
    } catch {}
    let stdout = utf8Text || gbkText || decodeSynctexBuffer(rawOut);
    if (utf8Text && gbkText && utf8Text !== gbkText) {
      const uIn = utf8Text.match(/^Input:(.+)$/m)?.[1];
      const uPath = uIn ? normalizeTexPath(uIn, pdfPath) : null;
      if (!uPath || !existsSync(uPath)) {
        const gIn = gbkText.match(/^Input:(.+)$/m)?.[1];
        const gPath = gIn ? normalizeTexPath(gIn, pdfPath) : null;
        if (gPath && existsSync(gPath)) stdout = gbkText;
      }
    }
    const inputMatch = stdout.match(/^Input:(.+)$/m);
    const lineMatch = stdout.match(/^Line:(-?\d+)$/m);
    const colMatch = stdout.match(/^Column:(-?\d+)$/m);
    if (!inputMatch || !lineMatch) {
      return { ok: false, reason: 'No SyncTeX match at this position', raw: stdout.slice(0, 300) };
    }
    const texFile = normalizeTexPath(inputMatch[1], pdfPath);
    const line = Math.max(1, parseInt(lineMatch[1], 10));
    const column = colMatch ? parseInt(colMatch[1], 10) : -1;
    const snippet = readTexSnippet(texFile, line, 3);
    return {
      ok: true,
      texFile,
      relFile: path.relative(path.dirname(pdfPath), texFile) || path.basename(texFile),
      line,
      column,
      snippet,
    };
  } catch (err) {
    return { ok: false, reason: err.message || 'synctex edit failed' };
  }
}

/**
 * Forward search: TeX (texFile, line) -> PDF (page, x, y, width, height in PDF points from top-left).
 */
export async function forwardSearch(pdfPath, texFile, line, column = 0) {
  const synctexFile = findSyncTexFile(pdfPath);
  if (!synctexFile) {
    return { ok: false, reason: 'No .synctex.gz found alongside PDF' };
  }
  const bin = findSynctexBinary();
  if (!bin) {
    return { ok: false, reason: 'synctex CLI not found in PATH or TeX Live' };
  }

  const resolvedTex = path.isAbsolute(texFile)
    ? texFile
    : path.resolve(path.dirname(pdfPath), texFile);
  const spec = `${Number(line)}:${Number(column)}:${resolvedTex}`;
  try {
    const { stdout: rawOut } = await execFileAsync(bin, ['view', '-i', spec, '-o', pdfPath], {
      cwd: path.dirname(pdfPath),
      timeout: 8000,
      windowsHide: true,
      encoding: 'buffer',
    });
    const stdout = decodeSynctexBuffer(rawOut);
    const pageMatch = stdout.match(/^Page:(\d+)$/m);
    const hMatch = stdout.match(/^h:([\d.+-]+)$/m);
    const vMatch = stdout.match(/^v:([\d.+-]+)$/m);
    const wMatch = stdout.match(/^W:([\d.+-]+)$/m);
    const hgtMatch = stdout.match(/^H:([\d.+-]+)$/m);
    if (!pageMatch) {
      return { ok: false, reason: 'No SyncTeX forward match found', raw: stdout.slice(0, 300) };
    }
    return {
      ok: true,
      pdfPath: path.normalize(pdfPath),
      texFile: resolvedTex,
      line: Number(line),
      page: parseInt(pageMatch[1], 10),
      x: hMatch ? parseFloat(hMatch[1]) : 72,
      y: vMatch ? parseFloat(vMatch[1]) : 72,
      width: wMatch ? Math.max(24, parseFloat(wMatch[1])) : 200,
      height: hgtMatch ? Math.max(14, parseFloat(hgtMatch[1])) : 18,
    };
  } catch (err) {
    return { ok: false, reason: err.message || 'synctex view failed' };
  }
}

export function publishJumpEvent(jumpData) {
  mkdirSync(SIDECAR_DATA_DIR, { recursive: true });
  const payload = { ...jumpData, ts: Date.now() };
  writeFileSync(JUMP_EVENT_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

export function readJumpEvent(pdfPath, since = 0) {
  try {
    if (!existsSync(JUMP_EVENT_FILE)) return null;
    const ev = JSON.parse(readFileSync(JUMP_EVENT_FILE, 'utf8'));
    if (!ev || !ev.ts || ev.ts <= Number(since || 0)) return null;
    if (pdfPath && ev.pdfPath) {
      const a=readingStateKey(ev.pdfPath);
      const b=readingStateKey(pdfPath);
      if (a !== b) return null;
    }
    return ev;
  } catch {
    return null;
  }
}

function pdfHash(pdfPath) {
  return createHash('sha256').update((process.platform==='win32'?path.normalize(pdfPath).toLowerCase():path.normalize(pdfPath))).digest('hex').slice(0, 24);
}

/**
 * Sidecar annotation backup store (lives in sidecar_data, never pollutes LaTeX project folders).
 */
export function loadSidecarBackup(pdfPath) {
  try {
    const file = path.join(ANNOTATIONS_DIR, `${pdfHash(pdfPath)}.json`);
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed?.comments) ? parsed.comments : [];
  } catch {
    return [];
  }
}

export function saveSidecarBackup(pdfPath, comments) {
  try {
    mkdirSync(ANNOTATIONS_DIR, { recursive: true });
    const file = path.join(ANNOTATIONS_DIR, `${pdfHash(pdfPath)}.json`);
    const unresolved = (Array.isArray(comments) ? comments : []).filter((c) => c && c.status !== 'resolved');
    writeFileSync(file, JSON.stringify({ pdfPath, updatedAt: Date.now(), comments: unresolved }, null, 2), 'utf8');
  } catch {}
}

/**
 * Enrich a comment object with SyncTeX { file, line } if .synctex.gz exists.
 */
export async function enrichCommentWithSyncTex(pdfPath, comment, pageSize = { width: 595.28, height: 841.89 }) {
  if (!comment || !findSyncTexFile(pdfPath)) return comment;
  if (comment.synctex && comment.synctex.file && comment.synctex.line) return comment;
  const r = (Array.isArray(comment.textRects) && comment.textRects[0]) || comment.rect;
  if (!r) return comment;
  const rx = typeof r.xRatio === 'number' ? r.xRatio : r.x;
  const ry = typeof r.yRatio === 'number' ? r.yRatio : r.y;
  const rw = typeof r.wRatio === 'number' ? r.wRatio : (r.w || 0);
  const rh = typeof r.hRatio === 'number' ? r.hRatio : (r.h || 0);
  if (typeof rx !== 'number' || typeof ry !== 'number') return comment;
  const xPt = (rx + rw * 0.5) * pageSize.width;
  const yPt = (ry + rh * 0.5) * pageSize.height;
  const res = await inverseSearch(pdfPath, comment.page || 1, xPt, yPt);
  if (res.ok) {
    return {
      ...comment,
      synctex: { file: res.texFile, relFile: res.relFile, line: res.line, column: res.column },
    };
  }
  return comment;
}

/**
 * Parse a local filesystem path from raw path, quoted string, file:/// URI, or Markdown link.
 * @param {string} rawInput
 * @returns {string}
 */
export function parseLocalPathInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  let text = rawInput.trim();
  if (!text) return '';

  const mdMatch = text.match(/\[[^\]]*\]\((file:\/\/\/[^)]+)\)/i);
  if (mdMatch) {
    text = mdMatch[1].trim();
  }

  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }

  if (text.toLowerCase().startsWith('file://')) {
    try {
      text = fileURLToPath(text);
    } catch {
      text = text.replace(/^file:\/\/\/?/i, '');
      try {
        text = decodeURIComponent(text);
      } catch {}
    }
  }

  if (/^\/[A-Za-z]:/.test(text)) {
    text = text.slice(1);
  }
  return path.normalize(text);
}

/**
 * Record an opened PDF in recent history (capped at 30 items).
 * @param {string} pdfPath
 */
export function recordRecentPdf(pdfPath) {
  const normalized = parseLocalPathInput(pdfPath);
  if (!normalized || !normalized.toLowerCase().endsWith('.pdf') || !existsSync(normalized)) {
    return null;
  }
  try {
    const st = statSync(normalized);
    if (!st.isFile()) return null;
    mkdirSync(SIDECAR_DATA_DIR, { recursive: true });
    const existing = loadRecentPdfs();
    const key = normalized.toLowerCase();
    const entry = {
      path: normalized,
      name: path.basename(normalized),
      size: st.size,
      mtime: st.mtimeMs,
      openedAt: Date.now(),
    };
    const next = [entry, ...existing.filter((item) => String(item?.path || '').toLowerCase() !== key)].slice(0, 30);
    writeFileSync(RECENT_PDFS_FILE, JSON.stringify(next, null, 2), 'utf8');
    return entry;
  } catch {
    return null;
  }
}

/**
 * Load recent opened PDFs that still exist on disk.
 */
export function loadRecentPdfs() {
  try {
    if (!existsSync(RECENT_PDFS_FILE)) return [];
    const parsed = JSON.parse(readFileSync(RECENT_PDFS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.path === 'string' && existsSync(item.path));
  } catch {
    return [];
  }
}

/**
 * Publish a live open-PDF event for the PDF Reviewer side pane and record history.
 * @param {string} pdfPath
 * @param {number} [page=1]
 */
export function publishOpenEvent(pdfPath, page = 1) {
  const normalized = parseLocalPathInput(pdfPath);
  if (!normalized || !normalized.toLowerCase().endsWith('.pdf')) {
    throw new Error("CRITICAL: 'pdfPath' must point to a .pdf file");
  }
  if (!existsSync(normalized)) {
    throw new Error(`CRITICAL: PDF file not found: ${normalized}`);
  }
  const st = statSync(normalized);
  if (!st.isFile()) {
    throw new Error(`CRITICAL: Path is not a file: ${normalized}`);
  }
  recordRecentPdf(normalized);
  mkdirSync(SIDECAR_DATA_DIR, { recursive: true });
  const payload = {
    pdfPath: normalized,
    name: path.basename(normalized),
    page: Math.max(1, Number(page) || 1),
    ts: Date.now(),
  };
  writeFileSync(OPEN_EVENT_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}

/**
 * Read latest open-PDF event newer than sinceTs (and within maxAgeMs when sinceTs === 0).
 * @param {number} [sinceTs=0]
 * @param {number} [maxAgeMs=600000]
 */
export function readOpenEvent(sinceTs = 0, maxAgeMs = 10 * 60 * 1000) {
  try {
    if (!existsSync(OPEN_EVENT_FILE)) return null;
    const ev = JSON.parse(readFileSync(OPEN_EVENT_FILE, 'utf8'));
    const since = Number(sinceTs || 0);
    if (!ev || !ev.ts || ev.ts <= since) return null;
    if (since === 0 && Date.now() - Number(ev.ts) > maxAgeMs) return null;
    if (!ev.pdfPath || !existsSync(ev.pdfPath)) return null;
    return ev;
  } catch {
    return null;
  }
}
