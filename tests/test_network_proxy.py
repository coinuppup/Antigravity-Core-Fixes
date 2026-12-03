import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import unittest
from network_proxy import mac_proxy_values,windows_proxy_values,launch_environment,with_macos_environment
class ProxyTests(unittest.TestCase):
 def test_mac_existing_static_proxy(self):
  result=mac_proxy_values('HTTPEnable : 1\nHTTPProxy : 127.0.0.1\nHTTPPort : 7897\nHTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 7897\n')
  self.assertEqual(result,{'HTTP_PROXY':'http://127.0.0.1:7897','HTTPS_PROXY':'http://127.0.0.1:7897'})
 def test_windows_static_transport_proxy(self):
  self.assertEqual(windows_proxy_values(1,'http=127.0.0.1:7897;https=127.0.0.1:7897')['HTTPS_PROXY'],'http://127.0.0.1:7897')
  self.assertEqual(windows_proxy_values(0,'127.0.0.1:7897'),{})
 def test_explicit_network_settings_preserved_and_injection_removed(self):
  env=launch_environment({'HTTPS_PROXY':'http://existing:8080','NODE_OPTIONS':'--inspect','NO_PROXY':'internal'},system={'HTTPS_PROXY':'http://system:7897'})
  self.assertEqual(env['HTTPS_PROXY'],'http://existing:8080');self.assertNotIn('NODE_OPTIONS',env)
  self.assertIn('127.0.0.1',env['NO_PROXY']);self.assertIn('internal',env['NO_PROXY'])
 def test_launchservices_receives_environment_before_app_arguments(self):
  command=with_macos_environment(['/usr/bin/open','-a','/Applications/Antigravity.app','--args','--remote-debugging-port=0'],{'HTTPS_PROXY':'http://127.0.0.1:7897'})
  self.assertEqual(command,['/usr/bin/open','-a','/Applications/Antigravity.app','--env','HTTPS_PROXY=http://127.0.0.1:7897','--args','--remote-debugging-port=0'])
 def test_windows_direct_process_keeps_argv(self):
  command=['Antigravity.exe','--remote-debugging-port=0'];self.assertEqual(with_macos_environment(command,{}),command)
if __name__=='__main__':unittest.main()
