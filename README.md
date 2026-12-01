# Antigravity Core Fixes

保留 Antigravity 现有界面、原生数据和交互的用户级增强插件。当前版本按“**官方安装包、客户端代码文件和签名不变；允许本机运行时桥接**”的边界工作。

插件通过用户目录 sidecar 连接本机 renderer 调试端口，在内存中加载原有增强代码。它不是独立阅读工作台，也不声称所有能力都来自公开插件 API。当前安装和启动入口不会复制或替换 `app.asar`、修改客户端可执行文件、修改签名或使用主进程 Inspector/preload 启动器。

**安装包完整性与运行时支持范围分别审查。** 原生标签栏、Proceed 和 Dashboard 内联条仍有运行时桥接；官方是否支持这些桥接尚未确认，不能承诺零封禁风险。

## 原生界面与功能边界

- **PDF 和 Markdown 保留原生渲染。** 路由器无条件跳过 `pdf`、`md` 和 `markdown`；即使配置未加载或 `nativePdf` 被设为 false，也不会切换到旧阅读器。不重做原生框选、标注或评论流程。原 PDF 内核保留在源码中，不提供重新启用入口。
- 保留原有文件树、跨项目浏览、目录展开与搜索、文件/目录拖入原生输入框的增强代码。当前项目关联和目录监听经本机数据桥接提供，不修改项目配置。
- 保留原生文件标签栏的右键增强、批量关闭、文件路径复制与定位，以及原生 Proceed 草稿合并逻辑。没有新增插件自己的标签栏、草稿区或批注队列。
- 保留原 Office 预览代码及现有布局，包括 Excel/CSV/TSV 网格、Word 排版、PowerPoint 翻页和缩放。它们仍使用原有文件标签容器。
- 已删除将“报销相关”名称和 URI 改为“团队财务相关”的硬编码，以及将 Files 强制改为 `Workspace (工作区)` 的文案替换。不会新增宿主汉化包。

“保留增强代码”不等于已经在每个客户端版本上完成 GUI 验收。运行时桥接依赖宿主页面结构，官方升级后应重新验证；原生 PDF 的内部行为由官方客户端负责，不宣称旧自定义 PDF 内核的每项修复都已应用到原生查看器。

## 功能与接口对照（2026-12-01）

| 功能 | 当前实现 | 公开接口替代情况 |
| --- | --- | --- |
| PDF、Markdown 渲染及原生框选、标注 | 官方原生查看器 | 继续由宿主管理；不注册这两类文件的自定义查看器 |
| 登录、凭据续期和模型访问 | 官方客户端 | 不增加第三方 OAuth 或模型网关 |
| 插件发现、Sidecar 生命周期 | 官方插件目录及 Sidecar 配置 | 已使用官方机制；插件清单采用公开 schema |
| 系统代理传递 | 系统设置和进程环境 | macOS `open --env`；Windows 进程环境；不是模型反代 |
| 文件定位、文件剪贴板 | 操作系统 API，界面调用经运行时桥接 | OS 操作保留；桥接支持范围尚未确认 |
| 文件树、跨项目搜索、拖入输入框 | 界面桥接、只读本机文件 | 尚未核实有等效的原生控件公开扩展点 |
| 原生标签栏右键、批量关闭 | 界面桥接及原生控件操作 | 官方支持范围尚未确认；保持原操作方式 |
| Proceed 草稿合并 | 界面桥接 | 官方支持范围尚未确认；不替换原生评论卡片 |
| 图片、Office 预览 | 原文件标签容器中的增强 | 官方 MCP Apps 支持自定义查看器，但迁入会改变界面；本版保持既有实现并标记依赖 |
| 会话工作区关联、用户轮次 | 只读项目/会话文件及 SQLite | 本地存储格式不是公开稳定 API；支持范围尚未确认 |
| Dashboard 内联状态栏 | 第三方 CDP 界面桥接 | 官方支持范围尚未确认 |
| Dashboard 额度、上下文统计 | 第三方本机内部 RPC/存储读取 | 官方支持范围尚未确认；本版不接管模型调用 |

