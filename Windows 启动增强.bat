@echo off
setlocal
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 "%~dp0scripts\manage_panel.py" launch
goto done
:python
python "%~dp0scripts\manage_panel.py" launch
:done
if errorlevel 1 pause
