#!/usr/bin/env python3
"""动态筛选并切换适合 Antigravity / Google AI 的新加坡 Clash 候选节点。

筛选并切换节点后，请运行桌面的“启动Antigravity增强.command”。
兼容订阅更换后策略组、节点名称、控制端口、Unix Socket 和密钥变化。
"""

from __future__ import annotations

import argparse
import hashlib
import fcntl
import signal
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Sequence, Set, Tuple


CONFIG_DIR = Path.home() / "Library/Application Support/io.github.clash-verge-rev.clash-verge-rev"
STATE_PATH = Path.home() / "Library/Application Support/AntigravityNodeSelector/state.json"
LANGUAGE_SERVER_LOG = Path.home() / "Library/Logs/Antigravity/language_server.log"

GROUP_TYPES = {"Selector", "URLTest", "Fallback", "LoadBalance"}
NON_NODE_TYPES = GROUP_TYPES | {
    "Direct",
    "Reject",
    "RejectDrop",
    "Pass",
    "Compatible",
}
AI_GROUP_RE = re.compile(r"(?:^|[^a-z])(ai|gemini|google)(?:[^a-z]|$)|人工智能|智能|模型", re.I)
SINGAPORE_RE = re.compile(
    r"新加坡|狮城|singapore|🇸🇬|(?:^|[\s_\-\[\(])sg(?:\d|[\s_\-\]\)]|$)|"
    r"(?:^|[\s_\-\[\(])sin(?:\d|[\s_\-\]\)]|$)",
    re.I,
)
GOOGLE_RULE_KEYS = (
    "daily-cloudcode",
    "cloudcode",
    "aicode",
    "generativelanguage",
    "oauth2.googleapis.com",
    "googleapis.com",
    "gemini.google.com",
)
GOOGLE_HOST_KEYS = ("cloudcode", "aicode", "generativelanguage", "oauth2.googleapis.com")


def default_state() -> dict:
    return {
        "version": 3,
        # 历史结果只用于解释，不参与硬排除；每次运行都重新实测。
        "observations": {},
        "last_selection": None,
    }


@dataclass
class Controller:
    kind: str
    address: str
    secret: str = ""

    def describe(self) -> str:
        return f"Unix Socket {self.address}" if self.kind == "unix" else self.address


@dataclass
class Result:
    node: str
    ip: str = ""
    country: str = ""
    organization: str = ""
    latency: int = 999999
    aicode_status: int = 0
    cloudcode_status: int = 0
    google_region: str = "UNKNOWN"
    google_hint: str = ""
    verdict: str = "不可用"
    rank: int = 9


def run(args: Sequence[str], timeout: int = 20) -> subprocess.CompletedProcess:
    return subprocess.run(
        list(args),
        text=True,
        capture_output=True,
        timeout=timeout,
        check=False,
    )


def read_simple_yaml_value(path: Path, key: str) -> str:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    pattern = re.compile(rf"^\s*{re.escape(key)}\s*:\s*(.*?)\s*$")
    for line in text.splitlines():
        match = pattern.match(line)
        if not match:
            continue
        value = match.group(1).split(" #", 1)[0].strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        return value.strip()
    return ""


def curl_controller(controller: Controller, path: str, method: str = "GET", payload: Optional[dict] = None) -> subprocess.CompletedProcess:
    args: List[str] = ["/usr/bin/curl", "--silent", "--show-error", "--fail-with-body", "--noproxy", "*", "--connect-timeout", "3", "--max-time", "12"]
    if controller.kind == "unix":
        args += ["--unix-socket", controller.address]
        url = f"http://localhost{path}"
    else:
        url = controller.address.rstrip("/") + path
    if controller.secret:
        args += ["-H", f"Authorization: Bearer {controller.secret}"]
    if method != "GET":
        args += ["-X", method]
    if payload is not None:
        args += ["-H", "Content-Type: application/json", "-d", json.dumps(payload, ensure_ascii=False)]
    args.append(url)
    return run(args, timeout=15)


