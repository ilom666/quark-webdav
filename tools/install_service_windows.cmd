@echo off
chcp 65001 >nul
title 安装夸克网盘 WebDAV 开机自启（Windows）
cd /d "%~dp0.."

echo ============================================
echo   安装夸克网盘 WebDAV 开机自启服务
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node 18+ : https://nodejs.org/
    pause
    exit /b 1
)

set "SCRIPT=%~dp0..\server\index.js"
set "TASKNAME=QuarkWebDAV"

echo 正在创建计划任务 "%TASKNAME%"（登录时自动启动）...
schtasks /Create /TN "%TASKNAME%" /TR "\"node\" \"%SCRIPT%\"" /SC ONLOGON /F /RL HIGHEST

if errorlevel 1 (
    echo [提示] 创建失败，请右键此文件选择"以管理员身份运行"重试
) else (
    echo.
    echo [成功] 开机自启已安装
    echo   立即启动服务: schtasks /Run /TN "%TASKNAME%"
    echo   停止服务: schtasks /End /TN "%TASKNAME%"
    echo   卸载自启: tools\uninstall_service_windows.cmd
)
echo.
pause
