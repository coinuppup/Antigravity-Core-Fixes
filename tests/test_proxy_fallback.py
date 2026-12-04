from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import proxy_fallback as fallback

INIT = 'I1204 12:00:00.000 server.go:1] initialized server successfully\n'
ERROR = 'E1204 12:00:01.000 errorreport.go:282] transport error (HTTP 400): User location is not supported for the API use.: FAILED_PRECONDITION\n'


class FallbackTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for key, name in [('STATE', 'state.json'), ('LOCK', 'lock'), ('WORKER_LOG', 'worker.log')]:
            mock = patch.object(fallback, key, self.root / name)
            mock.start()
            self.addCleanup(mock.stop)

    def state(self, path, token='current', attempted=False):
        value = {'token': token, 'phase': 'waiting', 'executable': '/official/Antigravity', 'fallbackAttempted': attempted, 'logs': {str(path): fallback.LogCursor(path).snapshot}}
        fallback.atomic_json(fallback.STATE, value)
        return value

    def test_short_historical_log_is_not_replayed_when_appended(self):
        path = self.root / 'native.log'
        path.write_text(INIT + ERROR)
        cursor = fallback.LogCursor(path)
        self.assertEqual(cursor.lines(), [])
        with path.open('a') as handle:
            handle.write('new benign line\n')
        self.assertEqual(cursor.lines(), ['new benign line'])

    def test_truncated_and_replaced_logs_are_read_from_new_start(self):
        path = self.root / 'native.log'
        path.write_text('old data\n')
        cursor = fallback.LogCursor(path)
        path.write_text(INIT + ERROR)
        self.assertEqual(cursor.lines(), [INIT.strip(), ERROR.strip()])
        path.unlink()
        path.write_text('replacement\n')
        self.assertEqual(cursor.lines(), ['replacement'])

    def test_partial_lines_are_completed_once(self):
        path = self.root / 'native.log'
        path.write_text('')
        cursor = fallback.LogCursor(path)
        with path.open('a') as handle:
            handle.write('incomplete')
        self.assertEqual(cursor.lines(), [])
        with path.open('a') as handle:
            handle.write(' line\n')
        self.assertEqual(cursor.lines(), ['incomplete line'])
        self.assertEqual(cursor.lines(), [])

    def test_historical_errors_do_not_switch(self):
        path = self.root / 'native.log'
        path.write_text(INIT + ERROR)
        self.state(path)
        calls = []
        with patch.object(fallback, 'application_pid', return_value=123), patch.object(fallback, 'pid_alive', side_effect=[True, False]):
            fallback.watch('current', lambda *args: calls.append(args), pause=lambda seconds: None)
        self.assertEqual(calls, [])

    def test_fresh_error_after_initialization_switches_exactly_once(self):
        path = self.root / 'native.log'
        path.write_text('old content\n')
        self.state(path)
        calls = []
        def append(seconds):
            with path.open('a') as handle:
                handle.write(INIT + ERROR + ERROR)
        with patch.object(fallback, 'application_pid', return_value=123), patch.object(fallback, 'pid_alive', return_value=True), patch.object(fallback, 'notify_switched'):
            fallback.watch('current', lambda *args: calls.append(args), pause=append)
            fallback.watch('current', lambda *args: calls.append(args), pause=append)
        self.assertEqual(calls, [('current', 123)])
        self.assertTrue(fallback.read_state()['fallbackAttempted'])

    def test_failed_clash_attempt_is_not_retried(self):
        path = self.root / 'native.log'
        path.write_text('old\n')
        self.state(path)
        def append(seconds):
            path.write_text(INIT + ERROR)
        with patch.object(fallback, 'application_pid', return_value=123), patch.object(fallback, 'pid_alive', return_value=True), patch.object(fallback, 'notify_switched'), patch.object(fallback, 'read_state', wraps=fallback.read_state), patch('builtins.print'):
            from unittest.mock import Mock
            switch = Mock(side_effect=ValueError('Clash unavailable'))
            fallback.watch('current', switch, pause=append)
            fallback.watch('current', switch, pause=append)
        switch.assert_called_once()
        self.assertEqual(fallback.read_state()['phase'], 'failed')

    def test_unrelated_errors_and_prompt_text_do_not_switch(self):
        path = self.root / 'native.log'
        path.write_text('old\n')
        self.state(path)
        calls = []
        def append(seconds):
            path.write_text(INIT + 'I1204 prompt.go:1] User location is not supported\nE1204 errorreport.go:282] unrelated error\n')
        with patch.object(fallback, 'application_pid', return_value=123), patch.object(fallback, 'pid_alive', side_effect=[True, True, False]):
            fallback.watch('current', lambda *args: calls.append(args), pause=append)
        self.assertEqual(calls, [])

    def test_manual_new_session_stops_old_monitor(self):
        path = self.root / 'native.log'
        path.write_text('old\n')
        self.state(path)
        calls = []
        def newer(seconds):
            fallback.atomic_json(fallback.STATE, {'token': 'new'})
            path.write_text(INIT + ERROR)
        with patch.object(fallback, 'application_pid', return_value=123), patch.object(fallback, 'pid_alive', return_value=True):
            fallback.watch('current', lambda *args: calls.append(args), pause=newer)
        self.assertEqual(calls, [])
        self.assertEqual(fallback.read_state()['token'], 'new')

    def test_process_lookup_failure_records_failure_without_switching(self):
        path = self.root / 'native.log'
        path.write_text('')
        self.state(path)
        calls = []
        with patch.object(fallback, 'application_pid', side_effect=OSError('process lookup unavailable')):
            fallback.watch('current', lambda *args: calls.append(args), pause=lambda seconds: None)
        self.assertEqual(calls, [])
        self.assertEqual(fallback.read_state()['phase'], 'failed')

    def test_missing_new_process_times_out_without_switching(self):
        path = self.root / 'native.log'
        path.write_text('')
        self.state(path)
        calls = []
        with patch.object(fallback.time, 'monotonic', side_effect=[0, 26]):
            fallback.watch('current', lambda *args: calls.append(args), pause=lambda seconds: None)
        self.assertEqual(calls, [])
        self.assertEqual(fallback.read_state()['phase'], 'failed')

    def test_launcher_lock_serializes_manual_and_automatic_restart(self):
        with fallback.launcher_lock():
            with self.assertRaises(ValueError):
                with fallback.launcher_lock():
                    pass

    def test_windows_and_mac_log_locations_match_native_client(self):
        win = fallback.log_paths('/home', 'win32', {'APPDATA': '/roaming'})
        self.assertEqual(str(win[0]), '/roaming/Antigravity/logs/language_server.log')
        mac = fallback.log_paths('/home', 'darwin', {})
        self.assertEqual(str(mac[0]), '/home/Library/Logs/Antigravity/language_server.log')
        self.assertFalse(fallback.pid_alive(0))
        self.assertFalse(fallback.pid_alive(-1))


if __name__ == '__main__':
    unittest.main()
