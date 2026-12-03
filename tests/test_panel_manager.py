import importlib.util
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
spec=importlib.util.spec_from_file_location('panel',Path(__file__).resolve().parents[1]/'scripts/manage_panel.py')
panel=importlib.util.module_from_spec(spec);spec.loader.exec_module(panel)
class LaunchTests(unittest.TestCase):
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
             patch.object(panel, 'mac_system_proxy', return_value={'HTTPS_PROXY': 'http://127.0.0.1:15236'}), \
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
             patch.object(panel, 'mac_system_proxy', side_effect=ValueError('dead proxy')), \
             patch.object(panel.subprocess, 'run') as run, \
             patch.object(panel.subprocess, 'Popen') as spawn:
            with self.assertRaises(ValueError):
                panel.restart(system_proxy=True)
        run.assert_not_called()
        spawn.assert_not_called()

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
