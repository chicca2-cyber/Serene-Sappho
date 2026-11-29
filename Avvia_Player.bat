@echo off
title Aura Music Player
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
echo ===================================================
echo   Avvio di Aura Music Player in corso...
echo ===================================================
call "%LOCALAPPDATA%\Programs\nodejs\npm.cmd" run dev
