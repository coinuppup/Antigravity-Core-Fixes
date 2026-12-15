# 工作台交互改造验收（2026-12-13）

## 操作路径

| 目标 | 当前入口 | 结果 |
| --- | --- | --- |
| 阅读与标注 PDF | PDF 工具栏；少用标注在“标注更多” | 选区旁保留批注、高亮、翻译和引用操作 |
| PDF 文件操作 | “文件” | 刷新预览、下载带标注副本；仅有 SyncTeX 时显示源码定位 |
| TeX 正向定位 | 打开 `.tex` 后点“定位 PDF” | 调用 SyncTeX 定位编译结果 |
| 独立问答 | 当前文件的“问当前文件” | 插件内独立会话；PDF 和非 PDF 使用各自内容 |
| 主对话引用 | “加入主对话草稿” | 写入后提示确认；可查看草稿，失败可重试或复制 |
| 添加附注 | 选区“附注并暂存” | 附注与来源在工作台待加入列表中显示，可逐条移除或加入主对话草稿 |
| 文件目录 | 左侧“工作区与插件常用目录” | 加目录后读回核验；加载失败显示原因 |
| Git | 标签行“Git” | 查看工作区状态、差异和提交历史；可暂存当前文件并本地提交 |

## 已执行验收

- Agent、Git、工作区、连接配置、MCP 与研究 API 的相关 Node 测试共 63 项通过。覆盖草稿写入确认、宿主操作、工作区树、常用目录，以及新旧 MCP 协议。
- `node --test tests/research-ai.test.mjs`：5 项通过。用本地模拟模型接口验证 PDF、文本和图片输入，没有调用用户的真实模型服务。
- `node tests/research.browser.mjs`：无头 Chrome 全部阶段通过。验证 Markdown 独立问答入口、PDF 选区工具、附注弹窗、主对话草稿提示与查看动作、分栏、Office 预览及控制台异常。
- 使用用户提供的 `ch2_stl_format.pptx` 实际读取内容：提取到 664 个字符和第一页标记。该验收仅覆盖问答内容提取；原生 PPT 的视觉布局仍由既有预览引擎负责。
- `git diff --check`：通过。
- `python3 scripts/manage_panel.py remount`：挂载状态为 installed=true、enabled=true。随后执行 `python3 scripts/manage_panel.py --client-proxy --auto-clash restart`，官方应用启动请求已提交。
- 桌面应用已实际启动，Antigravity 的“已安装”列表能看到 Core Fixes。首次检查发现 PDF MCP 在宿主发出 `server/discover` 时失败；补上发现响应并再次重启后，错误标记消失，宿主可列出 7 个 PDF 工具。当前宿主 UI 显示 `0 tools enabled`，工具启用状态未在本轮改变。

## 验收边界

浏览器测试使用插件测试页和模拟宿主回执。真实 Antigravity 主输入框中的草稿内容和外部模型答复尚未做端到端确认。PDF MCP 已在宿主发现，当前宿主未启用其工具；PDF 阅读器的本地批注功能与 MCP 是两条独立路径。Git 已支持暂存当前文件、取消暂存与本地提交；推送仍需使用现有 Git 工具。

## 后续交互改造验收（2026-12-13）

- `node --test tests/native_panel.test.mjs tests/agent-host.test.mjs tests/workspace-tree.test.mjs tests/preview_backend.test.mjs`：44 项通过。新增 Git 暂存、取消暂存和本地提交测试，覆盖路径边界、中文文件名、空暂存区与提交说明校验。
- `node tests/research.browser.mjs`：全部阶段通过。新增 Markdown 选区附注测试，确认附注和来源在待加入列表中可见，清空后消失。
- `node tests/pdf.browser.mjs`：全部阶段通过。确认“标注更多”中的框选批注可保存，PDF 工具栏在不同窗口宽度可用。
- `git diff --check`：通过。
- `Mac 启动增强.command --remount-only`：成功，插件状态为 `installed=true`、`enabled=true`；安装目录仍为指向当前仓库 `deploy/antigravity-core-fixes-panel` 的软链接。本次未重启正在运行的 Antigravity，宿主重新加载扩展后才会采用新脚本。

## PDF 选区与工具栏复核（2026-12-13）

- PDF 选中文字后在原文旁出现四个入口：翻译、发送给 Agent、追加评论、问这段。发送与追加评论写入主 Agent 草稿；“问这段”打开当前 PDF 右侧的独立问答。
- PDF 工具栏末端的省略号打开“更多标注”，菜单贴近按钮。定位文件、下载标注副本和刷新 PDF 预览作为直接可见的图标。
- 页码旁的 TeX 入口始终可见。若存在 SyncTeX 数据，从 PDF 点击正文反向定位 TeX；工作台的 TeX 文件仍保留“定位 PDF”。缺少同步数据时入口解释所需的 `.synctex.gz`。
- 设置页增加默认自动跟随输出、默认多行标签页、文件树默认位置。首次升级保留已存的工作台布局偏好；之后更改设置会应用到工作台。
- `node tests/pdf.browser.mjs`：通过；包含选区四入口、评论内容进入主草稿、右侧 PDF 问答、菜单可点击位置、不同窗口宽度和标注保存。
- `node tests/research.browser.mjs`：通过；设置页与工作台默认值 API 可用。`node --test tests/reader_settings.test.mjs tests/research.test.mjs`：12 项通过，包含真实 LaTeX 编译和 SyncTeX 双向定位。

## 工具栏与附注输入调整（2026-12-13）

- PDF 工具栏宽度不足时保持单行，通过横向滚动到达后面的 TeX、页码和缩放操作，不再换成两行。
- “追加评论”弹窗在 PDF 阅读器和工作台中使用适中的对话框宽度；输入框占满弹窗内容区，高度至少 170px，支持纵向调整。
- `node tests/pdf.browser.mjs`：通过；验证 1440、760、480、361、257px 下工具栏同一行，窄窗口可横向滚动到页码控件，附注输入框尺寸满足预期。
