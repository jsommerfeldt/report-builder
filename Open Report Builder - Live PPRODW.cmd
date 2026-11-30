@echo off
setlocal
set "REPORT_BUILDER_HOME=%LOCALAPPDATA%\RDWDW\ReportBuilderPPRODW"
set "REPORT_BUILDER_PORT=8785"
set "REPORT_BUILDER_POSTGRES_DSN=ssh-openquery://LFSQLPPRO/PPRODW"
set "REPORT_BUILDER_MODEL_CONFIG="
powershell.exe -NoProfile -File "%~dp0pilot.ps1" -Action Launch %*
if errorlevel 1 (
    if /I not "%~1"=="-NoBrowser" pause
    exit /b 1
)
