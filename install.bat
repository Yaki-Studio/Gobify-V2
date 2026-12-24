@echo off
cd /d "%~dp0"
title Gobify V2 — Installer
echo.
echo  [Gobify V2] Checking environment and installing dependencies...
echo.

:: 1. Check / Install Latest Node.js LTS
where node >nul 2>nul
if errorlevel 1 (
  echo  [1/2] Node.js not found. Installing latest Node.js LTS...
  where winget >nul 2>nul
  if not errorlevel 1 (
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  ) else (
    echo  [Setup] winget not found. Downloading Node.js LTS installer...
    powershell -NoProfile -Command ^
      "$ProgressPreference='SilentlyContinue'; " ^
      "$idx = Invoke-RestMethod 'https://nodejs.org/dist/index.json'; " ^
      "$lts = $idx | Where-Object { $_.lts -ne $false } | Select-Object -First 1; " ^
      "$ver = $lts.version; " ^
      "$url = \"https://nodejs.org/dist/$ver/node-$ver-x64.msi\"; " ^
      "$msi = Join-Path $env:TEMP \"node-$ver-x64.msi\"; " ^
      "Write-Host \"  Downloading $url ...\"; " ^
      "Invoke-WebRequest -Uri $url -OutFile $msi; " ^
      "Start-Process msiexec.exe -Wait -ArgumentList \"/i `\"$msi`\" /passive /norestart\"; " ^
      "Remove-Item $msi -Force -ErrorAction SilentlyContinue"
  )
  set "PATH=%PATH%;%ProgramFiles%\nodejs;%LocalAppData%\Programs\nodejs"
  where node >nul 2>nul
  if errorlevel 1 (
    echo.
    echo  [Error] Node.js installation could not be verified.
    echo  Please install Node.js LTS from https://nodejs.org/ and re-run install.bat.
    pause
    exit /b 1
  )
) else (
  for /f "delims=" %%v in ('node -v') do echo  [1/2] Node.js found (%%v). Checking for LTS updates...
  where winget >nul 2>nul
  if not errorlevel 1 (
    winget upgrade -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements >nul 2>&1
  )
)

echo.
echo  [2/2] Installing Gobify V2 npm packages...
call npm install
if errorlevel 1 (
  echo.
  echo  [Error] npm install failed. Check your internet connection and try again.
  pause
  exit /b 1
)

echo.
echo  [Done] Gobify V2 is ready! Run start.bat or Gobify V2.exe to launch.
echo.
pause