def discover_controller() -> Controller:
    config_files = [CONFIG_DIR / "config.yaml", CONFIG_DIR / "clash-verge.yaml", CONFIG_DIR / "clash-verge-check.yaml"]
    candidates: List[Controller] = []
    seen: Set[Tuple[str, str, str]] = set()

    for path in config_files:
        secret = read_simple_yaml_value(path, "secret")
        socket_path = read_simple_yaml_value(path, "external-controller-unix")
        if socket_path:
            key = ("unix", socket_path, secret)
            if key not in seen:
                candidates.append(Controller(*key))
                seen.add(key)
        http_address = read_simple_yaml_value(path, "external-controller")
        if http_address:
            if not re.match(r"^https?://", http_address):
                host_port = http_address
                if host_port.startswith("0.0.0.0:") or host_port.startswith("*:"):
                    host_port = "127.0.0.1:" + host_port.split(":", 1)[1]
                http_address = "http://" + host_port
            key = ("http", http_address, secret)
            if key not in seen:
                candidates.append(Controller(*key))
                seen.add(key)

    fallback = Controller("unix", "/tmp/verge/verge-mihomo.sock", "")
    if (fallback.kind, fallback.address, fallback.secret) not in seen:
        candidates.append(fallback)
    for address in ("http://127.0.0.1:9097", "http://127.0.0.1:9090"):
        candidates.append(Controller("http", address, ""))

    failures: List[str] = []
    for candidate in candidates:
        for secret in (candidate.secret, "") if candidate.secret else ("",):
            probe = Controller(candidate.kind, candidate.address, secret)
            completed = curl_controller(probe, "/version")
            if completed.returncode == 0 and completed.stdout.strip().startswith("{"):
                return probe
            failures.append(f"{probe.describe()}: {completed.stderr.strip() or '无响应'}")
    raise RuntimeError("未找到可用的 Clash 控制接口。请先启动 Clash Verge。\n" + "\n".join(failures[:5]))


def clash_request(controller: Controller, path: str, method: str = "GET", payload: Optional[dict] = None) -> dict:
    completed = curl_controller(controller, path, method, payload)
    if completed.returncode != 0:
        raise RuntimeError(completed.stderr.strip() or f"Clash 请求失败：{path}")
    if not completed.stdout.strip():
        return {}
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError(f"Clash 返回无法解析：{path}: {error}")


def encoded_proxy_path(name: str) -> str:
    return "/proxies/" + urllib.parse.quote(name, safe="")


def select_member(controller: Controller, group: str, member: str) -> None:
    clash_request(controller, encoded_proxy_path(group), "PUT", {"name": member})


def resolve_leaf_nodes(proxies: dict, group: str, visited: Optional[Set[str]] = None) -> List[str]:
    visited = set(visited or set())
    if group in visited:
        return []
    visited.add(group)
    data = proxies.get(group, {})
    output: List[str] = []
    for member in data.get("all") or []:
        member_data = proxies.get(member, {})
        if member_data.get("type") in GROUP_TYPES:
            output.extend(resolve_leaf_nodes(proxies, member, visited))
        elif member_data.get("type") not in NON_NODE_TYPES:
            output.append(member)
    return list(dict.fromkeys(output))


def resolve_active_leaf(proxies: dict, group: str) -> str:
    """沿当前选择向下解析，得到真正生效的末端节点。"""
    current = group
    visited: Set[str] = set()
    while current and current not in visited:
        visited.add(current)
        data = proxies.get(current, {})
        if data.get("type") not in GROUP_TYPES:
            return current
        selected = str(data.get("now") or "")
        if not selected:
            return current
        current = selected
    return current or group


