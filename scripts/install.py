"""Compatibility entry: all installation now stays in the user plugin directory."""
import argparse
from manage_panel import main
import sys
p=argparse.ArgumentParser(description=__doc__)
g=p.add_mutually_exclusive_group()
g.add_argument('--check',action='store_true')
g.add_argument('--install',action='store_true')
g.add_argument('--restore',action='store_true',help='Uninstall this user plugin; never overwrite the official application')
a=p.parse_args()
sys.argv=[sys.argv[0],'status' if a.check else 'uninstall' if a.restore else 'install']
raise SystemExit(main())
