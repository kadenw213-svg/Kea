@echo off
rem Starts Kea's MCP server for Claude Code. With Node on this PC it runs on Node. Without it, it runs on the
rem program of Kea's own service, which nonode.ps1 finds (and installs first when it is not there yet).
setlocal
where node >nul 2>nul
if errorlevel 1 goto nonode
node "%~dp0bridge.cjs"
exit /b
:nonode
set "KEAEXE="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0nonode.ps1"`) do set "KEAEXE=%%i"
if not defined KEAEXE goto failed
set ELECTRON_RUN_AS_NODE=1
"%KEAEXE%" "%~dp0bridge.cjs"
exit /b
:failed
echo [kea] Kea could not set itself up on this PC. 1>&2
exit /b 1
