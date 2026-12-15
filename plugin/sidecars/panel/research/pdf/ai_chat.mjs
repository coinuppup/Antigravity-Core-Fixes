import {listProviderModels} from '../../provider-models.mjs';
import {loadZoteroTranslationConfigSync} from '../../zotero-translation-config.mjs';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import {
  copyFileSync,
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
import { Agent } from '@earendil-works/pi-agent-core';
import {
  createAssistantMessageEventStream,
  getCurrentSystemPrompt,
  getCurrentTools,
} from '@earendil-works/pi-ai';
import { PDFDocument } from 'pdf-lib';
import { SIDECAR_DATA_DIR } from './synctex.mjs';
import {readDocumentContext} from '../document-context.mjs';
import {
  atomicWriteJson,
  computeFileFingerprint,
  createMineruJobManager,
  getPythonCommand,
  hashPdfPath,
  normalizePdfPathKey,
  parsePageRange,
  preparePdfDocumentContext,
  readJsonSafe,
  runReadPdfPagesTool,
  runSearchPdfTextTool,
  testMineruToken,
} from './mineru_client.mjs';

export { computeFileFingerprint, hashPdfPath, normalizePdfPathKey };

const execFileAsync = promisify(execFile);

const MAX_INLINE_PDF_BYTES = 12 * 1024 * 1024;
const MAX_INLINE_PDF_PAGES = 40;
const AUTO_SLICE_WINDOW_BEFORE = 8;
const AUTO_SLICE_WINDOW_AFTER = 12;
const AUTO_SLICE_MAX_PAGES = 25;
const MAX_PYTHON_OUTPUT_CHARS = 12000;
const JOB_RETENTION_MS = 15 * 60 * 1000;

export const PROVIDER_PRESETS = [
  {
    id: 'openai_compat',
    label: '中转站 / OpenAI 兼容',
    defaultApiBase: 'https://api.openai.com/v1',
    defaultProtocol: 'openai_chat_compat',
    defaultModel: 'gpt-4o',
    helperText: '支持 OpenAI、DeepSeek、OneAPI / NewAPI 等 OpenAI 兼容端点；自动注入 MinerU VLM / 干净文本全文并命中前缀缓存，视觉截图直传 image_url。',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek 官方',
    defaultApiBase: 'https://api.deepseek.com/v1',
    defaultProtocol: 'openai_chat_compat',
    defaultModel: 'deepseek-chat',
    helperText: 'DeepSeek 官方接口（deepseek-chat / deepseek-reasoner）。',
  },
  {
    id: 'gemini',
    label: 'Google Gemini 原生',
    defaultApiBase: 'https://generativelanguage.googleapis.com/v1beta',
    defaultProtocol: 'gemini_native',
    defaultModel: 'gemini-2.5-flash',
    helperText: 'Gemini 原生接口，支持 inlineData PDF、视觉读图与多步工具调用。',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude 原生',
    defaultApiBase: 'https://api.anthropic.com/v1',
    defaultProtocol: 'anthropic_messages',
    defaultModel: 'claude-sonnet-4-5',
    helperText: 'Claude 原生 Messages 接口，支持 PDF document 与思考链。',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地模型',
    defaultApiBase: 'http://127.0.0.1:11434/v1',
    defaultProtocol: 'openai_chat_compat',
    defaultModel: 'qwen2.5:14b',
    helperText: '本地 OpenAI 兼容服务（API Key 可留空）。',
  },
];

const DEFAULT_SYSTEM_PROMPT = [
  '你是嵌入在学术 PDF 审阅器中的专业科研文献助手，正在协助博士生精读英文/中文期刊或学位论文。',
  '回答准则：',
  '1. **严格循证与溯源隔离**：严格依据 PDF 原文、图表与公式作答，绝不编造参数、数值或文献细节；引用数值时明确区分**作者本文自测/模拟结果**与**转引自其他文献的背景值**，若文中前后表述或图表与正文存在差异需直接指出。',
  '2. **物理页码锚点**：引用正文、公式或图表位置时务必标注 **PDF 物理页码**（即正文内标记的 `[P.X]` 与阅读器顶部显示的第 1 到 N 页，例如 P.1 或第 3 页），切勿把期刊版面的印刷页码当作 PDF 页码，方便点击跳转。',
  '3. **按需读文、拒绝无效工具调用**：若首轮上下文已完整注入全文（系统未提示截断），直接基于全文作答，**不要重复调用** `read_pdf_pages` 或 `search_pdf_text`；仅在全文被截断或需精查具体页/关键词时调用这两个**无需审批**的读取/检索工具。**严禁**为了读取或搜索 PDF 文字而调用 `run_python_analysis` 编写 `fitz.open` 脚本。',
  '4. **视觉核对优先**：若正文提取文本在关键参数、公式、表格或图表处出现 `□`、缺字、乱码或疑问，主动调用 `render_pdf_page` 渲染对应物理页目视核对原文排版后再输出，不要把识别残缺直接留给读者。',
  '5. **定量绘图分析**：仅当需要从曲线像素采样、坐标标定、公式拟合或图像处理时，调用 `run_python_analysis`，并务必保存原图+识别点/辅助线的叠加校验图到 `$OUTPUT_DIR` 供肉眼核查。',
  '6. **同类文献检索**：需检索同类研究、对比基准或最新进展时，调用 `search_literature` 获取真实文献元数据与 DOI/链接。',
  '7. **排版克制精确**：行内公式用 `$...$`、独立公式用 `$$...$$`（`$...$` 内侧不留多余空格）；范围使用 `–`（如 `40–70 μm`）、约数使用 `≈`，禁用裸波浪号 `~` 以免误触发 Markdown 删除线；输出简明去重。',
].join('\n');

const DEFAULT_DOCUMENT_SYSTEM_PROMPT = '你是当前文件的阅读助手。请仅根据提供的文件文字或原始图片回答，清楚区分文件事实、推断和无法确认的内容。引用时指出可见的章节、幻灯片页或表格位置；不要编造 PDF 页码或调用 PDF 专属工具。';

const FULL_SUMMARY_PROMPT = [
  '请根据当前论文体裁（实验/表征研究、数值/物理建模，或综述）自适应重点，给出一份高密度、零重复的结构化精读总结：',
  '',
  '## 0. 30 秒速览卡片（置于最顶部，≤4 行）',
  '- **文献与定位**：第一作者与年份、期刊、DOI，以及论文类型（实验工艺 / 原位表征 / 数值模型 / 综述）。',
  '- **核心发现与定量判据**：1–2 句直击最核心结论及关键定量阈值或控制关系（附关键页码 P.X）。',
  '- **关键适用边界**：1 句点明结论成立的前提条件或外推禁忌。',
  '',
  '## 1. 研究问题、动机与术语约定',
  '- 凝练本文解决的具体科学/工程痛点与研究空白（附 P.X）；若文中定义了特殊符号、相态或无量纲准则，在此简要对照说明。',
  '',
  '## 2. 研究方法、实验设计 / 模型架构（按体裁聚焦）',
  '- **实验/表征类**：材料实测成分、核心工艺与对照组设计、关键表征精度与误差边界；**模型类**：控制方程、关键假设与边界条件、校准/验证策略；**综述类**：分类框架与比较维度。',
  '- 若发现原文关键数字或符号出现 `□`、OCR 缺失，务必先调用 `render_pdf_page` 看清原页后再填入。',
  '',
  '## 3. 核心定量结果与图表证据地图',
  '- 按机制或指标对比提炼关键定量结果（区分**本文实测**与**转引文献值**，附页码 P.X）。',
  '- 在本节末尾附一张紧凑的 **关键图表证据索引表**，包含四列：`| 图/表编号 | 展示内容 | 核心定量结论 | 页码 |`。',
  '',
  '## 4. 批判性评估与可复用定位（合并去重）',
  '- **关键局限与数据避坑**：合并作者自述局限与方法/统计盲区，同一限制只写一遍。',
  '- **方法借鉴与引用定位**：提炼 1–2 个可复用的实验/判据/建模思路，并给出 1 句可直接放进我方论文引言/综述的客观定位句。',
].join('\n');

function isLegacyBuiltInSystemPrompt(sp) {
  const s = String(sp || '').trim();
  if (!s || s === DEFAULT_SYSTEM_PROMPT) return false;
  return (
    s.startsWith('你是嵌入在学术 PDF 审阅器中的专业科研文献助手，正在协助博士生精读英文/中文期刊或学位论文。\n回答准则：\n1. 严格依据 PDF 原文、图表与公式作答') &&
    s.endsWith('保持表达克制精准。') &&
    s.length <= 620
  );
}

function createDefaultConfig() {
  const defaultId = 'profile_default';
  return {
    version: 1,
    activeProfileId: defaultId,
    profiles: [
      {
        id: defaultId,
        label: 'OpenAI Compatible',
        presetId: 'openai_compat',
        protocol: 'openai_chat_compat',
        apiBase: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-4o',
        reasoning: 'medium',
        temperature: 0.2,
        maxTokens: 65536,
        systemPrompt: DEFAULT_SYSTEM_PROMPT,
      },
    ],
    tools: {
      enableLiteratureSearch: true,
      enableRenderPage: true,
      enablePythonAnalysis: true,
      pythonApprovalMode: 'ask', // 'ask' | 'auto'
      tavilyApiKey: '',
    },
    mineru: {
      apiToken: '',
      modelVersion: 'vlm',
      autoParseOnChat: true,
    },
    ui: {
      paneWidth: 380,
    },
  };
}

function getStoragePaths(dataDir = SIDECAR_DATA_DIR) {
  const base = path.resolve(dataDir || SIDECAR_DATA_DIR);
  const chatsDir = path.join(base, 'ai_chats');
  return {
    base,
    configFile: path.join(base, 'ai-config.json'),
    chatsDir,
    indexFile: path.join(chatsDir, 'index.json'),
    assetsDir: path.join(chatsDir, 'assets'),
    scratchDir: path.join(base, 'ai_scratch'),
  };
}

export function maskSecret(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}

function isMaskedSentinel(val) {
  return typeof val === 'string' && val.includes('••••');
}

function normalizeProtocol(protocol) {
  if (protocol === 'anthropic_messages' || protocol === 'gemini_native') return protocol;
  return 'openai_chat_compat';
}

function sanitizeProfile(raw, existing = null, index = 0) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const id = String(r.id || existing?.id || `profile_${index + 1}_${crypto.randomBytes(3).toString('hex')}`).trim();
  const incomingKey = typeof r.apiKey === 'string' ? r.apiKey.trim() : undefined;
  let apiKey = existing?.apiKey || '';
  if (incomingKey !== undefined) {
    if (incomingKey === '' && r.keepExistingKey === true) {
      apiKey = existing?.apiKey || '';
    } else if (!isMaskedSentinel(incomingKey)) {
      apiKey = incomingKey;
    }
  }
  const tempNum = Number(r.temperature);
  const maxTokNum = Number(r.maxTokens);
  return {
    id,
    label: String(r.label || existing?.label || r.model || '未命名配置').trim().slice(0, 80),
    presetId: String(r.presetId || existing?.presetId || 'openai_compat').trim(),
    protocol: normalizeProtocol(r.protocol || existing?.protocol),
    apiBase: String(r.apiBase ?? existing?.apiBase ?? '').trim().replace(/\/+$/, ''),
    apiKey,
    credentialSource:r.credentialSource==='zotero_translation'||existing?.credentialSource==='zotero_translation'?'zotero_translation':'',
    model: String(r.model ?? existing?.model ?? '').trim(),
    reasoning: ['off', 'low', 'medium', 'high'].includes(r.reasoning) ? r.reasoning : (existing?.reasoning || 'medium'),
    temperature: Number.isFinite(tempNum) ? Math.min(2, Math.max(0, tempNum)) : (existing?.temperature ?? 0.2),
    maxTokens: Number.isFinite(maxTokNum) && maxTokNum >= 64 ? Math.min(131072, Math.round(maxTokNum)) : (existing?.maxTokens ?? 65536),
    systemPrompt: typeof r.systemPrompt === 'string'
      ? (isLegacyBuiltInSystemPrompt(r.systemPrompt) ? DEFAULT_SYSTEM_PROMPT : r.systemPrompt)
      : (existing?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT),
  };
}

function loadStoredAiConfig(options = {}) {
  const paths = getStoragePaths(options.dataDir);
  const def = createDefaultConfig();
  const raw = readJsonSafe(paths.configFile, null);
  if (!raw || typeof raw !== 'object') return def;

  const profilesRaw = Array.isArray(raw.profiles) && raw.profiles.length ? raw.profiles : def.profiles;
  const profiles = profilesRaw.map((p, idx) => sanitizeProfile(p, null, idx));
  const activeProfileId = profiles.some((p) => p.id === raw.activeProfileId)
    ? raw.activeProfileId
    : profiles[0].id;

  const tRaw = raw.tools && typeof raw.tools === 'object' ? raw.tools : {};
  const mRaw = raw.mineru && typeof raw.mineru === 'object' ? raw.mineru : {};
  const uRaw = raw.ui && typeof raw.ui === 'object' ? raw.ui : {};
  const paneWidth = Number(uRaw.paneWidth);

  return {
    version: 1,
    activeProfileId,
    profiles,
    tools: {
      enableLiteratureSearch: tRaw.enableLiteratureSearch !== false,
      enableRenderPage: tRaw.enableRenderPage !== false,
      enablePythonAnalysis: tRaw.enablePythonAnalysis !== false,
      pythonApprovalMode: tRaw.pythonApprovalMode === 'auto' ? 'auto' : 'ask',
      tavilyApiKey: typeof tRaw.tavilyApiKey === 'string' ? tRaw.tavilyApiKey.trim() : '',
    },
    mineru: {
      apiToken: typeof mRaw.apiToken === 'string' ? mRaw.apiToken.trim() : '',
      modelVersion: mRaw.modelVersion === 'pipeline' ? 'pipeline' : 'vlm',
      autoParseOnChat: mRaw.autoParseOnChat !== false,
    },
    ui: {
      paneWidth: Number.isFinite(paneWidth) ? Math.min(640, Math.max(280, Math.round(paneWidth))) : 380,
    },
  };
}

