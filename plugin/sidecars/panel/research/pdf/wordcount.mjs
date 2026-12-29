import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g;
const CJK_WITH_PUNCT_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2014\u2018\u2019\u201c\u201d\u2026\u3001-\u3011\u3014-\u301b]/g;
const EN_WORD_RE = /[A-Za-z0-9]+(?:[-'./][A-Za-z0-9]+)*/g;

const wordCountCache = new Map();

export function computeTextStats(rawText) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n');
  const cjkMatches = text.match(CJK_CHAR_RE);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const cjkPunctMatches = text.match(CJK_WITH_PUNCT_RE);
  const cjkWithPunct = cjkPunctMatches ? cjkPunctMatches.length : 0;
  const enMatches = text.match(EN_WORD_RE);
  const enWords = enMatches ? enMatches.length : 0;
  const wordCount = cjkChars + enWords;
  const charsNoSpace = text.replace(/\s+/g, '').length;
  const charsWithSpace = text.length;
  return {
    cjkChars,
    cjkWithPunct,
    enWords,
    wordCount,
    charsNoSpace,
    charsWithSpace,
  };
}

export function findCompanionTex(pdfPath) {
  if (!pdfPath || typeof pdfPath !== 'string') return null;
  const absPdf = resolve(pdfPath);
  const pdfDir = dirname(absPdf);
  const stem = basename(absPdf, extname(absPdf));
  const candidates = [
    join(pdfDir, `${stem}.tex`),
    join(pdfDir, 'main.tex'),
    join(dirname(pdfDir), `${stem}.tex`),
    join(dirname(pdfDir), 'main.tex'),
  ];
  for (const c of candidates) {
    try {
      if (existsSync(c) && statSync(c).isFile()) return resolve(c);
    } catch {}
  }
  return null;
}

function stripTexComments(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      let out = '';
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '%' && (i === 0 || line[i - 1] !== '\\' || (i >= 2 && line[i - 2] === '\\'))) {
          // Handle escaped \% vs real comment (count preceding consecutive backslashes)
          let bs = 0;
          for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) bs++;
          if (bs % 2 === 0) break;
        }
        out += line[i];
      }
      return out;
    })
    .join('\n');
}

