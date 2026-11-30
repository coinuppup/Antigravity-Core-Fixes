@echo off
setlocal
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 "%~dp0scripts\manage_panel.py" install
goto done
:python
python "%~dp0scripts\manage_panel.py" install
:done
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
