"""Find running Veee/Clash proxy listeners without fixed ports or OS changes."""
from dataclasses import dataclass
import ipaddress
import json
import ntpath
import os
import re
import socket
import subprocess
import sys
import time

from launch_environment import launch_environment


@dataclass(frozen=True)
class Listener:
    client: str
    host: str
    port: int


@dataclass(frozen=True)
class Selection:
    client: str
    url: str

    def environment(self):
        return {key: self.url for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY')}


def client_name(executable):
    name = ntpath.basename(executable).lower()
    if name.endswith('.exe'):
        name = name[:-4]
    if name in ('veee', 'veeeservice', 'veee-service'):
        return 'Veee'
    if name in ('mihomo', 'verge-mihomo', 'clash', 'clash-meta') or re.fullmatch(r'clash-(?:win|windows|darwin|linux).*', name):
        return 'Clash'
    return None


def _loopback(host):
    host = host.strip('[]')
    if host in ('*', '0.0.0.0'):
        return '127.0.0.1'
    if host == '::':
        return '::1'
    try:
        return host if ipaddress.ip_address(host).is_loopback else None
    except ValueError:
        return None


def parse_macos_listeners(output, owners):
    result, owner = set(), None
    for line in output.splitlines():
        if line.startswith('p'):
            owner = owners.get(line[1:])
        elif line.startswith('n') and owner:
            host, separator, port = line[1:].rpartition(':')
            local = _loopback(host)
            if separator and local and port.isdigit() and 0 < int(port) < 65536:
                result.add(Listener(owner, local, int(port)))
    return sorted(result, key=lambda item: (item.client, item.port, item.host))


def discover_listeners(platform=None):
    platform = platform or sys.platform
    if platform == 'darwin':
        processes = subprocess.run(['/bin/ps', '-axo', 'pid=,comm='], capture_output=True, text=True, check=True, timeout=8)
        owners = {}
        for line in processes.stdout.splitlines():
            row = line.strip().split(None, 1)
            if len(row) == 2:
                client = client_name(row[1])
                if client:
                    owners[row[0]] = client
        if not owners:
            return []
        result = subprocess.run(['/usr/sbin/lsof', '-nP', '-a', '-p', ','.join(owners), '-iTCP', '-sTCP:LISTEN', '-Fpn'], capture_output=True, text=True, timeout=8)
        if result.returncode not in (0, 1):
            raise ValueError('无法查询代理客户端监听端口；未猜测端口。')
        return parse_macos_listeners(result.stdout, owners)
    if platform == 'win32':
        powershell = ntpath.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        script = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$owners = @{}
Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'veee|mihomo|clash' } | ForEach-Object {
    $owners[[int]$_.ProcessId] = $_.Name
}
$results = @()
if ($owners.Count -gt 0) {
    $results = @(Get-NetTCPConnection -State Listen | Where-Object { $owners.ContainsKey([int]$_.OwningProcess) } | ForEach-Object {
        @{ executable = $owners[[int]$_.OwningProcess]; host = $_.LocalAddress; port = $_.LocalPort }
    })
}
ConvertTo-Json -InputObject $results -Compress
"""
        result = subprocess.run([powershell, '-NoProfile', '-NonInteractive', '-Command', script], capture_output=True, text=True, encoding='utf-8-sig', check=True, timeout=20)
        listeners = set()
        for row in json.loads(result.stdout or '[]'):
            client, host = client_name(row['executable']), _loopback(row['host'])
            port = int(row['port'])
            if client and host and 0 < port < 65536:
                listeners.add(Listener(client, host, port))
        return sorted(listeners, key=lambda item: (item.client, item.port, item.host))
    raise ValueError('客户端代理识别支持 macOS 和 Windows。')


def _read_exact(connection, length):
    result = b''
    while len(result) < length:
        chunk = connection.recv(length - len(result))
        if not chunk:
            raise OSError('proxy closed connection')
        result += chunk
    return result


def probe_endpoint(listener, scheme):
    """Test a credential-free tunnel to Google, not account/model eligibility."""
    try:
        with socket.create_connection((listener.host, listener.port), timeout=2) as connection:
            connection.settimeout(3)
            if scheme == 'http':
                connection.sendall(b'CONNECT oauth2.googleapis.com:443 HTTP/1.1\r\nHost: oauth2.googleapis.com:443\r\n\r\n')
                header = b''
                while b'\n' not in header and len(header) < 1024:
                    data = connection.recv(1024)
                    if not data:
                        return False
                    header += data
                return re.match(br'HTTP/1\.[01] 200(?:\s|$)', header) is not None
            connection.sendall(b'\x05\x01\x00')
            if _read_exact(connection, 2) != b'\x05\x00':
                return False
            target = b'oauth2.googleapis.com'
            connection.sendall(b'\x05\x01\x00\x03' + bytes([len(target)]) + target + (443).to_bytes(2, 'big'))
            return _read_exact(connection, 2) == b'\x05\x00'
    except OSError:
        return False


GOOGLE_ENDPOINTS = (
    'https://oauth2.googleapis.com/',
    'https://www.googleapis.com/',
    'https://daily-cloudcode-pa.googleapis.com/',
)


def check_google_endpoints(selection):
    """Verify TLS and HTTP reachability before app startup, without credentials."""
    curl = ntpath.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'curl.exe') if sys.platform == 'win32' else '/usr/bin/curl'
    environment = launch_environment()
    for endpoint in GOOGLE_ENDPOINTS:
        for attempt in range(2):
            command = [curl, '--disable', '--head', '--silent', '--show-error',
                       '--connect-timeout', '6', '--max-time', '12',
                       '--noproxy', 'localhost,127.0.0.1,::1',
                       '--proxy', selection.url, '--output', os.devnull,
                       '--write-out', '%{http_code}', endpoint]
            try:
                result = subprocess.run(command, env=environment, capture_output=True, text=True, timeout=15)
                status = int(result.stdout.strip()) if result.stdout.strip().isdigit() else 0
                healthy = result.returncode == 0 and 200 <= status < 500 and status not in (403, 407)
                detail = 'curl=' + str(result.returncode) + ' HTTP=' + str(status)
            except FileNotFoundError as error:
                raise ValueError('未找到系统 curl，无法完成 HTTPS 检查；未启动反重力。') from error
            except (OSError, subprocess.SubprocessError):
                healthy, detail = False, '请求失败或超时'
            print('Google HTTPS 检查 ' + endpoint.split('/')[2] + '：' + detail, flush=True)
            if healthy:
                break
            if attempt == 0:
                print('连接检查未通过，300ms 后重试一次。', flush=True)
                time.sleep(0.3)
        else:
            return False
    print('Google HTTPS 连通检查通过；此结果不等于账号或模型生成资格检查。', flush=True)
    return True


def select_client_proxy(listeners=None, probe=None, health=None, clients=('Veee', 'Clash')):
    listeners = discover_listeners() if listeners is None else listeners
    probe = probe_endpoint if probe is None else probe
    health = check_google_endpoints if health is None else health
    # Select once at startup. A failing selected client never triggers fallback.
    for client in clients:
        candidates = [item for item in listeners if item.client == client]
        if not candidates:
            continue
        for scheme in ('http', 'socks5h'):
            for item in candidates:
                if probe(item, scheme):
                    host = '[' + item.host + ']' if ':' in item.host else item.host
                    selected = Selection(client, scheme + '://' + host + ':' + str(item.port))
                    print('检测代理：' + client + ' ' + selected.url, flush=True)
                    if health(selected):
                        return selected
        raise ValueError(client + ' 的代理未通过 Google HTTPS 连接检查。请检查连接，或完全退出它并开启另一个客户端后重试；未自动切换客户端，未启动反重力。')
    raise ValueError('未发现已开启的 Veee/Clash 代理监听。请开启其中一个并连接代理后重试；未猜测端口或直连。')


def ensure_clash_running():
    """Open an already installed Clash only when no core listener is available."""
    if any(item.client == 'Clash' for item in discover_listeners()):
        return
    from pathlib import Path
    if sys.platform == 'darwin':
        candidates = [Path('/Applications/Clash Verge.app'), Path.home() / 'Applications/Clash Verge.app']
        app = next((path for path in candidates if path.is_dir()), None)
        if app is None:
            raise ValueError('未找到已安装的 Clash Verge，请先打开 Clash 后重试。')
        subprocess.run(['/usr/bin/open', '-g', '-a', str(app)], check=True, timeout=10)
    else:
        bases = [os.environ.get('LOCALAPPDATA', ''), os.environ.get('ProgramFiles', ''), os.environ.get('ProgramFiles(x86)', '')]
        candidates = [Path(base) / folder / 'clash-verge.exe' for base in bases if base for folder in ('Programs/Clash Verge', 'Programs/ClashVerge', 'Clash Verge', 'ClashVerge')]
        app = next((path for path in candidates if path.is_file()), None)
        if app is None:
            raise ValueError('未找到已安装的 Clash Verge，请先打开 Clash 后重试。')
        subprocess.Popen([str(app)], env=launch_environment(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(20):
        if any(item.client == 'Clash' for item in discover_listeners()):
            return
        time.sleep(0.5)
    raise ValueError('Clash 代理尚未就绪；请在 Clash 中连接节点后重试。')