function findMatchingDelimiter(str, openIdx, openCh, closeCh) {
  let depth = 0;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function skipWs(str, idx) {
  let i = idx;
  while (i < str.length && /\s/.test(str[i])) i += 1;
  return i;
}

function parseCommandArgs(str, afterCmdIdx, { maxOpt = 2, numReq = 1 } = {}) {
  let i = afterCmdIdx;
  if (str[i] === '*') i += 1;
  const opts = [];
  for (let k = 0; k < maxOpt; k++) {
    const j = skipWs(str, i);
    if (str[j] !== '[') break;
    const end = findMatchingDelimiter(str, j, '[', ']');
    if (end === -1) break;
    opts.push(str.slice(j + 1, end));
    i = end + 1;
  }
  const args = [];
  for (let k = 0; k < numReq; k++) {
    const j = skipWs(str, i);
    if (str[j] !== '{') break;
    const end = findMatchingDelimiter(str, j, '{', '}');
    if (end === -1) break;
    args.push(str.slice(j + 1, end));
    i = end + 1;
  }
  return { endIdx: i, opts, args };
}

function replaceCommandWithBalanced(str, cmdNames, replacer, { maxOpt = 1, numReq = 1 } = {}) {
  const nameSet = new Set(cmdNames);
  let out = '';
  let i = 0;
  while (i < str.length) {
    if (str[i] === '\\') {
      let j = i + 1;
      while (j < str.length && /[A-Za-z]/.test(str[j])) j += 1;
      const cmd = str.slice(i + 1, j);
      if (cmd && nameSet.has(cmd)) {
        const parsed = parseCommandArgs(str, j, { maxOpt, numReq });
        if (parsed.args.length === numReq || numReq === 0) {
          out += replacer(cmd, parsed.args, parsed.opts);
          i = parsed.endIdx;
          continue;
        }
      }
    }
    out += str[i];
    i += 1;
  }
  return out;
}

function unwrapCommand(str, cmdNames, argIndex = 0, { maxOpt = 1, numReq = 1, prefix = '', suffix = '' } = {}) {
  return replaceCommandWithBalanced(
    str,
    cmdNames,
    (_cmd, args) => {
      const inner = args[argIndex] ?? '';
      return `${prefix}${inner}${suffix}`;
    },
    { maxOpt, numReq }
  );
}

function stripCommand(str, cmdNames, { maxOpt = 1, numReq = 1 } = {}) {
  return replaceCommandWithBalanced(str, cmdNames, () => ' ', { maxOpt, numReq });
}

function extractCommandFirstArg(str, cmdNames) {
  const results = [];
  const nameSet = new Set(cmdNames);
  let i = 0;
  while (i < str.length) {
    if (str[i] === '\\') {
      let j = i + 1;
      while (j < str.length && /[A-Za-z]/.test(str[j])) j += 1;
      const cmd = str.slice(i + 1, j);
      if (cmd && nameSet.has(cmd)) {
        const parsed = parseCommandArgs(str, j, { maxOpt: 1, numReq: 1 });
        if (parsed.args.length === 1) {
          results.push({ cmd, title: parsed.args[0], index: i });
          i = parsed.endIdx;
          continue;
        }
      }
    }
    i += 1;
  }
  return results;
}

function formatUnitTokens(raw) {
  return String(raw || '')
    .replace(/\\per\b/g, '/')
    .replace(/\\square\b/g, '2')
    .replace(/\\cubic\b/g, '3')
    .replace(/\\[A-Za-z]+\b/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanInlineMath(mathBody) {
  const s = String(mathBody || '');
  // Keep readable text snippets inside \text{...} or simple variable/value tokens; strip macro noise
  const cleaned = s
    .replace(/\\[A-Za-z]+/g, ' ')
    .replace(/[{}_^\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? ` ${cleaned} ` : ' ';
}

export function stripLatexToProse(rawTex, { includeCaptions = true } = {}) {
  let s = stripTexComments(rawTex);

  // If root document wrapper is present, keep only document body
  const docStart = s.search(/\\begin\s*\{document\}/);
  const docEnd = s.search(/\\end\s*\{document\}/);
  if (docStart !== -1) {
    const bodyStart = s.indexOf('}', docStart) + 1;
    s = docEnd > bodyStart ? s.slice(bodyStart, docEnd) : s.slice(bodyStart);
  }

  // Remove non-prose environments completely
  const nonProseEnvs = [
    'comment',
    'verbatim',
    'lstlisting',
    'minted',
    'tikzpicture',
    'pgfpicture',
    'filecontents',
    'filecontents\\*',
    'thebibliography',
    'equation',
    'equation\\*',
    'align',
    'align\\*',
    'gather',
    'gather\\*',
    'multline',
    'multline\\*',
    'eqnarray',
    'eqnarray\\*',
    'flalign',
    'flalign\\*',
    'split',
    'cases',
  ];
  for (const env of nonProseEnvs) {
    const re = new RegExp(`\\\\begin\\s*\\{${env}\\}[\\s\\S]*?\\\\end\\s*\\{${env}\\}`, 'g');
    s = s.replace(re, ' ');
  }

  // Remove display math blocks
  s = s.replace(/\\\[[\s\S]*?\\\]/g, ' ');
  s = s.replace(/\$\$[\s\S]*?\$\$/g, ' ');

  // Convert siunitx / qty macros into readable tokens before generic macro stripping
  s = replaceCommandWithBalanced(
    s,
    ['SI', 'qty', 'SIrange', 'qtyrange'],
    (cmd, args) => {
      if (cmd.endsWith('range')) return ` ${args[0]} ${args[1]} ${formatUnitTokens(args[2])} `;
      return ` ${args[0]} ${formatUnitTokens(args[1])} `;
    },
    { maxOpt: 1, numReq: 2 }
  );
  // Second pass specifically for 3-arg SIrange/qtyrange if not consumed above
  s = replaceCommandWithBalanced(
    s,
    ['SIrange', 'qtyrange'],
    (_cmd, args) => ` ${args[0]} ${args[1]} ${formatUnitTokens(args[2])} `,
    { maxOpt: 1, numReq: 3 }
  );
  s = replaceCommandWithBalanced(
    s,
    ['num', 'si', 'unit'],
    (cmd, args) => ` ${cmd === 'num' ? args[0] : formatUnitTokens(args[0])} `,
    { maxOpt: 1, numReq: 1 }
  );

  // Strip non-body / metadata / citation / reference commands + their arguments
  s = stripCommand(
    s,
    [
      'newcommand',
      'renewcommand',
      'providecommand',
      'DeclareMathOperator',
    ],
    { maxOpt: 2, numReq: 2 }
  );
  s = stripCommand(
    s,
    [
      'bibliography',
      'bibliographystyle',
      'addbibresource',
      'label',
      'ref',
      'eqref',
      'pageref',
      'autoref',
      'cref',
      'Cref',
      'cite',
      'citep',
      'citet',
      'parencite',
      'textcite',
      'supercite',
      'nocite',
      'includegraphics',
      'graphicspath',
      'hspace',
      'vspace',
      'phantom',
      'hphantom',
      'vphantom',
      'usepackage',
      'documentclass',
      'pagestyle',
      'thispagestyle',
      'pagenumbering',
      'url',
      'doi',
      'hittitle',
      'hitdepartment',
      'hitdiscipline',
      'hitadvisor',
      'hitauthor',
      'hitstudentid',
      'hitdate',
      'hitcoverdate',
    ],
    { maxOpt: 2, numReq: 1 }
  );
  s = stripCommand(s, ['setlength', 'setcounter', 'addtocounter', 'setstretch'], { maxOpt: 0, numReq: 2 });
  s = stripCommand(
    s,
    ['printbibliography', 'makecover', 'maketoc', 'tableofcontents', 'listoffigures', 'listoftables', 'newpage', 'clearpage', 'cleardoublepage', 'maketitle'],
    { maxOpt: 1, numReq: 0 }
  );

  if (!includeCaptions) {
    s = stripCommand(s, ['caption', 'captionof'], { maxOpt: 1, numReq: 1 });
  }

  // Unwrap multi-arg text-carrying macros multiple passes for nested braces
  for (let pass = 0; pass < 4; pass++) {
    s = unwrapCommand(s, ['textcolor', 'href'], 1, { maxOpt: 1, numReq: 2, prefix: ' ', suffix: ' ' });
    s = unwrapCommand(
      s,
      [
        'textbf',
        'textit',
        'emph',
        'underline',
        'textrm',
        'textsf',
        'texttt',
        'textsc',
        'text',
        'mathrm',
        'mathbf',
        'mathit',
        'hl',
        'caption',
        'chapter',
        'section',
        'subsection',
        'subsubsection',
        'paragraph',
        'subparagraph',
        'footnote',
        'title',
        'author',
      ],
      0,
      { maxOpt: 1, numReq: 1, prefix: '\n', suffix: '\n' }
    );
  }

  // Replace inline math $...$ and \(...\)
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_m, body) => cleanInlineMath(body));
  s = s.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (_m, body) => cleanInlineMath(body));

  // Clean remaining \begin{...} / \end{...} markers (such as itemize/enumerate/table/figure wrappers)
  s = s.replace(/\\(?:begin|end)\s*\{[^}]*\}(?:\[[^\]]*\])?/g, ' ');
  s = s.replace(/\\item(?:\[[^\]]*\])?/g, '\n');

  // Remove remaining LaTeX commands, special escaped punctuation, table delimiters & braces
  s = s.replace(/\\%/g, '%');
  s = s.replace(/\\&/g, '&');
  s = s.replace(/\\_/g, '_');
  s = s.replace(/\\\\/g, '\n');
  s = s.replace(/\\[A-Za-z]+\*?(?:\[[^\]]*\])?/g, ' ');
  s = s.replace(/[{}~]/g, ' ');
  s = s.replace(/^\s*&+|\s+&\s+/gm, ' ');
  s = s.replace(/[ \t]+/g, ' ');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function resolveTexIncludePath(baseDir, rawTarget) {
  const clean = String(rawTarget || '').trim();
  if (!clean) return null;
  const abs = isAbsolute(clean) ? clean : join(baseDir, clean);
  const candidates = extname(abs) ? [abs] : [abs, `${abs}.tex`];
  for (const c of candidates) {
    try {
      if (existsSync(c) && statSync(c).isFile()) return resolve(c);
    } catch {}
  }
  return null;
}

