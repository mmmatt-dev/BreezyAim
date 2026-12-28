@echo off
rem Measures how the game runs on this PC. The game can do this too: choose Benchmark in the scenario browser.
echo Measuring. Windows will open and close by themselves for two or three minutes. Please leave the mouse alone.
"%~dp0BreezyAim.exe" bench --suite modes --start 0 --run sample --json > "%~dp0BreezyAim results.json"
if errorlevel 1 (echo That did not work. Leave the windows open until it is done, and try again.) else (echo Done. Send "BreezyAim results.json" back.)
pause
