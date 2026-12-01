@echo off
setlocal
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 "%~dp0scripts\manage_panel.py" uninstall
goto done
:python
python "%~dp0scripts\manage_panel.py" uninstall
:done
if errorlevel 1 pause
