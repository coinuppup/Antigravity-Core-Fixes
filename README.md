# Antigravity Core Fixes

适用于 macOS 和 Windows 的 Antigravity 桌面增强插件，提供文件浏览、标签管理、聊天交互和 Office 预览功能。

## 功能

| 功能 | 说明 |
| --- | --- |
| 原生文档阅读 | PDF、Markdown 使用 Antigravity 原生渲染，保留原生框选、标注和评论交互 |
| 文件浏览 | 文件树、目录展开、文件搜索及跨项目浏览 |
| 文件引用 | 将文件或目录拖入原生输入框，复制文件路径、定位文件及复制文件到剪贴板 |
| 标签管理 | 文件标签右键菜单、关闭其他标签、关闭右侧标签、关闭全部文件标签 |
| 聊天增强 | Proceed 草稿合并及原生聊天界面交互增强 |
| 图片查看 | 原有文件标签中的图片查看增强 |
| 表格预览 | Excel、CSV、TSV 网格预览 |
| 文档预览 | Word 排版预览，PowerPoint 翻页与缩放 |
| 目录更新 | 监听工作区文件变化并更新文件树 |
| 启动与检查 | 跨平台启动、沿用现有系统代理、插件状态查询及只读审查 |

## 安装与启动

需要官方 Antigravity 桌面客户端、Python 3.8+ 和 Node.js 22+。

| 平台 | 安装或更新 | 启动增强 |
| --- | --- | --- |
| macOS | 双击 `Mac 安装或更新.command` | 双击 `Mac 启动增强.command` |
| Windows | 双击 `一键安装修复.bat` | 双击 `Windows 启动增强.bat` |

安装后保存工作并完全退出 Antigravity，再使用增强启动入口。

也可以使用命令行：

```sh
python3 scripts/manage_panel.py install
python3 scripts/manage_panel.py launch
```

Windows 将 `python3` 换为 `py -3`。

## 管理命令

使用 `python3 scripts/manage_panel.py <命令>`：

| 命令 | 功能 |
| --- | --- |
| `status` | 查看安装与启用状态 |
| `enable` / `disable` | 启用或停用插件 |
| `uninstall` | 卸载插件 |
| `launch` | 启动 Antigravity 并加载界面增强 |
| `launch-native` | 正常启动 Antigravity，不附加调试参数 |
| `audit` | 只读检查安装副本和功能依赖 |
| `harden-dashboard` | 清理已安装 Context Dashboard 的旧补丁工具，关闭自动改启动配置、自动重启和宿主汉化；旧补丁脚本直接删除，不备份 |

Context Dashboard 是独立插件，需另行安装。

## 兼容性

- 插件安装在用户目录，安装与启动流程不改写官方安装包或签名。
- 登录、凭据续期和模型访问由官方客户端处理；启动器沿用现有网络代理配置。
- 部分界面增强依赖本机运行时桥接，官方支持范围尚未确认。功能依赖见 [能力清单](plugin/runtime-capabilities.json)，客户端升级后应检查兼容性。

## 同仓库插件与源码部署

`plugins/antigravity-pulse` 保存当前统计面板源码，和 Core Fixes 使用同一个 Git 仓库。旧 antigravity-core-fixes 部署副本已退出使用。

本机源码部署入口为 `deploy/antigravity-core-fixes-panel`，内部资源均为相对软链接；安装目录可以链接到这个入口。机器专用 runtime-settings 位于 `.local/antigravity-core-fixes-panel/runtime-settings.json`，不提交 Git；已有源码链接安装再次执行 install 时保持链接并按需补齐该设置。普通副本安装仍使用原安装流程。Pulse 安装入口直接链接到 `plugins/antigravity-pulse`。
