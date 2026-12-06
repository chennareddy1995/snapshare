@echo off
title Snapshare
rem Double-click this file to start Snapshare on Windows.
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed yet.
  echo Download the LTS version from https://nodejs.org , install it, then double-click this file again.
  start "" https://nodejs.org/en/download
  pause
  exit /b
)

if not exist node_modules (
  echo Installing Snapshare's building blocks. This takes about a minute the first time...
  call npm install
  if errorlevel 1 (
    echo Installation failed. Check your internet connection and try again.
    pause
    exit /b
  )
)

if "%ADMIN_PASSWORD%"=="" set /p ADMIN_PASSWORD=Choose an admin password and press Enter: 

echo.
echo Snapshare is starting. Your browser will open http://localhost:3000/admin
echo Keep this window open while you use the app. Close it to stop the app.
echo.
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3000/admin"
call npm start
pause
