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


def select_client_proxy(listeners=None, probe=None):
    listeners = discover_listeners() if listeners is None else listeners
    probe = probe_endpoint if probe is None else probe
    # Select once at startup. A failing selected client never triggers fallback.
    for client in ('Veee', 'Clash'):
        candidates = [item for item in listeners if item.client == client]
        if not candidates:
            continue
        for scheme in ('http', 'socks5h'):
            for item in candidates:
                if probe(item, scheme):
                    host = '[' + item.host + ']' if ':' in item.host else item.host
                    return Selection(client, scheme + '://' + host + ':' + str(item.port))
        raise ValueError(client + ' 的代理无法连接 Google。请检查连接，或完全退出它并开启另一个客户端后重试；未自动切换客户端。')
    raise ValueError('未发现已开启的 Veee/Clash 代理监听。请开启其中一个并连接代理后重试；未猜测端口或直连。')
