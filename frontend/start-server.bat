@echo off
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
if not exist .next\BUILD_ID call npm run build
call npx next start -H 0.0.0.0 -p 3000 >> server.log 2>&1
