import {configureAgentDelivery,configureHostActionDelivery,sendAgentContext} from './agent-context.mjs';
import {createNativePdfRepair} from './native-pdf-repair.mjs';
import {readReaderSettings,readerIntegrationState,acknowledgeChatQuote} from './reader-settings.mjs';
import { randomUUID } from 'node:crypto';
import { open, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resourceURL } from './resources.mjs';
import { Renderer } from './cdp.mjs';
import { dispatch } from './files.mjs';
import { createNativeData } from './native-data.mjs';
import { startWebUi, preparePanel } from './web-ui.mjs';

const plugin = 'antigravity-core-fixes-panel';
const config = join(homedir(), '.gemini', 'config', 'config.json');
const profile = process.platform === 'win32'
  ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Antigravity')
  : join(homedir(), 'Library', 'Application Support', 'Antigravity');
const binding = '__agcfCall_' + randomUUID().replaceAll('-', '');
const assets = new Set(['jszip.min.js', 'xlsx.full.min.js', 'docx-preview.min.js', 'PptxViewJS.min.js']);
const modules = await Promise.all(['agent_composer.js','desktop_compat.js', 'preview_helpers.js', 'office_router.js', 'chat_enhancer.js', 'preview_workbench.js', 'cross_project_tree.js']
  .map(name => readFile(resourceURL('core/' + name), 'utf8')));
// Parent UI modules and workspace ownership reload with official sidecar pages.
const sessions = new Map();
const webUi=await startWebUi().catch(error=>{console.warn('[CoreFixes] native panel unavailable:',error.message);return null;});
const runtimeSettings = JSON.parse(await readFile(resourceURL('runtime-settings.json'),'utf8').catch(()=>'{}'));

function rendererBridge(name, origin) {
  if (window.top !== window || location.origin !== origin) return;
  window.__agcfRenderer?.dispose();
  if (window.antigravityFS) return; // An original main-process runtime already owns this window.
  const send = window[name];
  if (typeof send !== 'function') return;
  const pending = new Map();
  const listeners = new Set();
  let sequence = 0;
  function call(method, ...args) {
    if (pending.size >= 8) return Promise.reject(Error('文件请求过多'));
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('文件请求超时'));
      }, method==='chooseNavigationFolder'?120000:method==='gitWrite'?40000:20000);
      pending.set(id, { resolve, reject, timer });
      send(JSON.stringify({ id, method, args }));
    });
  }
  const api = Object.freeze({
    preparePanel: request => call('preparePanel', request),
    getReaderSettings: () => call('getReaderSettings'),
    sendToAgent: payload => call('sendToAgent',payload),
    readerIntegrationState: id => call('readerIntegrationState',id),
    acknowledgeChatQuote: (id,quoteId) => call('acknowledgeChatQuote',id,quoteId),
    inspectFile: path => call('inspectFile', path),
    resolveLinkPath: path => call('resolveLinkPath', path),
    gitRead: request => call('gitRead', request),
    gitWrite: request => call('gitWrite', request),
    listNavigationRoots: () => call('listNavigationRoots'),
    chooseNavigationFolder: () => call('chooseNavigationFolder'),
    readDirEntries: path => call('readDirEntries', path),
    searchNavigationFiles: (...args) => call('searchNavigationFiles', ...args),
    readFileBytes: async path => {
      const response = await call('readFileBytes', path);
      return typeof response?.base64 === 'string'
        ? Uint8Array.from(atob(response.base64), char => char.charCodeAt(0))
        : response;
    },
    readFileText: path => call('readFileText', path),
    getOfficeViewerSource: asset => call('getOfficeViewerAsset', asset, 'source'),
    getOfficeViewerAsset: asset => call('getOfficeViewerAsset', asset),
    revealInExplorer: path => call('revealInExplorer', path),
    getConversationTurns: id => call('getConversationTurns', id),
    getConversationWorkspace: (id,sectionId) => call('getConversationWorkspace', id,sectionId),
    resolveFilePath: path => call('resolveFilePath', path),
    copyFilesToClipboard: paths => call('copyFilesToClipboard', paths),
    focusWindow: () => call('focusWindow'),
    watchWorkspace: path => call('watchWorkspace', path),
    unwatchWorkspace: () => call('unwatchWorkspace'),
    onWorkspaceChanged: callback => { listeners.add(callback); return () => listeners.delete(callback); },
  });
  window.antigravityFS = api;
  window.__agcfRenderer = {
    owner: name,
    workspaceChanged(value) { for(const listener of listeners){try{listener(value);}catch{}} },
    complete(id, error, value) {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      clearTimeout(request.timer);
      if (error) request.reject(Error(error));
      else request.resolve(value);
    },
    dispose() {
      for (const cleanup of ['__agcfAgentComposerCleanup','__agcfPdfIntegrationCleanup','__agcfWorkbenchCleanup', '__agCrossProjectTreeCleanup', '__antigravityOfficeRouterCleanup', '__antigravityChatEnhancerCleanup']) {
        try { window[cleanup]?.(); } catch {}
      }
      for (const request of pending.values()) {
        clearTimeout(request.timer);
        request.reject(Error('Core Fixes 已停用'));
      }
      pending.clear();
      listeners.clear();
      if (window.antigravityFS === api) delete window.antigravityFS;
      delete window.__agcfRenderer;
    },
  };
}

