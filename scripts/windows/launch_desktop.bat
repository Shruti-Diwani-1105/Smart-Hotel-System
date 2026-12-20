@echo off
setlocal
set "PROJECT_ROOT=%~dp0..\.."
pushd "%PROJECT_ROOT%"

if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" "desktop\main.py" %*
    popd
    exit /b 0
)

if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" "desktop\main.py" %*
    set "EXIT_CODE=%ERRORLEVEL%"
    popd
    exit /b %EXIT_CODE%
)

where python >nul 2>nul
if %ERRORLEVEL%==0 (
    python "desktop\main.py" %*
    set "EXIT_CODE=%ERRORLEVEL%"
    popd
    exit /b %EXIT_CODE%
)

echo [ERROR] Python virtual environment (.venv) not found.
echo Run PowerShell script: scripts\windows\setup_windows.ps1
pause
popd
exit /b 1
