@echo off
setlocal
title Install Qweaz AGY Native Messaging Host

set "BRIDGE_DIR=%~dp0"
if "%BRIDGE_DIR:~-1%"=="\" set "BRIDGE_DIR=%BRIDGE_DIR:~0,-1%"
set "MANIFEST_PATH=%BRIDGE_DIR%\com.qweaz.agybridge.json"
set "HOST_CMD=%BRIDGE_DIR%\native-host.cmd"

set "EXT_ID=%~1"
if "%EXT_ID%"=="" (
  for /f "usebackq delims=" %%i in (`node -e "const fs=require('fs'),p=require('path');const dirs=[p.join(process.env.LOCALAPPDATA||'','Microsoft/Edge/User Data/Default/Secure Preferences'),p.join(process.env.LOCALAPPDATA||'','Google/Chrome/User Data/Default/Secure Preferences'),p.join(process.env.LOCALAPPDATA||'','BraveSoftware/Brave-Browser/User Data/Default/Secure Preferences')];for(const f of dirs){try{const j=JSON.parse(fs.readFileSync(f,'utf8'));for(const [id,v] of Object.entries(j.extensions?.settings||{})){if(String(v?.path||'').toLowerCase().includes('qweaz')){console.log(id);process.exit(0);}}}catch(_){}}"`) do set "EXT_ID=%%i"
)

if "%EXT_ID%"=="" (
  set /p "EXT_ID=Masukkan Extension ID Qweaz dari edge://extensions atau chrome://extensions: "
)

if "%EXT_ID%"=="" (
  echo [ERROR] Extension ID tidak boleh kosong.
  pause
  exit /b 1
)

echo ============================================================
echo   Qweaz - Registrasi Native Messaging Host (AGY CLI Bridge)
echo ============================================================
echo Extension ID : %EXT_ID%
echo Manifest     : %MANIFEST_PATH%
echo.

node -e "const fs=require('fs');const m={name:'com.qweaz.agybridge',description:'Qweaz AGY CLI Local Bridge Launcher',path:process.argv[1],type:'stdio',allowed_origins:['chrome-extension://'+process.argv[2]+'/']};fs.writeFileSync(process.argv[3],JSON.stringify(m,null,2)+'\n','utf8');" "%HOST_CMD%" "%EXT_ID%" "%MANIFEST_PATH%"
if errorlevel 1 (
  echo [ERROR] Gagal menulis %MANIFEST_PATH%. Pastikan Node.js terpasang.
  pause
  exit /b 1
)

reg add "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.qweaz.agybridge" /ve /t REG_SZ /d "%MANIFEST_PATH%" /f >nul
reg add "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.qweaz.agybridge" /ve /t REG_SZ /d "%MANIFEST_PATH%" /f >nul
reg add "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.qweaz.agybridge" /ve /t REG_SZ /d "%MANIFEST_PATH%" /f >nul

echo [OK] Native Messaging Host berhasil didaftarkan untuk Edge, Chrome, dan Brave!
echo Sekarang klik tombol "Aktifkan Bridge" langsung dari popup Qweaz.
echo.
pause
