import json
from pathlib import Path
import socketserver
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from proxy_clients import Listener, client_name, discover_listeners, parse_macos_listeners, probe_endpoint, select_client_proxy, check_google_endpoints, Selection, GOOGLE_ENDPOINTS, ensure_clash_running


class ClientChoiceTests(unittest.TestCase):
    def setUp(self):
        mock = patch('proxy_clients.check_google_endpoints', return_value=True)
        self.health = mock.start()
        self.addCleanup(mock.stop)

    def test_single_client_and_dynamic_ports(self):
        for client, port in [('Veee', 24123), ('Clash', 7989), ('Clash', 39217)]:
            selected = select_client_proxy([Listener(client, '127.0.0.1', port)], lambda item, scheme: scheme == 'http')
            self.assertEqual(selected.client, client)
            self.assertEqual(set(selected.environment().values()), {'http://127.0.0.1:' + str(port)})

    def test_both_clients_prefer_veee(self):
        calls = []
        def probe(item, scheme):
            calls.append(item.client)
            return True
        selected = select_client_proxy([Listener('Clash', '127.0.0.1', 7989), Listener('Veee', '127.0.0.1', 24123)], probe)
        self.assertEqual(selected.client, 'Veee')
        self.assertEqual(calls, ['Veee'])

    def test_failed_selected_veee_never_falls_back_to_clash(self):
        calls = []
        def probe(item, scheme):
            calls.append(item.client)
            return item.client == 'Clash'
        with self.assertRaisesRegex(ValueError, '未自动切换'):
            select_client_proxy([Listener('Veee', '127.0.0.1', 24123), Listener('Clash', '127.0.0.1', 7989)], probe)
        self.assertEqual(set(calls), {'Veee'})

    def test_closed_clients_do_not_trigger_port_guessing(self):
        calls = []
        with self.assertRaisesRegex(ValueError, '未发现'):
            select_client_proxy([], lambda *args: calls.append(args))
        self.assertEqual(calls, [])

    def test_socks_only_listener(self):
        selected = select_client_proxy([Listener('Veee', '::1', 24123)], lambda item, scheme: scheme == 'socks5h')
        self.assertEqual(selected.url, 'socks5h://[::1]:24123')

    def test_tunnel_success_does_not_select_proxy_until_https_preflight_passes(self):
        calls = []
        def health(selected):
            calls.append(selected.url)
            return selected.url.startswith('socks5h://')
        selected = select_client_proxy([Listener('Veee', '127.0.0.1', 24123)], lambda *args: True, health)
        self.assertEqual(selected.url, 'socks5h://127.0.0.1:24123')
        self.assertEqual(calls, ['http://127.0.0.1:24123', 'socks5h://127.0.0.1:24123'])

    def test_explicit_clash_selection_never_probes_veee(self):
        calls = []
        selected = select_client_proxy([Listener('Veee', '127.0.0.1', 24123), Listener('Clash', '127.0.0.1', 7989)], lambda item, scheme: calls.append(item.client) or True, clients=('Clash',))
        self.assertEqual(selected.client, 'Clash')
        self.assertEqual(calls, ['Clash'])

    def test_running_clash_does_not_launch_another_instance(self):
        with patch('proxy_clients.discover_listeners', return_value=[Listener('Clash', '127.0.0.1', 7989)]), patch('proxy_clients.subprocess.run') as run:
            ensure_clash_running()
        run.assert_not_called()

    def test_installed_clash_can_start_without_changing_system_settings(self):
        with patch('proxy_clients.sys.platform', 'darwin'), patch('proxy_clients.discover_listeners', side_effect=[[], [], [Listener('Clash', '127.0.0.1', 7989)]]), patch('pathlib.Path.is_dir', return_value=True), patch('proxy_clients.time.sleep'), patch('proxy_clients.subprocess.run') as run:
            ensure_clash_running()
        self.assertEqual(run.call_args.args[0], ['/usr/bin/open', '-g', '-a', '/Applications/Clash Verge.app'])



