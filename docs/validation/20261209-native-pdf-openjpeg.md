# 原生 PDF OpenJPEG 修复验证 · 2026-12-09

## 故障与修复

原生 PDF.js 5.3.93 未取得有效 wasmUrl，JPEG 2000 图像报 OpenJPEG failed to initialize，正文和图注正常但图像空白。插件通过已有本机 DevTools 连接，在运行时适配 /workers/pdfjs_loader.mjs 的命名空间交接，仅对 5.3.93 的 getDocument 补齐 WASM 地址与主线程资源读取。固定资源由 Fetch 请求拦截提供，不写入、替换或重新签名官方 App 文件。

资源取自 pdfjs-dist 5.3.93 官方发行包；版本、包 SHA-256、逐文件 SHA-256 和许可证保存在 assets/native-pdfjs-5.3.93。只允许固定同源文件名，不提供通用文件服务。Windows 复制安装也同步这组资源。

## 实际客户端验收

用户确认保存草稿并允许刷新后，使用正式插件独立加载，临时诊断进程退出。打开《激光选区熔化成形低角度无支撑结构的方法与工艺研究（特邀）》原生 PDF，观察 loaderPatched=1、resourcesServed=1、errors=0，OpenJPEG WASM 有效长度 257382 字节。原生 canvas 第 3、4、5、6 页分别取得 204542、251003、150872、172240 个蓝色/橙色图像像素；刷新后的错误日志无 OpenJPEG 初始化或图像解码错误。

## 验证范围与边界

单元测试验证参数保留、版本守卫、固定同源资源、WASM 文件头和卸载。全量 Node、Python 及增强阅读器浏览器回归另行执行。当前实机是 macOS，Windows 采用相同 CDP 适配和资源部署逻辑，尚未在 Windows 实机验收。

宿主已缓存 PDF 引擎时需要刷新窗口才能首次启用；资源只覆盖已核实的 5.3.93，宿主引擎升级后不强行应用旧版参数。卸载适配会恢复原资源行为。Zotero 数据库标注同步与本修复无关。