def find_activation_path(proxies: dict, group: str, target: str, visited: Optional[Set[str]] = None) -> Optional[List[str]]:
    visited = set(visited or set())
    if group in visited:
        return None
    visited.add(group)
    members = proxies.get(group, {}).get("all") or []
    if target in members:
        return [group, target]
    paths = []
    for member in members:
        if proxies.get(member, {}).get("type") in GROUP_TYPES:
            nested = find_activation_path(proxies, member, target, visited)
            if nested:
                paths.append([group] + nested)
    # Prefer explicit selectors over automatic groups, then the shortest route.
    return min(paths, key=lambda path: (sum(proxies.get(name, {}).get("type") != "Selector" for name in path[:-1]), len(path))) if paths else None


def activate_node(controller: Controller, proxies: dict, group: str, target: str) -> None:
    path = find_activation_path(proxies, group, target)
    if not path:
        raise RuntimeError(f"节点不属于策略组 {group}: {target}")
    # 先设置最深层分组，再让上层逐级指向该分组。
    for index in range(len(path) - 2, -1, -1):
        if proxies.get(path[index], {}).get("type") != "Selector":
            AUTO_PINNED.add(path[index])
        select_member(controller, path[index], path[index + 1])


def discover_primary_group(proxies: dict, rules: dict, connections: dict) -> str:
    for rule in rules.get("rules", []):
        payload = str(rule.get("payload") or "").lower()
        proxy = str(rule.get("proxy") or "")
        if any(key in payload for key in GOOGLE_RULE_KEYS) and proxies.get(proxy, {}).get("type") in GROUP_TYPES:
            return proxy

    for connection in connections.get("connections", []):
        metadata = connection.get("metadata", {})
        host = str(metadata.get("host") or "").lower()
        if not any(key in host for key in GOOGLE_HOST_KEYS):
            continue
        for chain in reversed(connection.get("chains") or []):
            if proxies.get(chain, {}).get("type") in GROUP_TYPES:
                return chain

    scored: List[Tuple[int, int, str]] = []
    for name, data in proxies.items():
        if data.get("type") != "Selector":
            continue
        leaves = resolve_leaf_nodes(proxies, name)
        singapore_count = sum(1 for node in leaves if SINGAPORE_RE.search(node))
        if not singapore_count:
            continue
        lowered = name.lower()
        score = 0
        if any(token in lowered for token in ("节点", "代理", "proxy", "select", "机场", "clash")):
            score += 20
        if AI_GROUP_RE.search(name):
            score += 10
        if name.upper() == "GLOBAL":
            score -= 20
        scored.append((-score, -singapore_count, name))
    if scored:
        scored.sort()
        return scored[0][2]
    raise RuntimeError("无法自动识别 Google API 使用的策略组。")


def discover_proxy_url(controller: Controller) -> str:
    configs = clash_request(controller, "/configs")
    keys = (("mixed-port", "http"), ("port", "http"), ("socks-port", "socks5h"))
    for key, scheme in keys:
        port = configs.get(key)
        if isinstance(port, (int, str)) and str(port).isdigit() and 0 < int(port) < 65536:
            return f"{scheme}://127.0.0.1:{int(port)}"
    for path in (CONFIG_DIR / "config.yaml", CONFIG_DIR / "clash-verge.yaml"):
        for key, scheme in keys:
            raw = read_simple_yaml_value(path, key)
            if raw.isdigit() and 0 < int(raw) < 65536:
                return f"{scheme}://127.0.0.1:{int(raw)}"
    raise RuntimeError("未读取到可用的 Clash 代理端口，请检查客户端设置；未猜测固定端口。")


def proxy_fetch(proxy_url: str, url: str, extra: Sequence[str] = ()) -> subprocess.CompletedProcess:
    return run(
        [
            "/usr/bin/curl", "--silent", "--show-error", "--noproxy", "", "--proxy", proxy_url,
            "--connect-timeout", "5", "--max-time", "12", *extra, url,
        ],
        timeout=15,
    )


def proxy_json(proxy_url: str, url: str) -> dict:
    completed = proxy_fetch(proxy_url, url)
    if completed.returncode != 0:
        return {}
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError:
        return {}


