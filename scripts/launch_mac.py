"""Compatibility launcher for the official app and current system proxy."""
import argparse
import sys
from manage_panel import main

argparse.ArgumentParser(description=__doc__).parse_args()
sys.argv = [sys.argv[0], 'restart', '--client-proxy', '--auto-clash']
raise SystemExit(main())
