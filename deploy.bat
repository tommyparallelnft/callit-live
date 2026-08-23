@echo off
setlocal
cd /d "%~dp0"

echo.
echo   ============================================
echo     Call It  -  commit and deploy
echo   ============================================
echo   folder: %CD%
echo.

rem ---- git present? -------------------------------------------------
where git >nul 2>&1
if errorlevel 1 (
  echo   [x] Git is not on your PATH.
  echo       Install Git for Windows, reopen this window, try again.
  goto :done
)

rem ---- is this a repo? ----------------------------------------------
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
  echo   [x] This folder is not a git repository.
  echo       Run:  git init
  goto :done
)

rem ---- is a remote set? ---------------------------------------------
git remote get-url origin >nul 2>&1
if errorlevel 1 (
  echo   [x] No "origin" remote is set. Run this once:
  echo.
  echo       git remote add origin https://github.com/tommyparallelnft/callit-live.git
  echo.
  goto :done
)

for /f "delims=" %%r in ('git remote get-url origin') do set "REMOTE=%%r"
for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%b"
echo   remote: %REMOTE%
echo   branch: %BRANCH%
echo.

rem ---- anything to commit? ------------------------------------------
set "DIRTY="
for /f "delims=" %%s in ('git status --porcelain') do set "DIRTY=1"

if not defined DIRTY (
  echo   No file changes. Pushing whatever is already committed.
  echo.
  goto :push
)

echo   Changes to be committed:
echo   ------------------------
git status --short
echo.

rem ---- commit message: argument, then prompt, then timestamp --------
set "MSG=%~1"
if not defined MSG set /p "MSG=  Commit message [blank = timestamp]: "
if not defined MSG set "MSG=Update %DATE% %TIME%"

echo.
echo   Committing: %MSG%
git add -A
if errorlevel 1 (
  echo   [x] git add failed.
  goto :done
)
git commit -m "%MSG%"
if errorlevel 1 (
  echo   [x] Commit failed. Nothing was pushed.
  goto :done
)
echo.

:push
echo   Pushing to %BRANCH% ...
echo.
git push -u origin %BRANCH%
if errorlevel 1 (
  echo.
  echo   [x] Push failed.
  echo       If it asked for credentials, sign in when the browser opens
  echo       and run this again.
  echo       If it says "rejected", someone else pushed first. Run:
  echo           git pull --rebase
  echo       then run this again.
  goto :done
)

echo.
echo   ============================================
echo     Pushed. Railway redeploys automatically,
echo     usually within a minute or two.
echo.
echo     Check it is live and the AI key is loaded:
echo       your-domain/healthz
echo     Look for  "ai":true  and  "fetch":true
echo   ============================================

:done
echo.
pause
endlocal
