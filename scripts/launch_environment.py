"""Clean app environment and explicit, client-independent macOS proxy startup."""
import ipaddress
import os
import re
import socket
import subprocess
from urllib.parse import urlsplit

PROXY_KEYS = frozenset({
    'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'ftp_proxy',
})
NODE_KEYS = ('ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_EXTRA_LAUNCH_ARGS')


def launch_environment(environ=None, proxy=None):
    # Work on a copy: never mutate the caller or global/system proxy settings.
    env = dict(os.environ if environ is None else environ)
    for key in list(env):
        if key.lower() in PROXY_KEYS or key in NODE_KEYS:
            env.pop(key, None)
    if proxy:
        for key in ('HTTP_PROXY', 'HTTPS_PROXY'):
            if proxy.get(key):
                env[key] = env[key.lower()] = proxy[key]
        env['NO_PROXY'] = env['no_proxy'] = 'localhost,127.0.0.1,::1'
    return env


def _top_level_proxy_values(output):
    """Ignore nested per-interface settings, which may contain stale endpoints."""
    values = {}
    depth = 0
    for line in output.splitlines():
        if depth == 1:
            match = re.fullmatch(r'\s*(\w+)\s*:\s*([^{}]+?)\s*', line)
            if match:
                values[match[1]] = match[2]
        depth += line.count('{') - line.count('}')
    return values


def _proxy_url(host, port):
    if not port.isascii() or not port.isdigit() or not 0 < int(port) < 65536:
        raise ValueError('系统代理端口无效；未启动应用。')
    try:
        address = ipaddress.ip_address(host.strip('[]'))
    except ValueError:
        if not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?', host):
            raise ValueError('系统代理主机地址无效；未启动应用。')
    else:
        host = '[' + str(address) + ']' if address.version == 6 else str(address)
    return 'http://' + host + ':' + str(int(port))


def parse_mac_system_proxy(output):
    """Use the current system endpoint, never a brand, fixed port or fallback scan."""
    values = _top_level_proxy_values(output)
    if any(values.get(key) == '1' for key in ('ProxyAutoConfigEnable', 'ProxyAutoDiscoveryEnable')):
        raise ValueError('当前是 PAC/自动发现代理，启动器不能解析其分流规则。请在当前代理客户端启用 HTTP/HTTPS 系统代理后重试。')
    if values.get('HTTPSEnable') != '1':
        raise ValueError('系统 HTTPS 代理未启用。请在当前使用的代理客户端开启“系统代理”后重试；不会猜测端口或静默直连。')
    result = {}
    for prefix, key in [('HTTP', 'HTTP_PROXY'), ('HTTPS', 'HTTPS_PROXY')]:
        if values.get(prefix + 'Enable') == '1':
            result[key] = _proxy_url(values.get(prefix + 'Proxy', ''), values.get(prefix + 'Port', ''))
    return result


def mac_system_proxy():
    """Read and check only the currently selected system proxy before startup."""
    completed = subprocess.run(
        ['/usr/sbin/scutil', '--proxy'], capture_output=True, text=True,
        timeout=5, check=True,
    )
    result = parse_mac_system_proxy(completed.stdout)
    for url in set(result.values()):
        endpoint = urlsplit(url)
        try:
            with socket.create_connection((endpoint.hostname, endpoint.port), timeout=2):
                pass
        except OSError as error:
            raise ValueError(
                '当前系统代理 ' + url + ' 无法连接。请检查当前代理客户端的连接与系统代理开关；未改用其他端口或直连。'
            ) from error
    return result


def mac_proxy_command(command, env):
    """Pass selected proxy values to this app only, not launchctl or the system."""
    index = command.index('--args') if '--args' in command else len(command)
    arguments = []
    for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'):
        if key in env:
            arguments.extend(['--env', key + '=' + env[key]])
    return command[:index] + arguments + command[index:]
