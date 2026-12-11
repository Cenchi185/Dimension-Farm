@echo off
setlocal

where mvn.cmd >nul 2>&1
if errorlevel 1 (
    echo Maven was not found on PATH.
    pause
    exit /b 1
)

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo npm was not found on PATH.
    pause
    exit /b 1
)

start "Dimension Farm - Backend" /D "%~dp0backend" cmd.exe /d /k "mvn.cmd spring-boot:run"
start "Dimension Farm - Frontend" /D "%~dp0frontend" cmd.exe /d /k "npm.cmd run dev"
