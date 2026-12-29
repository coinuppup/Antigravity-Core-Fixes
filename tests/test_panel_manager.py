import importlib.util
from contextlib import nullcontext
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
spec=importlib.util.spec_from_file_location('panel',Path(__file__).resolve().parents[1]/'scripts/manage_panel.py')
panel=importlib.util.module_from_spec(spec);spec.loader.exec_module(panel)
class LaunchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        for key, value in [('STATE', root / 'session.json'), ('LOCK', root / 'launch.lock'), ('WORKER_LOG', root / 'worker.log')]:
            patcher = patch.object(panel.proxy_fallback, key, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = patch.object(panel.proxy_fallback, 'launcher_lock', side_effect=lambda: nullcontext())
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_mac_uses_original_bundle_without_inspector(self):
        with patch.object(panel.Path,'is_file',return_value=True):
            command=panel.launch_command('darwin')
        self.assertEqual(command[:3],['/usr/bin/open','-a','/Applications/Antigravity.app'])
        self.assertIn('--remote-debugging-address=127.0.0.1',command)
        self.assertNotIn('--inspect-brk=0',command)
    def test_windows_paths_with_spaces_and_unicode(self):
        expected=r'C:\Users\张 三\AppData\Local\Programs\Antigravity\Antigravity.exe'
        with patch.object(panel.Path,'is_file',return_value=True):
            command=panel.launch_command('win32',{'LOCALAPPDATA':r'C:\Users\张 三\AppData\Local'})
        self.assertEqual(command[0],expected)
        self.assertEqual(command[1:],['--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'])
    def test_native_launch_has_no_debug_flags(self):
        with patch.object(panel.Path,'is_file',return_value=True):
            self.assertEqual(panel.launch_command('darwin',bridge=False),['/usr/bin/open','-a','/Applications/Antigravity.app'])
    def test_mac_launch_has_no_proxy_env_arguments_or_inherited_proxy(self):
        with patch.object(panel, 'launch_command', return_value=['/usr/bin/open', '-a', '/Applications/Antigravity.app', '--args', '--remote-debugging-port=0']), \
             patch.dict(panel.os.environ, {'HTTPS_PROXY': 'http://old:7897', 'http_proxy': 'http://old:8080', 'NO_PROXY': '*'}, clear=True), \
             patch.object(panel.subprocess, 'Popen') as spawn:
            panel.launch()
        args, kwargs = spawn.call_args
        self.assertNotIn('--env', args[0])
        self.assertIn('--remote-debugging-port=0', args[0])
        self.assertEqual(kwargs['env'], {})

    def test_explicit_mac_system_proxy_reaches_launchservices_and_child(self):
        command = ['/usr/bin/open', '-a', '/Applications/Antigravity.app', '--args', '--remote-debugging-port=0']
        with patch.object(panel.sys, 'platform', 'darwin'), \
             patch.object(panel, 'launch_command', return_value=command), \
             patch.object(panel, 'system_proxy_environment', return_value={'HTTPS_PROXY': 'http://127.0.0.1:15236'}), \
             patch.dict(panel.os.environ, {'HTTPS_PROXY': 'http://stale:7897'}, clear=True), \
             patch.object(panel.subprocess, 'Popen') as spawn:
            panel.launch(system_proxy=True)
        args, kwargs = spawn.call_args
        self.assertIn('HTTPS_PROXY=http://127.0.0.1:15236', args[0])
        self.assertLess(args[0].index('--env'), args[0].index('--args'))
        self.assertEqual(kwargs['env']['HTTPS_PROXY'], 'http://127.0.0.1:15236')
        self.assertEqual(kwargs['env']['NO_PROXY'], 'localhost,127.0.0.1,::1')

    def test_proxy_failure_does_not_quit_or_launch_the_running_app(self):
        with patch.object(panel.sys, 'platform', 'darwin'), \
             patch.object(panel, 'system_proxy_environment', side_effect=ValueError('dead proxy')), \
             patch.object(panel.subprocess, 'run') as run, \
             patch.object(panel.subprocess, 'Popen') as spawn:
            with self.assertRaises(ValueError):
                panel.restart(system_proxy=True)
        run.assert_not_called()
        spawn.assert_not_called()

    def test_windows_launch_receives_full_proxy_environment_without_macos_arguments(self):
        proxy = {'HTTP_PROXY': 'http://127.0.0.1:7897', 'HTTPS_PROXY': 'http://127.0.0.1:7897', 'ALL_PROXY': 'http://127.0.0.1:7897'}
        with patch.object(panel.sys, 'platform', 'win32'), \
             patch.object(panel, 'launch_command', return_value=[r'C:\Apps\张 三\Antigravity.exe', '--remote-debugging-port=0']), \
             patch.object(panel, 'system_proxy_environment', return_value=proxy), \
             patch.object(panel.subprocess, 'Popen') as spawn:
            panel.launch(system_proxy=True)
        argv = spawn.call_args.args[0]
        env = spawn.call_args.kwargs['env']
        self.assertNotIn('--env', argv)
        self.assertIn('--remote-debugging-port=0', argv)
        self.assertEqual(env['ALL_PROXY'], proxy['ALL_PROXY'])
        self.assertEqual(env['https_proxy'], proxy['HTTPS_PROXY'])
        self.assertEqual(env['NO_PROXY'], 'localhost,127.0.0.1,::1')

    def test_windows_quit_passes_unicode_executable_as_data_and_never_force_kills(self):
        executable = r'C:\Users\张 三\Antigravity.exe'
        with patch.object(panel.subprocess, 'run') as run:
            panel._quit_windows(executable)
        args, kwargs = run.call_args
        self.assertEqual(kwargs['env']['AGCF_TARGET_APP'], executable)
        self.assertNotIn(executable, args[0][-1])
        self.assertIn('CloseMainWindow()', args[0][-1])
        self.assertNotIn('Stop-Process', args[0][-1])
        self.assertNotIn('taskkill', args[0][-1])
        self.assertEqual(kwargs['timeout'], 40)

    def test_windows_restart_does_not_launch_when_normal_quit_fails(self):
        with patch.object(panel.sys, 'platform', 'win32'), \
             patch.object(panel, 'launch_command', return_value=[r'C:\Apps\Antigravity.exe']), \
             patch.object(panel, 'system_proxy_environment', return_value={}), \
             patch.object(panel, '_quit_windows', side_effect=TimeoutError('pending save')), \
             patch.object(panel, 'launch') as launch:
            with self.assertRaises(TimeoutError):
                panel.restart(system_proxy=True)
        launch.assert_not_called()

    def test_windows_batch_launcher_and_legacy_mac_entry_enable_system_proxy(self):
        root = Path(__file__).resolve().parents[1]
        batch = (root / 'Windows 启动增强.bat').read_text()
        self.assertEqual(batch.count('restart --client-proxy --auto-clash'), 2)
        self.assertIn('restart', (root / 'scripts/launch_mac.py').read_text())
        self.assertIn('--client-proxy', (root / 'scripts/launch_mac.py').read_text())

    def test_client_choice_is_passed_to_native_launch(self):
        from proxy_clients import Selection
        with patch.object(panel.sys, 'platform', 'darwin'), \
             patch.object(panel, 'launch_command', return_value=['/usr/bin/open', '-a', '/Applications/Antigravity.app']), \
             patch.object(panel, 'select_client_proxy', return_value=Selection('Clash', 'http://127.0.0.1:7989')), \
             patch.object(panel.subprocess, 'Popen') as spawn:
            panel.launch(client_proxy=True)
        argv = spawn.call_args.args[0]
        self.assertIn('HTTPS_PROXY=http://127.0.0.1:7989', argv)
        self.assertIn('ALL_PROXY=http://127.0.0.1:7989', argv)

    def test_failed_client_selection_never_closes_the_app(self):
        with patch.object(panel, 'launch_command', return_value=['/usr/bin/open', '-a', '/Applications/Antigravity.app']), \
             patch.object(panel, 'select_client_proxy', side_effect=ValueError('Veee unavailable')), \
             patch.object(panel.subprocess, 'run') as run, \
             patch.object(panel.subprocess, 'Popen') as spawn:
            with self.assertRaises(ValueError):
                panel.restart(client_proxy=True)
        run.assert_not_called()
        spawn.assert_not_called()

    def test_restart_checks_proxy_once_before_quit_and_then_starts_with_same_environment(self):
        from proxy_clients import Selection
        events = []
        def select():
            events.append('checked')
            return Selection('Clash', 'http://127.0.0.1:7989')
        def close(executable):
            events.append('quit')
        def start(*args, **kwargs):
            events.append('start')
            self.assertEqual(kwargs['env']['HTTPS_PROXY'], 'http://127.0.0.1:7989')
            self.assertEqual(kwargs['env']['ALL_PROXY'], 'http://127.0.0.1:7989')
        with patch.object(panel.sys, 'platform', 'win32'), \
             patch.object(panel, 'launch_command', return_value=[r'C:\Apps\Antigravity.exe']), \
             patch.object(panel, 'select_client_proxy', side_effect=select) as selected, \
             patch.object(panel, '_quit_windows', side_effect=close), \
             patch.object(panel.subprocess, 'Popen', side_effect=start):
            panel.restart(client_proxy=True)
        selected.assert_called_once()
        self.assertEqual(events, ['checked', 'quit', 'start'])

    def test_auto_connection_failure_prepares_clash_before_quit(self):
        from proxy_clients import Selection
        events = []
        def selected(**kwargs):
            events.append(kwargs.get('clients', ('Veee', 'Clash')))
            if kwargs.get('clients') == ('Clash',):
                return Selection('Clash', 'http://127.0.0.1:7989')
            raise ValueError('Veee unavailable')
        with patch.object(panel, 'select_client_proxy', side_effect=selected), patch.object(panel, 'ensure_clash_running') as ensure:
            result = panel._choose_proxy(client_proxy=True, auto_clash=True)
        ensure.assert_called_once()
        self.assertEqual(events, [('Veee', 'Clash'), ('Clash',)])
        self.assertEqual(result.client, 'Clash')

    def test_automatic_restart_arms_only_veee_with_snapshot_before_launch(self):
        from proxy_clients import Selection
        events = []
        with patch.object(panel.sys, 'platform', 'win32'), \
             patch.object(panel, 'launch_command', return_value=[r'C:\Apps\Antigravity.exe']), \
             patch.object(panel, 'select_client_proxy', return_value=Selection('Veee', 'http://127.0.0.1:24123')), \
             patch.object(panel, '_quit_windows', side_effect=lambda *args: events.append('quit')), \
             patch.object(panel.proxy_fallback, 'snapshot_logs', side_effect=lambda: events.append('snapshot') or {'log': {}}), \
             patch.object(panel, 'launch', side_effect=lambda **kwargs: events.append('launch')), \
             patch.object(panel.proxy_fallback, 'start_monitor', side_effect=lambda *args: events.append('monitor')):
            panel.restart(client_proxy=True, auto_clash=True)
        self.assertEqual(events, ['quit', 'snapshot', 'launch', 'monitor'])

    def test_old_fallback_token_never_quits_a_new_session(self):
        from proxy_clients import Selection
        panel.proxy_fallback.atomic_json(panel.proxy_fallback.STATE, {'token': 'new'})
        with patch.object(panel, 'launch_command', return_value=['/usr/bin/open', '-a', '/Applications/Antigravity.app']), \
             patch.object(panel.subprocess, 'run') as run, \
             patch.object(panel, 'launch') as launch:
            with self.assertRaises(ValueError):
                panel.restart(client_proxy=True, _prepared_selection=Selection('Clash', 'http://127.0.0.1:7989'), _fallback_token='old')
        run.assert_not_called()
        launch.assert_not_called()

    def test_fallback_confirms_new_pid_and_records_clash_without_rearming(self):
        from proxy_clients import Selection
        panel.proxy_fallback.atomic_json(panel.proxy_fallback.STATE, {'token': 'current', 'pid': 123, 'executable': '/official/Antigravity', 'fallbackAttempted': True})
        with patch.object(panel, 'ensure_clash_running') as ensure, \
             patch.object(panel, 'select_client_proxy', return_value=Selection('Clash', 'http://127.0.0.1:7989')) as select, \
             patch.object(panel, 'restart') as restart, \
             patch.object(panel.proxy_fallback, 'application_pid', return_value=456):
            panel.fallback_to_clash('current', 123)
        ensure.assert_called_once()
        select.assert_called_once_with(clients=('Clash',))
        self.assertEqual(restart.call_args.kwargs['_fallback_token'], 'current')
        self.assertNotIn('auto_clash', restart.call_args.kwargs)
        state = panel.proxy_fallback.read_state()
        self.assertEqual((state['phase'], state['selectedClient'], state['pid'], state['previousPid']), ('switched', 'Clash', 456, 123))

    def test_unavailable_clash_does_not_quit_the_original_app(self):
        with patch.object(panel, 'ensure_clash_running', side_effect=ValueError('Clash unavailable')), patch.object(panel, 'restart') as restart:
            with self.assertRaises(ValueError):
                panel.fallback_to_clash('current', 123)
        restart.assert_not_called()

    def test_install_writes_only_under_the_user_configuration_root(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)/'.gemini/config';plugins=root/'plugins';target=plugins/panel.PLUGIN_NAME
            with patch.multiple(panel,CONFIG_ROOT=root,CONFIG=root/'config.json',PLUGINS=plugins,DESTINATION=target):
                panel.install();self.assertTrue(panel.installed())
                config=panel.read_json(root/'config.json')
                self.assertTrue(config['plugins'][panel.PLUGIN_NAME]['enabled'])
                self.assertFalse(config['plugins']['antigravity-core-fixes']['enabled'])
                self.assertTrue(config['sidecars'][panel.PLUGIN_NAME+'/panel']['enabled'])
                self.assertTrue((target/'sidecars/panel/native-data.mjs').is_file())
                self.assertTrue((target/'core/agent_composer.js').is_file())
                self.assertTrue((target/'sidecars/panel/latex-project.mjs').is_file())
                self.assertTrue((target/'assets/pdfjs/web/viewer.html').is_file())
                self.assertTrue((target/'assets/pdfjs/web/wasm/openjpeg.wasm').is_file())
                self.assertFalse((target/'runtime/main.cjs').exists())
                self.assertFalse((target/'core/startup_recovery.cjs').exists())
                self.assertTrue((target/'runtime-capabilities.json').is_file())
                audit=panel.runtime_audit(panel.SOURCE,target,Path(temp),'darwin',{})
                self.assertTrue(audit['installedMatchesReviewedSource'])
                (target/'runtime/navigation.cjs').write_text('// changed fixture')
                self.assertFalse(panel.runtime_audit(panel.SOURCE,target,Path(temp),'darwin',{})['installedMatchesReviewedSource'])
                panel.uninstall();self.assertFalse(target.exists())
                self.assertNotIn(panel.PLUGIN_NAME+'/panel',panel.read_json(root/'config.json')['sidecars'])

if __name__=='__main__':unittest.main()