const ZOTERO_TRANSLATION_PROFILE = 'profile_zotero_translation';
export function loadAiConfig(options = {}) {
 const cfg=loadStoredAiConfig(options);
 try {
  const shared=options.zoteroTranslationConfig || loadZoteroTranslationConfigSync();
  let current=cfg.profiles.find(item=>item.id===cfg.activeProfileId);
  const previous=cfg.profiles.find(item=>item.id===ZOTERO_TRANSLATION_PROFILE);
  const profile={...cfg.profiles[0],...previous,id:ZOTERO_TRANSLATION_PROFILE,label:'Zotero 翻译',presetId:'openai_compat',protocol:'openai_chat_compat',apiBase:shared.endpoint.replace(/\/chat\/completions\/?$/,''),model:shared.model,apiKey:shared.key,source:'zotero_translation'};
  cfg.profiles=cfg.profiles.filter(item=>item.id!==ZOTERO_TRANSLATION_PROFILE);
  cfg.profiles=cfg.profiles.map(item=>item.credentialSource==='zotero_translation'?{...item,apiBase:profile.apiBase,apiKey:profile.apiKey,protocol:profile.protocol,source:'zotero_credentials'}:item);
  cfg.profiles.unshift(profile);
  current=cfg.profiles.find(item=>item.id===cfg.activeProfileId);
  if(current?.id===ZOTERO_TRANSLATION_PROFILE || !current?.apiKey && !current?.credentialSource && current?.presetId!=='ollama')cfg.activeProfileId=ZOTERO_TRANSLATION_PROFILE;
 } catch {
  // Missing Zotero configuration leaves explicit local profiles available.
 }
 return cfg;
}

export function getSafeAiConfig(options = {}) {
  const cfg = loadAiConfig(options);
  return {
    version: cfg.version,
    activeProfileId: cfg.activeProfileId,
    profiles: cfg.profiles.map((p) => ({
      ...p,
      hasApiKey: Boolean(p.apiKey),
      apiKey: maskSecret(p.apiKey),
    })),
    tools: {
      enableLiteratureSearch: cfg.tools.enableLiteratureSearch,
      enableRenderPage: cfg.tools.enableRenderPage,
      enablePythonAnalysis: cfg.tools.enablePythonAnalysis,
      pythonApprovalMode: cfg.tools.pythonApprovalMode,
      hasTavilyKey: Boolean(cfg.tools.tavilyApiKey),
      tavilyApiKey: maskSecret(cfg.tools.tavilyApiKey),
    },
    mineru: {
      hasMineruToken: Boolean(cfg.mineru.apiToken),
      apiToken: maskSecret(cfg.mineru.apiToken),
      modelVersion: cfg.mineru.modelVersion,
      autoParseOnChat: cfg.mineru.autoParseOnChat,
    },
    ui: cfg.ui,
    presets: PROVIDER_PRESETS,
    defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
  };
}

export function saveAiConfig(patch = {}, options = {}) {
  const paths = getStoragePaths(options.dataDir);
  const current = loadAiConfig(options);
  const byId = new Map(current.profiles.map((p) => [p.id, p]));

  let profiles = current.profiles;
  if (Array.isArray(patch.profiles) && patch.profiles.length > 0) {
    profiles = patch.profiles.map((p, idx) => sanitizeProfile(p, byId.get(p?.id), idx));
  }

  const activeProfileId =
    typeof patch.activeProfileId === 'string' && profiles.some((p) => p.id === patch.activeProfileId)
      ? patch.activeProfileId
      : (profiles.some((p) => p.id === current.activeProfileId) ? current.activeProfileId : profiles[0].id);

  const tPatch = patch.tools && typeof patch.tools === 'object' ? patch.tools : {};
  let tavilyApiKey = current.tools.tavilyApiKey;
  if (typeof tPatch.tavilyApiKey === 'string') {
    const k = tPatch.tavilyApiKey.trim();
    if (k === '' && tPatch.keepExistingTavilyKey !== true) tavilyApiKey = '';
    else if (k && !isMaskedSentinel(k)) tavilyApiKey = k;
  }

  const mPatch = patch.mineru && typeof patch.mineru === 'object' ? patch.mineru : {};
  let mineruToken = current.mineru.apiToken;
  if (typeof mPatch.apiToken === 'string') {
    const mt = mPatch.apiToken.trim();
    if (mt === '' && mPatch.keepExistingMineruToken !== true) mineruToken = '';
    else if (mt && !isMaskedSentinel(mt)) mineruToken = mt;
  }

  const uPatch = patch.ui && typeof patch.ui === 'object' ? patch.ui : {};
  const nextPaneW = Number(uPatch.paneWidth);

  const next = {
    version: 1,
    activeProfileId,
    profiles,
    tools: {
      enableLiteratureSearch:
        typeof tPatch.enableLiteratureSearch === 'boolean'
          ? tPatch.enableLiteratureSearch
          : current.tools.enableLiteratureSearch,
      enableRenderPage:
        typeof tPatch.enableRenderPage === 'boolean'
          ? tPatch.enableRenderPage
          : current.tools.enableRenderPage,
      enablePythonAnalysis:
        typeof tPatch.enablePythonAnalysis === 'boolean'
          ? tPatch.enablePythonAnalysis
          : current.tools.enablePythonAnalysis,
      pythonApprovalMode:
        tPatch.pythonApprovalMode === 'auto'
          ? 'auto'
          : (tPatch.pythonApprovalMode === 'ask' ? 'ask' : current.tools.pythonApprovalMode),
      tavilyApiKey,
    },
    mineru: {
      apiToken: mineruToken,
      modelVersion:
        mPatch.modelVersion === 'pipeline'
          ? 'pipeline'
          : (mPatch.modelVersion === 'vlm' ? 'vlm' : current.mineru.modelVersion),
      autoParseOnChat:
        typeof mPatch.autoParseOnChat === 'boolean'
          ? mPatch.autoParseOnChat
          : current.mineru.autoParseOnChat,
    },
    ui: {
      paneWidth: Number.isFinite(nextPaneW)
        ? Math.min(640, Math.max(280, Math.round(nextPaneW)))
        : current.ui.paneWidth,
    },
  };

  atomicWriteJson(paths.configFile, {...next,profiles:next.profiles.map(profile=>profile.id===ZOTERO_TRANSLATION_PROFILE||profile.credentialSource==='zotero_translation'?{...profile,apiKey:''}:profile)});
  return getSafeAiConfig(options);
}

export function extractZoteroLlmConfigs(options = {}) {
  const candidates = [];
  if (typeof options.prefsContent === 'string') {
    candidates.push(options.prefsContent);
  } else {
    const profilesRoot = process.platform==='darwin'?path.join(os.homedir(),'Library','Application Support','Zotero','Profiles'):path.join(os.homedir(), 'AppData', 'Roaming', 'Zotero', 'Zotero', 'Profiles');
    if (existsSync(profilesRoot)) {
      try {
        for (const ent of readdirSync(profilesRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const pJs = path.join(profilesRoot, ent.name, 'prefs.js');
          if (existsSync(pJs)) {
            candidates.push(readFileSync(pJs, 'utf8'));
          }
        }
      } catch {}
    }
  }

  const found = [];
  const seenKeys = new Set();
  const pushItem = (item) => {
    const apiBase = String(item?.apiBase || '').trim().replace(/\/+$/, '');
    const apiKey = String(item?.apiKey || '').trim();
    const model = String(item?.model || '').trim() || 'deepseek-flash';
    if (!apiBase || !apiKey) return;
    const dedup = `${apiBase}|${apiKey}|${model}`;
    if (seenKeys.has(dedup)) return;
    seenKeys.add(dedup);
    found.push({
      label: String(item?.label || `Zotero 导入 · ${model}`).slice(0, 80),
      apiBase,
      apiKey,
      model,
      protocol: normalizeProtocol(item?.protocol),
    });
  };

  for (const text of candidates) {
    const lineRe = /user_pref\(\s*"extensions\.zotero\.llm[^"]*"\s*,\s*"((?:\\.|[^"\\])*)"\s*\)/g;
    let m;
    while ((m = lineRe.exec(text)) !== null) {
      try {
        const unescaped = JSON.parse(`"${m[1]}"`);
        const parsed = JSON.parse(unescaped);
        const walk = (node) => {
          if (!node || typeof node !== 'object') return;
          if (Array.isArray(node)) {
            node.forEach(walk);
            return;
          }
          const b = node.apiBase || node.baseUrl || node.api_base;
          const k = node.apiKey || node.secretKey || node.api_key;
          const mdl = node.model || node.modelId || node.defaultModel;
          if (typeof b === 'string' && typeof k === 'string' && k.trim()) {
            pushItem({
              label: node.label || node.name || node.providerName,
              apiBase: b,
              apiKey: k,
              model: typeof mdl === 'string' ? mdl : '',
              protocol: node.protocol,
            });
          }
          Object.values(node).forEach(walk);
        };
        walk(parsed);
      } catch {}
    }
  }
  return found;
}

export function importConfigFromZotero(options = {}) {
  const extracted = extractZoteroLlmConfigs(options);
  if (!extracted.length) {
    return { ok: false, importedCount: 0, error: '未在 Zotero 本地配置中检测到可用的 llm-for-zotero API Key' };
  }
  const current = loadAiConfig(options);
  const profiles = current.profiles.slice();
  let lastId = current.activeProfileId;

  for (const item of extracted) {
    const existingIdx = profiles.findIndex(
      (p) => p.apiBase === item.apiBase && (p.model === item.model || !p.apiKey)
    );
    if (existingIdx >= 0) {
      profiles[existingIdx] = sanitizeProfile(
        {
          ...profiles[existingIdx],
          label: item.label || profiles[existingIdx].label,
          apiBase: item.apiBase,
          apiKey: item.apiKey,
          model: item.model || profiles[existingIdx].model,
          protocol: item.protocol || profiles[existingIdx].protocol,
        },
        profiles[existingIdx],
        existingIdx
      );
      lastId = profiles[existingIdx].id;
    } else {
      const created = sanitizeProfile(
        {
          id: `profile_zotero_${crypto.randomBytes(3).toString('hex')}`,
          label: item.label,
          presetId: item.apiBase.includes('deepseek.com') ? 'deepseek' : 'openai_compat',
          protocol: item.protocol || 'openai_chat_compat',
          apiBase: item.apiBase,
          apiKey: item.apiKey,
          model: item.model,
        },
        null,
        profiles.length
      );
      profiles.push(created);
      lastId = created.id;
    }
  }

  const saved = saveAiConfig({ activeProfileId: lastId, profiles }, options);
  return { ok: true, importedCount: extracted.length, config: saved };
}

function createEmptySession(title = '默认对话') {
  const now = Date.now();
  return {
    id: `sess_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    title,
    pageRange: '',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function getChatStorePath(pdfPath, options = {}) {
  const paths = getStoragePaths(options.dataDir);
  const hash = hashPdfPath(pdfPath);
  return {
    paths,
    hash,
    storeFile: path.join(paths.chatsDir, `${hash}.json`),
  };
}

function updateChatIndex(pdfPath, store, options = {}) {
  const paths = getStoragePaths(options.dataDir);
  const idx = readJsonSafe(paths.indexFile, { version: 1, entries: {} });
  if (!idx || typeof idx !== 'object') return;
  if (!idx.entries || typeof idx.entries !== 'object') idx.entries = {};
  const msgCount = store.sessions.reduce((sum, s) => sum + (Array.isArray(s.messages) ? s.messages.length : 0), 0);
  idx.entries[store.pathHash || hashPdfPath(pdfPath)] = {
    pdfPath: store.pdfPath,
    normalizedKey: store.normalizedKey,
    fileName: store.fileName,
    messageCount: msgCount,
    sessionCount: store.sessions.length,
    updatedAt: Date.now(),
  };
  atomicWriteJson(paths.indexFile, idx);
}

export function loadPdfChatStore(pdfPath, options = {}) {
  const cleanPath = String(pdfPath || '').trim();
  if (!cleanPath) {
    throw new Error('pdfPath is required');
  }
  const { hash, storeFile } = getChatStorePath(cleanPath, options);
  const normalizedKey = normalizePdfPathKey(cleanPath);
  const currentFp = computeFileFingerprint(cleanPath);
  let store = readJsonSafe(storeFile, null);
  let mutated = false;

  if (!store || typeof store !== 'object' || !Array.isArray(store.sessions)) {
    const defSess = createEmptySession('默认对话');
    store = {
      version: 1,
      pathHash: hash,
      pdfPath: cleanPath,
      normalizedKey,
      fileName: path.basename(cleanPath),
      fileFingerprint: currentFp,
      activeSessionId: defSess.id,
      sessions: [defSess],
    };
    mutated = true;
  }

  if (store.sessions.length === 0) {
    const defSess = createEmptySession('默认对话');
    store.sessions.push(defSess);
    store.activeSessionId = defSess.id;
    mutated = true;
  }

  if (!store.activeSessionId || !store.sessions.some((s) => s.id === store.activeSessionId)) {
    store.activeSessionId = store.sessions[0].id;
    mutated = true;
  }

  const totalMsgs = store.sessions.reduce((acc, s) => acc + (Array.isArray(s.messages) ? s.messages.length : 0), 0);
  const pdfChanged = Boolean(
    totalMsgs > 0 && currentFp && store.fileFingerprint && store.fileFingerprint !== currentFp
  );

  if (mutated) {
    atomicWriteJson(storeFile, store);
    updateChatIndex(cleanPath, store, options);
  }

  return { store, storeFile, hash, currentFp, pdfChanged };
}

function savePdfChatStore(pdfPath, store, options = {}) {
  const { storeFile } = getChatStorePath(pdfPath, options);
  atomicWriteJson(storeFile, store);
  updateChatIndex(pdfPath, store, options);
  return store;
}

export function saveAiImageAsset(pdfPath, bufferOrBase64, ext = '.png', prefix = 'img', options = {}) {
  const { paths, hash } = getChatStorePath(pdfPath, options);
  const cleanExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const fileName = `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}${cleanExt}`;
  const assetRel = `${hash}/${fileName}`;
  const fullPath = path.join(paths.assetsDir, hash, fileName);
  mkdirSync(path.dirname(fullPath), { recursive: true });

  let buf;
  if (Buffer.isBuffer(bufferOrBase64)) {
    buf = bufferOrBase64;
  } else {
    const raw = String(bufferOrBase64 || '').replace(/^data:[^;]+;base64,/i, '');
    buf = Buffer.from(raw, 'base64');
  }
  writeFileSync(fullPath, buf);
  return {
    assetRel,
    fullPath,
    url: `/api/ai/asset?file=${encodeURIComponent(assetRel)}`,
  };
}

export function readAiAsset(assetRel, options = {}) {
  const paths = getStoragePaths(options.dataDir);
  const rel = String(assetRel || '').replace(/^[/\\]+/, '').trim();
  if (!rel || rel.includes('..')) return null;
  const rootResolved = path.resolve(paths.assetsDir);
  const target = path.resolve(rootResolved, rel);
  if (!target.startsWith(rootResolved + path.sep)) return null;
  if (!existsSync(target) || !statSync(target).isFile()) return null;

  const lower = target.toLowerCase();
  const contentType = lower.endsWith('.svg')
    ? 'image/svg+xml; charset=utf-8'
    : (lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg' : 'image/png');
  return { contentType, body: readFileSync(target) };
}

export async function preparePdfPayload(pdfPath, pageRangeStr = '', currentPage = 1) {
  if (!pdfPath || !existsSync(pdfPath)) {
    throw new Error(`找不到 PDF 文件: ${pdfPath || '(空)'}`);
  }
  const rawBytes = readFileSync(pdfPath);
  const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
  const totalPages = pdfDoc.getPageCount();
  const fileName = path.basename(pdfPath);

  const explicitPages = parsePageRange(pageRangeStr, totalPages);
  let targetPages = null;
  let autoSliced = false;
  let effectiveRange = 'all';

  if (explicitPages && explicitPages.length < totalPages) {
    targetPages = explicitPages;
    effectiveRange = String(pageRangeStr).trim();
  } else if (rawBytes.length <= MAX_INLINE_PDF_BYTES && totalPages <= MAX_INLINE_PDF_PAGES) {
    return {
      fileName,
      totalPages,
      rawSize: rawBytes.length,
      sentSize: rawBytes.length,
      autoSliced: false,
      effectiveRange: `1-${totalPages}`,
      base64: rawBytes.toString('base64'),
    };
  } else {
    const cur = Math.max(1, Math.min(totalPages, Number(currentPage) || 1));
    let start = Math.max(1, cur - AUTO_SLICE_WINDOW_BEFORE);
    let end = Math.min(totalPages, cur + AUTO_SLICE_WINDOW_AFTER);
    if (end - start + 1 > AUTO_SLICE_MAX_PAGES) {
      end = start + AUTO_SLICE_MAX_PAGES - 1;
    }
    targetPages = [];
    for (let p = start; p <= end; p += 1) targetPages.push(p);
    autoSliced = true;
    effectiveRange = `${start}-${end}`;
  }

  const slicedDoc = await PDFDocument.create();
  const indices = targetPages.map((p) => p - 1);
  const copied = await slicedDoc.copyPages(pdfDoc, indices);
  for (const page of copied) slicedDoc.addPage(page);
  const slicedBytes = Buffer.from(await slicedDoc.save());

  return {
    fileName,
    totalPages,
    rawSize: rawBytes.length,
    sentSize: slicedBytes.length,
    autoSliced,
    effectiveRange,
    base64: slicedBytes.toString('base64'),
  };
}

function reconstructInvertedAbstract(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const words = [];
  for (const [token, positions] of Object.entries(inv)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (Number.isInteger(pos) && pos >= 0 && pos < 800) {
        words[pos] = token;
      }
    }
  }
  return words.filter(Boolean).join(' ').slice(0, 600);
}

export async function runLiteratureSearch({ query, limit = 6, yearFrom, includeWeb = false }, cfg) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'query 不能为空', results: [] };
  const maxN = Math.min(10, Math.max(1, Number(limit) || 6));
  const results = [];

  try {
    const params = new URLSearchParams({
      search: q,
      'per-page': String(maxN),
      select: 'id,title,publication_year,cited_by_count,doi,primary_location,authorships,abstract_inverted_index',
    });
    if (Number(yearFrom) > 1900) {
      params.set('filter', `publication_year:>=${Math.round(Number(yearFrom))}`);
    }
    const res = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      headers: { 'User-Agent': 'AntigravityPdfReviewer/1.0 (mailto:research@local.invalid)' },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const json = await res.json();
      for (const w of json?.results || []) {
        const authors = (w.authorships || []).slice(0, 4).map((a) => a?.author?.display_name).filter(Boolean);
        results.push({
          source: 'OpenAlex',
          title: w.title || '',
          authors,
          year: w.publication_year || null,
          venue: w.primary_location?.source?.display_name || '',
          citedBy: w.cited_by_count ?? null,
          doi: w.doi || '',
          url: w.doi || w.id || '',
          abstract: reconstructInvertedAbstract(w.abstract_inverted_index),
        });
      }
    }
  } catch {}

  if (results.length === 0) {
    try {
      const res = await fetch(
        `https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=${maxN}`,
        { headers: { 'User-Agent': 'AntigravityPdfReviewer/1.0' }, signal: AbortSignal.timeout(15000) }
      );
      if (res.ok) {
        const json = await res.json();
        for (const w of json?.message?.items || []) {
          const title = Array.isArray(w.title) ? w.title[0] : (w.title || '');
          const authors = (w.author || []).slice(0, 4).map((a) => `${a.given || ''} ${a.family || ''}`.trim()).filter(Boolean);
          const yr = w?.published?.['date-parts']?.[0]?.[0] || null;
          results.push({
            source: 'Crossref',
            title,
            authors,
            year: yr,
            venue: Array.isArray(w['container-title']) ? (w['container-title'][0] || '') : '',
            citedBy: w['is-referenced-by-count'] ?? null,
            doi: w.DOI ? `https://doi.org/${w.DOI}` : '',
            url: w.URL || (w.DOI ? `https://doi.org/${w.DOI}` : ''),
            abstract: String(w.abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500),
          });
        }
      }
    } catch {}
  }

  let webResults = [];
  if (includeWeb && cfg?.tools?.tavilyApiKey) {
    try {
      const tRes = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: cfg.tools.tavilyApiKey,
          query: q,
          max_results: Math.min(5, maxN),
          search_depth: 'basic',
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (tRes.ok) {
        const tj = await tRes.json();
        webResults = (tj?.results || []).map((r) => ({
          source: 'Tavily Web',
          title: r.title || '',
          url: r.url || '',
          snippet: String(r.content || '').slice(0, 450),
        }));
      }
    } catch {}
  }

  return {
    ok: results.length > 0 || webResults.length > 0,
    query: q,
    academicCount: results.length,
    webCount: webResults.length,
    results,
    webResults,
  };
}

