import { createHash } from 'node:crypto';
import { open, opendir, realpath, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { localFilePath } from './preview-files.mjs';

const unpack = promisify(gunzip);
const key = (path) => (process.platform === 'win32' ? path.toLowerCase() : path);
const isSource = (name) => /\.(?:tex|ltx|sty|cls|bbl)$/i.test(name);
const isIndex = (name) => /\.synctex(?:\.gz)?$/i.test(name);
const stem = (name) => key(basename(name).replace(/\.(?:pdf|fls|synctex(?:\.gz)?)$/i, ''));
const clean = (value) =>
  value
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .replaceAll('\\', '/')
    .replace(/\/\.\//g, '/');
const skipped = new Set(['node_modules', '__pycache__', 'vendor']);
const noIndex = '未找到匹配的 SyncTeX 索引，请用 -synctex=1 编译并打开对应的 PDF。';
const metadata = new Map();
const tempRoot = await realpath(tmpdir()).catch(() => resolve(tmpdir()));
const broad = (dir) =>
  dirname(dir) === dir || [homedir(), tempRoot, '/tmp', '/private/tmp', '/Users', '/home'].includes(dir);

function inside(root, file) {
  const rel = relative(root, file);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

async function fileIn(root, path) {
  if (!inside(root, path)) return null;
  try {
    const file = await realpath(path);
    if (inside(root, file) && (await stat(file)).isFile()) return file;
  } catch {}
  return null;
}

// Cache only parsed build records. Relative project paths are rebuilt against
// the current root, even if an identical older checkout still exists.
async function readRecord(file) {
  const { size, mtimeMs, ctimeMs } = await stat(file);
  const stamp = [size, mtimeMs, ctimeMs].join(':');
  if (metadata.get(file)?.stamp === stamp) return metadata.get(file).value;
  const index = isIndex(file);
  const limit = index ? 24 * 1024 * 1024 : 2 * 1024 * 1024;
  if (size > limit) throw Error('编译索引过大，请清理后重新编译。');
  const handle = await open(file, 'r');
  let bytes;
  try {
    bytes = await handle.readFile();
  } finally {
    await handle.close();
  }
  if (/\.gz$/i.test(file)) bytes = await unpack(bytes, { maxOutputLength: 96 * 1024 * 1024 });
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('gb18030').decode(bytes);
  }
  const inputs = new Set(),
    outputs = new Set();
  const entries = index ? /^Input:\d+:(.+)$/gm : /^INPUT (.+)$/gm;
  for (const [, raw] of text.matchAll(entries)) {
    if (isSource(clean(raw))) inputs.add(clean(raw));
    if (inputs.size > 10000) throw Error('编译输入过多。');
  }
  if (!index) for (const [, raw] of text.matchAll(/^OUTPUT (.+\.pdf)$/gim)) outputs.add(clean(raw));
  const value = {
    inputs: [...inputs],
    outputs: [...outputs],
    cwd: clean(text.match(/^PWD (.+)$/m)?.[1] || ''),
  };
  metadata.set(file, { stamp, value });
  if (metadata.size > 48) metadata.delete(metadata.keys().next().value);
  return value;
}

async function header(file) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(buffer);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function projectScope(anchor, workspaceUris) {
  const roots = [];
  for (const uri of Array.isArray(workspaceUris) ? workspaceUris.slice(0, 32) : []) {
    try {
      const root = await realpath(localFilePath(uri));
      if (inside(root, anchor)) roots.push(root);
    } catch {}
  }
  const workspace = roots.sort((a, b) => b.length - a.length)[0];
  const local = dirname(anchor);
  let hint;
  if (/\.tex$/i.test(anchor)) {
    const raw = (await header(anchor)).match(/^\s*%\s*!\s*TeX\s+root\s*=\s*(.+?)\s*$/im)?.[1];
    if (raw) hint = resolve(local, raw.replace(/^['"]|['"]$/g, ''));
  }
  // Stop at a project marker. Never recursively walk a drive or the user's home.
  let root = workspace && !broad(workspace) ? workspace : local;
  for (let dir = local, depth = 0; depth < 9 && !broad(dir); depth++, dir = dirname(dir)) {
    if (dir === workspace) {
      root = dir;
      break;
    }
    const marker = await Promise.all(
      ['.git', 'latexmkrc', '.latexmkrc'].map((name) => stat(join(dir, name)).catch(() => null))
    );
    if (marker.some(Boolean)) {
      root = dir;
      break;
    }
    if (hint && dirname(hint) === dir) root = dir;
    if (!workspace && depth === 1 && !hint && !broad(local)) root = dir;
    if (!workspace && depth > 0) {
      const main = join(dir, basename(anchor).replace(/\.pdf$/i, '.tex'));
      if (await fileIn(dir, main)) {
        root = dir;
        break;
      }
    }
  }
  if (workspace && !broad(workspace) && !inside(workspace, root)) root = workspace;
  if (hint) hint = await fileIn(root, hint);
  return { root, hint };
}

async function inventory(root, anchor) {
  const files = [],
    queue = [
      [dirname(anchor), 0],
      [root, 0],
    ],
    seen = new Set();
  // Give declared relative outputs priority in large projects. Never run Perl.
  for (const name of ['.latexmkrc', 'latexmkrc']) {
    const rc = await fileIn(root, join(root, name));
    if (!rc) continue;
    const text = await header(rc).catch(() => '');
    for (const [, value] of text.matchAll(/^\s*\$(?:out_dir|aux_dir)\s*=\s*['"]([^'"]+)['"]\s*;/gm)) {
      const dir = resolve(root, value);
      if (inside(root, dir) && (await realpath(dir).catch(() => null)) === dir) queue.unshift([dir, 0]);
    }
  }
  let remaining = 14000;
  while (queue.length && remaining > 0 && seen.size < 640) {
    const [dir, depth] = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    try {
      for await (const item of await opendir(dir)) {
        if (--remaining < 0) break;
        if (item.isSymbolicLink() || item.name.startsWith('.')) continue;
        const path = join(dir, item.name);
        if (!broad(root) && item.isDirectory() && depth < 9 && !skipped.has(item.name))
          queue.push([path, depth + 1]);
        if (item.isFile() && /\.(?:pdf|fls|tex|ltx|synctex(?:\.gz)?)$/i.test(item.name)) files.push(path);
      }
    } catch {}
  }
  return files;
}

function matchMain(root, files, recorded) {
  if (!recorded) return null;
  // A missing file inside the active root cannot be a relocated checkout.
  if (isAbsolute(recorded) && inside(root, recorded)) {
    return files.find((file) => key(file) === key(resolve(recorded))) || null;
  }
  const parts = recorded.split('/').filter(Boolean);
  let best = 0,
    matches = [];
  for (const file of files) {
    const rel = relative(root, file).split(sep);
    let score = 0;
    while (
      score < Math.min(parts.length, rel.length) &&
      key(rel.at(-score - 1)) === key(parts.at(-score - 1))
    )
      score++;
    if (score > best) {
      best = score;
      matches = [file];
    } else if (score && score === best) matches.push(file);
  }
  return matches.length === 1 ? matches[0] : null;
}

async function binding(root, files, index, pdf, record, fls) {
  const main = record.inputs.find((name) => /\.(tex|ltx)$/i.test(name));
  const absolute = (raw) => isAbsolute(raw) || /^[A-Za-z]:\//.test(raw);
  if (!main) return null;
  const mapped = matchMain(root, files, main);
  if (!mapped) return null;
  // Rebase a moved project by the components shared with its recorded main.
  const current = relative(root, mapped).split(sep);
  const old = main.split('/');
  let common = 0;
  while (
    common < Math.min(old.length, current.length) &&
    key(old.at(-common - 1)) === key(current.at(-common - 1))
  )
    common++;
  const prefix = old.slice(0, -common).join('/') + '/';
  const base = resolve(root, ...current.slice(0, -common));
  const mapAbsolute = (raw) =>
    key(raw).startsWith(key(prefix)) ? resolve(base, raw.slice(prefix.length)) : null;
  // PWD is not necessarily the main file's directory. For relative inputs
  // derive it from the recorded main path; an old PWD must not escape root.
  const cwd = absolute(main) ? (fls?.cwd && mapAbsolute(fls.cwd + '/')) || dirname(mapped) : base;
  if (!inside(root, cwd)) return null;
  const mapPath = (raw) => {
    if (!absolute(raw)) return resolve(cwd, raw);
    if (fls?.cwd && key(raw).startsWith(key(fls.cwd + '/')))
      return resolve(cwd, raw.slice(fls.cwd.length + 1));
    if (isAbsolute(raw) && inside(root, raw)) return resolve(raw);
    return mapAbsolute(raw);
  };
  const sources = new Map();
  for (const raw of record.inputs) {
    const file = mapPath(raw);
    if (file && inside(root, file)) sources.set(key(file), raw);
  }
  if (!sources.has(key(mapped))) return null;
  const outputs = fls?.outputs.map(mapPath).filter(Boolean) || [];
  if (outputs.length && !outputs.some((path) => key(path) === key(pdf))) return null;
  return {
    root,
    cwd,
    main: relative(root, mapped),
    pdf: relative(root, pdf),
    index: relative(root, index),
    inputFor(file) {
      return sources.get(key(file));
    },
    async resolveInput(raw) {
      const file = mapPath(clean(raw));
      if (!file || !sources.has(key(file))) return null;
      return fileIn(root, file);
    },
  };
}

export async function resolveLatexProject({
  pdfPath,
  texFile,
  workspaceUris,
  preferredPdfs = [],
  choice,
} = {}) {
  const anchor = await realpath(localFilePath(texFile || pdfPath));
  const { root, hint } = await projectScope(anchor, workspaceUris);
  const files = await inventory(root, anchor);
  const source = texFile ? anchor : null;
  const pdf = pdfPath ? await realpath(localFilePath(pdfPath)) : null;
  const preferred = new Set(
    (Array.isArray(preferredPdfs) ? preferredPdfs : []).filter((p) => typeof p === 'string').map(key)
  );
  const pdfs = files.filter((f) => /\.pdf$/i.test(f));
  const indexes = files.filter((f) => isIndex(f) && (!pdf || stem(f) === stem(pdf)));
  const candidates = [];
  let failure;
  for (const index of indexes) {
    const matches = pdfs.filter((p) => stem(p) === stem(index));
    const adjacent = matches.find((p) => dirname(p) === dirname(index));
    // A sibling index belongs to its own PDF, not a same-named export.
    const partners = (adjacent ? [adjacent] : matches).filter((p) => !pdf || key(p) === key(pdf));
    if (!partners.length) continue;
    if (!adjacent && pdf && indexes.some((f) => dirname(f) === dirname(pdf))) continue;
    try {
      const record = await readRecord(index);
      const flsFiles = files.filter((f) => /\.fls$/i.test(f) && stem(f) === stem(index));
      const fls =
        flsFiles.find((f) => dirname(f) === dirname(index)) || (flsFiles.length === 1 ? flsFiles[0] : null);
      const recorder = fls ? await readRecord(fls).catch(() => null) : null;
      for (const path of partners) {
        const project = await binding(root, files, index, path, record, recorder);
        if (!project) {
          failure = '无法确认当前项目的源码或编译路径，请重新编译。';
          continue;
        }
        if (source && !project.inputFor(source)) continue;
        if (hint && key(resolve(root, project.main)) !== key(hint)) continue;
        const id = createHash('sha256')
          .update(JSON.stringify([project.pdf, project.index]))
          .digest('hex');
        candidates.push({ project, id, preferred: preferred.has(key(path)) });
      }
    } catch (error) {
      failure = '同步索引不可用，请等待编译完成或重新编译。';
    }
  }
  const pool = candidates.some((c) => c.preferred) ? candidates.filter((c) => c.preferred) : candidates;
  if (!pool.length) return { ok: false, reason: failure || noIndex };
  const selected = choice ? pool.find((c) => c.id === choice) : pool.length === 1 ? pool[0] : null;
  if (!selected)
    return {
      ok: false,
      reason: '找到多个编译结果，请选择对应的 PDF 和同步索引。',
      choices: pool.map(({ project, id }) => ({ id, label: project.pdf + ' · ' + project.index })),
    };
  return { ok: true, project: selected.project };
}
