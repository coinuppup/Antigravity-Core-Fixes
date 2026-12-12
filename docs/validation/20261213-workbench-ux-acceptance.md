# 工作台交互改造验收（2026-12-13）

## 操作路径

| 目标 | 当前入口 | 结果 |
| --- | --- | --- |
| 阅读与标注 PDF | PDF 工具栏；少用标注在“更多标注” | 选区旁保留批注、高亮、翻译和引用操作 |
| PDF 文件操作 | “PDF 文件” | 刷新预览、下载带标注副本；仅有 SyncTeX 时显示源码定位 |
| TeX 正向定位 | 打开 `.tex` 后点“定位 PDF” | 调用 SyncTeX 定位编译结果 |
| 独立问答 | 当前文件的“问当前文件” | 插件内独立会话；PDF 和非 PDF 使用各自内容 |
| 主对话引用 | “加入主对话草稿” | 写入后提示确认；可查看草稿，失败可重试或复制 |
| 添加附注 | PDF 选区“引用并附注” | 附注随选区一起写入主对话草稿 |
| 文件目录 | 左侧“工作区与插件常用目录” | 加目录后读回核验；加载失败显示原因 |
| Git | 标签行“Git” | 只读查看工作区状态、差异和提交历史 |

## 已执行验收

- Agent、Git、工作区、连接配置、MCP 与研究 API 的相关 Node 测试共 63 项通过。覆盖草稿写入确认、宿主操作、工作区树、常用目录，以及新旧 MCP 协议。
- `node --test tests/research-ai.test.mjs`：5 项通过。用本地模拟模型接口验证 PDF、文本和图片输入，没有调用用户的真实模型服务。
- `node tests/research.browser.mjs`：无头 Chrome 全部阶段通过。验证 Markdown 独立问答入口、PDF 选区工具、附注弹窗、主对话草稿提示与查看动作、分栏、Office 预览及控制台异常。
- 使用用户提供的 `ch2_stl_format.pptx` 实际读取内容：提取到 664 个字符和第一页标记。该验收仅覆盖问答内容提取；原生 PPT 的视觉布局仍由既有预览引擎负责。
- `git diff --check`：通过。
- `python3 scripts/manage_panel.py remount`：挂载状态为 installed=true、enabled=true。随后执行 `python3 scripts/manage_panel.py --client-proxy --auto-clash restart`，官方应用启动请求已提交。
- 桌面应用已实际启动，Antigravity 的“已安装”列表能看到 Core Fixes。首次检查发现 PDF MCP 在宿主发出 `server/discover` 时失败；补上发现响应并再次重启后，错误标记消失，宿主可列出 7 个 PDF 工具。当前宿主 UI 显示 `0 tools enabled`，工具启用状态未在本轮改变。

## 验收边界

浏览器测试使用插件测试页和模拟宿主回执。真实 Antigravity 主输入框中的草稿内容和外部模型答复尚未做端到端确认。PDF MCP 已在宿主发现，当前宿主未启用其工具；PDF 阅读器的本地批注功能与 MCP 是两条独立路径。Git 当前仅提供只读操作，插件内提交与推送未实现。
