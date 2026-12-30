@echo off
setlocal
chcp 65001 >nul
title TAGO - Mobile Preview
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is required.
  pause
  exit /b 1
)
echo.
echo TAGO mobile preview
echo PC: http://127.0.0.1:3000
echo For mobile, use the Wi-Fi address printed below.
echo Keep this window open while viewing the app.
echo Press Ctrl+C to stop the server.
echo The launcher checks and restarts an existing TAGO preview on this port.
echo.
node --env-file-if-exists="%~dp0.env" "%~dp0scripts\preview.mjs"
echo.
echo The preview server has stopped.
pause
