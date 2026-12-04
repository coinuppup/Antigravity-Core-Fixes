#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export ANTIGRAVITY_NODE_SELECTOR_NO_DIALOG=1
exec /usr/bin/env python3 -B -u scripts/select_singapore_node.py "$@"
