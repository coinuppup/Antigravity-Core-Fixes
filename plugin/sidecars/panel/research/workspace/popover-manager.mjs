import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SCRIPT_PATH = join(HERE, 'selection-popover.ps1');

export function createPopoverManager({
  dataDir,
  scriptPath = DEFAULT_SCRIPT_PATH,
  resolver,
  getHostThemeMode = () => 'light',
  onOpenFile = () => {},
} = {}) {
  const isWindows = process.platform === 'win32';
  const configFile = join(dataDir, 'popover-config.json');
  const pidFile = join(dataDir, 'popover-helper.pid');

  let workspaceRoots = [];
  let child = null;
  let running = false;
  let helperReady = false;
  let helperPid = 0;
  let lastError = '';
  let stdoutBuf = '';
  let cleanupRegistered = false;
  let stopping = false;
  let calibrationEvent = null;
  let readyWaiters = [];
  let pasteDoneWaiters = [];
  let suppressUntilTs = 0;

  function resolveReadyWaiters(val) {
    const list = readyWaiters;
    readyWaiters = [];
    for (const fn of list) {
      try { fn(val); } catch {}
    }
  }

  function resolvePasteWaiters(msg) {
    const list = pasteDoneWaiters;
    pasteDoneWaiters = [];
    for (const fn of list) {
      try { fn(msg); } catch {}
    }
  }

  function loadConfig() {
    if (!isWindows) {
      return { enabled: false, autoPasteToChat: false, chatAnchorRx: 0.28, chatAnchorRy: 0.91, chatAnchorCalibrated: false };
    }
    try {
      if (existsSync(configFile)) {
        const parsed = JSON.parse(readFileSync(configFile, 'utf8'));
        const calibrated = Boolean(parsed?.chatAnchorCalibrated);
        let rx = Number.isFinite(Number(parsed?.chatAnchorRx)) ? Number(parsed.chatAnchorRx) : 0.28;
        let ry = Number.isFinite(Number(parsed?.chatAnchorRy)) ? Number(parsed.chatAnchorRy) : 0.91;
        // Migrate old uncalibrated default (0.09, 0.92) that clicked the far-left nav bar
        if (!calibrated && Math.abs(rx - 0.09) < 0.005) {
          rx = 0.28;
          ry = 0.91;
        }
        return {
          enabled: typeof parsed?.enabled === 'boolean' ? parsed.enabled : true,
          autoPasteToChat: typeof parsed?.autoPasteToChat === 'boolean' ? parsed.autoPasteToChat : true,
          chatAnchorRx: rx,
          chatAnchorRy: ry,
          chatAnchorCalibrated: calibrated,
        };
      }
    } catch {}
    return { enabled: true, autoPasteToChat: true, chatAnchorRx: 0.28, chatAnchorRy: 0.91, chatAnchorCalibrated: false };
  }

  let configState = loadConfig();
  let enabled = configState.enabled;

  function saveConfig(patch = {}) {
    configState = { ...configState, ...patch, enabled: Boolean(enabled) };
    if (!isWindows) return;
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(configFile, JSON.stringify({ ...configState, updatedAt: Date.now() }, null, 2), 'utf8');
    } catch {}
  }

  function shouldRunHelper() {
    return isWindows && (enabled || configState.autoPasteToChat);
  }

  function removePidFile() {
    try {
      if (existsSync(pidFile)) unlinkSync(pidFile);
    } catch {}
  }

  function killStaleHelpers() {
    if (!isWindows) return;
    try {
      if (existsSync(pidFile)) {
        const raw = Number(readFileSync(pidFile, 'utf8').trim());
        if (raw > 0 && raw !== process.pid) {
          try {
            process.kill(raw, 0);
            try {
              execFileSync(
                'powershell.exe',
                [
                  '-NoProfile',
                  '-NonInteractive',
                  '-WindowStyle',
                  'Hidden',
                  '-Command',
                  `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${raw}" -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -like '*selection-popover.ps1*') { Stop-Process -Id ${raw} -Force -ErrorAction SilentlyContinue }`,
                ],
                { stdio: 'ignore', windowsHide: true, timeout: 2500 }
              );
            } catch {}
          } catch {}
        }
        removePidFile();
      }
    } catch {}
  }

  function resolveEffectiveTheme() {
    try {
      const m = String(getHostThemeMode() || 'light').toLowerCase();
      if (m === 'dark') return 'dark';
      if (m === 'light') return 'light';
    } catch {}
    return 'light';
  }

  function sendCommand(obj) {
    if (!child || !child.stdin || child.stdin.destroyed) return false;
    try {
      child.stdin.write(`${JSON.stringify(obj)}\n`, 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  function handleHelperLine(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed || !trimmed.startsWith('{')) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ready') {
      running = true;
      helperReady = true;
      helperPid = Number(msg.pid || child?.pid || 0);
      lastError = '';
      try {
        mkdirSync(dataDir, { recursive: true });
        if (helperPid > 0) writeFileSync(pidFile, String(helperPid), 'utf8');
      } catch {}
      sendCommand({ type: 'set_watch', enabled: Boolean(enabled) });
      resolveReadyWaiters(true);
      return;
    }

    if (msg.type === 'paste_done') {
      resolvePasteWaiters({
        ok: Boolean(msg.ok),
        method: typeof msg.method === 'string' ? msg.method : '',
      });
      return;
    }

    if (msg.type === 'calibrated') {
      const rx = Number(msg.rx);
      const ry = Number(msg.ry);
      if (Number.isFinite(rx) && Number.isFinite(ry)) {
        saveConfig({
          chatAnchorRx: Math.min(0.98, Math.max(0.02, rx)),
          chatAnchorRy: Math.min(0.98, Math.max(0.05, ry)),
          chatAnchorCalibrated: true,
        });
        calibrationEvent = { ts: Date.now(), rx: configState.chatAnchorRx, ry: configState.chatAnchorRy };
      }
      return;
    }

    if (msg.type === 'selection') {
      if (!enabled || !resolver) return;
      if (Date.now() < suppressUntilTs) {
        sendCommand({ type: 'hide' });
        return;
      }
      try {
        const matches = resolver.resolveSelectionCandidates(String(msg.text || ''), {
          workspaceRoots,
          maxResults: 6,
          html: typeof msg.html === 'string' ? msg.html : '',
        });
        if (matches.length > 0) {
          sendCommand({
            type: 'show',
            x: Number(msg.x) || 200,
            y: Number(msg.y) || 200,
            theme: resolveEffectiveTheme(),
            items: matches.map((m) => ({
              label: m.label,
              sublabel: m.sublabel || '',
              disambiguate: Boolean(m.disambiguate),
              name: m.name,
              path: m.path,
              ext: m.ext,
              viewKind: m.viewKind,
              line: m.line || 0,
              page: m.page || 0,
              markdownLink: m.markdownLink,
            })),
          });
        } else {
          sendCommand({ type: 'hide' });
        }
      } catch (err) {
        lastError = err?.message || 'Selection resolve failed';
      }
      return;
    }

    if (msg.type === 'open') {
      try {
        onOpenFile(msg);
      } catch (err) {
        lastError = err?.message || 'Open callback failed';
      }
    }
  }

  function registerProcessCleanup() {
    if (cleanupRegistered) return;
    cleanupRegistered = true;
    const shutdown = () => {
      stopSync();
    };
    process.on('exit', shutdown);
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }

  function start() {
    if (!isWindows) {
      lastError = 'Selection popover is only supported on Windows';
      return getStatus();
    }
    if (!existsSync(scriptPath)) {
      lastError = `Helper script missing: ${scriptPath}`;
      return getStatus();
    }
    if (child && !child.killed) {
      return getStatus();
    }

    stopping = false;
    lastError = '';
    stdoutBuf = '';
    helperReady = false;
    killStaleHelpers();
    registerProcessCleanup();

    try {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        }
      );
      child = proc;
      helperPid = Number(proc.pid || 0);
      running = true;

      try {
        mkdirSync(dataDir, { recursive: true });
        if (helperPid > 0) writeFileSync(pidFile, String(helperPid), 'utf8');
      } catch {}

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk;
        let idx;
        while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, idx);
          stdoutBuf = stdoutBuf.slice(idx + 1);
          handleHelperLine(line);
        }
      });

      let errTail = '';
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (chunk) => {
        errTail = (errTail + chunk).slice(-800);
        if (!stopping && errTail.trim()) {
          lastError = errTail.trim();
        }
      });

      proc.on('error', (err) => {
        lastError = err?.message || 'Failed to spawn popover helper';
        if (child === proc) {
          child = null;
          running = false;
          helperPid = 0;
          removePidFile();
        }
      });

      proc.on('exit', (code) => {
        if (child === proc) {
          child = null;
          running = false;
          helperReady = false;
          helperPid = 0;
          removePidFile();
          resolveReadyWaiters(false);
          resolvePasteWaiters({ ok: false, method: '' });
          if (!stopping && code && code !== 0) {
            lastError = lastError || `Popover helper exited with code ${code}`;
          }
        }
      });
    } catch (err) {
      lastError = err?.message || 'Failed to start popover helper';
      child = null;
      running = false;
      helperPid = 0;
    }

    return getStatus();
  }

  function stopSync() {
    stopping = true;
    const proc = child;
    child = null;
    running = false;
    helperReady = false;
    helperPid = 0;
    resolveReadyWaiters(false);
    resolvePasteWaiters({ ok: false, method: '' });
    if (proc) {
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write('{"type":"quit"}\n', 'utf8');
          proc.stdin.end();
        }
      } catch {}
      try {
        if (!proc.killed) proc.kill();
      } catch {}
    }
    removePidFile();
  }

  async function stop() {
    stopping = true;
    const proc = child;
    if (!proc) {
      running = false;
      helperPid = 0;
      removePidFile();
      return getStatus();
    }

    await new Promise((resolveDone) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (child === proc) {
          child = null;
        }
        running = false;
        helperPid = 0;
        removePidFile();
        resolveDone();
      };
      proc.once('exit', done);
      const timer = setTimeout(() => {
        try {
          if (!proc.killed) proc.kill();
        } catch {}
        done();
      }, 1500);
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write('{"type":"quit"}\n', 'utf8');
          proc.stdin.end();
        }
      } catch {
        try { proc.kill(); } catch {}
      }
    });

    return getStatus();
  }

  function initIfEnabled() {
    if (shouldRunHelper()) {
      start();
    }
    return getStatus();
  }

  async function setEnabled(nextEnabled) {
    if (!isWindows) {
      enabled = false;
      return getStatus();
    }
    enabled = Boolean(nextEnabled);
    saveConfig({ enabled });
    if (shouldRunHelper()) {
      if (!child || child.killed) {
        start();
      } else {
        sendCommand({ type: 'set_watch', enabled });
      }
    } else {
      await stop();
    }
    return getStatus();
  }

  async function setAutoPaste(nextAutoPaste) {
    if (!isWindows) {
      configState.autoPasteToChat = false;
      return getStatus();
    }
    configState.autoPasteToChat = Boolean(nextAutoPaste);
    saveConfig({ autoPasteToChat: configState.autoPasteToChat });
    if (shouldRunHelper()) {
      if (!child || child.killed) start();
    } else {
      await stop();
    }
    return getStatus();
  }

  function suppressSelection(ms = 1200) {
    const clampedMs = Math.min(5000, Math.max(100, Number(ms) || 1200));
    suppressUntilTs = Math.max(suppressUntilTs, Date.now() + clampedMs);
    if (!isWindows || !child || child.killed) return false;
    return sendCommand({ type: 'suppress', ms: clampedMs });
  }

  function waitForHelperReady(timeoutMs = 4500) {
    if (helperReady && child && !child.killed) return Promise.resolve(true);
    return new Promise((resolveDone) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveDone(Boolean(val));
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      readyWaiters.push(done);
    });
  }

  async function pasteToChat({ text = '', preserveClipboard = false } = {}) {
    if (!isWindows || !configState.autoPasteToChat) {
      return { ok: false, mode: 'clipboard', method: '' };
    }
    if (!child || child.killed) {
      start();
    }
    if (!helperReady) {
      const ready = await waitForHelperReady(4500);
      if (!ready) {
        return { ok: false, mode: 'clipboard', method: '' };
      }
    }
    const donePromise = new Promise((resolveDone) => {
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveDone(res || { ok: false, method: '' });
      };
      const timer = setTimeout(() => done({ ok: false, method: 'timeout' }), 2200);
      pasteDoneWaiters.push(done);
    });
    const sent = sendCommand({
      type: 'paste_to_chat',
      text: String(text || ''),
      preserveClipboard: Boolean(preserveClipboard),
      anchorRx: configState.chatAnchorRx,
      anchorRy: configState.chatAnchorRy,
      calibrated: Boolean(configState.chatAnchorCalibrated),
    });
    if (!sent) {
      return { ok: false, mode: 'clipboard', method: '' };
    }
    const done = await donePromise;
    return {
      ok: Boolean(done?.ok),
      mode: done?.ok ? 'pasted' : 'clipboard',
      method: done?.method || '',
    };
  }

  function startCalibration() {
    if (!isWindows) return { ok: false, error: 'Only supported on Windows' };
    if (!child || child.killed) {
      start();
    }
    const sent = sendCommand({ type: 'calibrate_chat_input' });
    return { ok: sent };
  }

  function getCalibrationEvent(sinceTs = 0) {
    if (calibrationEvent && calibrationEvent.ts > Number(sinceTs || 0)) {
      return calibrationEvent;
    }
    return null;
  }

  function setWorkspaceRoots(roots) {
    if (Array.isArray(roots)) {
      workspaceRoots = roots.filter((r) => typeof r === 'string' && r.trim());
    }
  }

  function getStatus() {
    return {
      supported: isWindows,
      enabled: Boolean(isWindows && enabled),
      autoPasteToChat: Boolean(isWindows && configState.autoPasteToChat),
      chatAnchorCalibrated: Boolean(configState.chatAnchorCalibrated),
      chatAnchorRx: configState.chatAnchorRx,
      chatAnchorRy: configState.chatAnchorRy,
      running: Boolean(isWindows && running && child && !child.killed),
      pid: running && helperPid ? helperPid : 0,
      lastError: lastError || '',
    };
  }

  return {
    initIfEnabled,
    start,
    stop,
    setEnabled,
    setAutoPaste,
    suppressSelection,
    pasteToChat,
    startCalibration,
    getCalibrationEvent,
    setWorkspaceRoots,
    getStatus,
    sendCommand,
  };
}
