import socket
import sys
import threading
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from launch_environment import launch_environment, mac_system_proxy, mac_proxy_command, parse_mac_system_proxy, parse_windows_system_proxy, windows_system_proxy, system_proxy_environment


def system_proxy(port, host='127.0.0.1', extra=''):
    return ('<dictionary> {\n'
            '  HTTPEnable : 1\n  HTTPProxy : ' + host + '\n  HTTPPort : ' + str(port) + '\n'
            '  HTTPSEnable : 1\n  HTTPSProxy : ' + host + '\n  HTTPSPort : ' + str(port) + '\n'
            + extra + '\n}\n')


class LaunchEnvironmentTests(unittest.TestCase):
    def test_proxy_and_node_injection_removed_without_changing_caller(self):
        original = {'HTTP_PROXY': 'http://old:7897', 'https_proxy': 'http://old:8080',
                    'ALL_PROXY': 'socks5://old:9999', 'NO_PROXY': '*',
                    'ftp_proxy': 'http://old:1234', 'HtTp_PrOxY': 'http://old:80',
                    'NODE_OPTIONS': '--inspect', 'NODE_PATH': '/tmp/node',
                    'ELECTRON_RUN_AS_NODE': '1', 'ELECTRON_EXTRA_LAUNCH_ARGS': '--inspect',
                    'PATH': '/usr/bin', 'CUSTOM': 'keep'}
        before = dict(original)
        self.assertEqual(launch_environment(original), {'PATH': '/usr/bin', 'CUSTOM': 'keep'})
        self.assertEqual(original, before)

    def test_default_does_not_read_system_or_add_proxy(self):
        with patch('launch_environment.subprocess.run') as run:
            self.assertEqual(launch_environment({'PATH': '/usr/bin'}), {'PATH': '/usr/bin'})
        run.assert_not_called()


class ExplicitSystemProxyTests(unittest.TestCase):
    def test_veee_clash_and_custom_port_follow_current_system_without_stale_values(self):
        previous = {'HTTPS_PROXY': 'http://stale:9999', 'ALL_PROXY': 'socks5://stale:1234'}
        for label, port in [('Veee', 15236), ('Clash', 7897), ('custom', 23456)]:
            with self.subTest(client=label):
                with patch('launch_environment.subprocess.run', return_value=SimpleNamespace(stdout=system_proxy(port))), \
                     patch('launch_environment.socket.create_connection') as connect:
                    selected = mac_system_proxy()
                connect.assert_called_once_with(('127.0.0.1', port), timeout=2)
                env = launch_environment(previous, proxy=selected)
                url = 'http://127.0.0.1:' + str(port)
                self.assertEqual(env['HTTPS_PROXY'], url)
                self.assertEqual(env['https_proxy'], url)
                self.assertEqual(env['HTTP_PROXY'], url)
                self.assertEqual(env['NO_PROXY'], 'localhost,127.0.0.1,::1')
                self.assertEqual(env['ALL_PROXY'], url)
                self.assertEqual(env['all_proxy'], url)
                self.assertIn('ALL_PROXY=' + url, mac_proxy_command(['/usr/bin/open', '-a', 'Antigravity.app'], env))
                argv = mac_proxy_command(['/usr/bin/open', '-a', 'Antigravity.app', '--args', '--remote-debugging-port=0'], env)
                self.assertLess(argv.index('--env'), argv.index('--args'))
                self.assertIn('HTTPS_PROXY=' + url, argv)
                previous = env

    def test_nested_interface_values_do_not_override_current_system(self):
        nested = ('  __SCOPED__ : <dictionary> {\n    en9 : <dictionary> {\n'
                  '      HTTPSEnable : 1\n      HTTPSProxy : stale.invalid\n      HTTPSPort : 9999\n    }\n  }')
        self.assertEqual(parse_mac_system_proxy(system_proxy(23456, extra=nested))['HTTPS_PROXY'], 'http://127.0.0.1:23456')

    def test_pac_and_invalid_proxy_values_fail_without_probing(self):
        invalid = [
            system_proxy(7897, extra=' ProxyAutoConfigEnable : 1'),
            system_proxy(7897, extra=' ProxyAutoDiscoveryEnable : 1'),
            system_proxy(0), system_proxy(65536), system_proxy('１２３'),
            system_proxy(7897, host='user:password@localhost'),
            system_proxy(7897, host='127.0.0.1/route'),
            system_proxy(7897, host=''),
        ]
        for output in invalid:
            with self.subTest(output=output[:90]), \
                 patch('launch_environment.subprocess.run', return_value=SimpleNamespace(stdout=output)), \
                 patch('launch_environment.socket.create_connection') as connect:
                with self.assertRaises(ValueError):
                    mac_system_proxy()
                connect.assert_not_called()

    def test_ipv6_and_separate_http_https_ports(self):
        selected = parse_mac_system_proxy(system_proxy(23456, host='::1').replace('HTTPPort : 23456', 'HTTPPort : 23455'))
        self.assertEqual(selected, {'HTTP_PROXY': 'http://[::1]:23456', 'HTTPS_PROXY': 'http://[::1]:23456', 'ALL_PROXY': 'http://[::1]:23456'})

    def test_mac_full_legacy_variables_and_socks_only(self):
        output = system_proxy(15236, extra=' SOCKSEnable : 1\n SOCKSProxy : 127.0.0.1\n SOCKSPort : 15235')
        selected = parse_mac_system_proxy(output)
        self.assertEqual(selected['HTTPS_PROXY'], 'http://127.0.0.1:15236')
        self.assertEqual(selected['ALL_PROXY'], 'http://127.0.0.1:15236')
        socks = parse_mac_system_proxy('<dictionary> {\n SOCKSEnable : 1\n SOCKSProxy : ::1\n SOCKSPort : 1080\n}')
        self.assertEqual(set(socks.values()), {'socks5h://[::1]:1080'})
        env = launch_environment(proxy=selected)
        argv = mac_proxy_command(['/usr/bin/open', '-a', 'Antigravity.app'], env)
        self.assertIn('ALL_PROXY=http://127.0.0.1:15236', argv)
        self.assertIn('all_proxy=http://127.0.0.1:15236', argv)

    def test_no_manual_proxy_uses_clean_environment_and_clears_launchservices_values(self):
        self.assertEqual(parse_mac_system_proxy('<dictionary> {\n HTTPSEnable : 0\n}'), {})
        env = launch_environment({'HTTPS_PROXY': 'http://stale:1234'}, proxy={})
        self.assertEqual(env, {})
        argv = mac_proxy_command(['/usr/bin/open', '-a', 'Antigravity.app'], env)
        self.assertIn('HTTPS_PROXY=', argv)
        self.assertIn('ALL_PROXY=', argv)

    def test_dead_current_proxy_does_not_fall_back_to_another_port(self):
        with patch('launch_environment.subprocess.run', return_value=SimpleNamespace(stdout=system_proxy(23456))), \
             patch('launch_environment.socket.create_connection', side_effect=ConnectionRefusedError()) as connect:
            with self.assertRaisesRegex(ValueError, '无法连接'):
                mac_system_proxy()
        self.assertEqual(connect.call_count, 1)

    def test_current_dynamic_port_reaches_a_real_listener(self):
        # A real socket verifies the preflight, independent of installed clients.
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            listener.listen(1)
            listener.settimeout(4)
            port = listener.getsockname()[1]
            seen = []
            def accept():
                connection, _ = listener.accept()
                with connection:
                    seen.append(True)
            worker = threading.Thread(target=accept, daemon=True)
            worker.start()
            with patch('launch_environment.subprocess.run', return_value=SimpleNamespace(stdout=system_proxy(port))):
                self.assertEqual(mac_system_proxy()['HTTPS_PROXY'], 'http://127.0.0.1:' + str(port))
            worker.join(timeout=5)
            self.assertEqual(seen, [True])


