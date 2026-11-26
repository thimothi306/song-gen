@echo off
title Lyrics Helper - Song Sheet Generator
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Download it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First time setup: installing...
  call npm install
)

start "" http://localhost:3000
node lyrics-server.js
pause
