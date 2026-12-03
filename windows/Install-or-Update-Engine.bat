@echo off
rem Chess engine manager: installs, updates and configures the human-centered
rem chess engine. Double-click this file.
rem
rem It downloads the newest manager script from the project's latest GitHub
rem release, so the manager itself is always up to date, and runs it.
rem Optional: pass an install folder, e.g.  Install-or-Update-Engine.bat D:\chess\engine

setlocal
title Chess engine manager
set "PS1=%TEMP%\chess-engine-manager.ps1"
set "URL=https://github.com/melicharwork-boop/chessengine1/releases/latest/download/setup-engine.ps1"

echo Downloading the latest engine manager...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -OutFile '%PS1%' } catch { Write-Host $_.Exception.Message -ForegroundColor Red; exit 1 }"
if errorlevel 1 (
    if exist "%PS1%" (
        echo Could not download the newest manager; using the copy from last time.
    ) else (
        echo Could not download the engine manager. Check your internet connection and try again.
        pause
        exit /b 1
    )
)

if "%~1"=="" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" -Launcher "%~f0"
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" -Launcher "%~f0" -InstallDir "%~1"
)
if errorlevel 1 pause
