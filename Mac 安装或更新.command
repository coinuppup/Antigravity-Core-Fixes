#!/bin/zsh
cd -- "${0:A:h}" || exit 1
/usr/bin/env python3 -B scripts/manage_panel.py "${1:-remount}"
result=$?
printf '\n按回车退出...'
read -r _
exit "$result"
