@echo off
chcp 65001 >nul
title 夸克网盘 WebDAV 服务
cd /d "%~dp0"

echo 正在启动夸克网盘 WebDAV 服务...
where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node 18+ : https://nodejs.org/
    pause
    exit /b 1
)

echo.
echo   服务地址: http://127.0.0.1:9425
echo   按 Ctrl+C 停止服务
echo.
node server\index.js
pause
