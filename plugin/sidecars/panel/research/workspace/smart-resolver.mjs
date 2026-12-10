import {readConnections} from '../../connection-settings.mjs';
import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

const EXPLICIT_FILE_EXTS = [
  'pdf', 'md', 'markdown', 'mdx', 'tex', 'docx', 'xlsx', 'xls', 'csv',
  'pptx', 'doc', 'ppt', 'py', 'mjs', 'js', 'ts', 'json', 'html', 'htm',
  'svg', 'png', 'jpg', 'jpeg', 'webp',
];
const EXPLICIT_ASCII_FILENAME_RE = new RegExp(
  `([A-Za-z0-9_.\\-()+]{1,120}\\.(?:${EXPLICIT_FILE_EXTS.join('|')}))(?=$|[\\s,;:\\[\\]()>'"\\u3002\\uff0c\\uff1b\\uff1a\\u3001\\uff08\\uff09\\u300a\\u300b\\u4e00-\\u9fff])`,
  'gi'
);
const EXPLICIT_ANY_FILENAME_RE = new RegExp(
  `([\\w\\u4e00-\\u9fff\\-.()+]{1,120}\\.(?:${EXPLICIT_FILE_EXTS.join('|')}))(?=$|[\\s,;:\\[\\]()>'"\\u3002\\uff0c\\uff1b\\uff1a\\u3001\\uff08\\uff09\\u300a\\u300b])`,
  'gi'
);

