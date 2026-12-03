import { existsSync } from 'node:fs';

// Node resolves sidecar symlinks to plugin/sidecars/panel in a source checkout.
// Installed copies instead have core/assets directly under the plugin root.
export function resourceURL(relative, moduleURL = import.meta.url) {
  const packaged = new URL('../../', moduleURL);
  if (existsSync(new URL('panel.json', packaged)) && existsSync(new URL('../core/desktop_compat.js', packaged))) {
    const checkout = new URL('../', packaged);
    if (relative === 'runtime-settings.json') {
      return new URL('.local/antigravity-core-fixes-panel/runtime-settings.json', checkout);
    }
    return new URL(relative, checkout);
  }
  if (existsSync(new URL('plugin.json', packaged))) return new URL(relative, packaged);
  throw new Error('Core Fixes resource root not found: ' + packaged.pathname);
}
