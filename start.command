#!/bin/bash
# 双击启动夸克网盘 WebDAV 服务（macOS）
cd "$(dirname "$0")"

echo "正在启动夸克网盘 WebDAV 服务..."
if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未检测到 Node.js，请先安装 Node 18+: https://nodejs.org/"
  echo "按任意键退出"
  read -n 1
  exit 1
fi

node server/index.js
