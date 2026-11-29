@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

title Antigravity 一键还原官方英文并卸载护航
node "%~dp0setup.js" --uninstall
echo.
pause
exit /b 0
