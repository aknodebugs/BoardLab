@echo off
rem Startet BoardLab als MCP-Server (stdio) - fuer Claude und andere KI-Programme.
rem Einrichten in Claude Code:  claude mcp add boardlab -- cmd /c PROJEKTORDNER\boardlab-mcp.cmd   (PROJEKTORDNER = Ordner dieser Datei)
cd /d "%~dp0"
node --import tsx src\mcp\server.ts
