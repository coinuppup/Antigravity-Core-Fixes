import runpy, unittest, time
from pathlib import Path
from unittest.mock import patch
m=runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/select_singapore_node.py'))
class Checks(unittest.TestCase):
 def test_topology_ignores_selection_but_detects_subscription(self):
  a={'AI':{'type':'Selector','all':['SG1'],'now':'SG1'},'SG1':{'type':'Trojan'}}
  b={'AI':{'type':'Selector','all':['SG1'],'now':'other'},'SG1':{'type':'Trojan'}}
  self.assertEqual(m['topology'](a),m['topology'](b))
  b['AI']['all']=['SG2'];self.assertNotEqual(m['topology'](a),m['topology'](b))
 def test_recent_google_denial_beats_weak_probes(self):
  r=m['Result']('SG',ip='1.2.3.4',country='SG',aicode_status=401,cloudcode_status=401,google_region='GLOBAL')
  m['classify'](r,{'observations':{r.ip:{'status':'location_error','observed_epoch':time.time()}}})
  self.assertGreater(r.rank,3)
 def test_nested_and_unicode_subscription_names(self):
  p={'AI':{'type':'Selector','all':['订阅 新']},'订阅 新':{'type':'Selector','all':['🇸🇬 SG-02']},'🇸🇬 SG-02':{'type':'Trojan','alive':False}}
  self.assertEqual(m['resolve_leaf_nodes'](p,'AI'),['🇸🇬 SG-02'])
  self.assertEqual(m['find_activation_path'](p,'AI','🇸🇬 SG-02'),['AI','订阅 新','🇸🇬 SG-02'])
 def test_direct_selection_preferred_over_automatic_path(self):
  p={'AI':{'type':'Selector','all':['Auto','SG']},'Auto':{'type':'URLTest','all':['SG']},'SG':{'type':'Trojan'}}
  self.assertEqual(m['find_activation_path'](p,'AI','SG'),['AI','SG'])
 def test_curl_uses_explicit_proxy_even_with_no_proxy(self):
  with patch.dict(m['proxy_fetch'].__globals__,run=lambda args,timeout:args):
   args=m['proxy_fetch']('http://127.0.0.1:7897','https://example.test')
   self.assertEqual(args[args.index('--noproxy')+1],'')
 def test_proxy_port_uses_controller_values_without_default_port(self):
  namespace=m['discover_proxy_url'].__globals__
  controller=m['Controller']('http','http://controller.test')
  with patch.dict(namespace,clash_request=lambda *args:{'mixed-port':41328}):
   self.assertEqual(m['discover_proxy_url'](controller),'http://127.0.0.1:41328')
  with patch.dict(namespace,clash_request=lambda *args:{'socks-port':51234}):
   self.assertEqual(m['discover_proxy_url'](controller),'socks5h://127.0.0.1:51234')
  with patch.dict(namespace,clash_request=lambda *args:{},read_simple_yaml_value=lambda path,key:'39876' if key=='mixed-port' else ''):
   self.assertEqual(m['discover_proxy_url'](controller),'http://127.0.0.1:39876')
  with patch.dict(namespace,clash_request=lambda *args:{},read_simple_yaml_value=lambda *args:''):
   with self.assertRaisesRegex(RuntimeError,'未猜测'):
    m['discover_proxy_url'](controller)
 def test_exit_cleanup_keeps_controller_after_success_clears_rollback(self):
  import tempfile
  with tempfile.TemporaryDirectory() as folder:
   controller=m['Controller']('http','http://controller.test')
   calls=[]
   def main_fixture():
    return 0
   namespace=m['guarded_main'].__globals__
   with patch.dict(namespace,STATE_PATH=Path(folder)/'state.json',main=main_fixture,
                   ACTIVE_CONTROLLER=controller,ROLLBACK=None,AUTO_PINNED={'Auto'},
                   clash_request=lambda *args:calls.append(args)):
    self.assertEqual(m['guarded_main'](),0)
   self.assertEqual(calls,[(controller,'/proxies/Auto','DELETE')])
if __name__ == '__main__':
 unittest.main()