def proxy_geo(proxy_url: str) -> dict:
    """从多个独立服务获取本次节点的出口，避免单一服务超时造成误判。"""
    providers = (
        (
            "ipapi.co",
            "https://ipapi.co/json",
            lambda data: {
                "ip": data.get("ip"),
                "country_code": data.get("country_code") or data.get("country"),
                "organization": data.get("org") or data.get("asn"),
            },
        ),
        (
            "api.ip.sb",
            "https://api.ip.sb/geoip",
            lambda data: {
                "ip": data.get("ip"),
                "country_code": data.get("country_code"),
                "organization": data.get("organization") or data.get("isp"),
            },
        ),
        (
            "ifconfig.co",
            "https://ifconfig.co/json",
            lambda data: {
                "ip": data.get("ip"),
                "country_code": data.get("country_iso"),
                "organization": data.get("asn_org"),
            },
        ),
    )
    partial: dict = {}
    for source, url, normalize in providers:
        data = proxy_json(proxy_url, url)
        if not data:
            continue
        current = normalize(data)
        current["source"] = source
        if current.get("ip") and current.get("country_code"):
            return current
        if current.get("ip"):
            partial = current
    return partial


def proxy_http_status(proxy_url: str, url: str, post: bool = False) -> int:
    extra: List[str] = ["--output", "/dev/null", "--write-out", "%{http_code}"]
    if post:
        extra += ["-X", "POST", "-H", "Content-Type: application/json", "-d", "{}"]
    completed = proxy_fetch(proxy_url, url, extra)
    if completed.returncode != 0:
        return 0
    try:
        return int(completed.stdout.strip())
    except ValueError:
        return 0


def google_region_probe(proxy_url: str) -> Tuple[str, str]:
    """用 Google 自身的国家域名重定向判断其眼中的出口地区。

    第三方 GeoIP 可能把机房 IP 标为 SG，但 Google 仍可能把它识别为 CN/HK。
    不跟随 302，直接读取 Location，避免目标页面和 Cookie 干扰判断。
    """
    completed = proxy_fetch(
        proxy_url,
        "https://www.google.com/search?q=antigravity-location-check&hl=en&pws=0",
        (
            "--dump-header", "-",
            "--output", "/dev/null",
            "--max-redirs", "0",
            "--user-agent", "Mozilla/5.0 AntigravityNodeSelector/3",
        ),
    )
    if completed.returncode != 0:
        return "UNKNOWN", completed.stderr.strip() or "Google 地区检查失败"

    locations = re.findall(r"^location:\s*(\S+)", completed.stdout, re.I | re.M)
    if not locations:
        return "GLOBAL", "搜索页无国家重定向，仅作弱信号，不能证明 API 地区资格"

    location = locations[-1]
    host = (urllib.parse.urlsplit(location).hostname or "").lower()
    lowered = urllib.parse.unquote(location).lower()
    if host.endswith("google.com.sg"):
        return "SG", host
    if host.endswith("google.com.hk") or host.endswith("google.cn") or "hkredirect" in lowered:
        return "CN/HK", host or "Google HK/CN redirect"
    if host in {"google.com", "www.google.com"}:
        return "GLOBAL", host
    if host.startswith("google.") or host.startswith("www.google."):
        return "OTHER", host
    return "UNKNOWN", location[:160]


def latest_latency(proxy: dict) -> int:
    values = [item.get("delay") for item in proxy.get("history", []) if isinstance(item.get("delay"), int)]
    values = [value for value in values if value > 0]
    return values[-1] if values else 999999


def load_state() -> dict:
    state = default_state()
    try:
        saved = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return state
    # v2 的永久 good_ips / bad_ips 故意不迁移，避免订阅变化后继续误判。
    if isinstance(saved.get("observations"), dict):
        state["observations"].update(saved["observations"])
    if isinstance(saved.get("last_selection"), dict):
        state["last_selection"] = saved["last_selection"]
    return state