async function evaluate(session, context, expression) {
  const reply = await session.renderer.send('Runtime.evaluate', {
    expression,
    uniqueContextId: context.uniqueId,
    returnByValue: true,
  });
  if (reply.exceptionDetails) throw Error('Renderer could not load a Core Fixes module');
  return reply.result?.value;
}

async function deliverToBoundComposer(request,method){
 const candidates=[];
 for(const session of sessions.values()){
  const context=session.mounted;if(!context)continue;
  try{const state=await evaluate(session,context,'window.__agcfAgentComposer?.state()');if(state?.conversationId===request.conversationId)candidates.push({session,context,...state});}catch{}
 }
 candidates.sort((a,b)=>Number(b.ready)-Number(a.ready)||Number(b.focused)-Number(a.focused));
 if(!candidates.length)return {ok:false,error:'原对话未打开，请在反重力中打开该对话后重试。'};
 const {session,context}=candidates[0];
 if(session.mounted!==context)return {ok:false,error:'原宿主连接已更换，请重试。'};
 const reply=await session.renderer.send('Runtime.evaluate',{expression:'window.__agcfAgentComposer.'+method+'('+JSON.stringify(request)+')',uniqueContextId:context.uniqueId,awaitPromise:true,returnByValue:true});
 if(reply.exceptionDetails)return {ok:false,error:'原宿主未接受操作，请重试。'};
 if(reply.result?.value?.ok)await session.renderer.send('Page.bringToFront').catch(()=>{});
 return reply.result?.value;
}
configureAgentDelivery(request=>deliverToBoundComposer(request,'insert'));
configureHostActionDelivery(request=>deliverToBoundComposer(request,'hostAction'));

async function handleCall(session, event) {
  const current = session.mounted;
  if (!current || event.name !== binding || event.executionContextId !== current.id
      || event.payload.length > 100000 || session.requests >= 8) return;
  let request;
  try { request = JSON.parse(event.payload); } catch { return; }
  if (!Number.isSafeInteger(request?.id) || !Array.isArray(request.args) || request.args.length > 4) return;
  session.requests++;
  let value = null, error = null;
  try {
    if (request.method === 'getOfficeViewerAsset') {
      const [asset] = request.args;
      if (!assets.has(asset)) throw Error('未知的预览组件');
      if (request.args[1] === 'source') {
        if (asset !== 'xlsx.full.min.js') throw Error('此组件不支持后台解析。');
        value = await readFile(resourceURL('assets/' + asset), 'utf8');
      } else {
      if (asset === 'PptxViewJS.min.js') {
        await evaluate(session, current, await readFile(resourceURL('assets/chart.umd.min.js'), 'utf8') + '\n;void 0;');
      }
      const source = await readFile(resourceURL('assets/' + asset), 'utf8');
      await evaluate(session, current, source + '\n;void 0;');
      }
    } else if(request.method === 'sendToAgent') { const state=await evaluate(session,current,'window.__agcfAgentComposer.state()');value=await sendAgentContext(request.args[0],state.conversationId);
    } else if(request.method === 'getReaderSettings') { value=await readReaderSettings();
    } else if(request.method === 'readerIntegrationState') { value=await readerIntegrationState(request.args[0]||'');
    } else if(request.method === 'acknowledgeChatQuote') { value=acknowledgeChatQuote(request.args[0]||'',request.args[1]);
    } else if(request.method === 'preparePanel') {
      if(!webUi)throw Error('原生插件视图尚未启动，请刷新插件列表。');
      value=preparePanel(request.args[0]);
    } else if(request.method === 'focusWindow') {
      await session.renderer.send('Page.bringToFront');value=true;
    } else if(session.nativeData.has(request.method)) {
      value=await session.nativeData.dispatch(request.method,request.args);
    } else {
      value = await dispatch(request.method, request.args);
    }
  } catch (failure) {
    error = String(failure?.message || '无法访问请求的文件、目录或预览组件').slice(0, 600);
  }
  try {
    if (session.mounted === current) {
      await evaluate(session, current,
        `if (window.__agcfRenderer?.owner === ${JSON.stringify(binding)}) window.__agcfRenderer.complete(${request.id}, ${JSON.stringify(error)}, ${JSON.stringify(value ?? null)});`);
    }
  } catch {
    // Navigation or shutdown can drop an in-flight reply.
  } finally {
    session.requests--;
  }
}

