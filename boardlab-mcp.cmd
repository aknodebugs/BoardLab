@echo off
rem Startet BoardLab aus dem Projektordner als MCP-Server (stdio) - fuer Claude und andere KI-Programme.
rem Einfacher geht es im Programm: BoardLab oeffnen, "Mit Claude verbinden". Diese Datei ist fuer alle, die den Quelltext nutzen.
rem Von Hand in Claude Code:  claude mcp add boardlab --scope user -- cmd /c PROJEKTORDNER\boardlab-mcp.cmd [freigegebener Ordner ...]
cd /d "%~dp0" || (echo [BoardLab] Projektordner nicht erreichbar: %~dp0 1>&2 & exit /b 1)
where node >nul 2>nul || (echo [BoardLab] Node.js fehlt. Das installierte BoardLab braucht es nicht: dort "Mit Claude verbinden" waehlen. 1>&2 & exit /b 1)
if not exist node_modules\tsx (echo [BoardLab] node_modules fehlt, erst "npm install" ausfuehren. 1>&2 & exit /b 1)
node --import tsx src\mcp\server.ts %*
