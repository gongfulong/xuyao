@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "NODE_BIN="
for /f "delims=" %%i in ('where.exe $PATH:node.exe 2^>nul') do if not defined NODE_BIN set "NODE_BIN=%%i"
if not defined NODE_BIN (
  echo Please install Node.js 24 and try again.
  pause
  exit /b 1
)
"%NODE_BIN%" "%~dp0scripts\windows.mjs" install --serve
if errorlevel 1 (
  pause
  exit /b 1
)