function collectTexTree(rootTexPath) {
  const absRoot = resolve(rootTexPath);
  const files = new Set();
  const orderedChunks = [];

  function walk(filePath, visited) {
    const key = filePath.toLowerCase();
    if (visited.has(key)) return;
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    files.add(filePath);

    let raw = '';
    try {
      raw = readFileSync(filePath, 'utf8');
    } catch {
      return;
    }

    // Only keep body when walking the root file
    let content = stripTexComments(raw);
    if (absRoot.toLowerCase() === key) {
      const docStart = content.search(/\\begin\s*\{document\}/);
      const docEnd = content.search(/\\end\s*\{document\}/);
      if (docStart !== -1) {
        const bodyStart = content.indexOf('}', docStart) + 1;
        content = docEnd > bodyStart ? content.slice(bodyStart, docEnd) : content.slice(bodyStart);
      }
    }

    const includeRe = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g;
    let lastIndex = 0;
    let m;
    while ((m = includeRe.exec(content)) !== null) {
      const before = content.slice(lastIndex, m.index);
      if (before.trim()) {
        orderedChunks.push({ filePath, rawTex: before });
      }
      const incPath = resolveTexIncludePath(dirname(filePath), m[1]);
      if (incPath) {
        walk(incPath, nextVisited);
      }
      lastIndex = includeRe.lastIndex;
    }
    const tail = content.slice(lastIndex);
    if (tail.trim()) {
      orderedChunks.push({ filePath, rawTex: tail });
    }
  }

  walk(absRoot, new Set());
  return { files: Array.from(files), orderedChunks };
}

