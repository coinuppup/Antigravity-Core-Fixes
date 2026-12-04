# 双平台代理启动验证（2026-12-04）

本记录包含 2026-12-04 的迭代验证；当前入口已更新为 `restart --client-proxy --auto-clash`。最新自动回退行为见文末，前面的手动选择规则保留为此前验证记录。

## 改动

- 从实际运行进程与它们拥有的本机监听端口发现 Veee/Clash，不写死任何客户端端口。只识别代理主进程或内核，不将 Electron GUI 辅助端口当作代理。
- 分别验证 HTTP CONNECT 与 SOCKS5 协议并建立无认证 Google 隧道。选择结果在正常退出反重力之前确定；失败时不退出已有应用。
- HTTP_PROXY、HTTPS_PROXY、ALL_PROXY 统一为同一个入口，并提供大小写变量，NO_PROXY 保留本机回环地址。与所提供 Windows 示例的 Set-LaunchEnvironment 行为对齐；不引入其账号切换、凭据导出或 Tools 管理逻辑。
- macOS 使用 LaunchServices 的 open --env；Windows 直接向官方进程提供环境，并通过目标主窗口正常退出后重启。不会强制结束未退出进程。
- 增强入口使用客户端选择；保留显式 --system-proxy 模式。客户端模式未发现监听或选中客户端失败时明确停止，不猜测端口、不直连、不尝试下一个客户端。

## 自动化与真实端口验证

44 项 Python 回归通过，覆盖：

- 单独 Veee、单独 Clash、不同端口、两者同时开启优先 Veee。
- Veee 已选中但失败时不调用 Clash 探测；两者关闭时不扫描端口。
- macOS 监听归属与 IPv6；Windows 当前用户代理及进程拥有的动态端口（包括 7989 样例）。
- 真实临时 HTTP 代理与 SOCKS5 协议交互，控制端口的 401 不被误认成代理。
- Windows 子进程完整代理环境、Unicode 路径、正常退出失败不启动第二个进程。
- 部署与官方文件边界回归。

本机真实查询发现两条 Veee 监听和 Clash 内核监听；分别只考虑各客户端时均成功识别其 HTTP 代理。正式 check-proxy 命令在两者同时运行时选择 Veee。没有改动两个客户端的开关或节点。

## 原生模型对照

在 Mac 使用相同账号、相同 Gemini 模型，经原生界面发送“只回复 OK，不访问文件、工具或命令”的最小请求：

- 原 Veee HTTP/HTTPS + SOCKS ALL_PROXY：Google 地区 HTTP 400。
- Veee 的 HTTP/HTTPS/ALL_PROXY 统一到同一个 HTTP 入口：仍为 Google 地区 HTTP 400。
- Clash 三项统一到其实际 HTTP 入口：原生回复 OK。

这里确认了两条实际网络路径的模型请求结果差异；没有以公共 GeoIP、认证成功或 HEAD 404 代替实际生成验证。生成资格不能从启动前的隧道健康探测推断；脚本不以地区检查失败为理由自动切换，交由用户处理。

本次官方 Info.plist、可执行文件和 app.asar 的 SHA-256 保持不变。

## 实机范围

Mac 已验证真实客户端、端口归属、官方程序启动及最小生成。Windows 的代理读取、动态监听解析、启动参数和退出失败保护通过测试替身验证；未在本会话中完成 Windows 实机验收。


## 补充：启动前 Google HTTPS 检查

对照用户补充的 Proxy.ps1，增加三个无认证 HTTPS HEAD 检查：oauth2.googleapis.com、www.googleapis.com、daily-cloudcode-pa.googleapis.com。系统 curl 经选定 HTTP/SOCKS 入口访问，忽略用户 curl 配置以保持 TLS 证书验证，不使用 insecure。连接超时 6 秒、单请求最多 12 秒；失败间隔 300ms 重试一次。

与 Windows 参考脚本一致，网络可达要求 curl 成功、HTTP 200–499 且排除 403/407。例如未认证地址返回 401/404 仅说明网络可达，不等于模型生成成功。所有检查通过后才退出已有反重力，保留已验证地址供新进程使用，不会启动时重新选一次。

补充后共 50 项回归通过，新增 TLS/403/407/5xx 失败、有限重试、Windows curl 路径及检测→退出→启动顺序验证。Mac 实际 Veee、Clash 两条 HTTP 入口均通过三个 Google HTTPS HEAD 检查；与此前 Veee 原生生成仍报地区 HTTP 400 的结果不矛盾。继续按用户要求保留手动切换客户端，不复制参考脚本中的跨客户端自动回退、账号切换或 Tools 管理部分。


## 最新：Veee 原生地区错误后单次自动切到 Clash

用户最新授权自动回退，Mac 和 Windows 增强入口增加 --auto-clash。启动仍优先 Veee；连接预检失败可以准备 Clash。Veee 网络检查通过后则启动独立会话监听，仅在本次原生日志出现 errorreport.go 报告的模型地区拒绝时自动切换。LOCATION_NOT_ELIGIBLE 功能提示本身不触发，普通聊天正文、旧日志及其他错误也不触发。

日志增量游标覆盖短文件、截断、文件替换和未完成行。新手动启动会取消旧监听；手动与自动重启使用同一互斥锁。回退先检查 Clash、再正常重启官方应用，确认新进程后报告已切换；不强制结束进程、不重发失败请求、不继续回退到 Veee。Clash 不可用时保留原应用并记录失败，一次会话不重试第二次。

Mac 实机已观察完整链路：Veee 启动时进入 watching；新的原生地区拒绝触发 native-location-rejection，状态随后为 switched/Clash/fallbackAttempted=true；官方主进程与 language_server 的三项变量均指向 Clash 实际端口，随后在原生界面收到 OK。此验证没有向原生日志写入伪造错误，也没有更改节点、账号或官方程序文件。

当前 70 项 Python 回归通过，包括历史错误隔离、短日志追加、轮转、重复错误仅触发一次、Clash 失败不重试、新手动会话取消旧监听、启动锁、新进程确认及客户端准备。Windows 对应日志路径、进程识别和启动参数已覆盖模拟测试，未完成 Windows 实机验收。Mac 通知失败不会影响已经完成的代理切换。
