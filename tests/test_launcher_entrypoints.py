import os, shutil, subprocess, tempfile, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
@unittest.skipUnless(shutil.which("zsh"), "zsh is required for Mac entrypoint validation")
class LauncherEntrypoints(unittest.TestCase):
 def test_desktop_symlink_updates_plugin_before_restart_and_stops_on_failure(self):
  with tempfile.TemporaryDirectory() as folder:
   root=Path(folder);repo=root/"中文 repo";repo.mkdir();(repo/"scripts").mkdir();entry=repo/"Mac 启动增强.command";shutil.copy2(ROOT/entry.name,entry);shortcut=root/"Desktop.command";shortcut.symlink_to(entry);binpath=root/"bin";binpath.mkdir();stub=binpath/"python3";stub.write_text('#!/bin/sh\nprintf "%s|%s\\n" "$PWD" "$*" >> "$AGCF_TEST_LOG"\nif [ "$AGCF_TEST_FAIL" = 1 ] && [ "$3" = remount ]; then exit 7; fi\n');stub.chmod(0o755);log=root/"calls";env={**os.environ,"PATH":str(binpath)+os.pathsep+os.environ["PATH"],"AGCF_TEST_LOG":str(log),"AGCF_TEST_FAIL":"0","ZDOTDIR":str(root)};result=subprocess.run(["zsh",str(shortcut)],env=env,capture_output=True);self.assertEqual(result.returncode,0,result.stderr);lines=log.read_text().splitlines();self.assertEqual(len(lines),2);self.assertTrue(lines[0].startswith(str(repo.resolve())+"|"));self.assertIn(" remount",lines[0]);self.assertIn(" restart --client-proxy --auto-clash",lines[1]);log.unlink();env["AGCF_TEST_FAIL"]="1";result=subprocess.run(["zsh",str(shortcut)],env=env,capture_output=True);self.assertEqual(result.returncode,7);self.assertEqual(len(log.read_text().splitlines()),1)
