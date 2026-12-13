@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_BIN="
for /f "delims=" %%i in ('where.exe node.exe 2^>nul') do if not defined NODE_BIN set "NODE_BIN=%%i"
if defined NODE_BIN (
  "%NODE_BIN%" -e "require('node:sqlite');process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)" >nul 2>nul
  if errorlevel 1 set "NODE_BIN="
)
if not defined NODE_BIN (
  echo Please install Node.js 24 and try again.
  pause
  exit /b 1
)
"%NODE_BIN%" server.mjs
if errorlevel 1 pause
