"""User-configured research runtimes and generated plugin MCP registration."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import NamedTemporaryFile


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        json.dump(value, file, ensure_ascii=False, indent=2)
        file.write('\n')
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def settings_path(config_root=None):
    return Path(os.environ.get('AGCF_CONNECTION_SETTINGS') or (Path(config_root or Path.home() / '.gemini/config') / 'antigravity-core-fixes-connections.json'))


def read_settings(config_root=None):
    path = settings_path(config_root)
    if not path.exists():
        return {}
    value = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(value, dict):
        raise ValueError('连接设置需要是 JSON 对象。')
    return value


def runtime_environment(environ, settings=None):
    env = dict(environ)
    settings = read_settings() if settings is None else settings
    paths = []
    for name in ('nodeExecutable', 'npmExecutable', 'researchPythonExecutable'):
        value = settings.get(name, '')
        if value and Path(value).is_absolute():
            paths.append(str(Path(value).parent))
    paths += [str(Path.home() / 'tools/node/bin'), str(Path.home() / 'homebrew/bin'), '/opt/homebrew/bin', '/usr/local/bin']
    env['PATH'] = os.pathsep.join(dict.fromkeys([path for path in paths if Path(path).is_dir()] + env.get('PATH', os.defpath).split(os.pathsep)))
    if settings.get('researchPythonExecutable'):
        env['PDF_AI_PYTHON_BIN'] = settings['researchPythonExecutable']
    if settings.get('zoteroAttachments'):
        env['ZOTERO_STORAGE_DIR'] = settings['zoteroAttachments']
    return env


def prepare_settings(source, config_root):
    source, config_root = Path(source), Path(config_root)
    settings = read_settings(config_root)
    env = runtime_environment(os.environ, settings)
    if not settings_path(config_root).exists():
        runtime = source / '.local/antigravity-core-fixes-panel/runtime-settings.json'
        previous = json.loads(runtime.read_text(encoding='utf-8')) if runtime.exists() else {}
        settings = {
            'nodeExecutable': shutil.which('node', path=env['PATH']) or 'node',
            'npmExecutable': shutil.which('npm', path=env['PATH']) or 'npm',
            'researchPythonExecutable': previous.get('researchPythonExecutable', ''),
            'synctexExecutable': shutil.which('synctex', path=env['PATH']) or '',
            'zoteroAttachments': '',
            'mcpEnabled': True,
            'mcpCommand': '',
            'mcpArgs': ['./sidecars/panel/research-mcp.mjs'],
        }
        if not settings['synctexExecutable']:
            texlive = Path.home() / 'texlive'
            if texlive.exists():
                for year in sorted(texlive.iterdir(), reverse=True):
                    executable = year / 'bin/universal-darwin/synctex'
                    if executable.is_file():
                        settings['synctexExecutable'] = str(executable)
                        break
        atomic_json(settings_path(config_root), settings)
    return settings


def ensure_dependencies(panel, settings):
    panel = Path(panel)
    lock = panel / 'package-lock.json'
    if not lock.is_file():
        return
    digest = hashlib.sha256(lock.read_bytes()).hexdigest()
    receipt = panel / 'node_modules/.core-fixes-lock'
    if receipt.exists() and receipt.read_text().strip() == digest and (panel / 'node_modules/pdf-lib/package.json').is_file():
        return
    env = runtime_environment(os.environ, settings)
    npm = settings.get('npmExecutable') or shutil.which('npm', path=env['PATH'])
    if not npm:
        raise ValueError('未找到 npm，请在 Core Fixes 设置中填写 npm 可执行文件。')
    subprocess.run([npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], cwd=panel, env=env, check=True)
    receipt.write_text(digest + '\n', encoding='utf-8')


def mcp_configuration(settings):
    if not settings.get('mcpEnabled', True):
        return {'mcpServers': {}}
    args = list(settings.get('mcpArgs', ['./sidecars/panel/research-mcp.mjs']))
    if args and args[0] == './sidecars/panel/research-mcp.mjs':
        args[0] = str(Path.home() / '.gemini/config/plugins/antigravity-core-fixes-panel/sidecars/panel/research-mcp.mjs')
    return {'mcpServers': {'core_fixes_pdf': {
        'command': settings.get('mcpCommand') or settings.get('nodeExecutable') or 'node',
        'args': args,
    }}}


def mount_mcp(source, destination, settings, linked=False):
    source, destination = Path(source), Path(destination)
    if linked:
        generated = source / '.local/antigravity-core-fixes-panel/mcp_config.json'
        atomic_json(generated, mcp_configuration(settings))
        link = source / 'deploy/antigravity-core-fixes-panel/mcp_config.json'
        temporary = link.with_name('.mcp-link.tmp')
        temporary.unlink(missing_ok=True)
        try:
            temporary.symlink_to(os.path.relpath(generated, link.parent))
            os.replace(temporary, link)
        finally:
            temporary.unlink(missing_ok=True)
    else:
        atomic_json(destination / 'mcp_config.json', mcp_configuration(settings))
