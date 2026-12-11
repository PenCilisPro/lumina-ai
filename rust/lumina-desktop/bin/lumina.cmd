@echo off
rem lumina          terminal chat with Lumina Code
rem lumina app      open the desktop app in this folder
rem Installed as <install dir>\bin\lumina.cmd; the installer puts that folder on PATH (windows/hooks.nsh).
if /i "%~1"=="app" (
  start "" "%~dp0..\Lumina.exe" --cwd="%CD%"
  exit /b 0
)
rem a real console node.exe ships in <install dir>\node (Lumina.exe has no console)
set "LUMINA_NODE=%~dp0..\node\node.exe"
if not exist "%LUMINA_NODE%" set "LUMINA_NODE=node"
"%LUMINA_NODE%" "%~dp0..\cli\lumina.js" %*
