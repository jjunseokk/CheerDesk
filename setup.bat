@echo off
cd /d "%~dp0"
echo ==========================================
echo  CheerDesk setup
echo ==========================================
echo.
echo [1/3] Installing packages...
call npm install || goto :err
echo.
echo [2/3] Building Windows installer (this can take a few minutes)...
call npm run dist:win || goto :err
echo.
echo [3/3] Starting installer...
for %%f in ("dist\*.exe") do (
  start "" "%%f"
  goto :done
)
echo Installer .exe was not found in dist folder.
goto :err
:done
echo Done. Follow the installer window.
pause
exit /b 0
:err
echo.
echo *** Setup failed. Keep this window open and tell Claude. ***
pause
exit /b 1
