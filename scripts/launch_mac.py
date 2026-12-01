"""Compatibility launcher: renderer bridge only; no main-process Inspector."""
import argparse,sys
from manage_panel import main
argparse.ArgumentParser(description=__doc__).parse_args()
sys.argv=[sys.argv[0],'launch']
raise SystemExit(main())