export async function runRenderPdfPageTool({ pdfPath, page, dpi = 180, cropBox }, options = {}) {
  const pageNum = Math.max(1, Math.round(Number(page) || 1));
  const targetDpi = Math.min(350, Math.max(72, Math.round(Number(dpi) || 180)));
  const paths = getStoragePaths(options.dataDir);
  mkdirSync(paths.assetsDir, { recursive: true });
  const hash = hashPdfPath(pdfPath);
  const outName = `render_p${pageNum}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}.jpg`;
  const outPath = path.join(paths.assetsDir, hash, outName);
  mkdirSync(path.dirname(outPath), { recursive: true });

  const pyScript = [
    'import json, sys, fitz',
    'pdf_path, page_no, dpi, crop_json, out_path = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]',
    'doc = fitz.open(pdf_path)',
    'if page_no < 1 or page_no > len(doc): raise ValueError(f"Page {page_no} out of range 1..{len(doc)}")',
    'pg = doc[page_no - 1]',
    'clip = None',
    'if crop_json and crop_json != "null":',
    '    box = json.loads(crop_json)',
    '    if isinstance(box, list) and len(box) == 4:',
    '        r = pg.rect',
    '        x0, y0, x1, y1 = [float(v) for v in box]',
    '        clip = fitz.Rect(r.x0 + x0 * r.width, r.y0 + y0 * r.height, r.x0 + x1 * r.width, r.y0 + y1 * r.height)',
    'eff_dpi = dpi',
    'pix = pg.get_pixmap(dpi=eff_dpi, clip=clip, alpha=False)',
    'max_dim = max(pix.width, pix.height)',
    'if max_dim > 1600:',
    '    eff_dpi = max(72, int(dpi * 1600 / max_dim))',
    '    pix = pg.get_pixmap(dpi=eff_dpi, clip=clip, alpha=False)',
    'pix.save(out_path, jpg_quality=86)',
    'print(json.dumps({"width": pix.width, "height": pix.height, "dpi": eff_dpi, "totalPages": len(doc)}))',
  ].join('\n');

  const { stdout } = await execFileAsync(
    getPythonCommand(),
    ['-c', pyScript, pdfPath, String(pageNum), String(targetDpi), JSON.stringify(cropBox || null), outPath],
    { timeout: 20000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }
  );

  const meta = JSON.parse(String(stdout || '{}').trim() || '{}');
  const buf = readFileSync(outPath);
  const assetRel = `${hash}/${outName}`;
  return {
    ok: true,
    page: pageNum,
    dpi: Number(meta.dpi) || targetDpi,
    width: meta.width,
    height: meta.height,
    mimeType: 'image/jpeg',
    bytes: buf.length,
    assetRel,
    url: `/api/ai/asset?file=${encodeURIComponent(assetRel)}`,
    imageBase64: buf.toString('base64'),
  };
}

export async function runPythonAnalysisTool(
  { pdfPath, sessionId, attachedImagePaths = [], code, description = '' },
  signal,
  options = {}
) {
  const paths = getStoragePaths(options.dataDir);
  const workDir = path.join(paths.scratchDir, String(sessionId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_'));
  const outDir = path.join(workDir, `out_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`);
  mkdirSync(outDir, { recursive: true });
  const scriptFile = path.join(workDir, `analysis_${Date.now()}.py`);
  writeFileSync(scriptFile, String(code || ''), 'utf8');

  let stdout = '';
  let stderr = '';
  let exitCode = 0;

  try {
    const res = await execFileAsync(getPythonCommand(), [scriptFile], {
      cwd: workDir,
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
      signal,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        MPLBACKEND: 'Agg',
        PDF_PATH: String(pdfPath || ''),
        OUTPUT_DIR: outDir,
        ATTACHED_IMAGES_JSON: JSON.stringify(attachedImagePaths),
      },
    });
    stdout = String(res.stdout || '');
    stderr = String(res.stderr || '');
  } catch (err) {
    exitCode = Number(err?.code ?? 1);
    stdout = String(err?.stdout || '');
    stderr = String(err?.stderr || err?.message || 'Python execution failed');
  }

  const savedImages = [];
  if (existsSync(outDir)) {
    for (const name of readdirSync(outDir)) {
      const lower = name.toLowerCase();
      if (!/\.(png|jpe?g|svg)$/.test(lower)) continue;
      const full = path.join(outDir, name);
      try {
        if (!statSync(full).isFile()) continue;
        const buf = readFileSync(full);
        const saved = saveAiImageAsset(pdfPath, buf, path.extname(name), 'py', options);
        savedImages.push({
          name,
          assetRel: saved.assetRel,
          url: saved.url,
          mimeType: lower.endsWith('.svg') ? 'image/svg+xml' : (lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'image/jpeg' : 'image/png'),
          base64: lower.endsWith('.svg') ? '' : buf.toString('base64'),
        });
      } catch {}
    }
  }

  const trim = (s) => (s.length > MAX_PYTHON_OUTPUT_CHARS ? `${s.slice(0, MAX_PYTHON_OUTPUT_CHARS)}\n...[truncated]` : s);
  return {
    ok: exitCode === 0,
    exitCode,
    description,
    stdout: trim(stdout),
    stderr: trim(stderr),
    savedImages,
  };
}

function buildInjectedDocumentHeader(pdfAttachment) {
  const fileName = pdfAttachment?.fileName || 'paper.pdf';
  const totalPages = pdfAttachment?.totalPages || '?';
  const sourceLabel = pdfAttachment?.parseLabel || '文本提取';
  const range = pdfAttachment?.effectiveRange || 'all';
  if(pdfAttachment?.isGeneric)return `[以下为当前文件可提取的文字（文件名：${fileName}，来源：${sourceLabel}${pdfAttachment.truncated?'，内容因长度限制已截断':''}）；请基于这些文字作答，无法从文本确认的图像内容应说明限制]\n\n`;
  return `[以下为当前 PDF 文献正文全文/分节（文件名：${fileName}，共 ${totalPages} 页，物理页范围：${range}，解析来源：${sourceLabel}），请直接基于此内容与后续问题作答；如需精读某几页或检索关键词，可调用无需审批的 read_pdf_pages / search_pdf_text]\n\n`;
}

export function pruneToolResultImages(messages, maxImages = 4) {
  const list = Array.isArray(messages) ? messages : [];
  const cap = Math.max(0, Number(maxImages) || 0);
  let kept = 0;
  const out = new Array(list.length);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i];
    if (!m || m.role !== 'toolResult' || !Array.isArray(m.content)) {
      out[i] = m;
      continue;
    }
    let modified = false;
    const nextContent = new Array(m.content.length);
    for (let j = m.content.length - 1; j >= 0; j -= 1) {
      const blk = m.content[j];
      if (blk && blk.type === 'image' && blk.data) {
        if (kept < cap) {
          kept += 1;
          nextContent[j] = blk;
        } else {
          modified = true;
          nextContent[j] = {
            type: 'text',
            text: '[较早的工具截图已省略以控制请求体积；如需重新细看请再次调用 render_pdf_page]',
          };
        }
      } else {
        nextContent[j] = blk;
      }
    }
    out[i] = modified ? { ...m, content: nextContent } : m;
  }
  return out;
}

