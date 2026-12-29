"""User-plugin boundary inspection and removal of dormant Dashboard patch tools.

This module never writes to an official application, changes credentials, sends
model requests or disables existing native UI enhancements.
"""
import hashlib
import json
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile
from datetime import datetime, timezone


CORE_MODULES = (
    'desktop_compat.js', 'preview_helpers.js', 'office_router.js', 'agent_composer.js',
    'chat_enhancer.js', 'preview_workbench.js', 'cross_project_tree.js',
)

def read_object(path):
    value = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    if not isinstance(value, dict):
        raise ValueError('Expected a JSON object: ' + str(path))
    return value


def dashboard_paths(home=None, platform=None, environ=None):
    home = Path.home() if home is None else Path(home)
    platform = sys.platform if platform is None else platform
    environ = os.environ if environ is None else environ
    if platform == 'win32':
        local = Path(environ.get('LOCALAPPDATA', home / 'AppData/Local'))
    elif platform == 'darwin':
        local = home / 'Library/Application Support'
    else:
        raise ValueError('Supported platforms: macOS and Windows')
    return (home / '.gemini/config/plugins/antigravity-pulse',
            local / 'AntigravityPulse/settings.json',
            local / 'AntigravityPulse/preferences.json')


def regular_path(path, parent):
    """Do not follow a plugin-controlled link when backing up or changing files."""
    path, parent = Path(path), Path(parent)
    if parent.is_symlink():
        raise ValueError('Linked plugin/settings directory is unsupported: ' + str(parent))
    current = path
    while current != parent:
        if current.is_symlink():
            raise ValueError('Linked policy target is unsupported: ' + str(current))
        if current.parent == current:
            raise ValueError('Policy target is outside its directory')
        current = current.parent
    if path.exists() and not path.is_file():
        raise ValueError('Policy target must be a regular file: ' + str(path))


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            json.dump(value, file, ensure_ascii=False, indent=2)
            file.write('\n')
        except BaseException:
            file.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def dashboard_state(home=None, platform=None, environ=None, allow_readonly_links=False):
    plugin, settings, preferences = dashboard_paths(home, platform, environ)
    if not plugin.exists():
        return {'installed': False}
    def inspect_plugin_path(path):
        if allow_readonly_links:
            # Read-only audit supports a user-managed linked plugin root, but
            # individual paths must still resolve within that plugin tree.
            regular_path(path.resolve(), plugin.resolve())
        else:
            regular_path(path, plugin)
    inspect_plugin_path(plugin / 'plugin.json')
    manifest = read_object(plugin / 'plugin.json')
    if manifest.get('name') != 'antigravity-pulse':
        raise ValueError('Unexpected Dashboard identity')
    result = {'installed': True, 'version': manifest.get('version'),
              'rendererBridgeOfficialSupport': 'unconfirmed',
              'internalRpcOfficialSupport': 'unconfirmed'}
    inspect_plugin_path(plugin / 'compat/patch-loader.py')
    result['legacyPatchToolPresent'] = (plugin / 'compat/patch-loader.py').exists()
    for path, keys in ((settings, ('mode', 'autoConfigureLaunch')),
                       (preferences, ('hostUiLocalization', 'autoRelaunchDebug'))):
        regular_path(path, path.parent)
        saved = read_object(path) if path.exists() else {}
        result.update({key: saved.get(key) for key in keys})
    return result


