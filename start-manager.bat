@echo off
title Zalo Telegram Bot 1 - Web UI Manager (Auto-Restart)
cd /d "%~dp0"

:: Luu y: Goi truc tiep node.exe (khong goi "npm ..." khong co "call")
:: de cmd.exe KHONG BAO GIO tu thoat khi tien trinh con ket thuc.
:loop
if not exist "dist\web\main.js" (
  echo [%date% %time%] Chua co thu muc dist, dang bien dich...
  call npm run build
)
echo [%date% %time%] Dang khoi dong Web UI + Bot Manager (Port 3801)...
node --disable-warning=DEP0205 dist/web/main.js
set EXIT_CODE=%errorlevel%
echo [%date% %time%] Web Manager da dung (code=%EXIT_CODE%). Tu dong bat lai sau 5 giay... (Bam Ctrl+C neu muon tat han)
timeout /t 5 /nobreak >nul
goto loop
