@echo off
title Serene Sappho
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
echo ===================================================
echo   Avvio di Serene Sappho in corso...
echo ===================================================
call "%LOCALAPPDATA%\Programs\nodejs\npm.cmd" run dev