function buildSectionBreakdown(rootDir, orderedChunks) {
  // Concatenate chunks while tracking file provenance per top-level section/chapter boundary
  const segments = [];
  let current = null;

  const pushSegment = (title, relFile, rawTex) => {
    if (!rawTex || !rawTex.trim()) return;
    segments.push({ title, relFile, rawTex });
  };

  for (const chunk of orderedChunks) {
    const relFile = relative(rootDir, chunk.filePath).replace(/\\/g, '/') || basename(chunk.filePath);
    const headings = extractCommandFirstArg(chunk.rawTex, ['chapter', 'section']);
    if (headings.length === 0) {
      if (current) {
        current.rawTex += `\n${chunk.rawTex}`;
      } else {
        current = { title: relFile, relFile, rawTex: chunk.rawTex };
      }
      continue;
    }

    const beforeFirst = chunk.rawTex.slice(0, headings[0].index);
    if (beforeFirst.trim()) {
      if (current) current.rawTex += `\n${beforeFirst}`;
      else current = { title: relFile, relFile, rawTex: beforeFirst };
    }

    for (let i = 0; i < headings.length; i++) {
      if (current) pushSegment(current.title, current.relFile, current.rawTex);
      const startIdx = headings[i].index;
      const endIdx = i + 1 < headings.length ? headings[i + 1].index : chunk.rawTex.length;
      const cleanTitle = stripLatexToProse(headings[i].title).replace(/\s+/g, ' ').trim() || relFile;
      current = {
        title: cleanTitle,
        relFile,
        rawTex: chunk.rawTex.slice(startIdx, endIdx),
      };
    }
  }
  if (current) pushSegment(current.title, current.relFile, current.rawTex);

  return segments
    .map((seg) => {
      const prose = stripLatexToProse(seg.rawTex, { includeCaptions: true });
      const stats = computeTextStats(prose);
      return {
        title: seg.title,
        relFile: seg.relFile,
        cjkChars: stats.cjkChars,
        cjkWithPunct: stats.cjkWithPunct,
        wordCount: stats.wordCount,
        charsNoSpace: stats.charsNoSpace,
      };
    })
    .filter((seg) => seg.wordCount > 0 || seg.cjkWithPunct > 0);
}

