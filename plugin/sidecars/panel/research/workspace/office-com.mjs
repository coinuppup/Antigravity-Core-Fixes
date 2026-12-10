/* Silent COM-to-PDF session converter for legacy .doc / .ppt files (100 MB LRU cap, auto-cleaned on exit). */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CACHE_ROOT = path.join(os.tmpdir(), 'ag-office-preview');
const SESSION_DIR = path.join(CACHE_ROOT, `session-${process.pid}`);
const MAX_CACHE_BYTES = 100 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 30;
const MAX_SOURCE_BYTES = 100 * 1024 * 1024;
const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const inFlight = new Map();
let hooksRegistered = false;
let orphanCleaned = false;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code !== 'ESRCH';
  }
}

function cleanupOrphanSessionsSync() {
  try {
    if (!fs.existsSync(CACHE_ROOT)) return;
    const now = Date.now();
    const entries = fs.readdirSync(CACHE_ROOT, { withFileTypes: true });
    for (const ent of entries) {
      const fullPath = path.join(CACHE_ROOT, ent.name);
      if (ent.name === `session-${process.pid}`) continue;
      if (ent.isDirectory() && /^session-(\d+)$/.test(ent.name)) {
        const pid = parseInt(ent.name.slice(8), 10);
        if (!isPidAlive(pid)) {
          try { fs.rmSync(fullPath, { recursive: true, force: true }); } catch {}
        }
        continue;
      }
      try {
        const st = fs.statSync(fullPath);
        if (now - st.mtimeMs > ORPHAN_MAX_AGE_MS) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {}
    }
  } catch {}
}

function cleanupOwnSessionSync() {
  try {
    if (fs.existsSync(SESSION_DIR)) {
      fs.rmSync(SESSION_DIR, { recursive: true, force: true });
    }
  } catch {}
  try {
    if (fs.existsSync(CACHE_ROOT) && fs.readdirSync(CACHE_ROOT).length === 0) {
      fs.rmdirSync(CACHE_ROOT);
    }
  } catch {}
}

function ensureLifecycleHooks() {
  if (!orphanCleaned) {
    orphanCleaned = true;
    cleanupOrphanSessionsSync();
  }
  if (hooksRegistered) return;
  hooksRegistered = true;
  process.once('exit', cleanupOwnSessionSync);
}

function enforceLruLimit(keepKey) {
  try {
    if (!fs.existsSync(SESSION_DIR)) return;
    const dirs = fs.readdirSync(SESSION_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    const items = [];
    let totalBytes = 0;
    for (const dir of dirs) {
      const entryDir = path.join(SESSION_DIR, dir.name);
      let entrySize = 0;
      let latestMtime = 0;
      try {
        for (const f of fs.readdirSync(entryDir)) {
          const st = fs.statSync(path.join(entryDir, f));
          if (st.isFile()) {
            entrySize += st.size;
            if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
          }
        }
      } catch {}
      totalBytes += entrySize;
      items.push({ key: dir.name, dir: entryDir, size: entrySize, mtimeMs: latestMtime });
    }
    items.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let count = items.length;
    for (const item of items) {
      if (totalBytes <= MAX_CACHE_BYTES && count <= MAX_CACHE_ENTRIES) break;
      if (item.key === keepKey) continue;
      try {
        fs.rmSync(item.dir, { recursive: true, force: true });
        totalBytes -= item.size;
        count -= 1;
      } catch {}
    }
  } catch {}
}

function hasPdfHeader(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(5);
    const read = fs.readSync(fd, buf, 0, 5, 0);
    return read === 5 && buf.toString('ascii') === '%PDF-';
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function buildComScript(ext) {
  if (ext === 'doc') {
    return `
$ErrorActionPreference = 'Stop'
$src = $env:AG_SRC_PATH
$dst = $env:AG_DST_PATH
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  try { $word.AutomationSecurity = 3 } catch {}
  $doc = $word.Documents.Open($src, $false, $true, $false, '', '', $true)
  $doc.ExportAsFixedFormat($dst, 17, $false, 0)
} finally {
  if ($doc -ne $null) {
    try { $doc.Close([ref]$false) } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) } catch {}
  }
  if ($word -ne $null) {
    try {
      if ($word.Documents.Count -eq 0) { $word.Quit([ref]$false) }
    } catch {}
    try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) } catch {}
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
`;
  }
  return `
$ErrorActionPreference = 'Stop'
$src = $env:AG_SRC_PATH
$dst = $env:AG_DST_PATH
$hadPpt = @(Get-Process POWERPNT -ErrorAction SilentlyContinue).Count -gt 0
for ($attempt = 1; $attempt -le 2; $attempt++) {
  $ppt = $null
  $pres = $null
  try {
    $ppt = New-Object -ComObject PowerPoint.Application
    try { $ppt.DisplayAlerts = 1 } catch {}
    try { $ppt.AutomationSecurity = 3 } catch {}
    $pres = $ppt.Presentations.Open($src, -1, 0, 0)
    $pres.SaveAs($dst, 32)
    break
  } catch {
    if ($attempt -ge 2) { throw }
    Start-Sleep -Milliseconds 600
  } finally {
    if ($pres -ne $null) {
      try { $pres.Close() } catch {}
      try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) } catch {}
    }
    if ($ppt -ne $null) {
      try {
        if ((-not $hadPpt) -and ($ppt.Presentations.Count -eq 0)) { $ppt.Quit() }
      } catch {}
      try { [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) } catch {}
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }
}
`;
}

function runComExport(srcPath, dstPath, ext) {
  const encoded = Buffer.from(buildComScript(ext), 'utf16le').toString('base64');
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Sta', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        env: { ...process.env, AG_SRC_PATH: srcPath, AG_DST_PATH: dstPath },
        windowsHide: true,
        timeout: 60000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, _stdout, stderr) => {
        if (err) {
          const detail = (stderr || err.message || '').trim();
          rejectPromise(new Error(detail || 'Office COM 导出失败'));
          return;
        }
        resolvePromise();
      }
    );
  });
}