核查来源：[插件开发](https://antigravity.google/docs/build-plugins)、[Sidecars](https://antigravity.google/docs/sidecars)、[MCP Apps](https://antigravity.google/docs/mcp-apps)。公开的自定义查看器和插件视图不等于公开的原生标签栏/评论卡片修改接口。当前版本优先使用已核实的官方机制，并保留未迁移能力的明确信息；不宣称全部迁移完成。

机器可读清单：`plugin/runtime-capabilities.json`，安装时一并复制到用户插件目录。清单是实现边界记录，不是 Google 的认证或豁免。

## 安装与管理

需要 Python 3.8+、Node.js 22+（运行 sidecar）和支持 sidecar 的官方 Antigravity 桌面客户端。安装目标仅为：

```text
~/.gemini/config/plugins/antigravity-core-fixes-panel
```

macOS：

```sh
python3 scripts/manage_panel.py install
python3 scripts/manage_panel.py status
```

Windows：

```bat
py -3 scripts\manage_panel.py install
py -3 scripts\manage_panel.py status
```

原来的 `Mac 安装或更新.command` 和 `一键安装修复.bat` 仍是安装入口。安装时启用用户插件及其 sidecar，并停用旧的 `antigravity-core-fixes` 主进程运行时，避免重复加载。安装不会自动关闭或重启客户端。

## 启动

先保存工作并完全退出 Antigravity，再双击：

- macOS：`Mac 启动增强.command`
- Windows：`Windows 启动增强.bat`

也可将上面的管理命令末尾改为 `launch`。启动的是官方原应用，仅附加：

```text
--remote-debugging-port=0 --remote-debugging-address=127.0.0.1
```

不传 `--inspect-brk`，不指定其他用户配置目录，不改应用身份，不注入账号或模型 API 参数；网络代理只沿用现有环境/系统设置。客户端已运行时不会强制重启；已有进程通常不会因再次启动而开启调试端口，所以需要手动完全退出。

`launch-native` 正常打开官方应用，不附加调试参数。`scripts/launch_official_mac.command` 也保留为 macOS 的纯官方启动入口。

## 登录与网络

登录和续期交给官方 Antigravity/agy。可以保留当前 CC Switch；其维护者自 4.0.44 起将 Antigravity 登录和额度查询交还给官方 agy。本插件不调用 CC Switch 或 Antigravity Tools，不读取 OAuth 账号文件，不反代模型请求，不切号、不轮换账号。

官方后台不一定自动读取系统代理。启动器会将现有环境变量或系统静态代理作为 HTTP_PROXY、HTTPS_PROXY、ALL_PROXY 传给本次官方应用及其后台，并为 localhost、127.0.0.1、::1 设置直连。macOS 通过 open --env 显式传递，Windows 通过进程环境继承；不修改全局系统代理、不配置模型中转或第三方登录。

运行时数据桥接只读取项目元数据、会话工作区关联及用户输入轮次，并按需监听用户目录。SQLite 使用只读连接；不会写入会话数据库或项目映射。文件与 Office 预览读取上限仍为 25 MiB。

## 停用、卸载与完整性

将管理命令末尾改为 `disable`、`enable` 或 `uninstall`。停用后 sidecar 会清理其运行时挂载；卸载只移除本插件和对应配置，不覆盖任何官方客户端文件。

旧 `install.py`、`install_mac.py`、`launch_mac.py`、`restore.py` 已改为用户插件管理入口的兼容包装。ASAR 改包和 Inspector 加载辅助脚本已从当前版本移除。“还原”旧入口现在只卸载用户插件，不能修复此前由其他工具修改过的官方安装包；若官方安装校验失败，应通过官方安装程序恢复。

旧 `plugin/runtime/main.cjs`、`preload.cjs` 和 `ipc.cjs` 已删除。安装器只复制四个活动界面模块和导航模块，避免将历史主进程启动代码带入发行包。

## 只读审查与 Dashboard 清理

```sh
python3 scripts/manage_panel.py audit
python3 scripts/manage_panel.py harden-dashboard
python3 scripts/manage_panel.py audit
```

Windows 将 `python3` 换为 `py -3`。`audit` 不写文件、不请求模型、不读取 OAuth 文件，也不输出代理账号或完整配置。它报告安装副本与当前源码是否一致、功能接口分类和 Dashboard 的待清理项；签名验证需要单独执行下方系统命令。

`harden-dashboard` 仅处理已安装的 `antigravity-pulse` 用户插件：直接删除 `compat/patch-loader.py`，不备份该脚本，也不在失败时恢复它；保持 runtime 模式，关闭自动改启动配置、自动重启和宿主汉化，并记录桥接/内部 RPC 支持范围尚未确认。它保留插件启用状态、内联条、统计、主题和历史数据；不重启宿主。目标文件有符号链接时拒绝修改。仅配置及边界记录的变更保留事务备份，失败时回滚这些配置；配置备份放在 `~/.gemini/config/recovery/dashboard-boundary-*`。

Dashboard 上游手动更新可能重新带入历史工具；每次升级后必须重新执行清理与审查。当前清理不代表对未来上游版本的自动认可。不要使用旧 checkout 的 `manage.py --legacy-loader` 或补丁入口更新本机；本命令不修改其他源码副本或备份中的历史文件。

macOS 可只读检查官方安装完整性：

```sh
codesign --verify --deep --strict /Applications/Antigravity.app
```

日志：`~/.gemini/antigravity/sidecar_data/antigravity-core-fixes-panel/panel/logs/sidecar.log`。

## 本次验证与提交范围

本次在 macOS 上运行了本地 Python/Node 验证，覆盖原生渲染归属、renderer 目标限制、只读数据桥接、标签批量关闭、Dashboard 直接删除补丁工具以及跨平台启动参数。Windows 仅进行了路径与参数测试，尚不能代替 Windows 实机 GUI 验收。

按本次发布要求，新增测试脚本仅保留在本机，`tests/`、编辑器配置、缓存、日志、构建产物和临时备份已加入 `.gitignore`。历史已跟踪测试不受忽略规则影响；本提交不新增或修改测试文件。