export function buildOpenAIMessages(llmContext, pdfAttachment, extraAssets = {}) {
  const sysText = getCurrentSystemPrompt(llmContext.messages);
  const out = [];
  if (sysText) {
    out.push({ role: 'system', content: sysText });
  }

  let injectedPdf = false;
  const msgs = pruneToolResultImages(llmContext?.messages || []);

  for (let i = 0; i < msgs.length; i += 1) {
    const m = msgs[i];
    if (m.role === 'system') continue;

    if (m.role === 'user') {
      const parts = [];
      if(!injectedPdf&&pdfAttachment?.imageBase64){
        injectedPdf=true;parts.push({type:'image_url',image_url:{url:`data:${pdfAttachment.mimeType};base64,${pdfAttachment.imageBase64}`}});
      }else if (!injectedPdf && pdfAttachment?.documentText) {
        injectedPdf = true;
        parts.push({
          type: 'text',
          text: `${buildInjectedDocumentHeader(pdfAttachment)}${pdfAttachment.documentText}`,
        });
      } else if (!injectedPdf && pdfAttachment?.base64 && pdfAttachment?.forceFilePart === true) {
        injectedPdf = true;
        parts.push({
          type: 'file',
          file: {
            filename: pdfAttachment.fileName || 'paper.pdf',
            file_data: `data:application/pdf;base64,${pdfAttachment.base64}`,
          },
        });
      }
      if (typeof m.content === 'string') {
        if (m.content) parts.push({ type: 'text', text: m.content });
      } else if (Array.isArray(m.content)) {
        for (const blk of m.content) {
          if (blk.type === 'text' && blk.text) {
            parts.push({ type: 'text', text: blk.text });
          } else if (blk.type === 'image' && blk.data) {
            parts.push({
              type: 'image_url',
              image_url: { url: `data:${blk.mimeType || 'image/png'};base64,${blk.data}` },
            });
          }
        }
      }
      if (parts.length === 1 && parts[0].type === 'text') {
        out.push({ role: 'user', content: parts[0].text });
      } else {
        out.push({ role: 'user', content: parts });
      }
      continue;
    }

    if (m.role === 'assistant') {
      let textContent = '';
      let reasoningContent = '';
      const toolCalls = [];
      for (const blk of m.content || []) {
        if (blk.type === 'text') textContent += blk.text || '';
        else if (blk.type === 'thinking') reasoningContent += blk.thinking || '';
        else if (blk.type === 'toolCall') {
          toolCalls.push({
            id: blk.id,
            type: 'function',
            function: {
              name: blk.name,
              arguments: JSON.stringify(blk.arguments || {}),
            },
          });
        }
      }
      const msgObj = {
        role: 'assistant',
        // CRITICAL: Some OpenAI-compatible MaaS upstreams reject content: null with HTTP 400 on Turn 2+
        content: textContent || '',
      };
      if (reasoningContent) msgObj.reasoning_content = reasoningContent;
      if (toolCalls.length > 0) msgObj.tool_calls = toolCalls;
      out.push(msgObj);
      continue;
    }

    if (m.role === 'toolResult') {
      const textParts = [];
      const imageParts = [];
      for (const blk of m.content || []) {
        if (blk.type === 'text') textParts.push(blk.text || '');
        else if (blk.type === 'image' && blk.data) imageParts.push(blk);
      }
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content: textParts.join('\n') || '(ok)',
      });
      // Queue generated images to emit right after the contiguous tool result batch
      if (imageParts.length > 0) {
        const nextRole = msgs[i + 1]?.role;
        const pendingImgs = extraAssets._pendingImgs || [];
        pendingImgs.push(...imageParts);
        extraAssets._pendingImgs = pendingImgs;
        if (nextRole !== 'toolResult') {
          const userParts = [{ type: 'text', text: '[工具生成的图像结果如下，请结合图像核查分析]' }];
          for (const img of pendingImgs) {
            userParts.push({
              type: 'image_url',
              image_url: { url: `data:${img.mimeType || 'image/png'};base64,${img.data}` },
            });
          }
          out.push({ role: 'user', content: userParts });
          extraAssets._pendingImgs = [];
        }
      } else if ((extraAssets._pendingImgs || []).length > 0 && msgs[i + 1]?.role !== 'toolResult') {
        const pendingImgs = extraAssets._pendingImgs;
        const userParts = [{ type: 'text', text: '[工具生成的图像结果如下，请结合图像核查分析]' }];
        for (const img of pendingImgs) {
          userParts.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType || 'image/png'};base64,${img.data}` },
          });
        }
        out.push({ role: 'user', content: userParts });
        extraAssets._pendingImgs = [];
      }
    }
  }
  return out;
}

function buildAnthropicPayload(llmContext, pdfAttachment, modelId, profile) {
  const sysText = getCurrentSystemPrompt(llmContext.messages);
  const tools = (getCurrentTools(llmContext.messages) || []).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters || { type: 'object', properties: {} },
  }));

  let injectedPdf = false;
  const messages = [];
  for (const m of pruneToolResultImages(llmContext?.messages || [])) {
    if (m.role === 'system') continue;
    if (m.role === 'user') {
      const blocks = [];
      if(!injectedPdf&&pdfAttachment?.imageBase64){
        injectedPdf=true;blocks.push({type:'image',source:{type:'base64',media_type:pdfAttachment.mimeType,data:pdfAttachment.imageBase64}});
      }else if (!injectedPdf && pdfAttachment?.base64) {
        injectedPdf = true;
        blocks.push({
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: pdfAttachment.base64 },
        });
      }
      if (typeof m.content === 'string') {
        blocks.push({ type: 'text', text: m.content });
      } else {
        for (const blk of m.content || []) {
          if (blk.type === 'text') blocks.push({ type: 'text', text: blk.text });
          else if (blk.type === 'image') {
            blocks.push({ type: 'image', source: { type: 'base64', media_type: blk.mimeType || 'image/png', data: blk.data } });
          }
        }
      }
      messages.push({ role: 'user', content: blocks });
    } else if (m.role === 'assistant') {
      const blocks = [];
      for (const blk of m.content || []) {
        if (blk.type === 'text' && blk.text) blocks.push({ type: 'text', text: blk.text });
        else if (blk.type === 'toolCall') {
          blocks.push({ type: 'tool_use', id: blk.id, name: blk.name, input: blk.arguments || {} });
        }
      }
      messages.push({ role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: '' }] });
    } else if (m.role === 'toolResult') {
      const resContent = (m.content || []).map((blk) =>
        blk.type === 'image'
          ? { type: 'image', source: { type: 'base64', media_type: blk.mimeType || 'image/png', data: blk.data } }
          : { type: 'text', text: blk.text || '' }
      );
      const prev = messages[messages.length - 1];
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: resContent, is_error: Boolean(m.isError) };
      if (prev && prev.role === 'user' && Array.isArray(prev.content) && prev.content[0]?.type === 'tool_result') {
        prev.content.push(block);
      } else {
        messages.push({ role: 'user', content: [block] });
      }
    }
  }

  return {
    model: modelId,
    max_tokens: profile.maxTokens || 65536,
    temperature: profile.temperature ?? 0.2,
    ...(sysText ? { system: sysText } : {}),
    ...(tools.length ? { tools } : {}),
    messages,
    stream: true,
  };
}

function buildGeminiPayload(llmContext, pdfAttachment, profile) {
  const sysText = getCurrentSystemPrompt(llmContext.messages);
  const toolsList = getCurrentTools(llmContext.messages) || [];
  let injectedPdf = false;
  const contents = [];

  for (const m of pruneToolResultImages(llmContext?.messages || [])) {
    if (m.role === 'system') continue;
    if (m.role === 'user') {
      const parts = [];
      if (!injectedPdf && (pdfAttachment?.base64||pdfAttachment?.imageBase64)) {
        injectedPdf = true;
        parts.push({ inlineData: { mimeType: pdfAttachment.mimeType||'application/pdf', data: pdfAttachment.imageBase64||pdfAttachment.base64 } });
      }
      if (typeof m.content === 'string') {
        parts.push({ text: m.content });
      } else {
        for (const blk of m.content || []) {
          if (blk.type === 'text') parts.push({ text: blk.text });
          else if (blk.type === 'image') parts.push({ inlineData: { mimeType: blk.mimeType || 'image/png', data: blk.data } });
        }
      }
      contents.push({ role: 'user', parts });
    } else if (m.role === 'assistant') {
      const parts = [];
      for (const blk of m.content || []) {
        if (blk.type === 'text' && blk.text) parts.push({ text: blk.text });
        else if (blk.type === 'toolCall') {
          const p = { functionCall: { name: blk.name, args: blk.arguments || {} } };
          if (blk.thoughtSignature) p.thoughtSignature = blk.thoughtSignature;
          parts.push(p);
        }
      }
      contents.push({ role: 'model', parts });
    } else if (m.role === 'toolResult') {
      const textOut = (m.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      const imgParts = (m.content || [])
        .filter((b) => b.type === 'image' && b.data)
        .map((b) => ({ inlineData: { mimeType: b.mimeType || 'image/png', data: b.data } }));
      const parts = [{ functionResponse: { name: m.toolName || 'tool', response: { result: textOut } } }, ...imgParts];
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user' && prev.parts?.[0]?.functionResponse) {
        prev.parts.push(...parts);
      } else {
        contents.push({ role: 'user', parts });
      }
    }
  }

  return {
    ...(sysText ? { systemInstruction: { parts: [{ text: sysText }] } } : {}),
    contents,
    ...(toolsList.length
      ? {
          tools: [
            {
              functionDeclarations: toolsList.map((t) => ({
                name: t.name,
                description: t.description,
                parameters: t.parameters || { type: 'object', properties: {} },
              })),
            },
          ],
        }
      : {}),
    generationConfig: {
      temperature: profile.temperature ?? 0.2,
      maxOutputTokens: profile.maxTokens || 65536,
    },
  };
}

function emptyUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function safeParseJsonArgs(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

export function isTransientStreamDisconnectError(err) {
  const raw = String(err?.message || err || '');
  const code = String(err?.code || err?.cause?.code || '');
  return (
    /\bterminated\b/i.test(raw) ||
    /ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_BODY_TIMEOUT|UND_ERR_SOCKET|UND_ERR_CLOSED|socket hang up|network error|premature close/i.test(
      `${raw} ${code}`
    )
  );
}

export function formatStreamErrorMessage(err) {
  const raw = String(err?.message || err || '未知错误');
  if (isTransientStreamDisconnectError(err)) {
    return `上游流式连接意外中断（${raw}），通常由长思考链或网络/网关超时引起，请点击「重新生成」重试。`;
  }
  return raw;
}

function sleepAbortable(ms, signal) {
  if (!ms || ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    }
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export function createPdfStreamFn(profile, pdfAttachment, streamOpts = {}) {
  const retryDelayMs = Number.isFinite(Number(streamOpts?.retryDelayMs)) ? Math.max(0, Number(streamOpts.retryDelayMs)) : 1200;
  const maxRetries = Number.isFinite(Number(streamOpts?.maxRetries)) ? Math.max(0, Number(streamOpts.maxRetries)) : 1;

  return (model, llmContext, options) => {
    const stream = createAssistantMessageEventStream();
    const partial = {
      role: 'assistant',
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: emptyUsage(),
      stopReason: 'stop',
      timestamp: Date.now(),
    };

    const run = async () => {
      const protocol = normalizeProtocol(profile.protocol);
      const apiBase = String(profile.apiBase || '').trim().replace(/\/+$/, '');
      if (!apiBase) {
        partial.stopReason = 'error';
        partial.errorMessage = '尚未配置 API Base URL，请在 AI 设置中填写。';
        stream.push({ type: 'start', partial });
        stream.push({ type: 'error', reason: 'error', error: partial });
        stream.end(partial);
        return;
      }
      const needsKey = profile.presetId !== 'ollama';
      if (needsKey && !profile.apiKey) {
        partial.stopReason = 'error';
        partial.errorMessage = '尚未配置 API Key，请在 AI 设置中填写或从 Zotero 导入。';
        stream.push({ type: 'start', partial });
        stream.push({ type: 'error', reason: 'error', error: partial });
        stream.end(partial);
        return;
      }

      stream.push({ type: 'start', partial });

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          if (protocol === 'openai_chat_compat') {
            await streamOpenAICompat({ apiBase, profile, model, llmContext, pdfAttachment, options, stream, partial });
          } else if (protocol === 'anthropic_messages') {
            await streamAnthropicNative({ apiBase, profile, model, llmContext, pdfAttachment, options, stream, partial });
          } else {
            await streamGeminiNative({ apiBase, profile, model, llmContext, pdfAttachment, options, stream, partial });
          }
          return;
        } catch (err) {
          const aborted = Boolean(options?.signal?.aborted) || err?.name === 'AbortError';
          const hasTextOrTool = partial.content.some((b) => b.type === 'text' || b.type === 'toolCall');
          if (!aborted && attempt < maxRetries && isTransientStreamDisconnectError(err) && !hasTextOrTool) {
            const lastIdx = partial.content.length - 1;
            const lastBlk = lastIdx >= 0 ? partial.content[lastIdx] : null;
            if (lastBlk?.type === 'thinking') {
              const note = '\n\n[上游流式连接瞬断，已自动重试…]\n\n';
              lastBlk.thinking = `${lastBlk.thinking || ''}${note}`;
              stream.push({ type: 'thinking_delta', contentIndex: lastIdx, delta: note, partial });
              stream.push({ type: 'thinking_end', contentIndex: lastIdx, content: lastBlk.thinking, partial });
            }
            partial.content = [];
            partial.usage = emptyUsage();
            partial.stopReason = 'stop';
            partial.errorMessage = undefined;
            try {
              await sleepAbortable(retryDelayMs, options?.signal);
              continue;
            } catch (abortErr) {
              partial.stopReason = 'aborted';
              partial.errorMessage = '已停止生成';
              stream.push({ type: 'error', reason: partial.stopReason, error: partial });
              stream.end(partial);
              return;
            }
          }

          partial.stopReason = aborted ? 'aborted' : 'error';
          partial.errorMessage = aborted ? '已停止生成' : formatStreamErrorMessage(err);
          stream.push({ type: 'error', reason: partial.stopReason, error: partial });
          stream.end(partial);
          return;
        }
      }
    };

    void run();
    return stream;
  };
}

async function* iterateSseJson(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        yield JSON.parse(payload);
      } catch {}
    }
  }
}

async function streamOpenAICompat({ apiBase, profile, llmContext, pdfAttachment, options, stream, partial }) {
  const toolsList = (getCurrentTools(llmContext.messages) || []).map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters || { type: 'object', properties: {} },
    },
  }));
  const messages = buildOpenAIMessages(llmContext, pdfAttachment);
  const headers = { 'Content-Type': 'application/json' };
  if (profile.apiKey) headers.Authorization = `Bearer ${profile.apiKey}`;

  const body = {
    model: profile.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    temperature: profile.temperature ?? 0.2,
    max_tokens: profile.maxTokens || 65536,
    ...(toolsList.length ? { tools: toolsList, tool_choice: 'auto' } : {}),
  };

  const url = apiBase.endsWith('/chat/completions') ? apiBase : `${apiBase}/chat/completions`;
  let res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: options?.signal,
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 400 && body.max_tokens > 8192 && /max[_ ]?tokens|output.*token|range|exceed/i.test(errText)) {
      const limMatch = errText.match(/(\d{4,6})/);
      const parsedCap = limMatch ? Number(limMatch[1]) : 8192;
      const fallbackCap = parsedCap >= 1024 && parsedCap < body.max_tokens ? parsedCap : 8192;
      body.max_tokens = fallbackCap;
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: options?.signal,
      });
      if (!res.ok) {
        const errText2 = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${errText2.slice(0, 400)}`);
      }
    } else {
      throw new Error(`HTTP ${res.status}: ${errText.slice(0, 400)}`);
    }
  }

  let thinkIdx = -1;
  let textIdx = -1;
  const toolSlots = new Map(); // delta.index -> { contentIndex, id, name, rawArgs }
  let finishReason = '';

  const closeThinking = () => {
    if (thinkIdx >= 0) {
      const blk = partial.content[thinkIdx];
      stream.push({ type: 'thinking_end', contentIndex: thinkIdx, content: blk.thinking, partial });
      thinkIdx = -1;
    }
  };
  const closeText = () => {
    if (textIdx >= 0) {
      const blk = partial.content[textIdx];
      stream.push({ type: 'text_end', contentIndex: textIdx, content: blk.text, partial });
      textIdx = -1;
    }
  };

  for await (const chunk of iterateSseJson(res)) {
    if (chunk?.usage) {
      const u = chunk.usage;
      const cached = Number(u?.prompt_tokens_details?.cached_tokens || 0);
      partial.usage.input = Number(u.prompt_tokens || 0);
      partial.usage.output = Number(u.completion_tokens || 0);
      partial.usage.cacheRead = cached;
      partial.usage.totalTokens = Number(u.total_tokens || partial.usage.input + partial.usage.output);
    }
    const choice = chunk?.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};

    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
      if (thinkIdx < 0) {
        thinkIdx = partial.content.length;
        partial.content.push({ type: 'thinking', thinking: '' });
        stream.push({ type: 'thinking_start', contentIndex: thinkIdx, partial });
      }
      partial.content[thinkIdx].thinking += delta.reasoning_content;
      stream.push({ type: 'thinking_delta', contentIndex: thinkIdx, delta: delta.reasoning_content, partial });
    }

    if (typeof delta.content === 'string' && delta.content) {
      closeThinking();
      if (textIdx < 0) {
        textIdx = partial.content.length;
        partial.content.push({ type: 'text', text: '' });
        stream.push({ type: 'text_start', contentIndex: textIdx, partial });
      }
      partial.content[textIdx].text += delta.content;
      stream.push({ type: 'text_delta', contentIndex: textIdx, delta: delta.content, partial });
    }

    if (Array.isArray(delta.tool_calls)) {
      closeThinking();
      closeText();
      for (const tc of delta.tool_calls) {
        const idx = Number(tc.index ?? 0);
        let slot = toolSlots.get(idx);
        if (!slot) {
          const contentIndex = partial.content.length;
          const tcBlock = {
            type: 'toolCall',
            id: tc.id || `call_${idx}_${Date.now()}`,
            name: typeof tc.function?.name === 'string' ? tc.function.name : '',
            arguments: {},
          };
          partial.content.push(tcBlock);
          slot = { contentIndex, block: tcBlock, rawArgs: '' };
          toolSlots.set(idx, slot);
          stream.push({ type: 'toolcall_start', contentIndex, partial });
        } else {
          if (tc.id) slot.block.id = tc.id;
          if (typeof tc.function?.name === 'string' && tc.function.name) {
            if (!slot.block.name) {
              slot.block.name = tc.function.name;
            } else if (tc.function.name !== slot.block.name) {
              slot.block.name += tc.function.name;
            }
          }
        }
        if (typeof tc.function?.arguments === 'string' && tc.function.arguments) {
          slot.rawArgs += tc.function.arguments;
          stream.push({
            type: 'toolcall_delta',
            contentIndex: slot.contentIndex,
            delta: tc.function.arguments,
            partial,
          });
        }
      }
    }
  }

  closeThinking();
  closeText();
  for (const slot of toolSlots.values()) {
    slot.block.arguments = safeParseJsonArgs(slot.rawArgs);
    stream.push({ type: 'toolcall_end', contentIndex: slot.contentIndex, toolCall: slot.block, partial });
  }

  const hasToolCalls = toolSlots.size > 0;
  partial.stopReason = hasToolCalls ? 'toolUse' : (finishReason === 'length' ? 'length' : 'stop');
  stream.push({ type: 'done', reason: partial.stopReason, message: partial });
  stream.end(partial);
}

