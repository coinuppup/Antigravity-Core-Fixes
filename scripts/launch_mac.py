"""Compatibility entrypoint: refresh the user plugin, then use the enhanced restart policy."""
import argparse
import sys
from manage_panel import install, main

argparse.ArgumentParser(description=__doc__).parse_args()
install()
sys.argv = [sys.argv[0], 'restart', '--client-proxy', '--auto-clash']
raise SystemExit(main())
