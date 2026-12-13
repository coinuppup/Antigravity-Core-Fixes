# Antigravity Core Fixes

Antigravity 桌面增强插件，支持 macOS 和 Windows。

- 独立 PDF.js 阅读与标注：高亮、文字、手绘、评论和保存，保留原生打开；Markdown 继续原生渲染。
- 文件树、跨项目浏览、目录展开、搜索和文件变化监听。
- 文件与目录拖入输入框，文件路径复制、文件定位和文件剪贴板。
- 文件标签右键菜单及批量关闭。
- Proceed 草稿合并和聊天交互增强。
- 图片查看增强，以及 Excel、CSV、TSV、Word、PowerPoint 预览。

通过用户级 Sidecar 运行，安装与启动流程不改写官方安装包或签名。部分增强使用本机运行时桥接，官方支持范围尚未确认；功能依赖记录在 `runtime-capabilities.json` 中。

科研功能从顶部 **工作台** 进入。工作台支持分栏、文本编辑、Markdown 公式图表和只读 Git 状态；PDF 工具栏保持单行，划词后可写批注、高亮、翻译，或用“问这段”把原文附到独立问答。问答、批注和选区翻译分别使用同一个阅读分栏，窄窗口将面板移到正文下方。批注编辑同时显示原文摘录或框选区域，保存写回 PDF。工具栏的“更多”可将本文或选区加入主对话草稿，并提供文件定位、导出和低频标注。问答输入区支持框选图表，MinerU 和页码范围位于“问答工具”。文本、Office 文件和图片也可进行独立问答。

安装时需要 Node.js 与 npm。页面裁图和图表分析使用带有 PyMuPDF、NumPy、Matplotlib 的 Python，可用 `PDF_AI_PYTHON_BIN` 指定。SyncTeX 需要本机 TeX 环境和 `.synctex.gz` 输出。PDF 批注 MCP 在插件目录中的 `mcp_config.json` 注册。
