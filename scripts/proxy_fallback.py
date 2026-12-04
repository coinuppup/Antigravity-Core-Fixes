"""One-shot native-log fallback. No credentials, model calls or app bundle writes."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

from launch_environment import launch_environment
from runtime_policy import atomic_json

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / '.local' / 'proxy-fallback.json'
LOCK = ROOT / '.local' / 'launcher.lock'
WORKER_LOG = ROOT / '.local' / 'proxy-fallback.log'


def read_state():
    try:
        value = json.loads(STATE.read_text(encoding='utf-8'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


@contextmanager
def launcher_lock():
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    with LOCK.open('a+b') as handle:
        handle.seek(0)
        if not handle.read(1):
            handle.write(b'0')
            handle.flush()
        handle.seek(0)
        try:
            if sys.platform == 'win32':
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise ValueError('另一次反重力启动或代理切换正在进行，请稍后重试。') from error
        try:
            yield
        finally:
            handle.seek(0)
            if sys.platform == 'win32':
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def supersede_session():
    atomic_json(STATE, {'token': uuid.uuid4().hex, 'phase': 'manual-start'})


def log_paths(home=None, platform=None, environ=None):
    home = Path.home() if home is None else Path(home)
    platform = sys.platform if platform is None else platform
    environ = os.environ if environ is None else environ
    if platform == 'darwin':
        return [home / 'Library/Logs/Antigravity/language_server.log', home / 'Library/Application Support/Antigravity/logs/language_server.log']
    return [Path(environ.get('APPDATA', home / 'AppData/Roaming')) / 'Antigravity/logs/language_server.log', home / '.gemini/antigravity/logs/language_server.log']


class LogCursor:
    def __init__(self, path, snapshot=None):
        self.path = Path(path)
        self.snapshot = snapshot or self.capture()
        self.partial = b''

    def capture(self):
        try:
            with self.path.open('rb') as handle:
                stat = os.fstat(handle.fileno())
                head = hashlib.sha256(handle.read(256)).hexdigest()
            return {'identity': [stat.st_dev, stat.st_ino], 'offset': stat.st_size, 'head': head, 'prefixLength': min(256, stat.st_size)}
        except FileNotFoundError:
            return {'identity': None, 'offset': 0, 'head': None, 'prefixLength': 0}

    def lines(self):
        try:
            with self.path.open('rb') as handle:
                stat = os.fstat(handle.fileno())
                old = self.snapshot
                original_prefix = hashlib.sha256(handle.read(old['prefixLength'])).hexdigest()
                handle.seek(0)
                head = hashlib.sha256(handle.read(256)).hexdigest()
                identity = [stat.st_dev, stat.st_ino]
                reset = identity != old['identity'] or stat.st_size < old['offset'] or original_prefix != old['head']
                offset = 0 if reset else old['offset']
                if reset:
                    self.partial = b''
                handle.seek(offset)
                data = handle.read(1024 * 1024)
                self.snapshot = {'identity': identity, 'offset': handle.tell(), 'head': head, 'prefixLength': min(256, stat.st_size)}
            chunks = (self.partial + data).split(b'\n')
            self.partial = chunks.pop()
            return [line.decode('utf-8', errors='replace') for line in chunks]
        except FileNotFoundError:
            return []


def snapshot_logs():
    return {str(path): LogCursor(path).snapshot for path in log_paths()}


def application_pid(executable):
    if sys.platform == 'darwin':
        result = subprocess.run(['/bin/ps', '-axww', '-o', 'pid=,comm='], capture_output=True, text=True, check=True, timeout=5)
        for line in result.stdout.splitlines():
            row = line.strip().split(None, 1)
            if len(row) == 2 and row[1] == executable:
                return int(row[0])
        return None
    import ntpath
    powershell = ntpath.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    script = """Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" | Where-Object { $_.ExecutablePath -eq $env:AGCF_TARGET_APP -and $_.CommandLine -notmatch '--type=|--import=|--headless' } | Select-Object -First 1 -ExpandProperty ProcessId"""
    env = launch_environment()
    env['AGCF_TARGET_APP'] = executable
    result = subprocess.run([powershell, '-NoProfile', '-NonInteractive', '-Command', script], env=env, capture_output=True, text=True, check=True, timeout=8)
    return int(result.stdout.strip()) if result.stdout.strip().isdigit() else None


