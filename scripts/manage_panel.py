"""Install and manage the Windows/macOS Antigravity Core Fixes sidecar."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory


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
)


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


def installed():
    if DESTINATION.is_symlink() or DESTINATION.resolve() != PLUGINS.resolve() / PLUGIN_NAME:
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
    PLUGINS.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix='.core-fixes-panel-', dir=CONFIG_ROOT) as work:
        staging = Path(work) / 'new'
        backup = Path(work) / 'previous'
        shutil.copytree(SOURCE / 'plugin' / 'sidecars', staging / 'sidecars')
        shutil.copytree(SOURCE / 'core', staging / 'core')
        (staging / 'runtime').mkdir()
        shutil.copy2(SOURCE / 'plugin' / 'runtime' / 'navigation.cjs', staging / 'runtime' / 'navigation.cjs')
        shutil.copy2(SOURCE / 'plugin' / 'panel.json', staging / 'plugin.json')
        (staging / 'assets').mkdir()
        for asset in ASSETS:
            shutil.copy2(SOURCE / 'assets' / asset, staging / 'assets' / asset)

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
            save_config(config)
        except BaseException:
            if present:
                removed.rename(DESTINATION)
            raise


def launch():
    if sys.platform == 'win32':
        exe = Path(os.environ.get('LOCALAPPDATA', Path.home() / 'AppData' / 'Local')) / 'Programs' / 'Antigravity' / 'Antigravity.exe'
        options = {'creationflags': subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP}
    elif sys.platform == 'darwin':
        relative = Path('Antigravity.app/Contents/MacOS/Antigravity')
        candidates = [Path('/Applications') / relative, Path.home() / 'Applications' / relative]
        exe = next((candidate for candidate in candidates if candidate.is_file()), candidates[0])
        options = {'start_new_session': True}
    else:
        raise ValueError('This launcher supports Windows and macOS.')
    if not exe.is_file():
        raise ValueError(f'Antigravity executable not found: {exe}')
    env = dict(os.environ)
    env.pop('ELECTRON_RUN_AS_NODE', None)
    subprocess.Popen(
        [str(exe), '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1'],
        cwd=exe.parent, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, **options,
    )
    print('Started Antigravity with local renderer integration.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('install', 'enable', 'disable', 'uninstall', 'status', 'launch'))
    action = parser.parse_args().action
    try:
        if action == 'launch':
            launch()
            return 0
        if action == 'install':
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
        }, ensure_ascii=False, indent=2))
        if action != 'status':
            print('Restart Antigravity to reload the extension list.')
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