export function analyzeWordCount(targetPath, companion) {
  if (!targetPath || typeof targetPath !== 'string') {
    return { ok: false, error: 'Missing target path' };
  }
  const absTarget = resolve(targetPath);
  if (!existsSync(absTarget)) {
    return { ok: false, error: `File not found: ${absTarget}` };
  }

  const ext = extname(absTarget).toLowerCase();
  const isTexInput = ext === '.tex';
  const texRoot = isTexInput ? absTarget : companion || findCompanionTex(absTarget);

  let pdfMtimeMs = 0;
  if (!isTexInput) {
    try {
      pdfMtimeMs = Math.round(statSync(absTarget).mtimeMs);
    } catch {}
  }

  if (!texRoot) {
    return {
      ok: true,
      mode: 'pdf_only',
      pdfPath: absTarget,
      texRoot: null,
      pdfMtimeMs,
      updatedAt: Date.now(),
    };
  }

  const { files, orderedChunks } = collectTexTree(texRoot);
  let maxMtimeMs = pdfMtimeMs;
  for (const f of files) {
    try {
      const mt = Math.round(statSync(f).mtimeMs);
      if (mt > maxMtimeMs) maxMtimeMs = mt;
    } catch {}
  }

  const cacheKey = `${process.platform==='win32'?texRoot.toLowerCase():texRoot}|${maxMtimeMs}|${files.length}`;
  const cached = wordCountCache.get(cacheKey);
  if (cached) return cached;

  const combinedRaw = orderedChunks.map((c) => c.rawTex).join('\n\n');
  const proseWithCaptions = stripLatexToProse(combinedRaw, { includeCaptions: true });
  const proseNoCaptions = stripLatexToProse(combinedRaw, { includeCaptions: false });
  const stats = computeTextStats(proseWithCaptions);
  const proseNoCaptionStats = computeTextStats(proseNoCaptions);
  const sections = buildSectionBreakdown(dirname(texRoot), orderedChunks);

  const result = {
    ok: true,
    mode: 'latex',
    pdfPath: isTexInput ? null : absTarget,
    texRoot,
    texRelName: basename(texRoot),
    texFilesCount: files.length,
    texFiles: files.map((f) => relative(dirname(texRoot), f).replace(/\\/g, '/') || basename(f)),
    pdfMtimeMs,
    maxMtimeMs,
    updatedAt: Date.now(),
    stats,
    proseNoCaptionStats,
    sections,
  };

  if (wordCountCache.size > 32) wordCountCache.clear();
  wordCountCache.set(cacheKey, result);
  return result;
}

const isCli = Boolean(
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
);

if (isCli) {
  const args = process.argv.slice(2);
  const jsonFlag = args.includes('--json');
  const targetArg = args.find((a) => !a.startsWith('-'));
  if (!targetArg) {
    console.error('Usage: node wordcount.mjs <path-to-pdf-or-tex> [--json]');
    process.exit(1);
  }
  const out = analyzeWordCount(targetArg);
  if (jsonFlag) {
    console.log(JSON.stringify(out, null, 2));
    process.exit(out.ok ? 0 : 1);
  }
  if (!out.ok) {
    console.error(`Error: ${out.error}`);
    process.exit(1);
  }
  if (out.mode === 'pdf_only') {
    console.log(`Mode: pdf_only (no companion .tex found next to ${out.pdfPath})`);
    process.exit(0);
  }
  console.log(`TeX Root: ${out.texRoot} (${out.texFilesCount} files)`);
  console.log(`纯汉字数:           ${out.stats.cjkChars}`);
  console.log(`中文字符(含标点):   ${out.stats.cjkWithPunct}`);
  console.log(`总字数(Word口径):   ${out.stats.wordCount}`);
  console.log(`字符数(不计空格):   ${out.stats.charsNoSpace}`);
  console.log(`字符数(计空格):     ${out.stats.charsWithSpace}`);
  console.log(`英文/数字词数:      ${out.stats.enWords}`);
  console.log(`纯正文不含图表题注: ${out.proseNoCaptionStats.cjkChars} 汉字 / ${out.proseNoCaptionStats.wordCount} Word字`);
  if (out.sections?.length) {
    console.log('\n分章节统计:');
    out.sections.forEach((sec, idx) => {
      console.log(`  ${String(idx + 1).padStart(2, ' ')}. [${sec.relFile}] ${sec.title} -> ${sec.cjkChars} 汉字 / ${sec.wordCount} 字`);
    });
  }
}
