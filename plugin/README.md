# Core Fixes runtime bridge

The active installation is the `antigravity-core-fixes-panel` sidecar managed by `scripts/manage_panel.py`. It loads the existing enhancement code into the official renderer through a loopback debugging connection. Official application bundles, executable files, ASAR archives and signatures are not modified.

PDF and Markdown stay with the native host renderer. Existing native selections and annotation workflows are not replaced by a plugin workbench.

The old main-process/preload/IPC loaders have been removed. The installer copies only `runtime/navigation.cjs` and the four active renderer modules. No authentication or model reverse-proxy service is part of this plugin.

Official plugin discovery and sidecar lifecycle are supported extension mechanisms. Native tab menus, draft merge and Office/image integration still use CDP and host DOM/internal methods; official support for those bridges is **unconfirmed**. This installation makes no account-safety guarantee.

`runtime-capabilities.json` records the boundary and feature-by-feature interface classification. Run `python3 scripts/manage_panel.py audit` in the source checkout for a read-only check against the installed runtime. `harden-dashboard` directly deletes the dormant legacy patch tool from an installed Dashboard without backing it up or restoring it on failure. Only settings/receipt changes retain transaction backups; its inline UI and metrics are preserved. Re-run both commands after updating Dashboard; third-party updates are not automatically reviewed by this project.
