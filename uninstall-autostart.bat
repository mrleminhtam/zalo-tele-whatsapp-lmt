@echo off
cd /d "%~dp0"
for %%I in (.) do set FOLDER_NAME=%%~nxI
set TASK_NAME=ZaloTG_%FOLDER_NAME%_Watchdog
set STARTUP_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\ZaloTG_%FOLDER_NAME%.vbs

echo Dang go bo tu khoi dong ngam cho %FOLDER_NAME%...
schtasks /Delete /TN "%TASK_NAME%" /F 2>nul
if exist "%STARTUP_VBS%" del /f /q "%STARTUP_VBS%"
echo Da go bo tu khoi dong (hay tat bot tren Web UI hoac Task Manager neu dang chay).
pause
