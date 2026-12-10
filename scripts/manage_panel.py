"""Install and manage the Windows/macOS Antigravity Core Fixes sidecar."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from launch_environment import launch_environment, system_proxy_environment, mac_proxy_command
from runtime_policy import runtime_audit, harden_dashboard
from proxy_clients import Selection, select_client_proxy, ensure_clash_running
import proxy_fallback
from tempfile import NamedTemporaryFile, TemporaryDirectory
from runtime_connections import prepare_settings, ensure_dependencies, mount_mcp, runtime_environment, settings_path


SOURCE = Path(__file__).resolve().parents[1]
PLUGIN_NAME = 'antigravity-core-fixes-panel'
CONFIG_ROOT = Path.home() / '.gemini' / 'config'
CONFIG = CONFIG_ROOT / 'config.json'
PLUGINS = CONFIG_ROOT / 'plugins'
DESTINATION = PLUGINS / PLUGIN_NAME
ASSETS = (
    'docx-preview.min.js',
    'jszip.min.js',
    'PptxViewJS.min.js',
    'xlsx.full.min.js',
    'chart.umd.min.js',
    'Chart.js.LICENSE.md',
    'licenses/antigravity-file-preview-MIT.txt',
)
CORE_MODULES = ('desktop_compat.js', 'preview_helpers.js', 'office_router.js', 'chat_enhancer.js', 'preview_workbench.js', 'cross_project_tree.js')


def read_json(path):
    with path.open(encoding='utf-8-sig') as file:
        data = json.load(file)
    if not isinstance(data, dict):
        raise ValueError(f'Expected a JSON object in {path}')
    return data


def current_config():
    config = read_json(CONFIG) if CONFIG.exists() else {}
    plugins = config.setdefault('plugins', {})
    if not isinstance(plugins, dict) or not isinstance(plugins.get(PLUGIN_NAME, {}), dict):
        raise ValueError(f'Unexpected plugin configuration in {CONFIG}')
    return config


def save_config(config):
    CONFIG_ROOT.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=CONFIG_ROOT, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(config, file, ensure_ascii=False, indent=2)
            file.write('\n')
        except BaseException:
            file.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, CONFIG)
    finally:
        temporary.unlink(missing_ok=True)


def managed_source_link():
    expected = (SOURCE / 'deploy' / PLUGIN_NAME).resolve()
    return DESTINATION.is_symlink() and DESTINATION.resolve() == expected


def installed():
    if not managed_source_link() and (DESTINATION.is_symlink() or DESTINATION.resolve() != PLUGINS.resolve() / PLUGIN_NAME):
        raise ValueError(f'Plugin directory redirects elsewhere: {DESTINATION}')
    if not DESTINATION.exists():
        return False
    manifest = DESTINATION / 'plugin.json'
    if not manifest.is_file() or read_json(manifest).get('name') != PLUGIN_NAME:
        raise ValueError(f'Directory belongs to another installation: {DESTINATION}')
    return True


def install():
    replace = installed()
    current_config()
    connections = prepare_settings(SOURCE, CONFIG_ROOT)
    if managed_source_link():
        # Preserve the single reviewed source tree instead of restoring copies.
        settings = SOURCE / '.local' / PLUGIN_NAME / 'runtime-settings.json'
        if not settings.exists():
            settings.parent.mkdir(parents=True, exist_ok=True)
            settings.write_text(json.dumps({'pythonExecutable': sys.executable}, ensure_ascii=False), encoding='utf-8')
        research_panel = SOURCE / 'plugin' / 'sidecars' / 'panel'
        ensure_dependencies(research_panel, connections)
        mount_mcp(SOURCE, DESTINATION, connections, linked=True)
        set_enabled(True)
        return
    PLUGINS.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='.core-fixes-panel-', dir=CONFIG_ROOT) as work:
        staging = Path(work) / 'new'
        backup = Path(work) / 'previous'
        shutil.copytree(SOURCE / 'plugin' / 'sidecars', staging / 'sidecars')
        (staging / 'core').mkdir()
        for module in CORE_MODULES:
            shutil.copy2(SOURCE / 'core' / module, staging / 'core' / module)
        (staging / 'runtime').mkdir()
        shutil.copy2(SOURCE / 'plugin' / 'runtime' / 'navigation.cjs', staging / 'runtime' / 'navigation.cjs')
        shutil.copy2(SOURCE / 'plugin' / 'panel.json', staging / 'plugin.json')
        shutil.copy2(SOURCE / 'plugin' / 'mcp_config.json', staging / 'mcp_config.json')
        research_panel = staging / 'sidecars' / 'panel'
        ensure_dependencies(research_panel, connections)
        mount_mcp(SOURCE, staging, connections)
        shutil.copy2(SOURCE / 'plugin' / 'runtime-capabilities.json', staging / 'runtime-capabilities.json')
        shutil.copy2(SOURCE / 'plugin' / 'README.md', staging / 'README.md')
        (staging / 'runtime-settings.json').write_text(json.dumps({'pythonExecutable': sys.executable}, ensure_ascii=False), encoding='utf-8')
        (staging / 'assets').mkdir()
        for asset in ASSETS:
            (staging / 'assets' / asset).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(SOURCE / 'assets' / asset, staging / 'assets' / asset)

        shutil.copytree(SOURCE / 'assets' / 'pdfjs', staging / 'assets' / 'pdfjs')
        shutil.copytree(SOURCE / 'assets' / 'native-pdfjs-5.3.93', staging / 'assets' / 'native-pdfjs-5.3.93')

        if replace:
            DESTINATION.rename(backup)
        moved = False
        try:
            staging.rename(DESTINATION)
            moved = True
            set_enabled(True)
        except BaseException:
            if moved:
                DESTINATION.rename(staging)
            if replace:
                backup.rename(DESTINATION)
            raise


def set_enabled(enabled):
    if not installed():
        raise ValueError('Install Core Fixes before changing its state.')
    config = current_config()
    config['plugins'].setdefault(PLUGIN_NAME, {})['enabled'] = enabled
    config.setdefault('sidecars', {}).setdefault(PLUGIN_NAME + '/panel', {})['enabled'] = enabled
    # Never load the old Inspector/preload runtime at the same time.
    if enabled:
        config['plugins'].setdefault('antigravity-core-fixes', {})['enabled'] = False
        config['sidecars'].setdefault('antigravity-core-fixes/panel', {})['enabled'] = False
    save_config(config)


def uninstall():
    present = installed()
    config = current_config()
    if not present and PLUGIN_NAME not in config['plugins']:
        return
    with TemporaryDirectory(prefix='.core-fixes-panel-', dir=CONFIG_ROOT) as work:
        removed = Path(work) / PLUGIN_NAME
        if present:
            DESTINATION.rename(removed)
        try:
            config['plugins'].pop(PLUGIN_NAME, None)
            config.get('sidecars', {}).pop(PLUGIN_NAME + '/panel', None)
            save_config(config)
        except BaseException:
            if present:
                removed.rename(DESTINATION)
            raise


def launch_command(platform=None, environ=None, home=None, bridge=True):
    platform = platform or sys.platform
    environ = os.environ if environ is None else environ
    home = Path.home() if home is None else Path(home)
    flags = ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'] if bridge else []
    if platform == 'win32':
        import ntpath
        candidates = [ntpath.join(environ['LOCALAPPDATA'], 'Programs', 'Antigravity', 'Antigravity.exe')] if environ.get('LOCALAPPDATA') else []
        candidates += [ntpath.join(environ[key], 'Antigravity', 'Antigravity.exe') for key in ('ProgramFiles', 'ProgramFiles(x86)') if environ.get(key)]
        exe = next((candidate for candidate in candidates if Path(candidate).is_file()), None)
        if not exe:
            raise ValueError('Antigravity.exe not found. Install the official application first.')
        return [exe, *flags]
    if platform == 'darwin':
        candidates = [Path('/Applications/Antigravity.app'), home / 'Applications/Antigravity.app']
        app = next((candidate for candidate in candidates if (candidate / 'Contents/MacOS/Antigravity').is_file()), None)
        if not app:
            raise ValueError('Antigravity.app not found. Install the official application first.')
        # LaunchServices retains the official bundle identity and icon.
        return ['/usr/bin/open', '-a', str(app), *(['--args', *flags] if flags else [])]
    raise ValueError('This launcher supports Windows and macOS.')


def _quit_windows(executable):
    import ntpath
    # Pass the path as data, never interpolate it into PowerShell source.
    powershell = ntpath.join(os.environ.get('SystemRoot', r'C:\Windows'), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    script = r"""
