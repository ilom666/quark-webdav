@echo off
chcp 65001 >nul
title 卸载夸克网盘 WebDAV 开机自启（Windows）
schtasks /Delete /TN "QuarkWebDAV" /F
if errorlevel 1 (
    echo 服务未安装或已删除
) else (
    echo 已卸载开机自启
)
pause
