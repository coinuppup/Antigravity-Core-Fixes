"""Read current OS proxy endpoints and pass them only to the launched app."""
import ipaddress
import os
import re
import socket
import subprocess
import sys
from urllib.parse import urlsplit

PROXY_KEYS = frozenset({'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy', 'ftp_proxy'})
FORWARDED_KEYS = ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY')
NODE_KEYS = ('ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_EXTRA_LAUNCH_ARGS')


def launch_environment(environ=None, proxy=None):
    env = dict(os.environ if environ is None else environ)
    for key in list(env):
        if key.lower() in PROXY_KEYS or key in NODE_KEYS:
            env.pop(key, None)
    if proxy:
        for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'):
            if proxy.get(key):
                env[key] = env[key.lower()] = proxy[key]
        env['NO_PROXY'] = env['no_proxy'] = 'localhost,127.0.0.1,::1'
    return env


def _top_level_proxy_values(output):
    # Per-interface dictionaries can contain unrelated or stale endpoints.
    values, depth = {}, 0
    for line in output.splitlines():
        if depth == 1:
            match = re.fullmatch(r'\s*(\w+)\s*:\s*([^{}]+?)\s*', line)
            if match:
                values[match[1]] = match[2]
        depth += line.count('{') - line.count('}')
    return values


def _proxy_url(host, port, scheme='http'):
    if not port.isascii() or not port.isdigit() or not 0 < int(port) < 65536:
        raise ValueError('系统代理端口无效；未启动应用。')
    try:
        address = ipaddress.ip_address(host.strip('[]'))
    except ValueError:
        if not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?', host):
            raise ValueError('系统代理主机地址无效；未启动应用。')
    else:
        host = '[' + str(address) + ']' if address.version == 6 else str(address)
    return scheme + '://' + host + ':' + str(int(port))


def _complete_proxy_values(values):
    """Match the working Windows launcher: one selected proxy for every client."""
    if not values:
        return {}
    selected = values.get('HTTPS_PROXY') or values.get('HTTP_PROXY') or values['ALL_PROXY']
    return {key: selected for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY')}


def parse_mac_system_proxy(output):
    values = _top_level_proxy_values(output)
    if any(values.get(key) == '1' for key in ('ProxyAutoConfigEnable', 'ProxyAutoDiscoveryEnable')):
        raise ValueError('PAC/自动发现规则不能转换为固定代理变量；请在当前代理客户端开启手动系统代理后重试。')
    result = {}
    for prefix, key, scheme in [('HTTP', 'HTTP_PROXY', 'http'), ('HTTPS', 'HTTPS_PROXY', 'http'), ('SOCKS', 'ALL_PROXY', 'socks5h')]:
        if values.get(prefix + 'Enable') == '1':
            result[key] = _proxy_url(values.get(prefix + 'Proxy', ''), values.get(prefix + 'Port', ''), scheme)
    return _complete_proxy_values(result)


def parse_windows_system_proxy(enabled, server, pac_url=''):
    if not enabled:
        if pac_url:
            raise ValueError('Windows 当前使用 PAC；请在当前代理客户端开启手动系统代理后重试。')
        return {}
    if not isinstance(server, str) or not server.strip():
        raise ValueError('Windows 系统代理已启用，但代理地址为空。')
    entries = {}
    if '=' in server:
        for part in server.split(';'):
            if not part.strip():
                continue
            if '=' not in part:
                raise ValueError('Windows 系统代理格式无效。')
            name, value = part.split('=', 1)
            entries[name.strip().lower()] = value.strip()
    else:
        entries = {'http': server.strip(), 'https': server.strip()}
    result = {}
    for name, key in [('http', 'HTTP_PROXY'), ('https', 'HTTPS_PROXY'), ('socks', 'ALL_PROXY')]:
        if name not in entries:
            continue
        value = entries[name]
        default_scheme = 'socks5h' if name == 'socks' else 'http'
        try:
            endpoint = urlsplit(value if '://' in value else default_scheme + '://' + value)
            if endpoint.scheme not in ('http', 'https', 'socks5', 'socks5h') or endpoint.username is not None or endpoint.password is not None or endpoint.path not in ('', '/') or endpoint.query or endpoint.fragment:
                raise ValueError('unsupported proxy URL')
            result[key] = _proxy_url(endpoint.hostname or '', str(endpoint.port or ''), endpoint.scheme)
        except ValueError as error:
            raise ValueError('Windows 系统代理地址无效或含不支持的认证信息。') from error
    if not result:
        raise ValueError('Windows 系统代理未提供 HTTP/HTTPS/SOCKS 地址。')
    return _complete_proxy_values(result)


def windows_system_proxy(registry=None):
    if registry is None:
        import winreg as registry
    try:
        with registry.OpenKey(registry.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Internet Settings') as key:
            def read(name, default):
                try:
                    return registry.QueryValueEx(key, name)[0]
                except FileNotFoundError:
                    return default
            return parse_windows_system_proxy(read('ProxyEnable', 0), read('ProxyServer', ''), read('AutoConfigURL', ''))
    except FileNotFoundError:
        return {}


def validate_proxy_endpoints(proxy):
    for url in sorted(set(proxy.values())):
        endpoint = urlsplit(url)
        try:
            with socket.create_connection((endpoint.hostname, endpoint.port), timeout=2):
                pass
        except OSError as error:
            raise ValueError('当前系统代理 ' + url + ' 无法连接；请检查代理客户端。未尝试其他客户端端口。') from error
    return proxy


def mac_system_proxy():
    completed = subprocess.run(['/usr/sbin/scutil', '--proxy'], capture_output=True, text=True, timeout=5, check=True)
    return validate_proxy_endpoints(parse_mac_system_proxy(completed.stdout))


def system_proxy_environment(platform=None):
    platform = platform or sys.platform
    if platform == 'darwin':
        return mac_system_proxy()
    if platform == 'win32':
        return validate_proxy_endpoints(windows_system_proxy())
    raise ValueError('系统代理启动目前支持 macOS 和 Windows。')


def mac_proxy_command(command, env):
    index = command.index('--args') if '--args' in command else len(command)
    arguments = []
    # Empty values also clear any old LaunchServices/launchctl proxy environment.
    for key in FORWARDED_KEYS:
        for name in (key, key.lower()):
            arguments.extend(['--env', name + '=' + env.get(name, '')])
    return command[:index] + arguments + command[index:]
