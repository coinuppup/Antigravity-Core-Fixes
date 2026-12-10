(function (globalScope) {
  'use strict';

  const HOST_VAR_NAMES = [
    '--background',
    '--sidebar',
    '--content',
    '--card',
    '--popover',
    '--secondary',
    '--muted',
    '--foreground',
    '--secondary-foreground',
    '--muted-foreground',
    '--placeholder',
    '--border',
    '--card-border',
    '--primary',
    '--primary-foreground',
    '--accent',
    '--link',
    '--success',
    '--warning',
    '--error',
    '--font-sans',
    '--font-mono',
    '--font-family',
    '--editor-font-family',
    '--ui-font-family',
    '--antigravity-font-family',
    '--font-size',
    '--color-background-primary',
    '--color-background-secondary',
    '--color-text-primary',
    '--color-text-secondary',
    '--color-border-primary',
    '--code-foreground',
  ];

  function parseLuminanceFromCssVar(varName, fallback) {
    if (typeof document === 'undefined') return null;
    try {
      const probe = document.createElement('span');
      probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;color:var(${varName}, ${fallback})`;
      (document.documentElement || document.body).appendChild(probe);
      const c = getComputedStyle(probe).color || '';
      probe.remove();
      const nums = (c.match(/[\d.]+/g) || []).map(Number);
      if (nums.length < 3) return null;
      const scale = c.startsWith('color(') ? 1 : 255;
      const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    } catch {
      return null;
    }
  }

  function hasHostToken(varName) {
    try {
      return Boolean(getComputedStyle(document.documentElement).getPropertyValue(varName).trim());
    } catch {
      return false;
    }
  }

  function collectHostVars() {
    const vars = {};
    try {
      const cs = getComputedStyle(document.documentElement);
      for (const name of HOST_VAR_NAMES) {
        const val = cs.getPropertyValue(name).trim();
        if (val) vars[name] = val;
      }
    } catch {}
    return vars;
  }

  const lastFrameThemeSig = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function syncHostThemeToFrame(frame) {
    try {
      if (!frame || !frame.contentWindow) return;
      const theme = document.documentElement.getAttribute('data-theme') || 'light';
      const vars = collectHostVars();
      const sig = `${theme}|${JSON.stringify(vars)}`;
      if (lastFrameThemeSig && lastFrameThemeSig.get(frame) === sig) return;
      if (lastFrameThemeSig) lastFrameThemeSig.set(frame, sig);
      frame.contentWindow.postMessage(
        { type: 'wf-host-theme', theme, vars },
        window.location.origin
      );
    } catch {}
  }

  function broadcastThemeToPdfFrames() {
    try {
      document.querySelectorAll('.wf-pdf-frame').forEach((frame) => {
        syncHostThemeToFrame(frame);
      });
    } catch {}
  }

  function stripPreloadBodyOverrides() {
    if (typeof document === 'undefined' || !document.body || !document.body.style) return;
    try {
      const inlineFont = document.body.style.fontFamily || '';
      if (inlineFont && !inlineFont.includes('Google Sans')) {
        document.body.style.removeProperty('font-family');
      }
      if (document.body.style.background || document.body.style.backgroundColor) {
        document.body.style.removeProperty('background');
        document.body.style.removeProperty('background-color');
      }
      if (document.body.style.color) {
        document.body.style.removeProperty('color');
      }
    } catch {}
  }

  function syncScheme(hostConfig = {}) {
    stripPreloadBodyOverrides();
    const root = document.documentElement;
    const hostHasBg = hasHostToken('--background');
    let mode = null;

    if (hostHasBg) {
      const lum = parseLuminanceFromCssVar('--background', '#ffffff');
      if (lum !== null) mode = lum < 0.5 ? 'dark' : 'light';
    }
    if (!mode && (hostConfig.mode === 'light' || hostConfig.mode === 'dark')) {
      mode = hostConfig.mode;
    }
    if (!mode && typeof window !== 'undefined' && window.matchMedia) {
      mode = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    if (!mode) mode = 'light';

    if (root.dataset.theme !== mode) {
      root.dataset.theme = mode;
    }

    // Only apply config.json fallback seeds when running standalone without /preload.js
    if (!hostHasBg) {
      const seeds = hostConfig[mode];
      if (seeds?.background) root.style.setProperty('--background', seeds.background);
      if (seeds?.primary) root.style.setProperty('--primary', seeds.primary);
      if (seeds?.foregroundOverride) root.style.setProperty('--foreground', seeds.foregroundOverride);
    }

    broadcastThemeToPdfFrames();
    return mode;
  }

  function initNativeThemeSync(apiFetch) {
    let cachedHostConfig = {};
    let isRefreshing = false;
    let bodyObserver = null;

    const refresh = () => {
      if (isRefreshing) return;
      isRefreshing = true;
      try {
        syncScheme(cachedHostConfig);
      } finally {
        isRefreshing = false;
      }
    };

    const attachBodyObserver = () => {
      if (typeof document === 'undefined' || !document.body) return;
      stripPreloadBodyOverrides();
      if (typeof MutationObserver !== 'undefined' && !bodyObserver) {
        bodyObserver = new MutationObserver(() => {
          stripPreloadBodyOverrides();
        });
        bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['style'] });
      }
    };

    refresh();
    attachBodyObserver();

    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        attachBodyObserver();
        refresh();
      });
    }

    if (typeof apiFetch === 'function') {
      apiFetch('/api/wf/host-theme')
        .then((cfg) => {
          if (cfg && typeof cfg === 'object') {
            cachedHostConfig = cfg;
            refresh();
          }
        })
        .catch(() => {});
    }

    window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change', refresh);
    if (typeof window !== 'undefined') {
      window.addEventListener('message', (ev) => {
        if (ev?.data?.type === 'theme-change') {
          queueMicrotask(refresh);
        }
      });
    }
    if (typeof MutationObserver !== 'undefined') {
      const getSig = () => {
        const root = document.documentElement;
        return `${root.style.getPropertyValue('--background')}|${root.className}|${root.dataset.theme || ''}`;
      };
      let lastObservedSig = getSig();
      let moRaf = 0;
      const mo = new MutationObserver(() => {
        const nextSig = getSig();
        if (nextSig === lastObservedSig) return;
        lastObservedSig = nextSig;
        if (moRaf) return;
        moRaf = requestAnimationFrame(() => {
          moRaf = 0;
          refresh();
        });
      });
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] });
    }
  }

  globalScope.__WF_THEME_DEBUG__ = function getThemeDebugInfo() {
    const mode = typeof document !== 'undefined' ? document.documentElement?.dataset?.theme || 'light' : 'light';
    const body = typeof document !== 'undefined' ? document.body : null;
    const bodyInlineFont = body?.style?.fontFamily || '';
    let computedBodyFont = '';
    try {
      if (body && typeof getComputedStyle === 'function') {
        computedBodyFont = getComputedStyle(body).fontFamily || '';
      }
    } catch {}
    let fontsLoaded = [];
    try {
      if (typeof document !== 'undefined' && document.fonts) {
        for (const f of document.fonts) {
          if (f.status === 'loaded') fontsLoaded.push(`${f.family}:${f.weight}`);
        }
      }
    } catch {}
    return {
      mode,
      hostVars: collectHostVars(),
      bodyInlineFont,
      computedBodyFont,
      fontsLoaded: Array.from(new Set(fontsLoaded)),
    };
  };

  globalScope.WorkspaceFilesTheme = {
    syncScheme,
    applyThemeTokens: syncScheme,
    initNativeThemeSync,
    syncHostThemeToFrame,
    stripPreloadBodyOverrides,
  };
})(globalThis);
