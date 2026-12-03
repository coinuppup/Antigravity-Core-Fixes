import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import runtime_policy as policy


class DashboardBoundaryTests(unittest.TestCase):
    def fixture(self, home):
        plugin, settings, preferences = policy.dashboard_paths(home, 'darwin', {})
        (plugin / 'compat').mkdir(parents=True)
        (plugin / 'plugin.json').write_text(json.dumps({'name': 'antigravity-pulse', 'version': '1.0.10'}))
        (plugin / 'compat/patch-loader.py').write_text('legacy patch fixture')
        settings.parent.mkdir(parents=True)
        settings.write_text(json.dumps({'enabled': True, 'inline': True, 'mode': 'legacy', 'autoConfigureLaunch': True, 'customField': 42}))
        preferences.write_text(json.dumps({'hostUiLocalization': True, 'autoRelaunchDebug': True, 'revision': 4, 'themeMode': 'dark'}))
        return plugin, settings, preferences

    def test_hardening_preserves_ui_and_custom_preferences_without_touching_app(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            plugin, settings, preferences = self.fixture(home)
            app = home / 'Applications/Antigravity.app/Contents/Resources/app.asar'
            app.parent.mkdir(parents=True)
            app.write_bytes(b'official fixture')
            result = policy.harden_dashboard(home, 'darwin', {})
            self.assertTrue(result['changed'])
            self.assertFalse((plugin / 'compat/patch-loader.py').exists())
            saved = policy.read_object(settings)
            self.assertEqual((saved['enabled'], saved['inline'], saved['customField']), (True, True, 42))
            self.assertEqual(saved['mode'], 'runtime')
            prefs = policy.read_object(preferences)
            self.assertEqual(prefs['themeMode'], 'dark')
            self.assertEqual(prefs['revision'], 5)
            self.assertFalse(prefs['hostUiLocalization'])
            self.assertEqual(app.read_bytes(), b'official fixture')
            backup = Path(result['settingsBackup'])
            self.assertFalse(any('patch-loader' in p.name for p in backup.iterdir()))
            self.assertNotIn('legacy patch fixture', ''.join(p.read_text() for p in backup.iterdir()))
            self.assertTrue(result['patchToolDeleted'])
            self.assertFalse(policy.harden_dashboard(home, 'darwin', {})['changed'])

    def test_failed_write_restores_settings_but_never_restores_patch_tool(self):
        with tempfile.TemporaryDirectory() as temp:
            plugin, settings, preferences = self.fixture(Path(temp))
            before = settings.read_bytes(), preferences.read_bytes()
            original = policy.atomic_json
            def fail_receipt(path, value):
                if Path(path).name == 'local-runtime-boundary.json':
                    raise OSError('simulated disk failure')
                return original(path, value)
            with patch.object(policy, 'atomic_json', side_effect=fail_receipt):
                with self.assertRaises(OSError):
                    policy.harden_dashboard(Path(temp), 'darwin', {})
            self.assertFalse((plugin / 'compat/patch-loader.py').exists())
            self.assertEqual((settings.read_bytes(), preferences.read_bytes()), before)
            self.assertFalse((plugin / 'local-runtime-boundary.json').exists())

    def test_patch_only_cleanup_does_not_create_a_backup_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            plugin, _, _ = self.fixture(home)
            policy.harden_dashboard(home, 'darwin', {})
            recovery = home / '.gemini/config/recovery'
            before = set(recovery.iterdir())
            (plugin / 'compat/patch-loader.py').write_text('reintroduced legacy fixture')
            result = policy.harden_dashboard(home, 'darwin', {})
            self.assertTrue(result['patchToolDeleted'])
            self.assertFalse((plugin / 'compat/patch-loader.py').exists())
            self.assertEqual(set(recovery.iterdir()), before)

    def test_linked_patch_tool_is_rejected_before_any_write(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            plugin, settings, _ = self.fixture(home)
            before = settings.read_bytes()
            external = home / 'official-fixture'; external.write_text('untouched')
            loader = plugin / 'compat/patch-loader.py'; loader.unlink(); loader.symlink_to(external)
            with self.assertRaises(ValueError):
                policy.harden_dashboard(home, 'darwin', {})
            self.assertEqual(settings.read_bytes(), before)
            self.assertEqual(external.read_text(), 'untouched')
            self.assertFalse((home / '.gemini/config/recovery').exists())

    def test_windows_uses_local_appdata_including_spaces_and_unicode(self):
        home = Path('/fixture/张 三'); local = Path('/fixture/custom Local')
        plugin, settings, prefs = policy.dashboard_paths(home, 'win32', {'LOCALAPPDATA': str(local)})
        self.assertEqual(settings, local / 'AntigravityPulse/settings.json')
        self.assertEqual(prefs, local / 'AntigravityPulse/preferences.json')
        self.assertEqual(plugin, home / '.gemini/config/plugins/antigravity-pulse')

    def test_audit_is_read_only_and_does_not_disclose_unknown_settings(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            plugin, settings, _ = self.fixture(home)
            data = policy.read_object(settings); data['password'] = 'fixture-secret'; policy.atomic_json(settings, data)
            before = {str(f): f.read_bytes() for f in home.rglob('*') if f.is_file()}
            report = policy.runtime_audit(Path(__file__).resolve().parents[1], home / 'missing-plugin', home, 'darwin', {})
            after = {str(f): f.read_bytes() for f in home.rglob('*') if f.is_file()}
            self.assertEqual(before, after)
            self.assertTrue(report['dashboard']['legacyPatchToolPresent'])
            self.assertNotIn('fixture-secret', json.dumps(report))
            self.assertFalse(report['policy']['boundary']['accountSafetyGuarantee'])

    def test_absent_dashboard_is_not_installed_or_enabled(self):
        with tempfile.TemporaryDirectory() as temp:
            result = policy.harden_dashboard(Path(temp), 'darwin', {})
            self.assertFalse(result['changed'])
            self.assertEqual(list(Path(temp).iterdir()), [])


if __name__ == '__main__':
    unittest.main()
