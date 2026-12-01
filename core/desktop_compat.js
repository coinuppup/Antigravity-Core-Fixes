/* Explicit native ownership for the current Antigravity build. Loaded before UI modules. */
(() => {
  window.__antigravityEnhancerProfile = Object.freeze({
    desktopVersion: (navigator.userAgent.match(/Antigravity\/([\d.]+)/) || [])[1] || 'unknown',
    turnNavigator: false,
    auxiliaryQuickToggle: false,
    imageViewer: true,
    proceedEnhancer: true,
    quoteShortcutAlias: false,
    nativeWorkspaceTree: true,
    nativePdf: true,
    nativeMarkdown: true
  });
  // Native PDF/Markdown rendering, selection and annotation stay owned by the host.
  // Do not persist developer-flag overrides in the official client's storage.
})();
