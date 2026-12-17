@echo off
cd /d "%~dp0"
for %%I in (.) do set FOLDER_NAME=%%~nxI
set TASK_NAME=ZaloTG_%FOLDER_NAME%_Watchdog
set VBS_PATH=%~dp0watchdog.vbs
set STARTUP_VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\ZaloTG_%FOLDER_NAME%.vbs

echo Dang cai dat tu khoi dong ngam cung Windows + tu phuc hoi mỗi 2 phut cho %FOLDER_NAME%...
> "%STARTUP_VBS%" echo CreateObject("WScript.Shell").Run "wscript.exe """"%VBS_PATH%""""", 0, False
schtasks /Create /SC MINUTE /MO 2 /TN "%TASK_NAME%" /TR "wscript.exe \"%VBS_PATH%\"" /F
schtasks /Run /TN "%TASK_NAME%"
echo Da cai dat va khoi chay ngam thanh cong!
pause
