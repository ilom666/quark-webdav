#!/bin/bash
# 卸载夸克网盘 WebDAV 的开机自启服务
set -euo pipefail
PLIST="$HOME/Library/LaunchAgents/com.quark.webdav.plist"

if [ -f "$PLIST" ]; then
  launchctl unload -w "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "✅ 已卸载开机自启服务（当前运行实例也已停止）"
else
  echo "服务未安装，无需卸载"
fi
