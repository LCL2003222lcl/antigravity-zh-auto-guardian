@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"

title Antigravity 全自动中文汉化与更新护航 - 一键安装
node "%~dp0setup.js"
if errorlevel 1 (
  echo.
  pause
  exit /b 1
)
echo.
echo ============================================================
echo  安装已完成！如需开启“打开软件即零点击自愈”，请在软件内打开：
echo  sidecar://dashboard 并将「中文汉化全自动守护」开关打开一次即可。
echo ============================================================
echo.
pause
exit /b 0
