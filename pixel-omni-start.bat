@echo off
rem Windows kiosk: double-click this file and leave the window open. Keep this file ASCII only.
chcp 65001 >nul
title Pixel Omni - DO NOT CLOSE
cd /d "%~dp0"
node scripts\windows.js
echo.
pause