$ErrorActionPreference = 'Stop'
function Current-App {
    @(Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:AGCF_TARGET_APP })
}
$processes = Current-App
foreach ($process in $processes) {
    if ($process.MainWindowHandle -ne 0) { [void]$process.CloseMainWindow() }
}
$deadline = [DateTime]::UtcNow.AddSeconds(30)
while ((Current-App).Count -gt 0) {
    if ([DateTime]::UtcNow -ge $deadline) {
        throw 'Antigravity has not quit. Save your work and quit normally, then retry. No process was killed.'
    }
    Start-Sleep -Milliseconds 250
}
"""
    env = launch_environment()
    env['AGCF_TARGET_APP'] = executable
    subprocess.run([powershell, '-NoProfile', '-NonInteractive', '-Command', script], env=env, check=True, timeout=40)


def _choose_proxy(system_proxy=False, client_proxy=False, auto_clash=False):
    if client_proxy:
        try:
            selected = select_client_proxy()
        except ValueError:
            if not auto_clash:
                raise
            print('首选代理连接检查失败，正在准备 Clash。', flush=True)
            ensure_clash_running()
            selected = select_client_proxy(clients=('Clash',))
        print('本次选择 ' + selected.client + '：' + selected.url, flush=True)
        if auto_clash and selected.client == 'Veee':
            print('模型返回地区 HTTP 400 时，将正常重启并自动切到 Clash 一次；不会重发请求。', flush=True)
        elif not auto_clash:
            print('如出现 HTTP 400 地区限制，请手动退出当前代理、开启另一个客户端，再运行本入口。', flush=True)
        return selected
    proxy = system_proxy_environment() if system_proxy else None
    return Selection('系统代理', proxy['HTTPS_PROXY']) if proxy else None


def _selected_proxy(system_proxy=False, client_proxy=False):
    selected = _choose_proxy(system_proxy, client_proxy)
    return selected.environment() if selected else None


def restart(system_proxy=False, client_proxy=False, auto_clash=False, _prepared_selection=None, _fallback_token=None):
    with proxy_fallback.launcher_lock():
        return _restart_locked(system_proxy, client_proxy, auto_clash, _prepared_selection, _fallback_token)


def _restart_locked(system_proxy=False, client_proxy=False, auto_clash=False, _prepared_selection=None, _fallback_token=None):
    command = launch_command()
    selected = _prepared_selection or _choose_proxy(system_proxy, client_proxy, auto_clash)
    if _fallback_token:
        current = proxy_fallback.read_state()
        if current.get('token') != _fallback_token or not proxy_fallback.pid_alive(current.get('pid', 0)):
            raise ValueError('旧启动会话已经结束，已取消自动重启。')
    else:
        proxy_fallback.supersede_session()
    if sys.platform == 'win32':
        _quit_windows(command[0])
        executable = command[0]
    elif sys.platform == 'darwin':
        executable = str(Path(command[2]) / 'Contents/MacOS/Antigravity')
        def running():
            result = subprocess.run(['/bin/ps', '-axo', 'pid=,args='], capture_output=True, text=True, check=True)
            commands = [line.strip().split(None, 1)[1] for line in result.stdout.splitlines() if len(line.strip().split(None, 1)) == 2]
            return any(value == executable or value.startswith(executable + ' ') for value in commands)
        if running():
            subprocess.run(['/usr/bin/osascript', '-e', 'tell application id "com.google.antigravity" to quit'], check=True, timeout=35)
            deadline = time.monotonic() + 30
            while running():
                if time.monotonic() >= deadline:
                    raise ValueError('Antigravity has not quit. Save/finish pending work and retry; no process was killed.')
                time.sleep(0.5)
    else:
        raise ValueError('Automatic restart supports macOS and Windows only.')
    logs = proxy_fallback.snapshot_logs() if auto_clash and selected and selected.client == 'Veee' else None
    launch(system_proxy=system_proxy, client_proxy=client_proxy, _prepared_proxy=selected.environment() if selected else {})
    if logs is not None:
        proxy_fallback.start_monitor(executable, logs)


def fallback_to_clash(token, pid):
    ensure_clash_running()
    selected = select_client_proxy(clients=('Clash',))
    restart(client_proxy=True, _prepared_selection=selected, _fallback_token=token)
    deadline = time.monotonic() + 15
    new_pid = None
    while time.monotonic() < deadline and proxy_fallback.read_state().get('token') == token:
        new_pid = proxy_fallback.application_pid(proxy_fallback.read_state()['executable'])
        if new_pid and new_pid != pid:
            break
        time.sleep(0.5)
    if not new_pid or new_pid == pid:
        raise ValueError('未确认反重力的新进程，请检查应用启动状态；不会继续自动重启。')
    with proxy_fallback.launcher_lock():
        state = proxy_fallback.read_state()
        if state.get('token') == token:
            state.update(phase='switched', selectedClient='Clash', proxy=selected.url, fallbackAttempted=True, previousPid=pid, pid=new_pid)
            proxy_fallback.atomic_json(proxy_fallback.STATE, state)
    print('已自动切换到 Clash，请重试失败的请求。', flush=True)


def launch(bridge=True, system_proxy=False, client_proxy=False, _prepared_proxy=None):
    command = launch_command(bridge=bridge)
    options = {'creationflags': getattr(subprocess, 'DETACHED_PROCESS', 8) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 512)} if sys.platform == 'win32' else {'start_new_session': True}
    proxy = _prepared_proxy if _prepared_proxy is not None else _selected_proxy(system_proxy, client_proxy)
    env = launch_environment(proxy=proxy)
    if env.get('PATH') and settings_path().is_file():
        env = runtime_environment(env)
        if sys.platform == 'darwin':
            index = command.index('--args') if '--args' in command else len(command)
            forwarded = []
            for key in ('PATH', 'PDF_AI_PYTHON_BIN', 'ZOTERO_STORAGE_DIR'):
                if env.get(key):
                    forwarded += ['--env', key + '=' + env[key]]
            command = command[:index] + forwarded + command[index:]
    if (system_proxy or client_proxy) and sys.platform == 'darwin':
        command = mac_proxy_command(command, env)
    subprocess.Popen(
        command,
        env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, **options,
    )
    print('已提交官方应用启动请求；未改写安装包或接管登录。')
    if proxy:
        for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'):
            if key in proxy:
                print(key + '=' + proxy[key])
    else:
        print('系统未配置手动代理，使用现有系统网络路由。' if system_proxy else '本次未传入代理环境变量。')
    if not bridge:
        return
    print('代理环境仅对新进程生效；更换代理后请使用增强入口正常重启。')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('remount', 'install', 'enable', 'disable', 'uninstall', 'status', 'audit', 'harden-dashboard', 'launch', 'launch-native', 'restart', 'check-proxy'))
    network = parser.add_mutually_exclusive_group()
    network.add_argument('--client-proxy', action='store_true', help='识别 Veee/Clash 代理并优先 Veee；配合 --auto-clash 启用单次回退')
    network.add_argument('--system-proxy', action='store_true', help='为本次 macOS/Windows 启动沿用当前系统 HTTP/HTTPS/SOCKS 代理；不改系统和账号配置')
    parser.add_argument('--auto-clash', action='store_true', help='Veee 连接失败或本次模型出现地区错误时，最多自动切到 Clash 一次')
    arguments = parser.parse_args()
    action = arguments.action
    if arguments.auto_clash and (action != 'restart' or not arguments.client_proxy):
        parser.error('--auto-clash 需要 restart --client-proxy。')
    if (arguments.system_proxy or arguments.client_proxy) and action not in ('restart', 'launch', 'launch-native', 'check-proxy'):
        parser.error('代理选项仅用于启动、重启或 check-proxy。')
    try:
        if action == 'check-proxy':
            proxy = _selected_proxy(system_proxy=arguments.system_proxy, client_proxy=not arguments.system_proxy)
            print(json.dumps(proxy, ensure_ascii=False, indent=2))
            return 0
        if action == 'audit':
            print(json.dumps(runtime_audit(SOURCE, DESTINATION), ensure_ascii=False, indent=2))
            return 0
        if action == 'harden-dashboard':
            print(json.dumps(harden_dashboard(), ensure_ascii=False, indent=2))
            return 0
        if action == 'restart':
            restart(system_proxy=arguments.system_proxy, client_proxy=arguments.client_proxy, auto_clash=arguments.auto_clash)
            return 0
        if action in ('launch', 'launch-native'):
            launch(bridge=action == 'launch', system_proxy=arguments.system_proxy, client_proxy=arguments.client_proxy)
            return 0
        if action in ('install', 'remount'):
            install()
        elif action == 'uninstall':
            uninstall()
        elif action in ('enable', 'disable'):
            set_enabled(action == 'enable')
        present = installed()
        entry = current_config()['plugins'].get(PLUGIN_NAME, {})
        print(json.dumps({
            'installed': present,
            'enabled': present and entry.get('enabled', True),
            'directory': str(DESTINATION),
            'runtime': 'loopback renderer bridge',
            'nativePdf': True,
            'nativeMarkdown': True,
            'officialRendererBridgeSupport': 'unconfirmed',
            'accountSafetyGuarantee': False,
        }, ensure_ascii=False, indent=2))
        if action != 'status':
            print('Restart Antigravity to reload the extension list.')
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
