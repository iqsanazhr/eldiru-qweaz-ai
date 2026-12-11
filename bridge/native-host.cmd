@echo off
if exist "C:\Program Files\nodejs\node.exe" (
  "C:\Program Files\nodejs\node.exe" "%~dp0native-host.mjs"
) else (
  node "%~dp0native-host.mjs"
)
