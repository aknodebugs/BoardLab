@echo off
rem Startet BoardLab als Desktop-Anwendung.
rem Das Projekt liegt auf einem Netzlaufwerk; Electron kann von dort nicht starten (Chromium-Sandbox).
rem Deshalb wird die Electron-Laufzeit einmalig lokal nach %LOCALAPPDATA%\BoardLab kopiert.
setlocal
cd /d "%~dp0"
if not exist node_modules call npm install
rem Laufzeit je Electron-Version: Nach einer Aktualisierung startet BoardLab nicht weiter mit der alten.
set "EV="
for /f "tokens=2 delims=:, " %%v in ('findstr /c:"\"version\"" "node_modules\electron\package.json"') do set "EV=%%~v"
if not defined EV (
  echo Electron fehlt. Bitte "npm install" im Projektordner ausfuehren.
  pause
  exit /b 1
)
set "RT=%LOCALAPPDATA%\BoardLab\electron-%EV%"
if not exist "%RT%\electron.exe" (
  echo Richte Laufzeit ein ...
  rem Seit Electron 42 laedt npm install die Laufzeit nicht mehr mit
  if not exist "node_modules\electron\dist\electron.exe" call npx --no-install install-electron
  if not exist "node_modules\electron\dist\electron.exe" (
    echo Electron-Laufzeit fehlt. Bitte "npx install-electron" im Projektordner ausfuehren.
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
