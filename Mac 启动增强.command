#!/bin/zsh
set -eu
# Prefer Veee; switch to Clash once after a native location rejection.
# :A resolves this file through a Desktop symlink before choosing the repo.
cd -- "${0:A:h}"
/usr/bin/env python3 -B scripts/manage_panel.py install
exec /usr/bin/env python3 -B scripts/manage_panel.py restart --client-proxy --auto-clash
