@echo off
title Qweaz AGY CLI Bridge (127.0.0.1:48321)
echo ====================================================
echo   Qweaz - Local Bridge untuk Antigravity CLI (agy)
echo ====================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js tidak ditemukan di PATH. Pasang Node.js 18+ terlebih dahulu.
  pause
  exit /b 1
)
node "%~dp0agy-bridge.mjs" %*
pause
