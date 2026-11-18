/**
 * 夸克网盘 WebDAV 服务器入口（零依赖，Node >= 18）
 *
 * 路由：
 *   POST /internal/cookie   浏览器插件推送 Cookie（需 x-plugin-token）
 *   GET  /internal/status   插件探活
 *   GET  /api/status        Web UI 状态
 *   GET  /api/list?path=    Web UI 文件列表
 *   POST /api/cookie        Web UI 手动粘贴 Cookie
 *   GET  /                  Web UI 页面（浏览器访问）
 *   GET  /stream/<路径>     视频流（可给 VLC 等直接播放）
 *   其余                    WebDAV（PROPFIND / GET / HEAD）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const config = require('./config');
const quark = require('./quark');
const tree = require('./tree');
const webdav = require('./webdav');

const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

// 服务器本次启动的标识：插件据此识别"服务器重启过"并自动重推 Cookie
const bootId = Date.now();

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** 校验插件令牌（自定义头会触发 CORS 预检，本地服务器不回 CORS 头，可防网页 CSRF） */
function checkPluginToken(req) {
  return req.headers['x-plugin-token'] === config.token;
}

/** 校验同源（手动粘贴 cookie 的 API） */
function checkSameOrigin(req) {
  const origin = req.headers.origin || '';
  const referer = req.headers.referer || '';
  if (!origin && !referer) return true; // curl 等本机工具
  return (
    /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?([\/#]|$)/i.test(origin) ||
    /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//i.test(referer)
  );
}

async function handleApiList(req, res, url) {
  const pathname = url.searchParams.get('path') || '/';
  const item = await tree.resolve(pathname);
  if (!item.dir) {
    json(res, 400, { error: '不是目录' });
    return;
  }
  const list = await quark.listDir(item.fid);
  json(res, 200, {
    path: pathname,
    items: list.map((f) => ({
      name: f.file_name,
      dir: f.dir,
      size: f.size,
      mtime: f.mtime,
      category: f.category,
    })),
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method.toUpperCase();
  // 统一的错误输出
  const fail = (e) => {
    if (res.headersSent) {
      try { res.destroy(); } catch {}
      return;
    }
    const status =
      e.name === 'NotFound' ? 404
      : e.code === 'NO_COOKIE' || e.code === 'COOKIE_EXPIRED' ? 401
      : 500;
    const msg = status === 401 ? String(e.message) : `${e.message || '服务器内部错误'}`;
    if (method === 'PROPFIND' || !/^\/(api|internal|stream)/.test(pathname)) {
      // WebDAV 客户端：返回简短错误体
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(msg);
    } else {
      json(res, status, { error: msg, code: e.code || null });
    }
    if (status === 500) console.error('[server]', e);
  };

  // 访问日志（调试 Infuse 等客户端请求行为）
  const ua = String(req.headers['user-agent'] || '');
  res.on('finish', () => {
    if (pathname === '/favicon.ico' || pathname === '/api/status') return;
    let show = pathname;
    try { show = decodeURIComponent(pathname); } catch {}
    if (show.length > 100) show = show.slice(0, 97) + '...';
    const extra = req.headers.range ? ` [${req.headers.range}]` : '';
    console.log(`[dav] ${method} ${show}${extra} -> ${res.statusCode}  ua="${ua.slice(0, 48)}"`);
  });

  try {
    // ---------- 插件内部接口 ----------
    if (pathname === '/internal/cookie' && method === 'POST') {
      if (!checkPluginToken(req)) {
        json(res, 403, { error: 'token 不匹配' });
        return;
      }
      const body = JSON.parse(await readBody(req) || '{}');
      const ck = (body.cookie || '').trim();
      if (!ck) {
        json(res, 400, { error: 'cookie 为空' });
        return;
      }
      quark.setCookie(ck);
      tree.clearCache();
      const account = await quark.accountInfo().catch(() => null);
      json(res, 200, {
        ok: true,
        account: account ? account.nickname || account.name || '已登录' : null,
        updatedAt: Date.now(),
      });
      return;
    }

    if (pathname === '/internal/status' && method === 'GET') {
      json(res, 200, {
        ok: true,
        bootId, // 服务器本次启动的标识：变化即代表服务器重启过，插件应立即重推 Cookie
        hasCookie: quark.hasCookie(),
        // 插件心跳据此决定是否推送：无 cookie / cookie 被判失效时需要
        needCookie: !quark.hasCookie() || quark.isCookieInvalid(),
        port: config.port,
      });
      return;
    }

    // ---------- Web UI ----------
    if (pathname === '/api/status' && method === 'GET') {
      const info = quark.hasCookie() ? await quark.accountInfo().catch(() => null) : null;
      json(res, 200, {
        hasCookie: quark.hasCookie(),
        account: info ? { nickname: info.nickname || info.name || '' } : null,
        member: info ? !!(info.member_status || info.is_member) : false,
        host: config.host,
        port: config.port,
        mode: config.mode,
        auth: !!config.auth,
        davUrl: `http://${config.host}:${config.port}/`,
        streamUrl: `http://${config.host}:${config.port}/stream/<网盘路径>`,
      });
      return;
    }

    if (pathname === '/api/list' && method === 'GET') {
      await handleApiList(req, res, url);
      return;
    }

    if (pathname === '/api/cookie' && method === 'POST') {
      if (!checkSameOrigin(req)) {
        json(res, 403, { error: '非法来源' });
        return;
      }
      const body = JSON.parse(await readBody(req) || '{}');
      const ck = (body.cookie || '').trim();
      if (!ck) {
        json(res, 400, { error: 'cookie 为空' });
        return;
      }
      quark.setCookie(ck);
      tree.clearCache();
      const account = await quark.accountInfo().catch(() => null);
      json(res, 200, {
        ok: true,
        account: account ? account.nickname || account.name || null : null,
      });
      return;
    }

    // ---------- 视频流（可脱离 WebDAV 直接给播放器） ----------
    if (pathname.startsWith('/stream/') && (method === 'GET' || method === 'HEAD')) {
      const filePath = pathname.slice('/stream'.length); // 保留前导 /
      if (!webdav.checkAuth(req, res)) return;
      const item = await tree.resolve(filePath);
      if (item.dir) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('这是一个目录，不是文件');
        return;
      }
      const dl = await quark.downloadUrl(item.fid);
      if (config.mode === 'redirect') {
        res.writeHead(302, { Location: dl });
        res.end();
        return;
      }
      await webdav.proxyStream(req, res, dl, item.mtime);
      return;
    }

    // ---------- 页面 / 静态 ----------
    if ((pathname === '/' || pathname === '/index.html') && (method === 'GET' || method === 'HEAD')) {
      const accept = String(req.headers.accept || '');
      if (accept.includes('text/html') || accept.includes('*/*') || accept === '') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(indexHtml);
        return;
      }
    }

    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    // ---------- 其余全部交给 WebDAV ----------
    await webdav.handle(req, res, pathname);
  } catch (e) {
    fail(e);
  }
});

// 启动
quark.loadCookie();

// 关键：延长 keep-alive。Node 默认 5 秒就会关闭空闲连接，
// 播放器（Infuse 等）复用已被服务端关闭的连接会导致周期性卡顿
server.keepAliveTimeout = 120 * 1000; // 空闲连接保活 2 分钟
server.headersTimeout = 125 * 1000;
server.maxRequestsPerSocket = 0; // 不限制单连接请求数

server.listen(config.port, config.host, () => {
  const shown = quark.hasCookie();
  console.log('');
  console.log('  ╭──────────────────────────────────────────────╮');
  console.log('  │   夸克网盘 WebDAV 已启动                      │');
  console.log('  ├──────────────────────────────────────────────┤');
  console.log(`  │   Web 管理页 : http://${config.host}:${config.port}/`);
  console.log(`  │   WebDAV 地址 : http://${config.host}:${config.port}/`);
  console.log(`  │   流播放     : http://${config.host}:${config.port}/stream/<路径>`);
  console.log(`  │   播放模式   : ${config.mode === 'redirect' ? '302 重定向' : '本地代理（推荐）'}`);
  console.log(`  │   Cookie 状态: ${shown ? '已有缓存' : '等待浏览器插件推送'}`);
  console.log('  ╰──────────────────────────────────────────────╯');
  console.log('');
  console.log('  播放器（Infuse/VLC/nPlayer 等）添加 WebDAV 即可播放网盘视频');
  console.log('  按 Ctrl+C 停止服务');
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`端口 ${config.port} 已被占用。换端口: QUARK_DAV_PORT=9426 node server/index.js`);
    process.exit(1);
  }
  console.error(e);
});

// 进程级兜底：单个请求的未捕获异常不允许杀死整个服务
process.on('uncaughtException', (e) => {
  console.error('[uncaught]', e && e.stack || e);
});
process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', e && (e.stack || e.message) || e);
});