def save_state(state: dict) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = STATE_PATH.with_suffix(".tmp")
    temp.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(STATE_PATH)


def learn_from_previous_run(state: dict, proxies: dict, active_leaf: str) -> Optional[str]:
    last = state.get("last_selection")
    if not isinstance(last, dict) or not last.get("ip"):
        return None
    node = str(last.get("node") or "")
    if node not in proxies:
        return "订阅或节点列表已经变化：忽略旧节点的历史日志，不做跨订阅归因。"
    if active_leaf != node:
        return f"当前实际节点已变为 {active_leaf}：不把后续日志错误归因给旧节点 {node}。"
    try:
        current_size = LANGUAGE_SERVER_LOG.stat().st_size
        old_size = int(last.get("log_offset") or 0)
        selected_at = float(last.get("selected_epoch") or 0)
        if current_size <= old_size or time.time() - selected_at < 90:
            return None
        with LANGUAGE_SERVER_LOG.open("rb") as handle:
            handle.seek(old_size if current_size >= old_size else 0)
            evidence = handle.read().decode("utf-8", errors="replace")
    except (OSError, ValueError, TypeError):
        return None

    ip = str(last["ip"])
    location_error = any(
        marker in evidence
        for marker in (
            "Detected location: CN",
            "User location is not supported",
            "Your location is not eligible",
        )
    )
    healthy_startup = (
        "streamGenerateContent" in evidence and "ResponseID:" in evidence
    )
    if location_error:
        state.setdefault("observations", {})[ip] = {
            "status": "location_error",
            "reason": "Antigravity log reported unsupported/CN location",
            "node": node,
            "observed_epoch": time.time(),
        }
        return f"历史提示：{node} / {ip} 曾被 Google 判定为不支持；本次仍会重新实测，不永久排除。"
    if healthy_startup:
        state.setdefault("observations", {})[ip] = {
            "status": "worked",
            "reason": "Antigravity log contained a generation response without a location error",
            "node": node,
            "observed_epoch": time.time(),
        }
        return f"历史提示：{node} / {ip} 上次工作正常；本次仍会重新实测。"
    return None


def classify(result: Result, state: dict) -> None:
    country = result.country.upper()
    singapore = country == "SG"
    google_reachable = result.aicode_status == 401 and result.cloudcode_status == 401
    observation = state.get("observations", {}).get(result.ip, {})
    history_failed = observation.get("status") == "location_error"
    if history_failed and time.time() - observation.get("observed_epoch", 0) < 3600:
        result.verdict = "暂时排除：该出口最近一小时有反重力地区拒绝记录；下次仍重新实测"
        result.rank = 7
        return

    if country and not singapore:
        result.verdict = f"排除：实时出口地区明确为 {result.country}"
        result.rank = 7
    elif not google_reachable:
        result.verdict = "排除：Google API 连通性异常"
        result.rank = 7
    elif result.google_region in {"CN/HK", "OTHER"}:
        result.verdict = f"排除：Google 自身地区判断为 {result.google_region}（{result.google_hint}）"
        result.rank = 7
    elif result.google_region == "UNKNOWN":
        if singapore:
            result.verdict = "备用候选：GeoIP 为新加坡、Google API 正常，但 Google 地区探针超时"
            result.rank = 2
        else:
            result.verdict = "低置信备用：节点名为新加坡且 Google API 正常，但地区探针均超时"
            result.rank = 3
    elif not country:
        result.verdict = "备用候选：GeoIP 服务超时，但 Google API 正常且未判定为 CN/HK"
        result.rank = 2
    else:
        suffix = "；历史曾失败但本次已重新检查" if history_failed else ""
        result.verdict = f"候选：GeoIP 为新加坡、Google 接口可达；API 地区资格仍待应用验证{suffix}"
        result.rank = 1