async function streamAnthropicNative({ apiBase, profile, llmContext, pdfAttachment, options, stream, partial }) {
  const payload = buildAnthropicPayload(llmContext, pdfAttachment, profile.model, profile);
  const url = apiBase.endsWith('/messages') ? apiBase : `${apiBase}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': profile.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 400)}`);
  }

  const slots = new Map();
  let hasToolCalls = false;
  for await (const ev of iterateSseJson(res)) {
    if (ev.type === 'message_start' && ev.message?.usage) {
      partial.usage.input = Number(ev.message.usage.input_tokens || 0);
      partial.usage.cacheRead = Number(ev.message.usage.cache_read_input_tokens || 0);
    } else if (ev.type === 'content_block_start') {
      const idx = partial.content.length;
      if (ev.content_block?.type === 'thinking') {
        const blk = { type: 'thinking', thinking: '' };
        partial.content.push(blk);
        slots.set(ev.index, { idx, kind: 'thinking', blk });
        stream.push({ type: 'thinking_start', contentIndex: idx, partial });
      } else if (ev.content_block?.type === 'tool_use') {
        hasToolCalls = true;
        const blk = { type: 'toolCall', id: ev.content_block.id, name: ev.content_block.name, arguments: {} };
        partial.content.push(blk);
        slots.set(ev.index, { idx, kind: 'toolCall', blk, rawArgs: '' });
        stream.push({ type: 'toolcall_start', contentIndex: idx, partial });
      } else {
        const blk = { type: 'text', text: '' };
        partial.content.push(blk);
        slots.set(ev.index, { idx, kind: 'text', blk });
        stream.push({ type: 'text_start', contentIndex: idx, partial });
      }
    } else if (ev.type === 'content_block_delta') {
      const s = slots.get(ev.index);
      if (!s) continue;
      if (ev.delta?.type === 'thinking_delta' && ev.delta.thinking) {
        s.blk.thinking += ev.delta.thinking;
        stream.push({ type: 'thinking_delta', contentIndex: s.idx, delta: ev.delta.thinking, partial });
      } else if (ev.delta?.type === 'text_delta' && ev.delta.text) {
        s.blk.text += ev.delta.text;
        stream.push({ type: 'text_delta', contentIndex: s.idx, delta: ev.delta.text, partial });
      } else if (ev.delta?.type === 'input_json_delta' && ev.delta.partial_json) {
        s.rawArgs += ev.delta.partial_json;
        stream.push({ type: 'toolcall_delta', contentIndex: s.idx, delta: ev.delta.partial_json, partial });
      }
    } else if (ev.type === 'content_block_stop') {
      const s = slots.get(ev.index);
      if (!s) continue;
      if (s.kind === 'thinking') stream.push({ type: 'thinking_end', contentIndex: s.idx, content: s.blk.thinking, partial });
      else if (s.kind === 'text') stream.push({ type: 'text_end', contentIndex: s.idx, content: s.blk.text, partial });
      else if (s.kind === 'toolCall') {
        s.blk.arguments = safeParseJsonArgs(s.rawArgs);
        stream.push({ type: 'toolcall_end', contentIndex: s.idx, toolCall: s.blk, partial });
      }
    } else if (ev.type === 'message_delta' && ev.usage) {
      partial.usage.output = Number(ev.usage.output_tokens || 0);
      partial.usage.totalTokens = partial.usage.input + partial.usage.output;
    }
  }

  partial.stopReason = hasToolCalls ? 'toolUse' : 'stop';
  stream.push({ type: 'done', reason: partial.stopReason, message: partial });
  stream.end(partial);
}

async function streamGeminiNative({ apiBase, profile, llmContext, pdfAttachment, options, stream, partial }) {
  const payload = buildGeminiPayload(llmContext, pdfAttachment, profile);
  const url = `${apiBase}/models/${encodeURIComponent(profile.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(profile.apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 400)}`);
  }

  let textIdx = -1;
  let thinkIdx = -1;
  let hasToolCalls = false;

  for await (const chunk of iterateSseJson(res)) {
    if (chunk?.usageMetadata) {
      const u = chunk.usageMetadata;
      partial.usage.input = Number(u.promptTokenCount || 0);
      partial.usage.output = Number(u.candidatesTokenCount || 0);
      partial.usage.cacheRead = Number(u.cachedContentTokenCount || 0);
      partial.usage.totalTokens = Number(u.totalTokenCount || partial.usage.input + partial.usage.output);
    }
    const parts = chunk?.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (part.thought && typeof part.text === 'string') {
        if (thinkIdx < 0) {
          thinkIdx = partial.content.length;
          partial.content.push({ type: 'thinking', thinking: '' });
          stream.push({ type: 'thinking_start', contentIndex: thinkIdx, partial });
        }
        partial.content[thinkIdx].thinking += part.text;
        stream.push({ type: 'thinking_delta', contentIndex: thinkIdx, delta: part.text, partial });
      } else if (typeof part.text === 'string' && part.text) {
        if (thinkIdx >= 0) {
          stream.push({ type: 'thinking_end', contentIndex: thinkIdx, content: partial.content[thinkIdx].thinking, partial });
          thinkIdx = -1;
        }
        if (textIdx < 0) {
          textIdx = partial.content.length;
          partial.content.push({ type: 'text', text: '' });
          stream.push({ type: 'text_start', contentIndex: textIdx, partial });
        }
        partial.content[textIdx].text += part.text;
        stream.push({ type: 'text_delta', contentIndex: textIdx, delta: part.text, partial });
      } else if (part.functionCall) {
        hasToolCalls = true;
        const idx = partial.content.length;
        const blk = {
          type: 'toolCall',
          id: `gcall_${Date.now()}_${idx}`,
          name: part.functionCall.name,
          arguments: part.functionCall.args || {},
          ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
        };
        partial.content.push(blk);
        stream.push({ type: 'toolcall_start', contentIndex: idx, partial });
        stream.push({ type: 'toolcall_end', contentIndex: idx, toolCall: blk, partial });
      }
    }
  }

  if (thinkIdx >= 0) stream.push({ type: 'thinking_end', contentIndex: thinkIdx, content: partial.content[thinkIdx].thinking, partial });
  if (textIdx >= 0) stream.push({ type: 'text_end', contentIndex: textIdx, content: partial.content[textIdx].text, partial });
  partial.stopReason = hasToolCalls ? 'toolUse' : 'stop';
  stream.push({ type: 'done', reason: partial.stopReason, message: partial });
  stream.end(partial);
}

export function buildAgentTools({ pdfPath, sessionId, attachedImagePaths, cfg, onToolArtifact }, options = {}) {
  const tools = [];

  tools.push({
    name: 'read_pdf_pages',
    label: '按页读取原文',
    description: '【无需审批】按物理页码范围（1-based，单次最多 10 页）读取当前 PDF 的高清解析文本（优先读取 MinerU VLM 缓存，否则即时读取 PyMuPDF 干净文本）。用于精读细节、核对表格/公式上下文。',
    parameters: {
      type: 'object',
      properties: {
        startPage: { type: 'number', description: '起始物理页码（1-based）' },
        endPage: { type: 'number', description: '可选结束物理页码（1-based，单次最多读取 10 页）' },
      },
      required: ['startPage'],
    },
    execute: async (_id, params) => {
      const res = await runReadPdfPagesTool(
        {
          pdfPath,
          startPage: params?.startPage,
          endPage: params?.endPage,
          cfg,
        },
        options
      );
      return {
        content: [{ type: 'text', text: res.text || '' }],
        details: {
          source: res.source,
          sourceLabel: res.sourceLabel,
          startPage: res.startPage,
          endPage: res.endPage,
          totalPages: res.totalPages,
          truncated: res.truncated,
        },
      };
    },
  });

  tools.push({
    name: 'search_pdf_text',
    label: '全文检索原文',
    description: '【无需审批】在当前 PDF 全文所有物理页中检索指定关键词、参数名、化学式或正则表达式，精确返回每个命中位置的 [P.X] 页码与上下文片段。读取或查找 PDF 文字请务必使用本工具，不要写 Python fitz 脚本。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要检索的关键词或正则表达式' },
        isRegex: { type: 'boolean', description: '是否将 query 作为正则表达式解析（默认 false）' },
        maxHits: { type: 'number', description: '最多返回命中条数（1-30，默认 20）' },
      },
      required: ['query'],
    },
    execute: async (_id, params) => {
      const res = await runSearchPdfTextTool(
        {
          pdfPath,
          query: params?.query,
          isRegex: params?.isRegex,
          maxHits: params?.maxHits,
          cfg,
        },
        options
      );
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        details: {
          query: res.query,
          source: res.source,
          sourceLabel: res.sourceLabel,
          totalHits: res.totalHits,
          returnedHits: res.returnedHits,
          totalPages: res.totalPages,
        },
        isError: !res.ok && Boolean(res.error),
      };
    },
  });

  if (cfg.tools.enableLiteratureSearch) {
    tools.push({
      name: 'search_literature',
      label: '学术文献检索',
      description: '检索与当前问题相关的学术论文或最新研究进展（OpenAlex / Crossref，及可选 Tavily 网页检索），返回标题、作者、年份、期刊、引用数、DOI 与摘要片段。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '英文或中文检索关键词，如 "transformer attention scaling laws"' },
          limit: { type: 'number', description: '返回条目数（1-10，默认 6）' },
          yearFrom: { type: 'number', description: '可选起始年份过滤，如 2020' },
          includeWeb: { type: 'boolean', description: '是否同时检索公开网页（需配置 Tavily Key）' },
        },
        required: ['query'],
      },
      execute: async (_id, params) => {
        const res = await runLiteratureSearch(params || {}, cfg);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          details: res,
          isError: !res.ok && Boolean(res.error),
        };
      },
    });
  }

  if (cfg.tools.enableRenderPage) {
    tools.push({
      name: 'render_pdf_page',
      label: '高清渲染 PDF 页面',
      description: '使用 PyMuPDF 按高 DPI 渲染 PDF 指定页（可选归一化裁剪区域 [x0, y0, x1, y1]），用于放大查看细小公式、曲线标注或电镜标尺。',
      parameters: {
        type: 'object',
        properties: {
          page: { type: 'number', description: '1-based 页码' },
          dpi: { type: 'number', description: '渲染 DPI（72-350，默认 180）' },
          cropBox: {
            type: 'array',
            items: { type: 'number' },
            description: '可选归一化裁剪坐标 [x0, y0, x1, y1]，范围 0.0 到 1.0',
          },
        },
        required: ['page'],
      },
      execute: async (_id, params) => {
        const res = await runRenderPdfPageTool({ pdfPath, ...(params || {}) }, options);
        onToolArtifact?.({
          toolName: 'render_pdf_page',
          images: [{ url: res.url, assetRel: res.assetRel, name: `P.${res.page}` }],
        });
        return {
          content: [
            { type: 'text', text: JSON.stringify({ ok: true, page: res.page, dpi: res.dpi, width: res.width, height: res.height }) },
            { type: 'image', mimeType: res.mimeType || 'image/jpeg', data: res.imageBase64 },
          ],
          details: { page: res.page, dpi: res.dpi, assetRel: res.assetRel, url: res.url },
        };
      },
    });
  }

  if (cfg.tools.enablePythonAnalysis) {
    tools.push({
      name: 'run_python_analysis',
      label: 'Python 图像与定量分析',
      description: '在受限工作目录运行本地 Python 脚本（可用 numpy、cv2/PIL、scipy、matplotlib）进行曲线像素提取、坐标轴标定、公式拟合与图像处理等。注意：严禁使用本工具编写 fitz/PyMuPDF 脚本来读取或搜索 PDF 文本，文本阅读与检索请直接调用无需审批的 read_pdf_pages 或 search_pdf_text。环境变量提供 PDF_PATH、ATTACHED_IMAGES_JSON 与 OUTPUT_DIR。请务必将原图+识别点/峰值红线的叠加校验图保存为 PNG 到 OUTPUT_DIR 以便用户核查。',
      parameters: {
        type: 'object',
        properties: {
          description: { type: 'string', description: '简要说明本次脚本的计算目标' },
          code: { type: 'string', description: '完整的 Python 脚本代码' },
        },
        required: ['description', 'code'],
      },
      execute: async (_id, params, signal) => {
        const res = await runPythonAnalysisTool(
          {
            pdfPath,
            sessionId,
            attachedImagePaths,
            description: params?.description || '',
            code: params?.code || '',
          },
          signal,
          options
        );
        if (res.savedImages.length > 0) {
          onToolArtifact?.({
            toolName: 'run_python_analysis',
            images: res.savedImages.map((img) => ({ url: img.url, assetRel: img.assetRel, name: img.name })),
          });
        }
        const summary = {
          ok: res.ok,
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr,
          generatedFiles: res.savedImages.map((i) => i.name),
        };
        const content = [{ type: 'text', text: JSON.stringify(summary, null, 2) }];
        for (const img of res.savedImages.slice(0, 3)) {
          if (img.base64) {
            content.push({ type: 'image', mimeType: img.mimeType, data: img.base64 });
          }
        }
        return {
          content,
          details: summary,
          isError: !res.ok,
        };
      },
    });
  }

  return tools;
}

