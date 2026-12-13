#!/bin/zsh
set -eu

case "${1:-}" in
  '') (( $# == 0 )) || exit 2 ;;
  --remount-only) (( $# == 1 )) || exit 2 ;;
  *)
    print -u2 -- '用法：Mac 启动增强.command [--remount-only]'
    exit 2
    ;;
esac

# Resolve the repository before invoking the manager through a Desktop symlink.
cd -- "${0:A:h}"
/usr/bin/env python3 -B scripts/manage_panel.py remount
if (( $# == 0 )); then
  exec /usr/bin/env python3 -B scripts/manage_panel.py restart --client-proxy --auto-clash
fi
