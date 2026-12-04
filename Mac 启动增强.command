#!/bin/zsh
set -eu
# Detect the active Veee/Clash proxy; prefer Veee, never switch on failure.
# :A resolves this file through a Desktop symlink before choosing the repo.
cd -- "${0:A:h}"
exec /usr/bin/env python3 -B scripts/manage_panel.py restart --client-proxy
