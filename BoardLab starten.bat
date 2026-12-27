@echo off
rem Startet BoardLab als Desktop-Anwendung.
rem Das Projekt liegt auf einem Netzlaufwerk; Electron kann von dort nicht starten (Chromium-Sandbox).
rem Deshalb wird die Electron-Laufzeit einmalig lokal nach %LOCALAPPDATA%\BoardLab kopiert.
setlocal
cd /d "%~dp0"
if errorlevel 1 (
  set "WHY=Der Projektordner ist nicht erreichbar. Ist das Netzlaufwerk verbunden?"
  goto fail
)
where node >nul 2>nul
if errorlevel 1 (
  set "WHY=Node.js fehlt. Bitte Node.js 22 oder neuer installieren und dann noch einmal starten."
  goto fail
)
if not exist node_modules (
  echo Richte BoardLab ein, das dauert einige Minuten ...
  call npm install
  if errorlevel 1 (
    set "WHY=npm install ist fehlgeschlagen. Meist fehlt das Internet; der Grund steht oben."
    goto fail
  )
)
rem Laufzeit je Electron-Version: Nach einer Aktualisierung startet BoardLab nicht weiter mit der alten.
set "EV="
for /f "tokens=2 delims=:, " %%v in ('findstr /c:"\"version\"" "node_modules\electron\package.json"') do if not defined EV set "EV=%%~v"
if not defined EV (
  set "WHY=Electron fehlt. Bitte npm install im Projektordner ausfuehren."
  goto fail
)
set "RT=%LOCALAPPDATA%\BoardLab\electron-%EV%"
rem fertig.txt entsteht erst nach dem ganzen Kopieren: Eine abgebrochene Kopie gilt sonst als fertig
if exist "%RT%\electron.exe" if exist "%RT%\fertig.txt" goto built
echo Richte Laufzeit ein ...
rem Seit Electron 42 laedt npm install die Laufzeit nicht mehr mit
if not exist "node_modules\electron\dist\electron.exe" call npx --no-install install-electron
if not exist "node_modules\electron\dist\electron.exe" (
  set "WHY=Electron-Laufzeit fehlt. Bitte mit Internet noch einmal starten."
  goto fail
)
rem robocopy meldet 0 bis 7, wenn alles kopiert ist, ab 8 einen Fehler
robocopy "node_modules\electron\dist" "%RT%" /E /R:2 /W:2 /NFL /NDL /NJH /NJS >nul
if errorlevel 8 (
  set "WHY=Die Laufzeit liess sich nicht vollstaendig nach %RT% kopieren. Laeuft BoardLab noch, bitte beenden; sonst Speicherplatz und Netzlaufwerk pruefen."
  goto fail
)
>"%RT%\fertig.txt" echo %EV%
:built
if /i "%~1"=="--build" goto build
if not exist "out\main\index.js" goto build
rem Quellen neuer als der Build? Dann neu bauen, sonst startet die App mit altem Stand.
node tools\build-stale.mjs
if errorlevel 1 goto build
goto run
:build
call npm run build
if errorlevel 1 (
  set "WHY=BoardLab liess sich nicht bauen; der Grund steht oben."
  goto fail
)
:run
start "" "%RT%\electron.exe" "%~dp0."
if errorlevel 1 (
  set "WHY=BoardLab liess sich nicht starten."
  goto fail
)
exit /b 0
:fail
echo %WHY%
pause
exit /b 1
