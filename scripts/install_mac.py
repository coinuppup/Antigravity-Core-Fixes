"""Compatibility entry: no application copying, patching or signing."""
import argparse,sys
from manage_panel import main
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--check',action='store_true');p.add_argument('--launch',action='store_true')
a=p.parse_args();sys.argv=[sys.argv[0],'status' if a.check else 'launch' if a.launch else 'install']
raise SystemExit(main())
