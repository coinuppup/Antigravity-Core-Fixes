"""Remove the user plugin; official installation files are never overwritten."""
import sys
from manage_panel import main
sys.argv=[sys.argv[0],'uninstall']
raise SystemExit(main())