export async function convertToSessionPdf(filePath) {
  ensureLifecycleHooks();
  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: '无效的文件路径' };
  }
  if (process.platform !== 'win32') {
    return { ok: false, error: '仅 Windows 支持本地 Microsoft Office COM 转换' };
  }

  const resolvedPath = path.resolve(filePath);
  const ext = path.extname(resolvedPath).slice(1).toLowerCase();
  if (ext !== 'doc' && ext !== 'ppt') {
    return { ok: false, error: `不支持的旧版 Office 格式: ${ext}` };
  }

  let st;
  try {
    st = fs.statSync(resolvedPath);
  } catch {
    return { ok: false, error: '文件不存在或无法读取' };
  }
  if (!st.isFile()) {
    return { ok: false, error: '目标不是有效文件' };
  }
  if (st.size > MAX_SOURCE_BYTES) {
    return { ok: false, error: '文件超过 100 MB 预览上限' };
  }

  const key = crypto
    .createHash('sha256')
    .update(`${resolvedPath.toLowerCase()}|${st.size}|${Math.floor(st.mtimeMs)}`)
    .digest('hex')
    .slice(0, 16);

  const entryDir = path.join(SESSION_DIR, key);
  const pdfPath = path.join(entryDir, 'preview.pdf');
  const tmpPath = path.join(entryDir, `preview-${Date.now()}.tmp.pdf`);

  if (fs.existsSync(pdfPath) && hasPdfHeader(pdfPath)) {
    const now = new Date();
    try { fs.utimesSync(pdfPath, now, now); } catch {}
    return { ok: true, pdfPath, cached: true };
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const task = (async () => {
    try {
      fs.mkdirSync(entryDir, { recursive: true });
      await runComExport(resolvedPath, tmpPath, ext);
      if (!fs.existsSync(tmpPath) || !hasPdfHeader(tmpPath)) {
        throw new Error('导出的 PDF 文件损坏或无效');
      }
      if (fs.existsSync(pdfPath)) {
        try { fs.unlinkSync(pdfPath); } catch {}
      }
      fs.renameSync(tmpPath, pdfPath);
      enforceLruLimit(key);
      return { ok: true, pdfPath, cached: false };
    } catch (err) {
      try { fs.rmSync(tmpPath, { force: true }); } catch {}
      return {
        ok: false,
        error: `本地 Office 转换 .${ext} 失败（请确认已安装 Microsoft Office 且文档未加密）：${err?.message || err}`,
      };
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, task);
  return task;
}
