# 第三方参考与复用

## Antigravity File Preview

- 上游：https://github.com/rimesekai/antigravity-file-preview
- 审查版本：92ec9f440051f0bb384c30614e0ce2e0d7092ef5（0.5.4）
- 许可证：MIT，Copyright (c) 2026 rimesekai。
- 复用范围：`src/utils/imageLayout.ts` 的旋转与显示尺寸算法，改写为 `core/preview_helpers.js` 中的普通 JavaScript；调整超长图片适应窗口时的最小比例。
- 测试资源：`examples/file-preview-showcase.pptx` 复制为 `tests/fixtures/preview-upstream.pptx`，用于 PPTX 实际渲染测试。
- 完整许可：`assets/licenses/antigravity-file-preview-MIT.txt`。
- 未运行上游安装脚本，也未安装其全套服务、全局规则或替换现有原生查看器。

## 设计调查（未复制源码）

- https://github.com/wdhongtw/antigravity-source-control ：查看其 Git 功能与交互范围。未确认可复用许可证，不复制实现；本仓库的 Git 读取接口独立编写，只提供只读操作。
- https://github.com/cyth01/antigravity-office-viewer-plugin ：考察原生入口与独立查看器的组合方式，未复制源码。

原仓库现有 SheetJS、JSZip、docx-preview、PptxViewJS 和 Chart.js 保持已有分发；本次没有从网络动态加载脚本或新增 npm 依赖。


## 1.4.0 原生右侧标签

对照官方 Sidecars 文档（https://antigravity.google/docs/sidecars）与 MCP Apps 文档（https://antigravity.google/docs/mcp-apps）核对宿主原生侧栏的扩展能力。当前实现使用已安装宿主提供的 Sidecar SDK；不复制 SDK 或改写官方资源。

参考 `wdhongtw/antigravity-source-control` 的 AUX_PANE 视图声明及按文件查看差异的交互方式；参考 `rimesekai/antigravity-file-preview` 的独立侧栏预览方式。新增服务和页面接入为本仓库实现，未复制许可不明的 Source Control 源码。

## Mozilla PDF.js 6.5.438

- 上游：https://github.com/mozilla/pdf.js ，官方发行包 `pdfjs-6.5.438-legacy-dist.zip`。
- Apache-2.0：完整许可保留于 `assets/pdfjs/LICENSE`，CMap、字体、图标、解码器等附属许可原样保留。
- `assets/pdfjs/` 原样离线分发引擎、Worker、通用阅读器、语言资源、字体和解码器；仅去掉源码映射和示例 PDF。发行包摘要和资源清单见 `assets/pdfjs/distribution.json`。
- 上游源码未改动；服务时向 viewer.html 注入本插件单独维护的 `pdf-viewer.mjs` 桥接脚本与样式。保存与文件冲突保护由 `pdf-documents.mjs` 实现。
- Zotero Reader（https://github.com/zotero/reader ，AGPL-3.0）仅作功能参考，没有复制其代码或修改 Zotero 数据库。

## Workspace Files v2.0.0 migration

Research workbench, PDF annotation, SyncTeX and AI logic is adapted from the user-supplied Antigravity-Workspace-Files-v2.0.0 release. Original PDF Reviewer author axiomfab, MIT. Bundled dependency notices follow.

# Third-Party Notices & Attributions

This bundle combines custom Antigravity plugin extensions with the following upstream open-source projects and bundled offline frontend assets:

1. **PDF Reviewer for AGY (`plugins/pdf-reviewer`)**
   - Upstream origin: `axiomfab/pdf-reviewer` (https://github.com/axiomfab/pdf-reviewer)
   - License: MIT
   - Runtime npm dependencies (`package.json`): `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `pdf-lib`
2. **PDF.js** (bundled in `plugins/pdf-reviewer/sidecars/panel/lib/`) — Apache License 2.0
3. **KaTeX & KaTeX Fonts** — MIT License
4. **JSZip** — MIT / GPLv3 dual-licensed (used under MIT)
5. **docx-preview** — Apache License 2.0
6. **SheetJS (`xlsx`)** — Apache License 2.0
7. **PptxViewJS** — Bundled offline PPTX viewer library
8. **Mermaid** — MIT License
9. **Google Sans Flex / Google Sans Code fonts** — Open Font License / Google Fonts offline woff2 subset

## pywebview

The optional plugin-owned native workbench window uses pywebview 6.2.1 (BSD-3-Clause), installed in a machine-local isolated Python runtime. Project: https://github.com/r0x0r/pywebview. macOS uses Cocoa WKWebView; Windows uses Edge WebView2.