function sessionFor(target) {
  const session = { contexts: new Map(), mounted: null, requests: 0 };
  session.nativeData=createNativeData({python:runtimeSettings.pythonExecutable,notify:async value=>{
    if(session.mounted)await evaluate(session,session.mounted,`if(window.__agcfRenderer?.owner===${JSON.stringify(binding)})window.__agcfRenderer.workspaceChanged(${JSON.stringify(value)});`);
  }});
  session.renderer = new Renderer(target.webSocketDebuggerUrl, message => {
    const params = message.params;
    if(message.method==='Fetch.requestPaused'){void session.nativePdfRepair?.handle(params);}
    else if (message.method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault) {
      session.contexts.set(params.context.id, params.context);
    } else if (message.method === 'Runtime.executionContextDestroyed') {
      session.contexts.delete(params.executionContextId);
      if (session.mounted?.id === params.executionContextId) session.mounted = null;
    } else if (message.method === 'Runtime.executionContextsCleared') {
      session.contexts.clear();
      session.mounted = null;
    } else if (message.method === 'Runtime.bindingCalled') {
      void handleCall(session, params);
    }
  });
  return session;
}

async function mount(session, origin) {
  const { frameTree } = await session.renderer.send('Page.getFrameTree');
  const context = [...session.contexts.values()]
    .find(candidate => candidate.uniqueId && candidate.origin === origin && candidate.auxData.frameId === frameTree.frame.id);
  if (!context || context === session.mounted) return;
  const eligible = await evaluate(session, context,
    `window.top === window && location.origin === ${JSON.stringify(origin)} && !!document.body && /Antigravity/i.test(document.title)`);
  if (!eligible) return;
  await session.renderer.send('Runtime.addBinding', { name: binding, executionContextId: context.id });
  session.mounted = context;
  const owned = await evaluate(session, context,
    `(${rendererBridge})(${JSON.stringify(binding)}, ${JSON.stringify(origin)}); window.__agcfRenderer?.owner === ${JSON.stringify(binding)};`);
  if (!owned) return;
  for (const source of modules) {
    await evaluate(session, context, source + '\n;void 0;');
  }
  console.log('Core Fixes attached to an Antigravity window.');
}

async function detach(session) {
  await session.nativePdfRepair?.dispose();
  try {
    if (session.mounted) await evaluate(session, session.mounted,
      `if (window.__agcfRenderer?.owner === ${JSON.stringify(binding)}) window.__agcfRenderer.dispose();`);
    await session.renderer.send('Runtime.removeBinding', { name: binding });
  } catch {}
  session.nativeData.dispose();
  session.renderer.close();
}

const debugPath = join(profile, 'DevToolsActivePort');
const mainLog = join(homedir(), 'Library', 'Logs', 'Antigravity', 'main.log');
let hubLogCache;

function parseHubOrigin(text, started) {
  const entries = text.matchAll(/^\[([\d-]+ [\d:.]+)\] \[info\][ \t]+\[AuthBootstrap\] Loading Hub window URL: (\S+)[ \t]*$/gm);
  let latest;
  for (const entry of entries) latest = entry;
  if (!latest) return undefined;
  const timestamp = Date.parse(latest[1].replace(' ', 'T'));
  if (!Number.isFinite(timestamp) || timestamp < started - 3000) return undefined;
  try {
    const url = new URL(latest[2]);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && !url.username && !url.password) {
      return url.origin;
    }
  } catch {}
}

