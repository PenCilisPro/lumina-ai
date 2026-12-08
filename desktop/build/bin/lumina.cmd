@echo off
rem Opens Lumina Code in the current folder. Installed on PATH by the Lumina installer.
start "" "%~dp0..\..\Lumina.exe" --cwd="%CD%" %*