def harden_dashboard(home=None, platform=None, environ=None):
    home = Path.home() if home is None else Path(home)
    plugin, settings, preferences = dashboard_paths(home, platform, environ)
    before = dashboard_state(home, platform, environ)
    if not before['installed']:
        return {'changed': False, 'dashboard': before}
    patch = plugin / 'compat/patch-loader.py'
    receipt = plugin / 'local-runtime-boundary.json'
    regular_path(receipt, plugin)
    saved_settings = read_object(settings) if settings.exists() else {}
    saved_preferences = read_object(preferences) if preferences.exists() else {}
    new_settings = {**saved_settings, 'mode': 'runtime', 'autoConfigureLaunch': False}
    new_preferences = {**saved_preferences, 'hostUiLocalization': False, 'autoRelaunchDebug': False}
    boundary = {'schemaVersion': 1, 'officialBundleWrites': False,
                'legacyPatchToolRemoved': True, 'rendererBridgeOfficialSupport': 'unconfirmed',
                'internalRpcOfficialSupport': 'unconfirmed', 'accountSafetyGuarantee': False,
                'reviewAgainAfterDashboardUpdate': True}
    changes = []
    if new_settings != saved_settings:
        changes.append((settings, new_settings))
    if new_preferences != saved_preferences:
        new_preferences['revision'] = int(saved_preferences.get('revision', 0)) + 1
        changes.append((preferences, new_preferences))
    if not receipt.exists() or read_object(receipt) != boundary:
        changes.append((receipt, boundary))
    # The user requires permanent removal of this obsolete tool: do not read,
    # back up or restore it, including when a later settings write fails.
    patch_removed = patch.exists()
    if patch_removed:
        patch.unlink()
    if not changes:
        return {'changed': patch_removed, 'patchToolDeleted': patch_removed,
                'dashboard': dashboard_state(home, platform, environ)}
    # Settings/receipt changes retain transaction recovery. The deleted patch
    # tool is deliberately excluded from both the backup and rollback targets.
    recovery_root = home / '.gemini/config/recovery'
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = recovery_root / ('dashboard-boundary-' + stamp)
    backup.mkdir(parents=True, mode=0o700)
    originals = []
    for index, (path, _) in enumerate(changes):
        previous = path.read_bytes() if path.exists() else None
        originals.append((path, previous))
        if previous is not None:
            (backup / (str(index) + '-' + path.name)).write_bytes(previous)
    atomic_json(backup / 'manifest.json', {'files': [str(path) for path, _ in originals]})
    try:
        for path, value in changes:
            atomic_json(path, value)
    except BaseException:
        for path, previous in reversed(originals):
            if previous is None:
                path.unlink(missing_ok=True)
            else:
                path.write_bytes(previous)
        raise
    return {'changed': True, 'patchToolDeleted': patch_removed, 'settingsBackup': str(backup),
            'dashboard': dashboard_state(home, platform, environ)}


def runtime_audit(source, destination, home=None, platform=None, environ=None):
    """Read only; never print proxy settings, environment or credential values."""
    source, destination = Path(source), Path(destination)
    policy = read_object(source / 'plugin/runtime-capabilities.json')
    pairs = [('runtime-capabilities.json', 'plugin/runtime-capabilities.json'),
             ('plugin.json', 'plugin/panel.json'),
             ('runtime/navigation.cjs', 'plugin/runtime/navigation.cjs'),
             ('sidecars/panel/sidecar.json', 'plugin/sidecars/panel/sidecar.json')]
    for name in CORE_MODULES:
        pairs.append(('core/' + name, 'core/' + name))
    for name in (
        'main.mjs', 'resources.mjs', 'files.mjs', 'preview-files.mjs', 'git-reader.mjs',
        'web-ui.mjs', 'pdf-documents.mjs', 'pdf-viewer.mjs', 'native-data.mjs', 'cdp.mjs',
        'latex-project.mjs', 'source-pdf.mjs', 'reader-settings.mjs', 'connection-settings.mjs',
        'research-api.mjs', 'research-client.js', 'research-pdf.js', 'research/pdf/synctex.mjs',
        'research/pdf/wordcount.mjs', 'workbench-adapter.js', 'research/workspace/app.js',
    ):
        pairs.append(('sidecars/panel/' + name, 'plugin/sidecars/panel/' + name))
    for resource in (source / 'assets/pdfjs').rglob('*'):
        if resource.is_file():
            relative = resource.relative_to(source).as_posix()
            pairs.append((relative, relative))
    def same(installed, reviewed):
        try:
            candidate, reviewed_path = destination / installed, source / reviewed
            if candidate.resolve() != reviewed_path.resolve():
                regular_path(candidate, destination)
            return hashlib.sha256((destination / installed).read_bytes()).digest() == hashlib.sha256((source / reviewed).read_bytes()).digest()
        except (OSError, ValueError):
            return False
    dashboard = dashboard_state(home, platform, environ, allow_readonly_links=True)
    cleanup_issues = []
    if dashboard.get('installed'):
        for key, expected in (('legacyPatchToolPresent', False), ('mode', 'runtime'),
                              ('autoConfigureLaunch', False), ('hostUiLocalization', False),
                              ('autoRelaunchDebug', False)):
            if dashboard.get(key) != expected:
                cleanup_issues.append(key)
    return {'readOnly': True, 'policy': policy, 'installed': destination.exists(),
            'installedMatchesReviewedSource': destination.exists() and all(same(a, b) for a, b in pairs),
            'dashboard': dashboard, 'dashboardCleanupIssues': cleanup_issues,
            'integrityNote': 'Installation policy is not a signature verification or an account-safety guarantee.'}