async function currentHubOrigin(targets = []) {
  if (!['darwin', 'win32'].includes(process.platform)) return undefined;
  // Antigravity 2.40 logs the current HTTP hub origin in AuthBootstrap.
  // Bind it to this debug instance instead of accepting arbitrary local pages.
  const debug = await stat(debugPath).catch(() => null);
  if (!debug) return undefined;
  if (process.platform === 'win32') {
    // Windows 2.42 uses HTTP too, but does not write the Mac AuthBootstrap log.
    // Bind the candidate to this launch's official discovery file and live hub.
    for (const target of targets) {
      try {
        if (target.type !== 'page') continue;
        const url = new URL(target.url);
        const port = Number(url.port);
        if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password
          || !Number.isInteger(port) || port < 1 || port > 65535) continue;
        const discovery = join(homedir(), '.gemini', 'antigravity', 'daemon', `hub_${port}.json`);
        const info = await stat(discovery);
        if (info.mtimeMs < debug.mtimeMs - 3000) continue;
        const hub = JSON.parse(await readFile(discovery, 'utf8'));
        if (hub.httpPort !== port || !Number.isInteger(hub.pid) || hub.pid < 1
          || (hub.subclientType !== undefined && hub.subclientType !== 'hub')) continue;
        process.kill(hub.pid, 0);
        return url.origin;
      } catch {}
    }
    return undefined;
  }
  try {
    const log = await stat(mainLog);
    if (hubLogCache?.debug === debug.mtimeMs && hubLogCache?.log === log.mtimeMs) return hubLogCache.origin;
    const file = await open(mainLog, 'r');
    try {
      const bytes = Buffer.alloc(Math.min(log.size, 64 * 1024));
      const { bytesRead } = await file.read(bytes, 0, bytes.length, log.size - bytes.length);
      const origin = parseHubOrigin(bytes.toString('utf8',0,bytesRead), debug.mtimeMs);
      hubLogCache = { debug: debug.mtimeMs, log: log.mtimeMs, origin };
      return origin;
    } finally {
      await file.close();
    }
  } catch { return undefined; }
}

function validTarget(target, port, hubOrigin) {
  try {
    const page = new URL(target.url);
    const ws = new URL(target.webSocketDebuggerUrl);
    return target.type === 'page' && page.hostname === '127.0.0.1'
      && !page.username && !page.password
      && (page.protocol === 'https:' || (page.protocol === 'http:' && page.origin === hubOrigin))
      && ws.protocol === 'ws:' && ws.hostname === '127.0.0.1' && Number(ws.port) === port
      && /^\/devtools\/page\/[a-z\d-]+$/i.test(ws.pathname) && !ws.username && !ws.password && !ws.search;
  } catch { return false; }
}

async function tick() {
  const settings = JSON.parse((await readFile(config, 'utf8')).replace(/^\uFEFF/, ''));
  if (settings.plugins?.[plugin]?.enabled !== true) {
    await Promise.all([...sessions.values()].map(detach));
    sessions.clear();
    return;
  }
  const debugFile = await readFile(debugPath, 'utf8').catch(() => '');
  const port = Number(debugFile.split(/\r?\n/)[0]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(2000) });
  if (!response.ok) return;
  const discovered = await response.json();
  const hubOrigin = discovered.some(target => target.type === 'page' && target.url?.startsWith('http://127.0.0.1:'))
    ? await currentHubOrigin(discovered) : undefined;
  const targets = discovered.filter(target => validTarget(target, port, hubOrigin));
  const visible = new Set(targets.map(target => target.webSocketDebuggerUrl));
  for (const [url, session] of sessions) {
    if (session.renderer.closed || !visible.has(url)) {
      await detach(session);
      sessions.delete(url);
    }
  }
  for (const target of targets) {
    const url = target.webSocketDebuggerUrl;
    let session = sessions.get(url);
    try {
      if (!session) {
        session = sessionFor(target);
        sessions.set(url, session);
        await session.renderer.connect();
        session.nativePdfRepair=createNativePdfRepair(session.renderer,new URL(target.url).origin);
        await session.nativePdfRepair.enable();
        await session.renderer.send('Runtime.enable');
      }
      await mount(session, new URL(target.url).origin);
      if(session.mounted)await evaluate(session,session.mounted,`window.__agcfNativePdfRepair=${JSON.stringify(session.nativePdfRepair.metrics)};`);
    } catch (error) {
      console.warn('Core Fixes will retry renderer attachment:', error.message);
      await detach(session);
      sessions.delete(url);
    }
  }
}

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    stopping = true;
    void webUi?.close();
    void Promise.all([...sessions.values()].map(detach));
  });
}
while (!stopping) {
  try { await tick(); } catch { /* The desktop can still be starting or restarting. */ }
  await new Promise(resolve => setTimeout(resolve, 1500));
}
