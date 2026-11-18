# 夸克网盘 WebDAV（quark-webdav）

把夸克网盘变成本地 WebDAV 服务，用 **Infuse / VLC / nPlayer / PotPlayer** 等任意本地播放器直接播放网盘视频，也内置了网页播放器（浏览器直接看）。

**零依赖**：Node.js 标准库实现，无需 `npm install`。

```
夸克网盘 ←(API)← 本地 WebDAV 服务器(127.0.0.1:9425) ←→ 你的播放器 / 浏览器
              ↑ Cookie
        Chrome 插件（自动同步，免手动复制）
```

参考了开源项目 [quark-auto-save](https://github.com/Cp0204/quark-auto-save) 的夸克接口实现。

---

## ⚠️ 免责声明

1. 本项目是**个人非官方工具**，与夸克网盘（夸克公司）无任何关联、授权或背书。
2. 使用前请确保你**拥有网盘内容的合法访问权**，并遵守夸克网盘的服务条款与当地法律法规。
3. 本项目**仅供个人本地合法使用**，禁止用于任何形式的盗版传播、批量下载、商业牟利或绕过付费限制等违规行为。
4. 因使用本项目导致的**账号封禁、数据丢失、版权纠纷或其他损失**，由使用者自行承担，项目作者不承担任何责任。
5. 项目按「现状」提供，不提供任何明示或暗示的保证；作者保留随时修改或停止维护的权利。

---

## 快速开始（3 步）

### 1. 启动本地服务器

要求 Node.js ≥ 18（`node -v` 检查，[下载地址](https://nodejs.org/)）：

```bash
cd quark-webdav
node server/index.js
```

- **macOS**：双击 `start.command` 启动；或用 `./tools/install_service.sh` 安装开机自启
- **Windows**：双击 `start.cmd` 启动；或用 `tools\install_service_windows.cmd` 安装开机自启（需管理员权限）

看到 `夸克网盘 WebDAV 已启动` 即成功。

### 2. 安装浏览器插件（自动同步 Cookie）

1. 打开 Chrome / Edge，访问 `chrome://extensions`
2. 打开右上角「**开发者模式**」
3. 点击「**加载已解压的扩展程序**」，选择本项目的 `extension` 文件夹
4. 登录 [pan.quark.cn](https://pan.quark.cn)
5. 点击插件图标 → 「**立即同步 Cookie**」，显示「已同步（昵称）」即成功

之后插件会全自动同步 Cookie，无需手动干预：

- **心跳探测（默认每 1 分钟，可在弹窗设定 1/5/10/30/60 分钟或关闭）**：轻量探测本地服务器，一旦发现
  - 服务器重启过（bootId 变化）→ 1 分钟内自动重推 Cookie，电脑/服务器重启后无需手动同步
  - Cookie 被判定失效 → 自动推送浏览器里的最新 Cookie
- 夸克登录状态变化时（即时同步）
- 浏览器启动 / 插件安装时

弹窗中的「同步记录」可查看每次自动同步的时间和结果，用来确认自动同步正常工作。

### 3. 播放

**方式 A · 网页直接看**：浏览器打开 <http://127.0.0.1:9425>，像网盘一样点开视频即可播放。

**方式 B · 本地播放器（推荐）**：在播放器中添加 WebDAV：

| 播放器 | 添加方式 |
|---|---|
| Infuse (Mac/iOS) | 新增其他 → WebDAV，地址 `127.0.0.1`，端口 `9425`，无密码 |
| VLC | 媒体 → 打开网络串流：`http://127.0.0.1:9425/stream/路径/文件.mp4`，或直接挂 WebDAV |
| nPlayer | 网络 → WebDAV → `http://127.0.0.1:9425` |
| PotPlayer | 打开链接：`http://127.0.0.1:9425/stream/...` |

> WebDAV 地址：`http://127.0.0.1:9425/`（无需账号密码）
> 直链流地址：`http://127.0.0.1:9425/stream/<网盘路径>`（支持 Range，可拖进度条）

---

## 配置（可选，环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `QUARK_DAV_PORT` | `9425` | 服务端口 |
| `QUARK_DAV_MODE` | `proxy` | `proxy` 本地代理流（最稳）；`redirect` 302 直链（省资源） |
| `QUARK_DAV_TOKEN` | `quarkdav-local` | 插件推送令牌（需同时改 `extension/background.js`） |
| `QUARK_DAV_USER/PASS` | 无 | 开启 WebDAV Basic Auth（播放器需要账号密码时用） |
| `QUARK_DAV_HOST` | `127.0.0.1` | 监听地址（改 `0.0.0.0` 可供局域网设备访问，注意 Cookie 安全） |

示例：

```bash
QUARK_DAV_PORT=9426 QUARK_DAV_MODE=redirect node server/index.js
```

局域网电视/盒子播放：`QUARK_DAV_HOST=0.0.0.0` 启动后，播放器连 `http://电脑IP:9425`。

## Windows 使用

下载 Windows 包（zip）解压后：

1. 安装 Node.js 18+（[官网](https://nodejs.org/)），安装时勾选「Add to PATH」
2. 双击 `start.cmd` 启动服务（窗口不要关闭；关闭即停止服务）
3. 若要开机自启：右键 `tools\install_service_windows.cmd` → **以管理员身份运行**（创建 Windows 计划任务）
4. 同 macOS 一样安装浏览器插件并登录夸克网盘即可

卸载自启：`tools\uninstall_service_windows.cmd`（管理员运行）。

## 开机自启与进程保活（macOS，推荐）

手动运行的 `node server/index.js` 会因关闭终端、系统重启、进程崩溃而中断。项目提供了交给 macOS `launchd` 托管的一键安装（**已在本机安装完成**）：

```bash
./tools/install_service.sh    # 安装：登录自动启动 + 崩溃自动拉起，日志写入 data/server.log
./tools/uninstall_service.sh  # 卸载（不再自启）
```

- 崩溃或意外退出后，launchd 会在数秒内自动拉起（实测强杀进程后 4 秒恢复）
- 登录 Mac 后自动启动，无需手动运行任何命令
- 日志：`tail -f data/server.log`（错误日志 `data/server.err.log`）
- Mac 睡眠期间系统会暂停所有进程，这是正常行为；唤醒后服务自动继续，插件心跳会在 1 分钟内确保 Cookie 有效

> App Nap 针对 GUI 应用，命令行 Node 进程本身不受影响；真正需要防范的是终端关闭和进程退出，已由 launchd 解决。

## 常见问题

- **状态显示「未连接夸克」**：插件里点「立即同步」；确认浏览器已登录 pan.quark.cn。也可在网页管理页右上角「使用说明」中手动粘贴 Cookie（F12 → 网络 → 任意请求 → 复制 Cookie 请求头）。
- **播放卡顿**：与夸克账号会员限速有关；确认 `proxy` 模式下本机 CPU/网络正常。
- **直链失效**：本项目会在直链过期前自动刷新（缓存 20 分钟），cookie 也会随上游响应自动续期。
- **mkv 等格式浏览器放不了**：浏览器 `<video>` 只支持 mp4/webm 等，网页里会提示改用本地播放器（VLC 等）打开。

## 联系方式

有问题请联系：**QQ3545996137**

## 🔒 安全提示

### Cookie 安全（重要）

- 本项目通过浏览器插件读取你的夸克登录 Cookie（含 `__puus`、`__uid` 等敏感字段），**这些 Cookie 等同于你的账号凭证**。
- Cookie 缓存在 `data/cookie.json`（macOS/Linux 权限 600）。**切勿**将该文件提交到 Git、分享给他人或上传到任何网盘。项目 `.gitignore` 已排除 `data/`。
- 若不慎泄露 Cookie，请立即在夸克网盘退出登录所有设备，并重新登录使旧 Cookie 失效。
- 公开仓库/分享代码前，务必确认 `data/`、日志、截图中没有包含 Cookie 或账号信息。

### 服务监听范围

- 服务**默认只监听 `127.0.0.1`**，仅本机可访问，不会暴露到局域网或公网。
- 若修改 `QUARK_DAV_HOST=0.0.0.0` 供局域网设备访问，**任何能连到你这台机器的人都能读取你的网盘文件**（服务默认无密码）。此时强烈建议：
  - 设置 `QUARK_DAV_USER` / `QUARK_DAV_PASS` 开启 Basic Auth
  - 仅在可信的局域网环境使用，切勿直接暴露到公网
  - 用完及时改回 `127.0.0.1`

### 接口防护

- 插件推送接口带令牌校验（`x-plugin-token`），本地服务器不返回 CORS 头，恶意网页无法伪造请求窃取或篡改 Cookie。
- 服务为**只读 WebDAV**：不支持上传、删除、修改网盘文件，从设计上降低了误操作风险。

### 第三方代码

- 浏览器插件以「开发者模式」加载，拥有读取 Cookie 的权限。请确认插件来源可信，安装后留意浏览器扩展权限变化。
- 参考的开源项目及本项目的依赖请自行审阅；对安全性有更高要求者，建议阅读 `server/` 与 `extension/` 源码后再使用。

## 目录结构

```
kuakewangpan/
├── server/            # 本地 WebDAV 服务器（零依赖）
│   ├── index.js       # 入口与路由
│   ├── config.js      # 配置
│   ├── quark.js       # 夸克 API（列目录/直链/账号）
│   ├── tree.js        # 网盘路径解析 + 缓存
│   ├── webdav.js      # WebDAV 协议 + 视频流代理
│   └── public/        # 网页管理页
├── extension/         # Chrome/Edge 插件（MV3）
│   ├── background.js  # Cookie 自动同步
│   └── popup.html/js  # 插件弹窗
├── tools/gen_icons.py # 图标生成脚本
└── start.command      # macOS 双击启动
```

## 📄 许可证

本项目采用 [MIT License](LICENSE) 开源。

Copyright (c) 2026 quark-webdav contributors

详见 [LICENSE](LICENSE) 文件。请在遵守免责声明与使用条款的前提下使用。