class WindowsSystemProxyTests(unittest.TestCase):
    def test_shared_and_per_protocol_endpoints(self):
        for port in (15236, 7897, 23456):
            proxy = parse_windows_system_proxy(1, '127.0.0.1:' + str(port))
            self.assertEqual(set(proxy.values()), {'http://127.0.0.1:' + str(port)})
        proxy = parse_windows_system_proxy(1, 'http=127.0.0.1:8080;https=127.0.0.1:8081;socks=[::1]:1080')
        self.assertEqual(proxy, {'HTTP_PROXY': 'http://127.0.0.1:8081', 'HTTPS_PROXY': 'http://127.0.0.1:8081', 'ALL_PROXY': 'http://127.0.0.1:8081'})
        self.assertEqual(parse_windows_system_proxy(1, 'socks=localhost:1080')['HTTPS_PROXY'], 'socks5h://localhost:1080')

    def test_disabled_registry_does_not_reuse_an_old_proxy(self):
        self.assertEqual(parse_windows_system_proxy(0, '127.0.0.1:7897'), {})
        self.assertEqual(launch_environment({'HTTP_PROXY': 'http://stale:9999'}, proxy={}), {})

    def test_pac_and_invalid_values_fail(self):
        with self.assertRaises(ValueError):
            parse_windows_system_proxy(0, '', 'https://example.invalid/proxy.pac')
        for value in ('', 'ftp=localhost:21', 'https=host:65536', 'https=http://user:pass@host:8080', 'https=http://host:80/path', 'http=host:80;broken'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse_windows_system_proxy(1, value)

    def test_registry_reads_current_user_only_and_dispatch_validates(self):
        registry = SimpleNamespace(HKEY_CURRENT_USER='HKCU', OpenKey=MagicMock(), QueryValueEx=MagicMock())
        values = {'ProxyEnable': 1, 'ProxyServer': '127.0.0.1:23456', 'AutoConfigURL': ''}
        registry.QueryValueEx.side_effect = lambda key, name: (values[name], 1)
        self.assertEqual(windows_system_proxy(registry)['HTTPS_PROXY'], 'http://127.0.0.1:23456')
        self.assertEqual(registry.OpenKey.call_args.args[0], 'HKCU')
        with patch('launch_environment.windows_system_proxy', return_value=windows_system_proxy(registry)), patch('launch_environment.socket.create_connection') as connect:
            self.assertEqual(system_proxy_environment('win32')['ALL_PROXY'], 'http://127.0.0.1:23456')
        connect.assert_called_once_with(('127.0.0.1', 23456), timeout=2)


if __name__ == '__main__':
    unittest.main()