export function buildPiHistoryFromStored(storedMessages = [], options = {}, pdfPath = '') {
  const out = [];
  for (const m of storedMessages) {
    if (!m || !m.role) continue;
    if (m.role === 'user') {
      const blocks = [{ type: 'text', text: String(m.text || '') }];
      for (const att of m.attachments || []) {
        if (att.kind === 'image' && att.assetRel) {
          const asset = readAiAsset(att.assetRel, options);
          if (asset?.body) {
            blocks.push({
              type: 'image',
              mimeType: asset.contentType.split(';')[0],
              data: asset.body.toString('base64'),
            });
          }
        }
      }
      out.push({ role: 'user', content: blocks.length === 1 ? blocks[0].text : blocks, timestamp: m.ts || Date.now() });
    } else if (m.role === 'assistant') {
      const content = [];
      // Completed historical turns omit stored CoT per DeepSeek multi-turn guidance to save input tokens
      if (m.text) content.push({ type: 'text', text: m.text });
      out.push({
        role: 'assistant',
        content,
        api: 'openai-completions',
        provider: 'custom',
        model: m.model || 'unknown',
        usage: emptyUsage(),
        stopReason: 'stop',
        timestamp: m.ts || Date.now(),
      });
    }
  }
  return out;
}

const activeJobs = new Map();

function pruneOldJobs() {
  const now = Date.now();
  for (const [id, job] of activeJobs.entries()) {
    if (job.status !== 'running' && job.status !== 'awaiting_approval' && now - job.updatedAt > JOB_RETENTION_MS) {
      activeJobs.delete(id);
    }
  }
}

function snapshotJob(job) {
  return {
    ok: true,
    id: job.id,
    jobId: job.id,
    sessionId: job.sessionId,
    status: job.status,
    stopReason: job.stopReason || null,
    text: job.text,
    reasoning: job.reasoning,
    toolEvents: job.toolEvents,
    generatedImages: job.generatedImages || [],
    pendingApproval: job.pendingApproval
      ? {
          id: job.pendingApproval.id,
          toolName: job.pendingApproval.toolName,
          description: job.pendingApproval.description,
          code: job.pendingApproval.code,
        }
      : null,
    usage: job.usage,
    effectiveRange: job.effectiveRange,
    autoSliced: job.autoSliced,
    statusNote: job.statusNote || '',
    parseSource: job.parseSource || '',
    parseLabel: job.parseLabel || '',
    error: job.error || null,
    finalMessage: job.finalMessage || null,
    sessionTitle: job.sessionTitle,
  };
}

const defaultMineruManager = createMineruJobManager();

