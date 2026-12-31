@echo off
"%CAPILLARY_PYTHON%" -X utf8 "%CAPILLARY_SIGN_HELPER%" "%~1"
exit /b %errorlevel%
