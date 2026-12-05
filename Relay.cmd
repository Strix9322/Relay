@echo off
setlocal
cd /d "%~dp0"
title Relay
set "ELECTRON=%~dp0node_modules\electron\dist\electron.exe"

rem First run: install the dependencies
if not exist "%ELECTRON%" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo Relay needs Node.js 22 or newer to start from source. Install it from https://nodejs.org and run this file again.
    pause
    exit /b 1
  )
  echo Installing Relay's dependencies, this takes a minute...
  call npm install
  if errorlevel 1 (
    echo The installation failed.
    pause
    exit /b 1
  )
)

rem Ask once about a desktop shortcut
set "DESKTOP=%USERPROFILE%\Desktop"
if not exist "%~dp0.launcher-asked" (
  echo asked> "%~dp0.launcher-asked"
  if not exist "%DESKTOP%\Relay.lnk" (
    choice /c YN /m "Create a Relay shortcut on the desktop"
    if not errorlevel 2 (
      set "RELAY_DIR=%~dp0"
      powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=$env:RELAY_DIR.TrimEnd('\'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:USERPROFILE+'\Desktop\Relay.lnk'); $s.TargetPath=$d+'\node_modules\electron\dist\electron.exe'; $s.Arguments='\"'+$d+'\"'; $s.WorkingDirectory=$d; $s.IconLocation=$d+'\logos\relay.ico'; $s.Description='Relay'; $s.Save()"
      echo Shortcut created on the desktop.
    )
  )
)

start "" "%ELECTRON%" "%~dp0."
endlocal