export function createAiAgentRunner(options = {}) {
  const customStreamFnFactory = options.streamFnFactory || null;
  const mineruManager = options.mineruManager || defaultMineruManager;

  async function runChatJob(job, { pdfPath, sessionId, userMsg, pageRange, currentPage, profileId }) {
    let activeProfileModel = '';
    let activeMaxTokens = 65536;
    try {
      const cfg = loadAiConfig(options);
      const profile = cfg.profiles.find((p) => p.id === (profileId || cfg.activeProfileId)) || cfg.profiles[0];
      activeProfileModel = profile.model || '';
      activeMaxTokens = profile.maxTokens || 65536;
      const protocol = normalizeProtocol(profile.protocol);
      const generic=path.extname(pdfPath).toLowerCase()!=='.pdf';
      let pdfAttachment;
      if(generic){
        job.statusNote='正在读取当前文件的文字…';job.updatedAt=Date.now();
        pdfAttachment={...await readDocumentContext(pdfPath),isGeneric:true};
        job.statusNote='';job.effectiveRange='全文';job.autoSliced=pdfAttachment.truncated;
        job.parseSource='document';job.parseLabel=pdfAttachment.sourceLabel;
      }else if (protocol === 'openai_chat_compat') {
        job.statusNote = '正在准备 PDF 全文文本与页码索引…';
        job.updatedAt = Date.now();
        const docCtx = await preparePdfDocumentContext({
          pdfPath,
          pageRange,
          currentPage,
          cfg,
          allowAutoMineru: true,
          jobManager: mineruManager,
          onStatus: (msg) => {
            job.statusNote = msg || '正在解析 PDF…';
            job.updatedAt = Date.now();
          },
          options,
        });
        job.statusNote = '';
        job.effectiveRange = docCtx.effectiveRange;
        job.autoSliced = Boolean(docCtx.truncated);
        job.parseSource = docCtx.source;
        job.parseLabel = docCtx.sourceLabel;
        pdfAttachment = {
          fileName: docCtx.fileName,
          totalPages: docCtx.totalPages,
          effectiveRange: docCtx.effectiveRange,
          autoSliced: Boolean(docCtx.truncated),
          documentText: docCtx.documentText,
          parseSource: docCtx.source,
          parseLabel: docCtx.sourceLabel,
          fallbackReason: docCtx.fallbackReason,
        };
      } else {
        pdfAttachment = await preparePdfPayload(pdfPath, pageRange, currentPage);
        job.effectiveRange = pdfAttachment.effectiveRange;
        job.autoSliced = pdfAttachment.autoSliced;
      }

      const { store } = loadPdfChatStore(pdfPath, options);
      const sess = store.sessions.find((s) => s.id === sessionId) || store.sessions[0];
      const priorMessages = sess.messages.slice(0, -1); // exclude just-appended userMsg because agent.prompt sends userMsg
      const attachedImagePaths = [];
      const paths = getStoragePaths(options.dataDir);
      for (const att of userMsg.attachments || []) {
        if (att.kind === 'image' && att.assetRel) {
          attachedImagePaths.push(path.join(paths.assetsDir, att.assetRel));
        }
      }

      const sourceNote = pdfAttachment.parseLabel ? `解析来源：${pdfAttachment.parseLabel}` : '';
      const fallbackNote = pdfAttachment.fallbackReason ? `（MinerU 降级说明：${pdfAttachment.fallbackReason}）` : '';
      const rangeNote = generic
        ? `当前文件内容来源：${pdfAttachment.sourceLabel}${pdfAttachment.truncated?'；内容超过 10 万字符，已截断':''}。`
        : pdfAttachment.autoSliced
        ? `当前 PDF 共 ${pdfAttachment.totalPages} 页，已发送范围 ${pdfAttachment.effectiveRange}；其余页可调用 read_pdf_pages / search_pdf_text 读取。${sourceNote ? `（${sourceNote}）` : ''}${fallbackNote}`
        : `当前 PDF 共 ${pdfAttachment.totalPages} 页（范围：${pdfAttachment.effectiveRange}${sourceNote ? `；${sourceNote}` : ''}）。${fallbackNote}`;
      const fullSystemPrompt = generic
        ? `${profile.systemPrompt&&profile.systemPrompt!==DEFAULT_SYSTEM_PROMPT?profile.systemPrompt:DEFAULT_DOCUMENT_SYSTEM_PROMPT}\n\n[当前文件] ${pdfAttachment.fileName}；${rangeNote}\n${pdfAttachment.imageBase64?'当前输入附带原始图片，请基于图片回答。':'请只基于文件中可提取的文字回答；若图像、公式或样式未被提取，请明确说明。'}${protocol==='openai_chat_compat'||pdfAttachment.imageBase64?'':`\n\n[文件内容]\n${pdfAttachment.documentText}`}`
        : `${profile.systemPrompt || DEFAULT_SYSTEM_PROMPT}\n\n[当前文献信息] 文件名：${pdfAttachment.fileName}；${rangeNote}`;

      const piModel = {
        id: profile.model,
        name: profile.model,
        api: normalizeProtocol(profile.protocol),
        provider: profile.presetId || 'custom',
        baseUrl: profile.apiBase,
        reasoning: profile.reasoning !== 'off',
        input: ['text', 'image'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: profile.maxTokens || 65536,
      };

      const tools = generic?[]:buildAgentTools(
        {
          pdfPath,
          sessionId: sess.id,
          attachedImagePaths,
          cfg,
          onToolArtifact: (art) => {
            job.generatedImages.push(...(art.images || []));
          },
        },
        options
      );

      const streamFn = customStreamFnFactory
        ? customStreamFnFactory(profile, pdfAttachment)
        : createPdfStreamFn(profile, pdfAttachment);

      const agent = new Agent({
        initialState: {
          systemPrompt: fullSystemPrompt,
          model: piModel,
          thinkingLevel: profile.reasoning || 'medium',
          tools,
          messages: buildPiHistoryFromStored(priorMessages, options, pdfPath),
        },
        streamFn,
        beforeToolCall: async ({ toolCall, args }) => {
          if (toolCall.name === 'run_python_analysis' && cfg.tools.pythonApprovalMode === 'ask') {
            const approvalId = `apr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
            const approved = await new Promise((resolve) => {
              job.status = 'awaiting_approval';
              job.pendingApproval = {
                id: approvalId,
                toolName: toolCall.name,
                description: String(args?.description || '执行 Python 定量分析脚本'),
                code: String(args?.code || ''),
                resolve,
              };
              job.updatedAt = Date.now();
            });
            job.pendingApproval = null;
            job.status = 'running';
            job.updatedAt = Date.now();
            if (!approved) {
              return { block: true, reason: '用户拒绝执行该 Python 脚本，请改用文字说明或调整脚本后再请求。' };
            }
          }
          return undefined;
        },
      });
      job.agent = agent;

      const unsubscribe = agent.subscribe((ev) => {
        job.updatedAt = Date.now();
        if (ev.type === 'message_update') {
          const ae = ev.assistantMessageEvent;
          if (ae?.type === 'text_delta') {
            job.text += ae.delta || '';
          } else if (ae?.type === 'thinking_delta') {
            job.reasoning += ae.delta || '';
          } else if (ae?.type === 'done' && ae.message?.usage) {
            job.usage = {
              input: Number(ae.message.usage.input || 0),
              output: Number(ae.message.usage.output || 0),
              cacheRead: Number(ae.message.usage.cacheRead || 0),
              totalTokens: Number(ae.message.usage.totalTokens || 0),
            };
          } else if (ae?.type === 'error') {
            job.error = ae.error?.errorMessage || '请求失败';
          }
        } else if (ev.type === 'message_end' && ev.message?.role === 'assistant' && ev.message?.usage) {
          const u = ev.message.usage;
          if (u.input || u.output || u.totalTokens) {
            job.usage = {
              input: Number(u.input || 0),
              output: Number(u.output || 0),
              cacheRead: Number(u.cacheRead || 0),
              totalTokens: Number(u.totalTokens || 0),
            };
          }
        } else if (ev.type === 'tool_execution_start') {
          job.toolEvents.push({
            id: ev.toolCallId,
            name: ev.toolName,
            args: ev.args || {},
            status: 'running',
            startedAt: Date.now(),
          });
        } else if (ev.type === 'tool_execution_end') {
          const slot = job.toolEvents.find((t) => t.id === ev.toolCallId);
          if (slot) {
            slot.status = ev.isError ? 'error' : 'done';
            slot.durationMs = ev.durationMs || 0;
            slot.details = ev.result?.details || null;
          }
        }
      });

      const promptParts = [{ type: 'text', text: userMsg.text }];
      for (const att of userMsg.attachments || []) {
        if (att.kind === 'image' && att.assetRel) {
          const asset = readAiAsset(att.assetRel, options);
          if (asset?.body) {
            promptParts.push({
              type: 'image',
              mimeType: asset.contentType.split(';')[0],
              data: asset.body.toString('base64'),
            });
          }
        }
      }

      await agent.prompt({
        role: 'user',
        content: promptParts.length === 1 ? promptParts[0].text : promptParts,
        timestamp: Date.now(),
      });
      await agent.waitForIdle();
      unsubscribe();

      const lastMsg = agent.state.messages[agent.state.messages.length - 1];
      job.stopReason = lastMsg?.stopReason || null;
      if (!job.usage && lastMsg?.role === 'assistant' && lastMsg.usage && (lastMsg.usage.input || lastMsg.usage.output || lastMsg.usage.totalTokens)) {
        job.usage = {
          input: Number(lastMsg.usage.input || 0),
          output: Number(lastMsg.usage.output || 0),
          cacheRead: Number(lastMsg.usage.cacheRead || 0),
          totalTokens: Number(lastMsg.usage.totalTokens || 0),
        };
      }
      if (!job.error && lastMsg?.role === 'assistant' && lastMsg.stopReason === 'error') {
        job.error = lastMsg.errorMessage || '模型返回错误';
      }
      if (!job.error && !job.text && lastMsg?.stopReason === 'length') {
        job.error = `思考阶段已达到最大输出 Token 上限（${activeMaxTokens}），尚未输出正文。请在右上角设置中调大「最大输出 Token」或降低思考档位后重试。`;
      }

      if (job.aborted) {
        job.status = 'cancelled';
      } else if (job.error && !job.text) {
        job.status = 'error';
      } else {
        job.status = 'done';
      }
    } catch (err) {
      job.status = job.aborted ? 'cancelled' : 'error';
      job.error = err?.message || String(err);
    } finally {
      try {
        if (job.text || job.reasoning || job.error || job.generatedImages.length > 0 || job.toolEvents.length > 0) {
          const { store: latestStore } = loadPdfChatStore(pdfPath, options);
          const latestSess = latestStore.sessions.find((s) => s.id === sessionId) || latestStore.sessions[0];
          const assistantMsg = {
            id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            role: 'assistant',
            text: job.text,
            reasoning: job.reasoning || undefined,
            toolEvents: job.toolEvents.length ? job.toolEvents : undefined,
            images: job.generatedImages.length ? job.generatedImages : undefined,
            error: job.error || undefined,
            stopReason: job.stopReason || undefined,
            cancelled: job.aborted || undefined,
            usage: job.usage,
            model: activeProfileModel || undefined,
            effectiveRange: job.effectiveRange,
            autoSliced: job.autoSliced,
            ts: Date.now(),
          };
          latestSess.messages.push(assistantMsg);
          latestSess.updatedAt = Date.now();
          if (/^(默认对话|对话\s*\d+)$/.test(String(latestSess.title || '').trim()) && (userMsg.displayText || userMsg.text)) {
            const titleSeed = userMsg.displayText || userMsg.text;
            latestSess.title = titleSeed.replace(/\s+/g, ' ').trim().slice(0, 24) || '默认对话';
          }
          latestStore.fileFingerprint = computeFileFingerprint(pdfPath);
          savePdfChatStore(pdfPath, latestStore, options);
          job.finalMessage = assistantMsg;
          job.sessionTitle = latestSess.title;
        }
      } catch {}
      job.pendingApproval = null;
      job.updatedAt = Date.now();
    }
  }

  function buildCombinedPromptText(savedAttachments = [], rawText = '') {
    const promptSegments = [];
    for (const att of savedAttachments || []) {
      if (att.kind === 'selection') {
        const location = att.page ? ' P.' + att.page : att.startLine
          ? ' 第 ' + att.startLine + (att.endLine > att.startLine ? '–' + att.endLine : '') + ' 行'
          : '';
        promptSegments.push(`[选区${location}]：${att.text}`);
      } else if (att.kind === 'quote') {
        const who = att.sourceRole === 'user' ? '前文提问' : '前文回答';
        const quotedBody = String(att.text || '').split(/\r?\n/).map((line) => `> ${line}`).join('\n');
        promptSegments.push(`[引用${who}]：\n${quotedBody}`);
      } else if (att.kind === 'image') {
        promptSegments.push(`[区域截图 P.${att.page}]${att.note ? `（备注：${att.note}）` : ''}`);
      }
    }
    if (rawText) promptSegments.push(rawText);
    return promptSegments.join('\n\n').trim() || '请解读附带内容。';
  }

  function launchJobForSession(pdfPath, sess, userMsg, { currentPage = 1, profileId } = {}) {
    const jobId = `job_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const job = {
      id: jobId,
      normalizedPdfKey: normalizePdfPathKey(pdfPath),
      sessionId: sess.id,
      sessionTitle: sess.title,
      status: 'running',
      stopReason: null,
      text: '',
      reasoning: '',
      toolEvents: [],
      generatedImages: [],
      pendingApproval: null,
      usage: null,
      effectiveRange: sess.pageRange || 'all',
      autoSliced: false,
      statusNote: '',
      parseSource: '',
      parseLabel: '',
      error: null,
      finalMessage: null,
      aborted: false,
      agent: null,
      updatedAt: Date.now(),
    };
    activeJobs.set(jobId, job);

    void runChatJob(job, {
      pdfPath,
      sessionId: sess.id,
      userMsg,
      pageRange: sess.pageRange || '',
      currentPage: Number(currentPage || 1) || 1,
      profileId,
    });

    return { jobId, sessionId: sess.id };
  }

  return {
    async startChat(data = {}) {
      pruneOldJobs();
      const pdfPath = String(data.pdfPath || '').trim();
      if (!pdfPath) return { status: 400, json: { ok: false, error: 'Missing pdfPath' } };
      const { store } = loadPdfChatStore(pdfPath, options);
      let sess = data.sessionId ? store.sessions.find((s) => s.id === data.sessionId) : null;
      if (!sess) {
        sess = store.sessions.find((s) => s.id === store.activeSessionId) || store.sessions[0];
      }
      store.activeSessionId = sess.id;
      if (typeof data.pageRange === 'string') {
        sess.pageRange = data.pageRange.trim();
      }

      const userRawInput = String(data.text || '').trim();
      const rawText = data.quickAction === 'summary' && !userRawInput
        ? FULL_SUMMARY_PROMPT
        : userRawInput;

      const savedAttachments = [];
      for (const att of Array.isArray(data.attachments) ? data.attachments : []) {
        if (att?.kind === 'image' && att.imageB64) {
          const saved = saveAiImageAsset(pdfPath, att.imageB64, '.png', 'crop', options);
          savedAttachments.push({
            kind: 'image',
            page: Number(att.page || 1) || 1,
            assetRel: saved.assetRel,
            url: saved.url,
            note: String(att.note || '').trim(),
          });
        } else if (att?.kind === 'selection' && att.text) {
          const startLine = Number.isSafeInteger(att.startLine) && att.startLine > 0 ? att.startLine : 0;
          const endLine = Number.isSafeInteger(att.endLine) && att.endLine >= startLine ? att.endLine : startLine;
          const location = /\.pdf$/i.test(pdfPath) ? { page: Number(att.page || 1) || 1 } : { startLine, endLine };
          savedAttachments.push({
            kind: 'selection',
            ...location,
            text: String(att.text).slice(0, 2000),
          });
        } else if (att?.kind === 'quote' && att.text) {
          savedAttachments.push({
            kind: 'quote',
            sourceRole: att.sourceRole === 'user' ? 'user' : 'assistant',
            text: String(att.text).trim().slice(0, 2000),
          });
        }
      }

      const combinedPrompt = buildCombinedPromptText(savedAttachments, rawText);

      const userMsg = {
        id: `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        role: 'user',
        text: combinedPrompt,
        displayText: (data.quickAction === 'summary' && !userRawInput) ? '总结全文' : rawText,
        attachments: savedAttachments.length ? savedAttachments : undefined,
        ts: Date.now(),
      };
      sess.messages.push(userMsg);
      sess.updatedAt = Date.now();
      store.fileFingerprint = computeFileFingerprint(pdfPath);
      savePdfChatStore(pdfPath, store, options);

      const { jobId, sessionId } = launchJobForSession(pdfPath, sess, userMsg, {
        currentPage: data.currentPage,
        profileId: data.profileId,
      });

      return { status: 200, json: { ok: true, jobId, sessionId, userMessage: userMsg } };
    },

    async regenerateMessage(data = {}) {
      pruneOldJobs();
      const pdfPath = String(data.pdfPath || '').trim();
      if (!pdfPath) return { status: 400, json: { ok: false, error: 'Missing pdfPath' } };
      const { store } = loadPdfChatStore(pdfPath, options);
      let sess = data.sessionId ? store.sessions.find((s) => s.id === data.sessionId) : null;
      if (!sess) {
        sess = store.sessions.find((s) => s.id === store.activeSessionId) || store.sessions[0];
      }
      store.activeSessionId = sess.id;
      this.cancelForSession(pdfPath, sess.id);

      const msgs = Array.isArray(sess.messages) ? sess.messages : [];
      let targetIdx = data.messageId ? msgs.findIndex((m) => m.id === data.messageId) : -1;
      if (targetIdx < 0) {
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
          if (msgs[i]?.role === 'assistant') {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx < 0) {
        return { status: 400, json: { ok: false, error: '未找到可重新生成的助手回答' } };
      }

      let userIdx = -1;
      for (let i = targetIdx - 1; i >= 0; i -= 1) {
        if (msgs[i]?.role === 'user') {
          userIdx = i;
          break;
        }
      }
      if (userIdx < 0) {
        return { status: 400, json: { ok: false, error: '未找到对应的用户提问' } };
      }

      sess.messages = msgs.slice(0, userIdx + 1);
      sess.updatedAt = Date.now();
      savePdfChatStore(pdfPath, store, options);

      const targetUserMsg = sess.messages[userIdx];
      const { jobId, sessionId } = launchJobForSession(pdfPath, sess, targetUserMsg, {
        currentPage: data.currentPage,
        profileId: data.profileId,
      });

      return { status: 200, json: { ok: true, jobId, sessionId, store, userMessage: targetUserMsg } };
    },

    async editAndResendMessage(data = {}) {
      pruneOldJobs();
      const pdfPath = String(data.pdfPath || '').trim();
      const messageId = String(data.messageId || '').trim();
      if (!pdfPath) return { status: 400, json: { ok: false, error: 'Missing pdfPath' } };
      if (!messageId) return { status: 400, json: { ok: false, error: 'Missing messageId' } };
      const { store } = loadPdfChatStore(pdfPath, options);
      let sess = data.sessionId ? store.sessions.find((s) => s.id === data.sessionId) : null;
      if (!sess) {
        sess = store.sessions.find((s) => s.id === store.activeSessionId) || store.sessions[0];
      }
      store.activeSessionId = sess.id;
      this.cancelForSession(pdfPath, sess.id);

      const msgs = Array.isArray(sess.messages) ? sess.messages : [];
      const userIdx = msgs.findIndex((m) => m.id === messageId && m.role === 'user');
      if (userIdx < 0) {
        return { status: 404, json: { ok: false, error: '未找到要编辑的用户消息' } };
      }

      const orig = msgs[userIdx];
      const newText = String(data.text || '').trim();
      const atts = Array.isArray(orig.attachments) ? orig.attachments : [];
      if (!newText && atts.length === 0) {
        return { status: 400, json: { ok: false, error: '提示词不能为空' } };
      }

      const combinedPrompt = buildCombinedPromptText(atts, newText);
      const updatedUserMsg = {
        ...orig,
        text: combinedPrompt,
        displayText: newText,
        edited: true,
        ts: Date.now(),
      };
      sess.messages = msgs.slice(0, userIdx);
      sess.messages.push(updatedUserMsg);
      sess.updatedAt = Date.now();
      store.fileFingerprint = computeFileFingerprint(pdfPath);
      savePdfChatStore(pdfPath, store, options);

      const { jobId, sessionId } = launchJobForSession(pdfPath, sess, updatedUserMsg, {
        currentPage: data.currentPage,
        profileId: data.profileId,
      });

      return { status: 200, json: { ok: true, jobId, sessionId, store, userMessage: updatedUserMsg } };
    },

    pollJob(jobId) {
      const job = activeJobs.get(String(jobId || ''));
      if (!job) return { status: 404, json: { ok: false, error: 'Job not found' } };
      return { status: 200, json: snapshotJob(job) };
    },

    approveJob({ jobId, approvalId, approved }) {
      const job = activeJobs.get(String(jobId || ''));
      if (!job || !job.pendingApproval) {
        return { status: 404, json: { ok: false, error: 'No pending approval' } };
      }
      if (approvalId && job.pendingApproval.id !== approvalId) {
        return { status: 409, json: { ok: false, error: 'Approval ID mismatch' } };
      }
      const resolver = job.pendingApproval.resolve;
      resolver(Boolean(approved));
      return { status: 200, json: { ok: true } };
    },

    cancelJob(jobId) {
      const job = activeJobs.get(String(jobId || ''));
      if (!job) return { status: 404, json: { ok: false, error: 'Job not found' } };
      job.aborted = true;
      if (job.pendingApproval?.resolve) {
        job.pendingApproval.resolve(false);
      }
      try {
        job.agent?.abort();
      } catch {}
      job.status = 'cancelled';
      return { status: 200, json: { ok: true } };
    },

    findActiveJob(pdfPath, sessionId = '') {
      pruneOldJobs();
      const key = normalizePdfPathKey(pdfPath);
      if (!key) return null;
      let latest = null;
      for (const job of activeJobs.values()) {
        if (job.normalizedPdfKey !== key) continue;
        if (sessionId && job.sessionId !== sessionId) continue;
        if (job.status === 'running' || job.status === 'awaiting_approval') {
          if (!latest || job.updatedAt > latest.updatedAt) latest = job;
        }
      }
      return latest ? snapshotJob(latest) : null;
    },

    cancelForSession(pdfPath, sessionId = '') {
      const key = normalizePdfPathKey(pdfPath);
      if (!key) return 0;
      let cancelled = 0;
      for (const job of activeJobs.values()) {
        if (job.normalizedPdfKey !== key) continue;
        if (sessionId && job.sessionId !== sessionId) continue;
        if (job.status === 'running' || job.status === 'awaiting_approval') {
          this.cancelJob(job.id);
          cancelled += 1;
        }
      }
      return cancelled;
    },
  };
}

const defaultRunner = createAiAgentRunner();

export async function testAiConnection(data = {}, options = {}) {
  const cfg = loadAiConfig(options);
  const incoming = data.profile && typeof data.profile === 'object' ? data.profile : {};
  const existing = cfg.profiles.find((p) => p.id === (incoming.id || cfg.activeProfileId)) || cfg.profiles[0];
  const merged = sanitizeProfile(incoming, existing, 0);

  if (!merged.apiBase) return { status: 400, json: { ok: false, error: 'API Base URL 不能为空' } };
  if (!merged.model) return { status: 400, json: { ok: false, error: '模型名称不能为空' } };
  if (merged.presetId !== 'ollama' && !merged.apiKey) {
    return { status: 400, json: { ok: false, error: 'API Key 不能为空' } };
  }

  const startedAt = Date.now();
  try {
    const protocol = normalizeProtocol(merged.protocol);
    const probeText = 'OK';
    let reply = '';
    if (protocol === 'openai_chat_compat') {
      const url = merged.apiBase.endsWith('/chat/completions')
        ? merged.apiBase
        : `${merged.apiBase}/chat/completions`;
      const headers = { 'Content-Type': 'application/json' };
      if (merged.apiKey) headers.Authorization = `Bearer ${merged.apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: merged.model,
          messages: [{ role: 'user', content: `Reply strictly with "${probeText}".` }],
          max_tokens: 32,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 240)}`);
      const j = await res.json();
      reply = j?.choices?.[0]?.message?.content || 'OK';
    } else if (protocol === 'anthropic_messages') {
      const url = merged.apiBase.endsWith('/messages') ? merged.apiBase : `${merged.apiBase}/messages`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': merged.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: merged.model, max_tokens: 32, messages: [{ role: 'user', content: 'Reply OK' }] }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 240)}`);
      const j = await res.json();
      reply = j?.content?.[0]?.text || 'OK';
    } else {
      const url = `${merged.apiBase}/models/${encodeURIComponent(merged.model)}:generateContent?key=${encodeURIComponent(merged.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply OK' }] }] }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 240)}`);
      const j = await res.json();
      reply = j?.candidates?.[0]?.content?.parts?.[0]?.text || 'OK';
    }
    return {
      status: 200,
      json: {
        ok: true,
        latencyMs: Date.now() - startedAt,
        model: merged.model,
        protocol,
        reply: String(reply).slice(0, 80),
        capabilities: { pdfInline: true, images: true, tools: true },
      },
    };
  } catch (err) {
    return {
      status: 200,
      json: { ok: false, latencyMs: Date.now() - startedAt, error: err?.message || '连接测试失败' },
    };
  }
}

export function exportSessionMarkdown(pdfPath, sessionId, options = {}) {
  const { store } = loadPdfChatStore(pdfPath, options);
  const sess = store.sessions.find((s) => s.id === (sessionId || store.activeSessionId)) || store.sessions[0];
  const lines = [
    `# ${store.fileName} — PDF AI 伴读记录`,
    '',
    `- **文件**：\`${store.pdfPath}\``,
    `- **会话**：${sess.title}（${new Date(sess.updatedAt || Date.now()).toLocaleString('zh-CN')}）`,
    '',
    '---',
    '',
  ];
  for (const m of sess.messages || []) {
    if (m.role === 'user') {
      lines.push(`## 提问`, '', m.text || '', '');
    } else if (m.role === 'assistant') {
      lines.push(`## 回答${m.model ? ` (${m.model})` : ''}`, '');
      if (m.text) lines.push(m.text, '');
      for (const img of m.images || []) {
        lines.push(`- 附图：${img.name || img.assetRel}`, '');
      }
      lines.push('---', '');
    }
  }
  return { fileName: `${path.parse(store.fileName).name}_ai_chat.md`, markdown: lines.join('\n') };
}

function isUntouchedEmptySession(sess, pdfPath, runner) {
  return Boolean(
    sess &&
    (!Array.isArray(sess.messages) || sess.messages.length === 0) &&
    !sess.userRenamed &&
    !runner?.findActiveJob(pdfPath, sess.id)
  );
}

function pruneUntouchedEmptySessions(store, keepSessionId, pdfPath, runner) {
  if (!store || !Array.isArray(store.sessions) || store.sessions.length <= 1) return false;
  const filtered = store.sessions.filter(
    (s) => s.id === keepSessionId || !isUntouchedEmptySession(s, pdfPath, runner)
  );
  if (filtered.length === 0 || filtered.length === store.sessions.length) return false;
  store.sessions = filtered;
  if (!store.sessions.some((s) => s.id === store.activeSessionId)) {
    store.activeSessionId = store.sessions[0].id;
  }
  return true;
}

function nextUntitledSessionName(sessions = []) {
  const existing = new Set((sessions || []).map((s) => String(s?.title || '').trim()));
  let n = 2;
  while (existing.has(`对话 ${n}`)) n += 1;
  return `对话 ${n}`;
}

function selectedServiceProfile(incoming,options) {
 const cfg=loadAiConfig(options);
 const existing=cfg.profiles.find(profile=>profile.id===(incoming?.id||cfg.activeProfileId));
 const profile=sanitizeProfile(incoming||{},existing);
 if(profile.id===ZOTERO_TRANSLATION_PROFILE || profile.credentialSource==='zotero_translation'){
  const shared=cfg.profiles.find(item=>item.id===ZOTERO_TRANSLATION_PROFILE);
  if(!shared)throw Error('Zotero 翻译配置不可用，请重新连接。');
  Object.assign(profile,{apiBase:shared.apiBase,apiKey:shared.apiKey,protocol:shared.protocol});
 }
 return {cfg,profile};
}
async function discoverModels(data,options){
 try{
  const {profile}=selectedServiceProfile(data.profile,options);
  return {status:200,json:{ok:true,models:await listProviderModels(profile,options.modelListOptions)}};
 }catch(error){return {status:400,json:{ok:false,error:error.message}};}
}
function addDiscoveredModel(data,options){
 const model=typeof data.modelId==='string'?data.modelId.trim():'';
 if(!model||model.length>512||/[\u0000-\u001f]/.test(model))throw Error('请选择一个模型。');
 const {cfg,profile:source}=selectedServiceProfile(data.profile,options);
 const linked=source.id===ZOTERO_TRANSLATION_PROFILE||source.credentialSource==='zotero_translation';
 const existing=cfg.profiles.find(item=>item.model===model && item.id!==ZOTERO_TRANSLATION_PROFILE && (linked?item.credentialSource==='zotero_translation':!item.credentialSource&&item.apiBase===source.apiBase&&item.apiKey===source.apiKey&&item.protocol===source.protocol));
 const added=existing||{...source,id:'profile_'+crypto.randomBytes(6).toString('hex'),label:model,model,credentialSource:linked?'zotero_translation':''};
 const profiles=existing?cfg.profiles:[...cfg.profiles,added];
 return {status:200,json:{ok:true,profileId:added.id,config:saveAiConfig({profiles,activeProfileId:added.id},options)}};
}

export async function handleAiApiRoute(route, method, data = {}, options = {}) {
  const m = String(method || 'GET').toUpperCase();

  if(route==='/api/ai/models'&&m==='POST')return discoverModels(data,options);
  if(route==='/api/ai/models/add'&&m==='POST')return addDiscoveredModel(data,options);
  if (route === '/api/ai/config') {
    if (m === 'POST') return { status: 200, json: { ok: true, config: saveAiConfig(data, options) } };
    return { status: 200, json: { ok: true, config: getSafeAiConfig(options) } };
  }

  if (route === '/api/ai/config/import-zotero' && m === 'POST') {
    let res;
    try {
      const shared=loadZoteroTranslationConfigSync();
      const cfg=loadAiConfig({...options,zoteroTranslationConfig:shared});
      res={ok:true,importedCount:1,config:saveAiConfig({profiles:cfg.profiles,activeProfileId:ZOTERO_TRANSLATION_PROFILE},options)};
    } catch {res={ok:false,importedCount:0,error:'未读取到 Zotero 翻译配置，请在连接设置中重新选择。'};}
    return { status: res.ok ? 200 : 400, json: res };
  }

  if (route === '/api/ai/test' && m === 'POST') {
    return await testAiConnection(data, options);
  }

  if (route === '/api/ai/history') {
    const pdfPath = String(data?.pdfPath || '').trim();
    if (!pdfPath) return { status: 400, json: { ok: false, error: 'Missing pdfPath' } };
    const generic=path.extname(pdfPath).toLowerCase()!=='.pdf';
    const { store, pdfChanged } = loadPdfChatStore(pdfPath, options);
    let totalPages = 0;
    let fileSize = 0;
    try {
      if (existsSync(pdfPath)) {
        const bytes = readFileSync(pdfPath);
        fileSize = bytes.length;
        totalPages = generic?1:(await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
      }
    } catch {}
    const runner = options.runner || defaultRunner;
    const mineruManager = options.mineruManager || defaultMineruManager;
    if (pruneUntouchedEmptySessions(store, store.activeSessionId, pdfPath, runner)) {
      savePdfChatStore(pdfPath, store, options);
    }
    const cfg = loadAiConfig(options);
    const parseStatus = generic?null:await mineruManager.getStatus(pdfPath, cfg, options);
    return {
      status: 200,
      json: {
        ok: true,
        store,
        pdfChanged,
        totalPages,
        fileSize,
        oversizedDefault: !generic&&(fileSize > MAX_INLINE_PDF_BYTES || totalPages > MAX_INLINE_PDF_PAGES),
        parseStatus,
        activeJob: runner.findActiveJob(pdfPath, store.activeSessionId),
      },
    };
  }

  if (route === '/api/ai/mineru/status') {
    const mineruManager = options.mineruManager || defaultMineruManager;
    const cfg = loadAiConfig(options);
    const status = await mineruManager.getStatus(data?.pdfPath, cfg, options);
    return { status: 200, json: status };
  }

  if (route === '/api/ai/mineru/parse' && m === 'POST') {
    const mineruManager = options.mineruManager || defaultMineruManager;
    const cfg = loadAiConfig(options);
    return await mineruManager.startParse({
      pdfPath: data?.pdfPath,
      force: Boolean(data?.force),
      cfg,
      options,
    });
  }

  if (route === '/api/ai/mineru/test' && m === 'POST') {
    const cfg = loadAiConfig(options);
    const rawTok = typeof data?.apiToken === 'string' ? data.apiToken.trim() : '';
    const tokenToTest = !rawTok || isMaskedSentinel(rawTok) ? cfg.mineru.apiToken : rawTok;
    const res = await testMineruToken(tokenToTest, options);
    return { status: 200, json: res };
  }

  if (route === '/api/ai/session/new' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    if (!pdfPath) return { status: 400, json: { ok: false, error: 'Missing pdfPath' } };
    const { store } = loadPdfChatStore(pdfPath, options);
    const title = String(data?.title || '').trim() || nextUntitledSessionName(store.sessions);
    const sess = createEmptySession(title);
    store.sessions.unshift(sess);
    store.activeSessionId = sess.id;
    savePdfChatStore(pdfPath, store, options);
    return { status: 200, json: { ok: true, store } };
  }

  if (route === '/api/ai/session/switch' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    const runner = options.runner || defaultRunner;
    const { store } = loadPdfChatStore(pdfPath, options);
    if (!store.sessions.some((s) => s.id === data?.sessionId)) {
      return { status: 404, json: { ok: false, error: 'Session not found' } };
    }
    store.activeSessionId = data.sessionId;
    pruneUntouchedEmptySessions(store, data.sessionId, pdfPath, runner);
    savePdfChatStore(pdfPath, store, options);
    return { status: 200, json: { ok: true, store } };
  }

  if (route === '/api/ai/session/rename' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    if (!pdfPath) return { status: 400, json: { ok: false, error: 'Missing pdfPath' } };
    const { store } = loadPdfChatStore(pdfPath, options);
    const sess = store.sessions.find((s) => s.id === (data?.sessionId || store.activeSessionId));
    if (!sess) return { status: 404, json: { ok: false, error: 'Session not found' } };
    const nextTitle = String(data?.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!nextTitle) return { status: 400, json: { ok: false, error: '对话标题不能为空' } };
    sess.title = nextTitle;
    sess.userRenamed = true;
    sess.updatedAt = Date.now();
    savePdfChatStore(pdfPath, store, options);
    return { status: 200, json: { ok: true, store } };
  }

  if (route === '/api/ai/session/delete' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    const runner = options.runner || defaultRunner;
    const targetSessId = String(data?.sessionId || '').trim();
    if (targetSessId) runner.cancelForSession(pdfPath, targetSessId);
    const { store } = loadPdfChatStore(pdfPath, options);
    store.sessions = store.sessions.filter((s) => s.id !== targetSessId);
    if (store.sessions.length === 0) store.sessions.push(createEmptySession('默认对话'));
    if (!store.sessions.some((s) => s.id === store.activeSessionId)) {
      store.activeSessionId = store.sessions[0].id;
    }
    savePdfChatStore(pdfPath, store, options);
    return { status: 200, json: { ok: true, store } };
  }

  if (route === '/api/ai/session/clear' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    const runner = options.runner || defaultRunner;
    const { store } = loadPdfChatStore(pdfPath, options);
    const sess = store.sessions.find((s) => s.id === (data?.sessionId || store.activeSessionId)) || store.sessions[0];
    if (sess?.id) runner.cancelForSession(pdfPath, sess.id);
    sess.messages = [];
    sess.updatedAt = Date.now();
    savePdfChatStore(pdfPath, store, options);
    return { status: 200, json: { ok: true, store } };
  }

  if (route === '/api/ai/session/range' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    const { store } = loadPdfChatStore(pdfPath, options);
    const sess = store.sessions.find((s) => s.id === (data?.sessionId || store.activeSessionId)) || store.sessions[0];
    sess.pageRange = String(data?.pageRange || '').trim();
    sess.updatedAt = Date.now();
    savePdfChatStore(pdfPath, store, options);
    return { status: 200, json: { ok: true, store } };
  }

  if (route === '/api/ai/session/export' && m === 'POST') {
    const pdfPath = String(data?.pdfPath || '').trim();
    const exp = exportSessionMarkdown(pdfPath, data?.sessionId, options);
    return { status: 200, json: { ok: true, ...exp } };
  }

  if (route === '/api/ai/chat/start' && m === 'POST') {
    const runner = options.runner || defaultRunner;
    return await runner.startChat(data);
  }

  if (route === '/api/ai/chat/regenerate' && m === 'POST') {
    const runner = options.runner || defaultRunner;
    return await runner.regenerateMessage(data || {});
  }

  if (route === '/api/ai/chat/edit' && m === 'POST') {
    const runner = options.runner || defaultRunner;
    return await runner.editAndResendMessage(data || {});
  }

  if (route === '/api/ai/chat/poll') {
    const runner = options.runner || defaultRunner;
    return runner.pollJob(data?.jobId);
  }

  if (route === '/api/ai/chat/approve' && m === 'POST') {
    const runner = options.runner || defaultRunner;
    return runner.approveJob(data || {});
  }

  if (route === '/api/ai/chat/cancel' && m === 'POST') {
    const runner = options.runner || defaultRunner;
    return runner.cancelJob(data?.jobId);
  }

  if (route === '/api/ai/asset') {
    const asset = readAiAsset(data?.file, options);
    if (!asset) return { status: 404, contentType: 'text/plain', body: 'Asset not found' };
    return { status: 200, contentType: asset.contentType, body: asset.body };
  }

  return { status: 404, json: { ok: false, error: `Unknown AI API route: ${route}` } };
}