class HttpsPreflightTests(unittest.TestCase):
    def test_tls_requests_use_selected_proxy_and_all_three_endpoints(self):
        with patch('proxy_clients.subprocess.run', return_value=SimpleNamespace(stdout='404', returncode=0)) as run:
            self.assertTrue(check_google_endpoints(Selection('Clash', 'http://127.0.0.1:7989')))
        self.assertEqual(run.call_count, 3)
        self.assertEqual([call.args[0][-1] for call in run.call_args_list], list(GOOGLE_ENDPOINTS))
        for call in run.call_args_list:
            argv = call.args[0]
            self.assertEqual(argv[1], '--disable')
            self.assertIn('--head', argv)
            self.assertEqual(argv[argv.index('--proxy') + 1], 'http://127.0.0.1:7989')
            self.assertNotIn('--insecure', argv)
            self.assertNotIn('-k', argv)
            self.assertNotIn('--location', argv)

    def test_transient_failure_retries_once_before_continuing(self):
        replies = [SimpleNamespace(stdout='000', returncode=35)] + [SimpleNamespace(stdout='401', returncode=0)] * 3
        with patch('proxy_clients.subprocess.run', side_effect=replies) as run, patch('proxy_clients.time.sleep') as wait:
            self.assertTrue(check_google_endpoints(Selection('Veee', 'http://127.0.0.1:24123')))
        self.assertEqual(run.call_count, 4)
        wait.assert_called_once_with(0.3)

    def test_repeated_tls_failure_and_forbidden_status_stop_preflight(self):
        for code, status in [(60, '000'), (0, '403'), (0, '407'), (0, '500')]:
            with self.subTest(code=code, status=status), patch('proxy_clients.subprocess.run', return_value=SimpleNamespace(stdout=status, returncode=code)) as run, patch('proxy_clients.time.sleep'):
                self.assertFalse(check_google_endpoints(Selection('Veee', 'http://127.0.0.1:24123')))
                self.assertEqual(run.call_count, 2)

    def test_windows_curl_uses_same_proxy_and_does_not_inherit_stale_bypass(self):
        with patch('proxy_clients.sys.platform', 'win32'), patch.dict('proxy_clients.os.environ', {'SystemRoot': r'C:\Windows', 'NO_PROXY': '*', 'ALL_PROXY': 'http://stale:9999'}, clear=True), patch('proxy_clients.subprocess.run', return_value=SimpleNamespace(stdout='404', returncode=0)) as run:
            self.assertTrue(check_google_endpoints(Selection('Clash', 'socks5h://127.0.0.1:7989')))
        call = run.call_args
        self.assertEqual(call.args[0][0], r'C:\Windows\System32\curl.exe')
        self.assertNotIn('NO_PROXY', call.kwargs['env'])
        self.assertNotIn('ALL_PROXY', call.kwargs['env'])



class DiscoveryTests(unittest.TestCase):
    def test_only_proxy_core_names_are_recognized(self):
        self.assertEqual(client_name('/Applications/Veee.app/Contents/Resources/libs/ios/Veee'), 'Veee')
        self.assertEqual(client_name(r'C:\Program Files\Clash Verge\verge-mihomo.exe'), 'Clash')
        self.assertIsNone(client_name('clash-verge.exe'))
        self.assertIsNone(client_name('Veee Helper.exe'))
        self.assertIsNone(client_name('another-proxy.exe'))

    def test_macos_lsof_ownership_ipv6_and_public_addresses(self):
        data = 'p20\nn127.0.0.1:7989\np10\nn[::1]:24123\nn203.0.113.10:1234\np99\nn127.0.0.1:9999\n'
        result = parse_macos_listeners(data, {'10': 'Veee', '20': 'Clash'})
        self.assertEqual(set(result), {Listener('Veee', '::1', 24123), Listener('Clash', '127.0.0.1', 7989)})

    def test_windows_ports_are_read_from_process_owned_connections(self):
        rows = [{'executable': 'verge-mihomo.exe', 'host': '0.0.0.0', 'port': 7989}, {'executable': 'Veee.exe', 'host': '127.0.0.1', 'port': 24123}]
        with patch('proxy_clients.subprocess.run', return_value=SimpleNamespace(stdout=json.dumps(rows))) as run:
            found = discover_listeners('win32')
        self.assertEqual(set(found), {Listener('Clash', '127.0.0.1', 7989), Listener('Veee', '127.0.0.1', 24123)})
        script = run.call_args.args[0][-1]
        self.assertIn('Get-NetTCPConnection', script)
        self.assertIn('OwningProcess', script)
        self.assertNotIn('7989', script)
        self.assertNotIn('15236', script)


class TunnelProbeTests(unittest.TestCase):
    def test_http_proxy_is_distinguished_from_a_control_server(self):
        for status, expected in [(b'200 Connection established', True), (b'401 Unauthorized', False)]:
            class Handler(socketserver.BaseRequestHandler):
                def handle(self):
                    data = self.request.recv(1024)
                    self.server.seen.append(data)
                    self.request.sendall(b'HTTP/1.1 ' + status + b'\r\n\r\n')
            with socketserver.TCPServer(('127.0.0.1', 0), Handler) as server:
                server.seen = []
                worker = threading.Thread(target=server.handle_request, daemon=True)
                worker.start()
                listener = Listener('Clash', '127.0.0.1', server.server_address[1])
                self.assertEqual(probe_endpoint(listener, 'http'), expected)
                worker.join(timeout=3)
                self.assertTrue(server.seen[0].startswith(b'CONNECT oauth2.googleapis.com:443 '))

    def test_socks_proxy_negotiates_an_unauthenticated_google_tunnel(self):
        class Handler(socketserver.BaseRequestHandler):
            def handle(self):
                self.request.recv(3)
                self.request.sendall(b'\x05\x00')
                request = self.request.recv(1024)
                self.server.target_seen = b'oauth2.googleapis.com' in request
                self.request.sendall(b'\x05\x00\x00\x01\x7f\x00\x00\x01\x00\x01')
        with socketserver.TCPServer(('127.0.0.1', 0), Handler) as server:
            server.target_seen = False
            worker = threading.Thread(target=server.handle_request, daemon=True)
            worker.start()
            self.assertTrue(probe_endpoint(Listener('Veee', '127.0.0.1', server.server_address[1]), 'socks5h'))
            worker.join(timeout=3)
            self.assertTrue(server.target_seen)


if __name__ == '__main__':
    unittest.main()
