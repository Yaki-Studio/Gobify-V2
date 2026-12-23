@echo off
cd /d "%~dp0"
:: Enable ANSI escape code support so colour output from Node.js renders correctly
reg add HKCU\Console /v VirtualTerminalLevel /t REG_DWORD /d 1 /f >nul 2>&1
title Gobify V2 — Debug Console
echo.
echo      ___           ___                                     ___                 
echo     /\__\         /\  \         _____                     /\__\                
echo    /:/ _/_       /::\  \       /::\  \       ___         /:/ _/_         ___   
echo   /:/ /\  \     /:/\:\  \     /:/\:\  \     /\__\       /:/ /\__\       /^|  ^|  
echo  /:/ /::\  \   /:/  \:\  \   /:/ /::\__\   /:/__/      /:/ /:/  /      ^|:^|  ^|  
echo /:/__\/\:\__\ /:/__/ \:\__\ /:/_/:/\:^|__^| /::\  \     /:/_/:/  /       ^|:^|  ^|  
echo \:\  \ /:/  / \:\  \ /:/  / \:\/:/ /:/  / \/\:\  \__  \:\/:/  /      __^|:^|__^|  
echo  \:\  /:/  /   \:\  /:/  /   \::/_/:/  /   ~~\:\/\__\  \::/__/      /::::\  \  
echo   \:\/:/  /     \:\/:/  /     \:\/:/  /       \::/  /   \:\  \      ~~~~\:\  \ 
echo    \::/  /       \::/  /       \::/  /        /:/  /     \:\__\          \:\__\
echo     \/__/         \/__/         \/__/         \/__/       \/__/           \/__/
echo.
echo  [Gobify V2] Launching...

if not exist node_modules (
  echo  [Setup] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo  [Error] Failed to install dependencies.
    pause
    exit /b 1
  )
)

set SHOW_CONSOLE=1
where node >nul 2>nul
if not errorlevel 1 (
  node -e "try { const fs=require('fs'); const path=require('path'); const p=path.join(process.env.APPDATA, 'gobify-v2-desktop', 'gobify-v2-settings.json'); if (fs.existsSync(p)) { const d=JSON.parse(fs.readFileSync(p,'utf8')); if (d && d.general && d.general.devMode === false) process.exit(2); } } catch(e) {} process.exit(0);"
  if errorlevel 2 set SHOW_CONSOLE=0
)

if "%~1"=="--debug" set SHOW_CONSOLE=1

if "%SHOW_CONSOLE%"=="1" (
  echo  [Gobify V2] Live debug console active.
  if exist "node_modules\electron\dist\electron.exe" (
    "node_modules\electron\dist\electron.exe" .
  ) else (
    call npm start
  )
  if errorlevel 1 pause
) else (
  if exist "node_modules\electron\dist\electron.exe" (
    start "" "node_modules\electron\dist\electron.exe" .
    exit
  ) else (
    call npm start
  )
)
