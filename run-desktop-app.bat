@echo off
rem Builds the desktop app in this window, then launches Electron's GUI executable directly
rem (not via npm, which is a console program) so that this window can close behind it.
node --version || goto :failed
call npm install || goto :failed
call npx tsx scripts/check-ffmpeg.ts || goto :failed
call npm run build:desktop || goto :failed
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b

:failed
pause
