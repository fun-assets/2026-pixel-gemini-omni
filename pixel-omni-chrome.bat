@echo off
rem KIOSK_CHROME_ARGS is set by scripts\windows.js to choose the screen.
rem Open the game in full-screen Chrome (Windows). Start the servers first. Keep this file ASCII only.
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" goto notfound

start "" "%CHROME%" --user-data-dir="%LOCALAPPDATA%\pixel-omni-kiosk" --kiosk --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check %KIOSK_CHROME_ARGS% "https://localhost:5173/?kiosk=1"
exit /b 0

:notfound
echo Google Chrome not found. Please install it first.
pause
exit /b 1
