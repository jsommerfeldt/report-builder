@echo off
setlocal
set "REPORT_BUILDER_HOME=%LOCALAPPDATA%\RDWDW\ReportBuilderPilot"
set "REPORT_BUILDER_PORT=8784"
set "REPORT_BUILDER_POSTGRES_DSN="
powershell.exe -NoProfile -File "%~dp0pilot.ps1" -Action Launch %*
if errorlevel 1 (
    if /I not "%~1"=="-NoBrowser" pause
    exit /b 1
)