def show_dialog(message: str, success: bool) -> None:
    if os.environ.get("ANTIGRAVITY_NODE_SELECTOR_NO_DIALOG") == "1":
        return
    icon = "note" if success else "stop"
    script = (
        f'display dialog {json.dumps(message, ensure_ascii=False)} '
        f'with title "Antigravity 新加坡节点筛选" buttons {{"确定"}} '
        f'default button "确定" with icon {icon}'
    )
    run(["/usr/bin/osascript", "-e", script], timeout=120)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="动态筛选 Antigravity 新加坡 Clash 节点")
    parser.add_argument("--refresh-providers", action="store_true", help="筛选前更新当前配置中的 HTTP 代理集合（完整订阅请在 Clash 中更新）")
    parser.add_argument("--diagnose", action="store_true", help="只显示自动发现结果，不切换或测试节点")
    return parser.parse_args()


def main() -> int:
    global ROLLBACK, ACTIVE_CONTROLLER
    args = parse_args()
    try:
        controller = discover_controller()
        ACTIVE_CONTROLLER = controller
        if args.refresh_providers and not args.diagnose:
            providers = clash_request(controller, "/providers/proxies").get("providers", {})
            for name, provider in providers.items():
                if provider.get("vehicleType", "").lower() == "http":
                    clash_request(controller, "/providers/proxies/" + urllib.parse.quote(name, safe=""), "PUT")
        proxies_payload = clash_request(controller, "/proxies")
        mode = clash_request(controller, "/configs").get("mode", "rule").lower()
        if mode == "direct":
            raise RuntimeError("Clash 当前为直连模式，请先改为规则或全局模式。")
        rules = clash_request(controller, "/rules")
        try:
            connections = clash_request(controller, "/connections")
        except Exception:
            connections = {}
        proxies = proxies_payload.get("proxies", {})
        primary_group = "GLOBAL" if mode == "global" else discover_primary_group(proxies, rules, connections)
        subscription = topology(proxies)
        proxy_url = discover_proxy_url(controller)
    except Exception as error:
        message = f"初始化失败：{error}"
        print(message)
        show_dialog(message, False)
        return 1

    leaves = resolve_leaf_nodes(proxies, primary_group)
    singapore_nodes = [
        node for node in leaves
        if SINGAPORE_RE.search(node)
    ]
    if not singapore_nodes:
        # 订阅可能把节点放在其他组中；全局名称扫描作为兜底。
        singapore_nodes = [
            name for name, data in proxies.items()
            if data.get("type") not in NON_NODE_TYPES
            and SINGAPORE_RE.search(name)
            and find_activation_path(proxies, primary_group, name)
        ]
    singapore_nodes = list(dict.fromkeys(singapore_nodes))

    print(f"控制接口：{controller.describe()}")
    print(f"本地代理：{proxy_url}")
    print(f"Google API 实际策略组：{primary_group}")
    active_leaf = resolve_active_leaf(proxies, primary_group)
    print(f"当前策略选择：{proxies.get(primary_group, {}).get('now', '未知')}")
    print(f"当前实际节点：{active_leaf}")
    print(f"发现可激活的新加坡节点：{len(singapore_nodes)} 个")
    if args.diagnose:
        for node in singapore_nodes:
            print(f"- {node}")
        return 0 if singapore_nodes else 2

    if not singapore_nodes:
        message = f"策略组 {primary_group} 中没有找到可激活的新加坡节点。"
        print(message)
        show_dialog(message, False)
        return 2

    state = load_state()
    if (state.get("last_selection") or {}).get("subscription") != subscription:
        state["last_selection"] = None
    learned = learn_from_previous_run(state, proxies, active_leaf)
    if learned:
        print(learned)
        save_state(state)

    original = {
        name: data.get("now")
        for name, data in proxies.items()
        if data.get("type") == "Selector" and data.get("now")
    }
    ROLLBACK = (controller, original)
    signal.signal(signal.SIGTERM, lambda signum, frame: (_ for _ in ()).throw(KeyboardInterrupt("收到停止信号")))
    recent_failure = recent_location_failure()
    print(f"\n开始检查 {len(singapore_nodes)} 个新加坡节点的真实出口……\n")

    results: List[Result] = []
    # GeoIP services commonly use MATCH while Google has its own rules.
    probe_groups = {r.get("proxy") for r in rules.get("rules", []) if r.get("type") == "Match"}
    probe_groups.update(name for name in proxies if AI_GROUP_RE.search(name))
    probe_groups = [name for name in probe_groups if name != primary_group and proxies.get(name, {}).get("type") == "Selector"]
    for index, node in enumerate(singapore_nodes, 1):
        print(f"[{index}/{len(singapore_nodes)}] {node}")
        try:
            if topology(clash_request(controller, "/proxies").get("proxies", {})) != subscription:
                raise SubscriptionChanged("检测中订阅已变化，已停止；请重新运行以获取最新列表")
            activate_node(controller, proxies, primary_group, node)
            for group in probe_groups:
                if find_activation_path(proxies, group, node):
                    activate_node(controller, proxies, group, node)
            time.sleep(1.5)
            with ThreadPoolExecutor(max_workers=4) as pool:
                geo_job = pool.submit(proxy_geo, proxy_url)
                ai_job = pool.submit(proxy_http_status, proxy_url, "https://aicode.googleapis.com/v1alpha:fetchConfig")
                cc_job = pool.submit(proxy_http_status, proxy_url, "https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist", True)
                region_job = pool.submit(google_region_probe, proxy_url)
                geo = geo_job.result()
                region, hint = region_job.result()
                result = Result(node=node, ip=str(geo.get("ip") or ""), country=str(geo.get("country_code") or ""),
                    organization=str(geo.get("organization") or ""), latency=latest_latency(proxies.get(node, {})),
                    aicode_status=ai_job.result(), cloudcode_status=cc_job.result(), google_region=region, google_hint=hint)
            if node == active_leaf and recent_failure and result.ip:
                state.setdefault("observations", {})[result.ip] = {"status": "location_error", "node": node,
                    "observed_epoch": time.time(), "reason": "Recent location rejection on the active node before screening"}
            classify(result, state)
            results.append(result)
            delay = "未知" if result.latency == 999999 else f"{result.latency}ms"
            print(
                f"    IP={result.ip or '未知'} 地区={result.country or '未知'} "
                f"延迟={delay} GoogleAPI={result.aicode_status}/{result.cloudcode_status} "
                f"Google地区={result.google_region}"
            )
            print(f"    {result.verdict}")
        except SubscriptionChanged:
            raise
        except Exception as error:
            results.append(Result(node=node, verdict=f"检查失败：{error}", rank=9))
            print(f"    检查失败：{error}")

    eligible = sorted(
        (result for result in results if result.rank <= 3),
        key=lambda item: (item.rank, item.latency, item.node),
    )
    print("\n检查结果：")
    for result in results:
        delay = "-" if result.latency == 999999 else f"{result.latency}ms"
        print(
            f"- {result.node} | {result.ip or '-'} | GeoIP={result.country or '-'} | "
            f"Google={result.google_region} | {delay} | {result.verdict}"
        )

    if not eligible:
        for group, member in original.items():
            try:
                select_member(controller, group, member)
            except Exception:
                pass
        message = "未找到符合条件的新加坡节点，已尽量恢复原策略选择。"
        print(f"\n{message}")
        show_dialog(message, False)
        return 3

    # Restore probe-only routes before committing the Google selection.
    for group, member in original.items():
        select_member(controller, group, member)
    selected = eligible[0]
    fresh = clash_request(controller, "/proxies").get("proxies", {})
    if topology(fresh) != subscription:
        raise SubscriptionChanged("订阅或节点结构已变化，请重新筛选")
    activate_node(controller, proxies, primary_group, selected.node)

    synced = [primary_group]
    for group, data in proxies.items():
        if group == primary_group or data.get("type") != "Selector" or not AI_GROUP_RE.search(group):
            continue
        if find_activation_path(proxies, group, selected.node):
            activate_node(controller, proxies, group, selected.node)
            synced.append(group)

    activate_node(controller, proxies, primary_group, selected.node)
    try:
        log_offset = LANGUAGE_SERVER_LOG.stat().st_size
    except OSError:
        log_offset = 0
    state["last_selection"] = {
        "subscription": subscription,
        "node": selected.node,
        "ip": selected.ip,
        "primary_group": primary_group,
        "selected_epoch": time.time(),
        "log_offset": log_offset,
    }
    save_state(state)

    ROLLBACK = None
    close_google_connections(controller)
    confidence = (
        "候选出口：GeoIP 为新加坡且 Google API 可达；未验证登录后的模型请求"
        if selected.rank == 1
        else (
            "本次 Google API 检查通过，第三方 GeoIP 或 Google 地区信号部分确认"
            if selected.rank == 2
            else "低置信备用：仅确认 Google API 可达，启动 Antigravity 后仍需观察地区判定"
        )
    )
    message = (
        f"已选择：{selected.node}\n"
        f"出口 IP：{selected.ip}\n"
        f"地区：{selected.country}\n"
        f"Google 地区信号：{selected.google_region}（{selected.google_hint}）\n"
        f"结论：{confidence}\n"
        f"主策略组：{primary_group}\n"
        f"已同步分组：{'、'.join(synced)}\n\n"
        "下一步请运行桌面的“启动Antigravity增强.command”，它会自动启动或重启反重力。"
    )
    print(f"\n{message}")
    show_dialog(message, True)
    return 0


