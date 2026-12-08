@echo off
rem lumina          terminal chat with Lumina Code (runs on the app's bundled Node)
rem lumina app      open the desktop app in this folder
if /i "%~1"=="app" (
  start "" "%~dp0..\..\Lumina.exe" --cwd="%CD%"
  exit /b 0
)
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\Lumina.exe" "%~dp0..\cli\lumina.js" %*
