# PDF 阅读与标注验证 · 2026-12-02

版本 1.5.0。使用 Mozilla PDF.js 6.5.438 legacy 官方发行版；通过用户级 Sidecar 运行，不改写 Antigravity 安装包或签名。

## 问题与处理

- 原生 PDF 中论文图像空白：增加独立离线阅读器，完整打包匹配 Worker、CMap、字体和图片解码资源。保留原生打开按钮，不替换客户端自身 PDF 实现。
- 插件页停在加载：实际客户端网关对模块和 Fetch 资源要求认证。模块 URL 沿用页面令牌，字体与解码资源通过 SDK 认证读取，Worker 在插件自己的隔离页面中创建和释放。
- PDF 标签显示通用目录及 Git 按钮：PDF 专用目录选择页只列目录和 PDF，可筛选文件名；该页不显示 Git 操作。具体 PDF 单击直接加载正文，选择后的文件路径按会话记住，刷新不再回到目录。
- 连续点击时后一个打开请求被忽略：保留最新待打开请求；已存在的 PDF 标签按完整标题精确激活，和 Git 标签分别处理。文件树行阻止事件继续冒泡。
- 删除未启用的旧 PDF 引擎约 2300 行，避免维护两套 PDF 实现和依赖客户端内置脚本。

## 可复现检查

```sh
node --test tests/*.test.cjs tests/*.test.mjs
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p 'test_*.py'
AGCF_BROWSER_BINARY='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node tests/preview.browser.mjs
node tests/pdf.browser.mjs
```

可设置 `AGCF_PDF_SAMPLE` 指向本机真实 PDF，仅在浏览器中读取显示，不写该论文。生成的标注和保存测试只操作自动清理的临时 PDF。

- PDF 文件选择页、过滤、进入正文与刷新恢复。
- PDF 图像与文本像素、中文工具栏和特殊字符路径。
- 文字、高亮、手绘、选区批注：真实交互、写回同一 PDF、重新打开后核对标准注释对象。
- 外部文件更新时拒绝覆盖，保留未保存状态；临时写入文件完成后清理。
- 257px 窄侧栏中的五个文字工具按钮保持可见。
- 模块、Worker、字体、解码资源认证；文件数据仅认证 POST。
- Git 打开过程中请求 PDF，最终激活正确 PDF 标签。
- 原有表格、Office、图片、Git 与文件树功能回归。

## 实际客户端检查

Antigravity 2.37.0，macOS。论文《激光选区熔化成形低角度无支撑结构的方法与工艺研究（特邀）》可读 13 页；第 4 页图 3 的三组图像与图注正常显示。保存、原生打开和标注入口均加载。

仅在没有未保存标注时重载 Core Fixes 侧车；全客户端重启使用已有桌面启动脚本。正式源码仍为单一仓库，部署通过软链接使用。

## 边界

- 标注写入 PDF，不自动同步 Zotero 数据库中的独立标注条目。
- 单 PDF 上限 100 MiB；不提供 OCR。
- 关闭宿主标签前应主动保存；宿主直接销毁 iframe 时，浏览器的离开提示不一定有机会显示。
- 已验证这份论文与生成的回归样例，不将结果扩展为所有 PDF 格式均无渲染问题的保证。