ROLLBACK = None
ACTIVE_CONTROLLER = None
AUTO_PINNED = set()

class SubscriptionChanged(RuntimeError):
    pass

def topology(proxies):
    data = {name: {key: value.get(key) for key in ("type", "all", "provider-name")} for name, value in proxies.items()}
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

def recent_location_failure():
    try:
        with LANGUAGE_SERVER_LOG.open("rb") as handle:
            handle.seek(max(0, LANGUAGE_SERVER_LOG.stat().st_size - 200000))
            lines = handle.read().decode("utf-8", errors="replace").splitlines()
        for line in reversed(lines):
            if "User location is not supported" in line or "Detected location: CN" in line:
                match = re.search(r"[IWE](\d{4}) (\d{2}:\d{2}:\d{2})", line)
                if match:
                    stamp = datetime.strptime(str(datetime.now().year) + match[1] + " " + match[2], "%Y%m%d %H:%M:%S").timestamp()
                    return 0 <= time.time() - stamp < 600
        return False
    except (OSError, ValueError):
        return False

def close_google_connections(controller):
    try:
        for connection in clash_request(controller, "/connections").get("connections", []):
            host = str(connection.get("metadata", {}).get("host") or "").lower()
            if any(host == domain or host.endswith("." + domain) for domain in ("googleapis.com", "google.com", "googleusercontent.com")):
                clash_request(controller, "/connections/" + urllib.parse.quote(connection["id"], safe=""), "DELETE")
    except Exception as error:
        print(f"旧 Google 连接清理未完成：{error}；请重启应用。")

def guarded_main():
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with STATE_PATH.with_suffix(".lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("已有节点筛选正在运行，请等待完成。")
            return 4
        try:
            return main()
        except (Exception, KeyboardInterrupt) as error:
            print(f"筛选未完成：{error}")
            return 1
        finally:
            for group in AUTO_PINNED:
                try:
                    clash_request(ACTIVE_CONTROLLER, encoded_proxy_path(group), "DELETE")
                except Exception as error:
                    print(f"自动组 {group} 的临时固定选择未能清理：{error}")
            if ROLLBACK:
                controller, original = ROLLBACK
                for group, member in original.items():
                    try:
                        select_member(controller, group, member)
                    except Exception:
                        pass
                print("已尽量恢复筛选前的策略选择。")

if __name__ == "__main__":
    raise SystemExit(guarded_main())
