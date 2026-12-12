# Antigravity Core Fixes

Antigravity 桌面增强插件，支持 macOS 和 Windows。

- 独立 PDF.js 阅读与标注：高亮、文字、手绘、评论和保存，保留原生打开；Markdown 继续原生渲染。
- 文件树、跨项目浏览、目录展开、搜索和文件变化监听。
- 文件与目录拖入输入框，文件路径复制、文件定位和文件剪贴板。
- 文件标签右键菜单及批量关闭。
- Proceed 草稿合并和聊天交互增强。
- 图片查看增强，以及 Excel、CSV、TSV、Word、PowerPoint 预览。

通过用户级 Sidecar 运行，安装与启动流程不改写官方安装包或签名。部分增强使用本机运行时桥接，官方支持范围尚未确认；功能依赖记录在 `runtime-capabilities.json` 中。

科研功能从顶部 **工作台** 进入。工作台支持分栏、文本编辑、Markdown 公式图表和只读 Git 状态；PDF 使用增强阅读器，少用标注集中在“更多标注”。“问当前文件”打开插件独立会话，“加入主对话草稿”向主 Agent 输入框追加引用并提供查看入口。AI 面板支持文献对话、选区与图表附件、会话导出和可选的 MinerU 云端解析；文本、Office 文件和图片也可进行独立问答。

安装时需要 Node.js 与 npm。页面裁图和图表分析使用带有 PyMuPDF、NumPy、Matplotlib 的 Python，可用 `PDF_AI_PYTHON_BIN` 指定。SyncTeX 需要本机 TeX 环境和 `.synctex.gz` 输出。PDF 批注 MCP 在插件目录中的 `mcp_config.json` 注册。
