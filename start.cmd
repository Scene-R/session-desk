@echo off
chcp 65001 >nul
set "deskNode=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%deskNode%" set "deskNode=node"
"%deskNode%" "%~dp0manager.mjs" start --open
if errorlevel 1 pause