def pid_alive(pid):
    if type(pid) is not int or pid <= 0:
        return False
    if sys.platform == 'win32':
        import ctypes
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        kernel.GetExitCodeProcess.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_ulong)]
        handle = kernel.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            return bool(kernel.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def start_monitor(executable, logs):
    token = uuid.uuid4().hex
    atomic_json(STATE, {'token': token, 'phase': 'waiting', 'selectedClient': 'Veee', 'fallbackAttempted': False, 'executable': executable, 'logs': logs})
    options = {'creationflags': getattr(subprocess, 'DETACHED_PROCESS', 8) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 512)} if sys.platform == 'win32' else {'start_new_session': True}
    with WORKER_LOG.open('ab') as output:
        worker = subprocess.Popen([sys.executable, '-B', str(Path(__file__).resolve()), token], env=launch_environment(), stdin=subprocess.DEVNULL, stdout=output, stderr=output, **options)
    print('已启用本次启动的地区错误监测：Veee 失败后最多自动切换到 Clash 一次。')
    return worker.pid


def notify_switched():
    if sys.platform == 'darwin':
        subprocess.run(['/usr/bin/osascript', '-e', 'display notification "已自动切换到 Clash，请重试失败的请求。" with title "Antigravity Core Fixes"'], capture_output=True, timeout=5)


def update_current(token, **updates):
    for _ in range(20):
        if read_state().get('token') != token:
            return False
        try:
            with launcher_lock():
                state = read_state()
                if state.get('token') != token:
                    return False
                state.update(updates)
                atomic_json(STATE, state)
                return True
        except ValueError:
            time.sleep(0.1)
    return False


def watch(token, switch=None, pause=time.sleep):
    state = read_state()
    if state.get('token') != token or state.get('fallbackAttempted'):
        return
    cursors = [LogCursor(path, snapshot) for path, snapshot in state['logs'].items()]
    deadline = time.monotonic() + 25
    pid = None
    while time.monotonic() < deadline and read_state().get('token') == token:
        try:
            pid = application_pid(state['executable'])
        except (OSError, subprocess.SubprocessError) as error:
            update_current(token, phase='failed', error='无法读取官方进程：' + str(error))
            return
        if pid:
            break
        pause(0.5)
    if not pid:
        update_current(token, phase='failed', error='等待官方进程启动超时。')
        return
    if not update_current(token, pid=pid, phase='watching'):
        return
    initialized = False
    while read_state().get('token') == token and pid_alive(pid):
        for cursor in cursors:
            for line in cursor.lines():
                if 'initialized server successfully' in line or 'Auth succeeded' in line:
                    initialized = True
                if initialized and 'errorreport.go:' in line and ('User location is not supported' in line or ('FAILED_PRECONDITION' in line and 'location' in line.lower())):
                    if not update_current(token, phase='switching', fallbackAttempted=True, reason='native-location-rejection'):
                        return
                    print('检测到本次原生模型地区错误，准备切换到 Clash（仅一次）。', flush=True)
                    try:
                        if switch is None:
                            from manage_panel import fallback_to_clash
                            switch = fallback_to_clash
                        switch(token, pid)
                    except Exception as error:
                        current = read_state()
                        if current.get('token') == token:
                            update_current(token, phase='failed', error=str(error))
                        print('自动切换失败：' + str(error), flush=True)
                    else:
                        try:
                            notify_switched()
                        except (OSError, subprocess.SubprocessError):
                            pass
                    return
        pause(1)
    update_current(token, phase='stopped')


if __name__ == '__main__':
    watch(sys.argv[1])
