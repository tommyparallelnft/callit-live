@echo off
setlocal
cd /d "%~dp0"

echo.
echo   Call It  -  run locally on http://localhost:3000
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo   [x] Node is not on your PATH. Install Node 20 or newer.
  goto :done
)

if not exist "node_modules" (
  echo   Installing dependencies, one moment...
  call npm install
  if errorlevel 1 (
    echo   [x] npm install failed.
    goto :done
  )
  echo.
)

if "%ANTHROPIC_API_KEY%"=="" (
  echo   Note: ANTHROPIC_API_KEY is not set in this window, so AI parsing
  echo   is off locally. Presets and the rules engine still work.
  echo   To enable it for this window only:
  echo       set ANTHROPIC_API_KEY=sk-ant-your-key
  echo.
)

echo   Starting. Press Ctrl+C to stop.
echo   Open http://localhost:3000 as the creator,
echo   and the same address in another tab as a spectator.
echo.
node server.js

:done
echo.
pause
endlocal
