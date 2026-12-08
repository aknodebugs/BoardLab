@echo off
rem Startet BoardLab als Desktop-Anwendung.
rem Das Projekt liegt auf einem Netzlaufwerk; Electron kann von dort nicht starten (Chromium-Sandbox).
rem Deshalb wird die Electron-Laufzeit einmalig lokal nach %LOCALAPPDATA%\BoardLab kopiert.
setlocal
cd /d "%~dp0"
set "RT=%LOCALAPPDATA%\BoardLab\electron-33.4.11"
if not exist node_modules call npm install
if not exist "%RT%\electron.exe" (
  echo Richte Laufzeit ein ...
  if not exist "node_modules\electron\dist\electron.exe" (
    echo Electron-Laufzeit fehlt. Bitte "npm install" im Projektordner ausfuehren.
    pause
    exit /b 1
  )
  robocopy "node_modules\electron\dist" "%RT%" /E /NFL /NDL /NJH /NJS >nul
)
if "%1"=="--build" call npm run build
if not exist "out\main\index.js" (
  call npm run build
) else if not "%1"=="--build" (
  rem Quellen neuer als der Build? Dann neu bauen, sonst startet die App mit altem Stand.
  node tools\build-stale.mjs
  if errorlevel 1 call npm run build
)
start "" "%RT%\electron.exe" "%~dp0."
