import json
from pathlib import Path
import socketserver
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from proxy_clients import Listener, client_name, discover_listeners, parse_macos_listeners, probe_endpoint, select_client_proxy


class ClientChoiceTests(unittest.TestCase):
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
