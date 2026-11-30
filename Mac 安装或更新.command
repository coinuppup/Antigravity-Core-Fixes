#!/bin/bash
cd "$(dirname "$0")" || exit 1
/usr/bin/env python3 scripts/manage_panel.py "${1:-install}"
result=$?
printf '\n按回车退出...'
read -r _
exit "$result"
