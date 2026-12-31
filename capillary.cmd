@echo off
setlocal
where.exe py.exe >nul 2>&1
if errorlevel 1 (
    python.exe -X utf8 "%~dp0capillary" %*
) else (
    py.exe -3 -X utf8 "%~dp0capillary" %*
)
exit /b %errorlevel%
