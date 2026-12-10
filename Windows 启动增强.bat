@echo off
setlocal
where py.exe >nul 2>&1
if errorlevel 1 goto python
py -3 -B "%~dp0scripts\manage_panel.py" remount
if errorlevel 1 goto install_failed
py -3 -B "%~dp0scripts\manage_panel.py" restart --client-proxy --auto-clash
set "AGCF_EXIT_CODE=%errorlevel%"
goto done
:python
python -B "%~dp0scripts\manage_panel.py" remount
if errorlevel 1 goto install_failed
python -B "%~dp0scripts\manage_panel.py" restart --client-proxy --auto-clash
set "AGCF_EXIT_CODE=%errorlevel%"
goto done
:install_failed
set "AGCF_EXIT_CODE=%errorlevel%"
:done
if not "%AGCF_EXIT_CODE%"=="0" pause
exit /b %AGCF_EXIT_CODE%