const FILE_URI_RE = /file:\/\/\/[^\s<>"')\]`]+(?:\([^\s<>"')\]`]*\)[^\s<>"')\]`]*)*[^\s<>"'.,;!?\]`]/gi;
const MD_FILE_LINK_RE = /\[([^\]\r\n]{1,140})\]\((file:\/\/\/[^)\r\n]+)\)/gi;
const WIN_ABS_PATH_RE = /([A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*[^\\/:*?"<>|\r\n]+\.(?:pdf|md|markdown|mdx|tex|docx|xlsx|xls|csv|pptx|doc|ppt|py|mjs|js|ts|json|html|htm|svg|png|jpg|jpeg|webp))(?:#L(\d+)(?:-L?\d+)?|#page=(\d+))?/gi;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'have', 'been', 'were', 'was',
  'are', 'not', 'but', 'all', 'can', 'into', 'than', 'then', 'also', 'such', 'only',
  'more', 'most', 'some', 'when', 'where', 'which', 'while', 'using', 'based', 'study',
  'figure', 'fig', 'table', 'tab', 'model', 'models', 'steel', 'steels', 'laser', 'result',
  'results', 'section', 'chapter', 'design', 'method', 'methods', 'data', 'file', 'files',
  'page', 'pages', 'paper', 'papers', 'review', 'analysis', 'effect', 'effects', 'show',
  'shown', 'shows', 'found', 'indicated', 'reported', 'respectively', 'between', 'under',
  'et', 'al', 'etal', 'via', 'per', 'due', 'both', 'high', 'low', 'work',
  '论文', '文献', '模型', '分析', '结果', '方法', '数据', '研究', '试验', '实验', '材料', '激光', '性能',
  '组织', '结构', '影响', '变化', '指出', '表明', '显示', '如图', '见表', '第章', '本章',
]);

export function extractPageHint(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return 0;
  const m = rawInput.match(/#page=(\d+)/i);
  return m ? Math.max(0, Number(m[1]) || 0) : 0;
}

export function formatClickableMarkdownLink(label, fsPath, { line = 0, page = 0 } = {}) {
  let s = String(fsPath || '').trim().replace(/\\/g, '/');
  if (!s) return '';
  if (/^[a-z]:/.test(s)) s = s[0].toUpperCase() + s.slice(1);
  s=s.split('/').map(part=>/^[A-Za-z]:$/.test(part)?part:encodeURIComponent(part)).join('/');
  let uri = s.startsWith('/') ? `file://${s}` : `file:///${s}`;
  const ext = extname(fsPath).toLowerCase();
  if (Number(line) > 0) {
    uri += `#L${Number(line)}`;
  } else if (Number(page) > 0 && ext === '.pdf') {
    uri += `#page=${Number(page)}`;
  }
  const safeLabel = String(label || basename(fsPath) || 'file')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .trim();
  return `[${safeLabel}](${uri})`;
}

function normKey(p) {
  return process.platform === 'win32' ? resolve(String(p || '')).toLowerCase() : resolve(String(p || ''));
}

function stemOf(name) {
  const s = String(name || '');
  const idx = s.lastIndexOf('.');
  return idx > 0 ? s.slice(0, idx) : s;
}

function normalizeQueryText(rawText) {
  return String(rawText || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripQueryDecoration(text) {
  const s = String(text || '').trim();
  if (/^\[[^\]\r\n]{1,140}\]\(file:\/\/\/[^)\r\n]+\)$/i.test(s)) {
    return s;
  }
  return s
    .replace(/^@+/, '')
    .replace(/^[`"'“”‘’\[\(《<]+/, '')
    .replace(/[`"'“”‘’\]\)》>.,;!?。，；！？]+$/, '')
    .trim();
}

function extractCitationPairs(text) {
  const pairs = [];
  const seen = new Set();
  const pushPair = (author, year) => {
    const a = String(author || '').trim();
    const y = String(year || '').trim();
    if (!a || !y) return;
    const aLower = a.toLowerCase();
    if (STOPWORDS.has(aLower)) return;
    if (/^[a-z]+$/i.test(a) && a.length < 2) return;
    const k = `${aLower}|${y}`;
    if (seen.has(k)) return;
    seen.add(k);
    pairs.push({ author: a, authorLower: aLower, year: y });
  };

  // English citation styles:
  // "Tripathi et al. (2026)", "Song et al., 2022", "Liu & Wang (2025a)", "Tripathi (2026)", "Yu2026"
  const enRe = /\b([A-Z\u00C0-\u024F][A-Za-z\u00C0-\u024F\-']{1,30})(?:\s+(?:et\s+al\.?|and\s+[A-Z][A-Za-z\-']+|&\s*[A-Z][A-Za-z\-']+))?[\s,;]*(?:\(|\[|\b)((?:19|20)\d{2})[a-z]?(?:\)|\])?/g;
  let m;
  while ((m = enRe.exec(text)) !== null) {
    pushPair(m[1], m[2]);
  }
  const enCompactRe = /\b([A-Z][A-Za-z]{1,24})[\-_]?((?:19|20)\d{2})(?:[_\-a-z]|\b)/g;
  while ((m = enCompactRe.exec(text)) !== null) {
    pushPair(m[1], m[2]);
  }

  // Chinese citation styles:
  // "高秋志 2025", "高秋志等（2025）", "马昕2024_材料导报", "杨斯琪 (2025)"
  const zhRe = /([\u4e00-\u9fff]{2,5})(?:等)?[\s_\-]*[（(]?((?:19|20)\d{2})[a-z]?[）)]?/g;
  while ((m = zhRe.exec(text)) !== null) {
    pushPair(m[1], m[2]);
  }

  return pairs;
}

function normalizeTokenText(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function includesWithBoundary(haystackLower, needleLower) {
  if (!haystackLower || !needleLower) return false;
  const needLeftBoundary = /^[a-z0-9_.]/.test(needleLower);
  const needRightBoundary = /[a-z0-9_]$/.test(needleLower);
  let pos = 0;
  while (pos <= haystackLower.length - needleLower.length) {
    const idx = haystackLower.indexOf(needleLower, pos);
    if (idx === -1) return false;
    const prevCh = idx > 0 ? haystackLower[idx - 1] : '';
    const nextCh = idx + needleLower.length < haystackLower.length ? haystackLower[idx + needleLower.length] : '';
    const leftOk = !needLeftBoundary || !prevCh || !/[a-z0-9_.\-/]/.test(prevCh);
    const rightOk = !needRightBoundary || !nextCh || !/[a-z0-9_.\-]/.test(nextCh);
    if (leftOk && rightOk) return true;
    pos = idx + 1;
  }
  return false;
}

function isBareExtensionLabel(s) {
  return /^\.[a-z0-9]{1,8}$/i.test(String(s || '').trim());
}

const SHORTHAND_EXT_GROUP = EXPLICIT_FILE_EXTS.join('|');
const SHORTHAND_CHAIN_RE = new RegExp(
  `([\\w\\u4e00-\\u9fff\\-.()+]{1,120}\\.(?:${SHORTHAND_EXT_GROUP}))((?:\\s*[\\u00b7\\u2022|/、,，]\\s*\\.(?:${SHORTHAND_EXT_GROUP})(?=$|[\\s,;:\\])>'"\\u00b7\\u2022|/。，；：、）》《\\u4e00-\\u9fff]))+)`,
  'gi'
);
const SHORTHAND_SINGLE_EXT_RE = new RegExp(`\\.(?:${SHORTHAND_EXT_GROUP})`, 'gi');

function extractShorthandExtensions(text) {
  const results = [];
  const seen = new Set();
  SHORTHAND_CHAIN_RE.lastIndex = 0;
  let m;
  while ((m = SHORTHAND_CHAIN_RE.exec(text)) !== null) {
    const anchorFile = basename(String(m[1] || '').trim());
    const chainStr = String(m[2] || '');
    const anchorStem = stemOf(anchorFile);
    if (!anchorFile || !anchorStem) continue;
    SHORTHAND_SINGLE_EXT_RE.lastIndex = 0;
    let em;
    while ((em = SHORTHAND_SINGLE_EXT_RE.exec(chainStr)) !== null) {
      const dotExt = String(em[0] || '').toLowerCase();
      const synthesizedName = `${anchorStem}${dotExt}`;
      const key = `${anchorFile.toLowerCase()}|${dotExt}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ anchorFile, stem: anchorStem, ext: dotExt, synthesizedName });
      }
    }
  }
  return results;
}

function extractHtmlFragmentLinks(rawHtml) {
  if (!rawHtml || typeof rawHtml !== 'string') return [];
  let frag = rawHtml;
  const startMarker = '<!--StartFragment-->';
  const endMarker = '<!--EndFragment-->';
  const sIdx = rawHtml.indexOf(startMarker);
  const eIdx = rawHtml.indexOf(endMarker);
  if (sIdx !== -1 && eIdx > sIdx) {
    frag = rawHtml.slice(sIdx + startMarker.length, eIdx);
  }
  const found = [];
  const seen = new Set();
  const anchorRe = /<a\b[^>]*\bhref\s*=\s*["'](file:\/\/\/[^"'\s>]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = anchorRe.exec(frag)) !== null) {
    const uri = String(m[1] || '').replace(/&amp;/gi, '&').trim();
    const rawLbl = String(m[2] || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ')
      .trim();
    if (uri && !seen.has(uri.toLowerCase())) {
      seen.add(uri.toLowerCase());
      found.push({ uri, label: rawLbl });
    }
  }
  FILE_URI_RE.lastIndex = 0;
  while ((m = FILE_URI_RE.exec(frag)) !== null) {
    const uri = String(m[0] || '').replace(/&amp;/gi, '&').trim();
    if (uri && !seen.has(uri.toLowerCase())) {
      seen.add(uri.toLowerCase());
      found.push({ uri, label: '' });
    }
  }
  return found;
}

function formatShortParentDir(fsPath) {
  const dir = dirname(String(fsPath || ''));
  if (!dir) return '';
  const parts = dir.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return parts.join('/');
  const meaningful = parts.filter((seg, idx) => {
    if (idx === parts.length - 1) return true;
    const low = seg.toLowerCase();
    return low !== 'src' && low !== 'sidecars';
  });
  const tail = meaningful.length >= 2 ? meaningful.slice(-2) : parts.slice(-2);
  return tail.join('/');
}

export function createSmartResolver(deps) {
  const {
    parseLocalPathInput,
    healMissingPath,
    scanRecentChatLinks,
    searchAcrossRoots,
    classifyFileViewKind,
    extractLineHint,
    listRecentBrainRoots,
  } = deps;

  let cachedChatData = null;
  let cachedChatKey = '';
  let cachedChatTs = 0;

  let cachedZoteroPdfs = null;
  let cachedZoteroDir = '';
  let cachedZoteroTs = 0;

  function invalidateCache() {
    cachedChatData = null;
    cachedChatTs = 0;
    cachedZoteroPdfs = null;
    cachedZoteroTs = 0;
  }

  function getCachedChatLinks(workspaceRoots, { fresh = true } = {}) {
    const wsKey = Array.isArray(workspaceRoots) ? workspaceRoots.map((r) => normKey(r)).sort().join('|') : '';
    const now = Date.now();
    if (!fresh && cachedChatData && cachedChatKey === wsKey && now - cachedChatTs < 2500) {
      return cachedChatData;
    }
    const data = scanRecentChatLinks({
      workspaceRoots,
      maxConversations: 12,
      maxLinks: 1200,
      tailBytes: 2 * 1024 * 1024,
      source: 'all',
      bypassResultCache: fresh,
    });
    cachedChatData = data;
    cachedChatKey = wsKey;
    cachedChatTs = now;
    return data;
  }

  function getZoteroPdfList(zoteroDirOverride = '') {
    const nas=readConnections().zoteroAttachments;
    const dir = zoteroDirOverride || process.env.ZOTERO_STORAGE_DIR || readConnections().zoteroAttachments || (existsSync(nas)?nas:join(os.homedir(), 'Zotero', 'storage'));
    const now = Date.now();
    if (cachedZoteroPdfs && cachedZoteroDir === dir && now - cachedZoteroTs < 30000) {
      return cachedZoteroPdfs;
    }
    const pdfs = [];
    if (dir && existsSync(dir)) {
      try {
        const subdirs = readdirSync(dir, { withFileTypes: true });
        for (const sub of subdirs) {
          if(sub.isFile()&&/\.pdf$/i.test(sub.name)){
            const path=join(dir,sub.name);const info=statSync(path);pdfs.push({name:sub.name,normName:normalizeTokenText(sub.name),path,mtimeMs:Math.round(info.mtimeMs)});continue;
          }
          if (!sub.isDirectory()) continue;
          const subPath = join(dir, sub.name);
          let entries;
          try {
            entries = readdirSync(subPath, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const ent of entries) {
            if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.pdf')) continue;
            const fullPath = join(subPath, ent.name);
            try {
              const st = statSync(fullPath);
              if (!st.isFile()) continue;
              pdfs.push({
                name: ent.name,
                normName: normalizeTokenText(ent.name),
                path: fullPath,
                mtimeMs: Math.round(st.mtimeMs),
              });
            } catch {}
          }
        }
      } catch {}
    }
    cachedZoteroPdfs = pdfs;
    cachedZoteroDir = dir;
    cachedZoteroTs = now;
    return pdfs;
  }

  function resolveSelectionCandidates(rawText, { workspaceRoots = [], maxResults = 6, zoteroDir = '', html = '' } = {}) {
    const normalized = normalizeQueryText(rawText);
    if (!normalized || normalized.length < 2) return [];
    const clipped = normalized.length > 1500 ? normalized.slice(0, 1500) : normalized;
    const clippedLower = clipped.toLowerCase();
    const cleaned = stripQueryDecoration(clipped);
    const cleanedLower = cleaned.toLowerCase();

    const candidatesByKey = new Map();
    const recentConvsScoreBoost = new Map();

    const addCandidate = ({
      label,
      path: fsPath,
      line = 0,
      page = 0,
      score = 0,
      source = 'resolved',
      matchedConversation = false,
      mtimeMs = 0,
    }) => {
      if (!fsPath || !existsSync(fsPath)) return;
      let st;
      try {
        st = statSync(fsPath);
        if (!st.isFile()) return;
      } catch {
        return;
      }
      const key = normKey(fsPath);
      const name = basename(fsPath);
      const ext = extname(fsPath).toLowerCase();
      const viewKind = classifyFileViewKind(ext);
      const trimmedLabel = String(label || '').trim();
      const finalLabel = (!trimmedLabel || isBareExtensionLabel(trimmedLabel)) ? name : trimmedLabel;
      const finalLine = Math.max(0, Number(line) || 0);
      const finalPage = Math.max(0, Number(page) || 0);
      const candidate = {
        label: finalLabel,
        sublabel: formatShortParentDir(fsPath),
        disambiguate: false,
        name,
        path: fsPath,
        ext,
        viewKind,
        line: finalLine,
        page: finalPage,
        score,
        source,
        matchedConversation: Boolean(matchedConversation),
        mtimeMs: Number(mtimeMs || st.mtimeMs || 0),
        markdownLink: formatClickableMarkdownLink(finalLabel, fsPath, { line: finalLine, page: finalPage }),
      };
      const prev = candidatesByKey.get(key);
      if (!prev || candidate.score > prev.score || (candidate.score === prev.score && (candidate.page > prev.page || candidate.line > prev.line))) {
        candidatesByKey.set(key, candidate);
      }
    };

    const resolveExistingOrHealed = (rawPathOrUri) => {
      const parsed = parseLocalPathInput(rawPathOrUri);
      if (!parsed) return '';
      if (existsSync(parsed)) return parsed;
      const healed = healMissingPath(parsed, workspaceRoots);
      return healed && existsSync(healed) ? healed : '';
    };

    // Tier 1: Direct file:/// URIs, Markdown links, CF_HTML fragment links, and Windows absolute paths
    const htmlLinks = extractHtmlFragmentLinks(html);
    for (const hLink of htmlLinks) {
      const line = extractLineHint(hLink.uri);
      const page = extractPageHint(hLink.uri);
      const fsPath = resolveExistingOrHealed(hLink.uri);
      if (fsPath) {
        addCandidate({
          label: hLink.label && !isBareExtensionLabel(hLink.label) ? hLink.label : basename(fsPath),
          path: fsPath,
          line,
          page,
          score: 100,
          source: 'cf-html-link',
        });
      }
    }

    MD_FILE_LINK_RE.lastIndex = 0;
    let m;
    while ((m = MD_FILE_LINK_RE.exec(clipped)) !== null) {
      const lbl = m[1];
      const uri = m[2];
      const line = extractLineHint(uri);
      const page = extractPageHint(uri);
      const fsPath = resolveExistingOrHealed(uri);
      if (fsPath) {
        addCandidate({ label: lbl, path: fsPath, line, page, score: 100, source: 'direct-link' });
      }
    }

    FILE_URI_RE.lastIndex = 0;
    while ((m = FILE_URI_RE.exec(clipped)) !== null) {
      const uri = m[0];
      const line = extractLineHint(uri);
      const page = extractPageHint(uri);
      const fsPath = resolveExistingOrHealed(uri);
      if (fsPath) {
        addCandidate({ label: basename(fsPath), path: fsPath, line, page, score: 100, source: 'direct-uri' });
      }
    }

    WIN_ABS_PATH_RE.lastIndex = 0;
    while ((m = WIN_ABS_PATH_RE.exec(clipped)) !== null) {
      const rawPath = m[1];
      const line = Number(m[2] || 0);
      const page = Number(m[3] || 0);
      const fsPath = resolveExistingOrHealed(rawPath);
      if (fsPath) {
        addCandidate({ label: basename(fsPath), path: fsPath, line, page, score: 100, source: 'direct-path' });
      }
    }

    const isPureDirectInput =
      /^\[[^\]\r\n]{1,140}\]\(file:\/\/\/[^)\r\n]+\)$/i.test(cleaned) ||
      /^file:\/\/\/[^\s\r\n]+$/i.test(cleaned) ||
      /^[A-Za-z]:\\[^\r\n]+$/i.test(cleaned);
    if (isPureDirectInput && candidatesByKey.size > 0) {
      return Array.from(candidatesByKey.values()).slice(0, Math.max(1, Number(maxResults) || 6));
    }

    // Pre-extract explicit filenames & separator-chained shorthand extensions (e.g. "fig3_2_piml_architecture.svg · .html")
    const mentionedFiles = [];
    for (const re of [EXPLICIT_ASCII_FILENAME_RE, EXPLICIT_ANY_FILENAME_RE]) {
      re.lastIndex = 0;
      while ((m = re.exec(clipped)) !== null) {
        const candidateName = basename(m[1].trim());
        if (candidateName && candidateName.length >= 4 && !mentionedFiles.includes(candidateName)) {
          mentionedFiles.push(candidateName);
        }
      }
    }
    const shorthandExtensions = extractShorthandExtensions(clipped);
    for (const sh of shorthandExtensions) {
      if (sh.synthesizedName && !mentionedFiles.includes(sh.synthesizedName)) {
        mentionedFiles.push(sh.synthesizedName);
      }
    }
    const mentionedLowerList = mentionedFiles.map((f) => f.toLowerCase());
    const mentionedLowerSet = new Set(mentionedLowerList);
    const isStrictSubstringOfMentionedFile = (tokLower, itemNameLower) => {
      if (!tokLower || mentionedLowerList.length === 0) return false;
      if (mentionedLowerSet.has(itemNameLower)) return false;
      return mentionedLowerList.some((mf) => tokLower.length < mf.length && mf.includes(tokLower));
    };

    // Tier 2: Chat links & artifact links dictionary
    const { links } = getCachedChatLinks(workspaceRoots, { fresh: true });
    const citationPairs = extractCitationPairs(clipped);
    const recentParentDirs = [];
    const seenParentDirs = new Set();

    const linksByRecency = [...links].sort((a, b) => Number(b.mtimeMs || 0) - Number(a.mtimeMs || 0));
    for (const item of linksByRecency) {
      if (item.isDir || !item.path || !existsSync(item.path)) continue;
      if (recentParentDirs.length >= 48) break;
      const pd = dirname(item.path);
      const pdKey = normKey(pd);
      if (pd && !seenParentDirs.has(pdKey)) {
        seenParentDirs.add(pdKey);
        recentParentDirs.push({ dir: pd, matchedConversation: Boolean(item.matchedConversation), mtimeMs: item.mtimeMs || 0 });
      }
    }

    for (const item of links) {
      if (item.isDir || !item.path || !existsSync(item.path)) continue;
      const allLabels = Array.isArray(item.aliases) && item.aliases.length > 0 ? item.aliases : [item.label];
      const nameLower = item.name.toLowerCase();
      const stemLower = stemOf(item.name).toLowerCase();

      let bestScore = 0;
      let matchedLabel = item.label;

      // 2a: Exact match (case-insensitive)
      if (cleanedLower.length >= 2) {
        for (const lbl of allLabels) {
          if (isBareExtensionLabel(lbl)) continue;
          if (lbl.toLowerCase() === cleanedLower) {
            bestScore = 95;
            matchedLabel = lbl;
            break;
          }
        }
        if (bestScore < 95 && !isBareExtensionLabel(item.name) && (nameLower === cleanedLower || stemLower === cleanedLower)) {
          bestScore = 95;
          matchedLabel = item.label || item.name;
        }
      }

      // 2b: In-sentence word/token-boundary match (prevents my_app.js or .html from falsely matching app.js or foo.html)
      if (bestScore < 90) {
        for (const lbl of allLabels) {
          if (isBareExtensionLabel(lbl)) continue;
          const lLower = lbl.toLowerCase();
          if (isStrictSubstringOfMentionedFile(lLower, nameLower)) continue;
          const hasCjkDigit = /[\u4e00-\u9fff]/.test(lLower) && /\d{2,4}/.test(lLower);
          const hasExt = /\.(?:pdf|md|markdown|mdx|tex|py|mjs|js|ts|docx|xlsx|pptx)$/i.test(lLower);
          if (lLower.length >= 4 || hasCjkDigit || hasExt) {
            if (includesWithBoundary(clippedLower, lLower)) {
              bestScore = 90;
              matchedLabel = lbl;
              break;
            }
          }
        }
        if (
          bestScore < 90 &&
          !isBareExtensionLabel(item.name) &&
          nameLower.length >= 4 &&
          !isStrictSubstringOfMentionedFile(nameLower, nameLower) &&
          includesWithBoundary(clippedLower, nameLower)
        ) {
          bestScore = 90;
          matchedLabel = item.label || item.name;
        }
      }

      // 2c: Author+Year token match OR tightened partial label match (only when query has no explicit file extension)
      if (bestScore < 85) {
        for (const pair of citationPairs) {
          const combined = normalizeTokenText(`${allLabels.join(' ')} ${item.name}`);
          if (combined.includes(pair.authorLower) && combined.includes(pair.year)) {
            bestScore = 87;
            matchedLabel = item.label || item.name;
            break;
          }
        }
      }

      const queryHasExplicitExt = new RegExp(`\\.(?:${EXPLICIT_FILE_EXTS.join('|')})$`, 'i').test(cleanedLower);
      if (bestScore < 80 && !queryHasExplicitExt && cleanedLower.length >= 4 && cleanedLower.length <= 80 && !STOPWORDS.has(cleanedLower)) {
        const hasDigitOrFileHint = /\d|_|-/.test(cleanedLower) || /[\u4e00-\u9fff]{2,}/.test(cleanedLower);
        if (hasDigitOrFileHint) {
          for (const lbl of allLabels) {
            if (isBareExtensionLabel(lbl)) continue;
            if (includesWithBoundary(lbl.toLowerCase(), cleanedLower)) {
              bestScore = 80;
              matchedLabel = lbl;
              break;
            }
          }
          if (bestScore < 80 && !isBareExtensionLabel(item.name) && includesWithBoundary(nameLower, cleanedLower)) {
            bestScore = 80;
            matchedLabel = item.label || item.name;
          }
        }
      }

      if (bestScore > 0) {
        addCandidate({
          label: matchedLabel,
          path: item.path,
          line: item.line || 0,
          page: 0,
          score: bestScore,
          source: item.sourceKind || 'chat-link',
          matchedConversation: item.matchedConversation,
          mtimeMs: item.mtimeMs,
        });
      }
    }

    // Tier 3: Explicit filename with extension inside sibling chat dirs, active workspace, or recent artifacts
    if (mentionedFiles.length > 0) {
      // 3a: Sibling directory discovery from recently referenced chat files (works even with no open workspace)
      for (const fname of mentionedFiles.slice(0, 6)) {
        for (const pdInfo of recentParentDirs) {
          const siblingPath = join(pdInfo.dir, fname);
          try {
            if (existsSync(siblingPath)) {
              const st = statSync(siblingPath);
              if (st.isFile()) {
                addCandidate({
                  label: fname,
                  path: siblingPath,
                  score: 89,
                  source: 'recent-sibling-dir',
                  matchedConversation: pdInfo.matchedConversation,
                  mtimeMs: Math.round(st.mtimeMs),
                });
              }
            }
          } catch {}
        }
      }

      // 3b: Exact filename search across active workspaces + recent brain artifact roots
      const wsRootObjs = (Array.isArray(workspaceRoots) ? workspaceRoots : []).map((r) => ({
        root: r,
        name: basename(r),
        kind: 'workspace',
      }));
      const artRootObjs = typeof listRecentBrainRoots === 'function' ? listRecentBrainRoots(4) : [];
      const allRoots = [...wsRootObjs, ...artRootObjs];
      if (allRoots.length > 0) {
        for (const fname of mentionedFiles.slice(0, 6)) {
          const hits = searchAcrossRoots(allRoots, fname, 10);
          const fLower = fname.toLowerCase();
          for (const h of hits) {
            if (h.name.toLowerCase() === fLower) {
              addCandidate({
                label: h.name,
                path: h.path,
                score: 88,
                source: 'workspace-search',
                matchedConversation: h.kind === 'workspace',
                mtimeMs: h.mtimeMs,
              });
            }
          }
        }
      }
    }

    // Tier 3c: Same-directory chat-link fallback for chained shorthand extensions (e.g. "foo.svg · .html" where the .html link has another stem)
    if (shorthandExtensions.length > 0) {
      for (const sh of shorthandExtensions) {
        const synthLower = sh.synthesizedName.toLowerCase();
        const alreadyHasSynth = Array.from(candidatesByKey.values()).some((c) => c.name.toLowerCase() === synthLower);
        if (alreadyHasSynth) continue;
        const anchorLower = sh.anchorFile.toLowerCase();
        const anchorCand = Array.from(candidatesByKey.values()).find((c) => c.name.toLowerCase() === anchorLower);
        if (!anchorCand) continue;
        const anchorDirKey = normKey(dirname(anchorCand.path));
        for (const item of links) {
          if (item.isDir || !item.path || !existsSync(item.path)) continue;
          if (String(item.ext || extname(item.path)).toLowerCase() !== sh.ext) continue;
          const allLabels = Array.isArray(item.aliases) && item.aliases.length > 0 ? item.aliases : [item.label];
          const hasBareAlias = allLabels.some((lbl) => String(lbl || '').trim().toLowerCase() === sh.ext);
          if (!hasBareAlias) continue;
          if (normKey(dirname(item.path)) === anchorDirKey) {
            addCandidate({
              label: item.name,
              path: item.path,
              line: item.line || 0,
              score: 89,
              source: 'shorthand-sibling-link',
              matchedConversation: item.matchedConversation,
              mtimeMs: item.mtimeMs,
            });
          }
        }
      }
    }

    // Tier 4: Zotero fallback (ONLY when selection <= 200 chars & has recognizable Author + Year citation)
    if (clipped.length <= 200 && citationPairs.length > 0) {
      const zPdfs = getZoteroPdfList(zoteroDir);
      if (zPdfs.length > 0) {
        for (const pair of citationPairs) {
          const normAuthor = normalizeTokenText(pair.author);
          for (const pdf of zPdfs) {
            if (pdf.normName.includes(normAuthor) && pdf.normName.includes(pair.year)) {
              addCandidate({
                label: stemOf(pdf.name),
                path: pdf.path,
                score: 75,
                source: 'zotero-fallback',
                matchedConversation: false,
                mtimeMs: pdf.mtimeMs,
              });
            }
          }
        }
      }
    }

    const limit = Math.max(1, Number(maxResults) || 6);
    const compareCandidates = (a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.matchedConversation !== b.matchedConversation) return a.matchedConversation ? -1 : 1;
      return b.mtimeMs - a.mtimeMs;
    };
    const allSorted = Array.from(candidatesByKey.values()).sort(compareCandidates);

    let finalItems;
    if (mentionedFiles.length > 1 && allSorted.length > 1) {
      // 2-Pass Diversity Quota: guarantee at least 1 best match per distinct mentioned filename before duplicates
      const picked = [];
      const pickedKeys = new Set();
      const preferredDirs = new Set();
      for (const c of allSorted) {
        if (c.score >= 89) preferredDirs.add(normKey(dirname(c.path)));
      }

      for (const fname of mentionedFiles) {
        if (picked.length >= limit) break;
        const fLower = fname.toLowerCase();
        const exactMatches = allSorted.filter((c) => !pickedKeys.has(normKey(c.path)) && c.name.toLowerCase() === fLower);
        if (exactMatches.length === 0) continue;
        exactMatches.sort((a, b) => {
          const aShared = preferredDirs.has(normKey(dirname(a.path))) ? 1 : 0;
          const bShared = preferredDirs.has(normKey(dirname(b.path))) ? 1 : 0;
          if (bShared !== aShared) return bShared - aShared;
          return compareCandidates(a, b);
        });
        const best = exactMatches[0];
        picked.push(best);
        pickedKeys.add(normKey(best.path));
        preferredDirs.add(normKey(dirname(best.path)));
      }

      for (const c of allSorted) {
        if (picked.length >= limit) break;
        const k = normKey(c.path);
        if (!pickedKeys.has(k)) {
          picked.push(c);
          pickedKeys.add(k);
        }
      }
      finalItems = picked;
    } else {
      finalItems = allSorted.slice(0, limit);
    }

    // Flag duplicate labels/filenames for explicit parent-dir disambiguation in the popover UI
    const labelCounts = new Map();
    const nameCounts = new Map();
    for (const item of finalItems) {
      const lk = String(item.label || '').toLowerCase();
      const nk = String(item.name || '').toLowerCase();
      labelCounts.set(lk, (labelCounts.get(lk) || 0) + 1);
      nameCounts.set(nk, (nameCounts.get(nk) || 0) + 1);
    }
    return finalItems.map((item) => {
      const lk = String(item.label || '').toLowerCase();
      const nk = String(item.name || '').toLowerCase();
      const dup = (labelCounts.get(lk) || 0) > 1 || (nameCounts.get(nk) || 0) > 1;
      return { ...item, disambiguate: dup };
    });
  }

  return {
    resolveSelectionCandidates,
    invalidateCache,
  };
}
