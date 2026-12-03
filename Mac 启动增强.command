#!/bin/zsh
set -eu
# Follow the active macOS system proxy, regardless of which client owns it.
# :A resolves this file through a Desktop symlink before choosing the repo.
cd -- "${0:A:h}"
exec /usr/bin/env python3 -B scripts/manage_panel.py restart --system-proxy
