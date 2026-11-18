#!/bin/bash
# 把夸克网盘 WebDAV 注册为 macOS 开机自启 + 崩溃自动重启的服务
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT_DIR="$(pwd)"
NODE_PATH="$(command -v node || true)"
PLIST_DST="$HOME/Library/LaunchAgents/com.quark.webdav.plist"

if [ -z "$NODE_PATH" ]; then
  echo "❌ 未找到 node，请先安装 Node.js >= 18"
  exit 1
fi
mkdir -p "$PROJECT_DIR/data"

# 停掉手动启动的实例（占用 9425 端口的进程），避免端口冲突
OLD_PIDS=$(lsof -ti :9425 2>/dev/null || true)
if [ -n "$OLD_PIDS" ]; then
  echo "停止已有的手动服务实例 (PID: $OLD_PIDS)..."
  echo "$OLD_PIDS" | xargs kill 2>/dev/null || true
  sleep 1
fi

# 用 python 生成 plist，避免项目路径中的空格/特殊字符导致替换出错
python3 - "$PROJECT_DIR/tools/launchd.plist" "$PLIST_DST" "$NODE_PATH" "$PROJECT_DIR" <<'PY'
import sys
src, dst, node, project = sys.argv[1:5]
with open(src, "r", encoding="utf-8") as f:
    content = f.read()
content = content.replace("__NODE_PATH__", node).replace("__PROJECT_DIR__", project)
with open(dst, "w", encoding="utf-8") as f:
    f.write(content)
print("已生成配置文件:", dst)
PY

launchctl unload -w "$PLIST_DST" 2>/dev/null || true
launchctl load -w "$PLIST_DST"
sleep 2

if launchctl list | grep -q 'com.quark.webdav'; then
  echo "✅ 服务已安装并启动：开机自启 + 崩溃自动重启"
  echo "   查看日志: tail -f $PROJECT_DIR/data/server.log"
  echo "   服务地址: http://127.0.0.1:9425"
else
  echo "❌ 安装失败，请检查: $PLIST_DST"
  exit 1
fi
