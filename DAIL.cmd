@echo off
setlocal
cd /d "%~dp0"
title DAIL
node.exe scripts\local.mjs start %*
if errorlevel 1 pause
