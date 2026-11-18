/**
 * WebDAV 只读协议实现（OPTIONS / PROPFIND / GET / HEAD）
 * 兼容 Infuse、VLC、nPlayer、PotPlayer 等播放器
 */
const quark = require('./quark');
const tree = require('./tree');
const config = require('./config');

// 常见 MIME
const MIME = {
  mp4: 'video/mp4', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  mov: 'video/quicktime', wmv: 'video/x-ms-wmv', flv: 'video/x-flv',
  webm: 'video/webm', m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t',
  rmvb: 'application/vnd.rn-realmedia-vbr', mpg: 'video/mpeg', mpeg: 'video/mpeg',
  m2ts: 'video/mp2t', ass: 'text/plain', srt: 'text/plain', ssa: 'text/plain',
  mp3: 'audio/mpeg', flac: 'audio/flac', ape: 'audio/ape', wav: 'audio/wav',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  txt: 'text/plain', pdf: 'application/pdf', zip: 'application/zip',
};

function mimeOf(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function encodePath(pathname, isDir) {
  const segs = String(pathname || '/')
    .split('/')
    .filter(Boolean)
    // 入参分段可能已被编码过（来自 url.pathname）：先解码还原成原始文件名，再统一编码一次，避免双重编码
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .map((s) => encodeURIComponent(s));
  let out = '/' + segs.join('/');
  if (isDir && out !== '/') out += '/';
  return out;
}

function httpDate(ms) {
  if (!ms) return new Date().toUTCString();
  return new Date(ms).toUTCString();
}

/** Basic Auth 校验（可选） */
function checkAuth(req, res) {
  if (!config.auth) return true;
  const h = req.headers.authorization || '';
  const m = /^Basic\s+(.+)$/i.exec(h);
  if (m) {
    try {
      const [user, pass] = Buffer.from(m[1], 'base64').toString('utf8').split(':');
      if (user === config.auth.user && pass === config.auth.pass) return true;
    } catch {}
  }
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Quark WebDAV"' });
  res.end('Unauthorized');
  return false;
}

function sendXml(res, status, xml) {
  const body = Buffer.from(xml, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/xml; charset=utf-8',
    'Content-Length': body.length,
  });
  res.end(body);
}

/** PROPFIND 主处理 */
async function handlePropfind(req, res, pathname) {
  const depth = String(req.headers.depth || '1');
  const item = await tree.resolve(pathname);

  const hrefSelf = encodePath(pathname, item.dir);
  const responses = [];

  // 自身（按实际类型返回属性：文件必须带 getcontentlength / getcontenttype）
  responses.push(
    propResponse(hrefSelf, {
      name: item.file_name || '/',
      dir: item.dir,
      size: item.size || 0,
      mtime: item.mtime,
    })
  );

  // 一层子项
  if (item.dir && (depth === '1' || depth === 'infinity')) {
    const list = await quark.listDir(item.fid);
    for (const f of list) {
      const childPath = (pathname === '/' ? '' : pathname) + '/' + encodeURIComponent(f.file_name);
      responses.push(
        propResponse(encodePath(childPath, f.dir), {
          name: f.file_name,
          dir: f.dir,
          size: f.size,
          mtime: f.mtime,
        })
      );
    }
  }

  const xml =
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<D:multistatus xmlns:D="DAV:">\n` +
    responses.join('\n') +
    `\n</D:multistatus>`;
  sendXml(res, 207, xml);
}

function propResponse(href, f) {
  const type = f.dir
    ? '<D:resourcetype><D:collection/></D:resourcetype>'
    : '<D:resourcetype/>';
  return (
    `<D:response>` +
    `<D:href>${xmlEscape(href)}</D:href>` +
    `<D:propstat>` +
    `<D:prop>` +
    `<D:displayname>${xmlEscape(f.name)}</D:displayname>` +
    type +
    (f.dir ? '' : `<D:getcontentlength>${f.size}</D:getcontentlength>`) +
    (f.dir ? '' : `<D:getcontenttype>${mimeOf(f.name)}</D:getcontenttype>`) +
    `<D:getlastmodified>${httpDate(f.mtime)}</D:getlastmodified>` +
    `</D:prop>` +
    `<D:status>HTTP/1.1 200 OK</D:status>` +
    `</D:propstat>` +
    `</D:response>`
  );
}

/** 代理视频流：转发 Range，本地中转（最稳，所有播放器可用） */
async function proxyStream(req, res, upstreamUrl, mtime) {
  const headers = {
    'user-agent': quark.UA,
    referer: 'https://pan.quark.cn/',
    cookie: quark.getCookie(),
  };
  if (req.headers.range) headers.range = req.headers.range;

  const upstream = await fetch(upstreamUrl, { headers, redirect: 'follow' });
  const h = {};
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const v = upstream.headers.get(k);
    if (v) h[k] = v;
  }
  if (!h['accept-ranges']) h['accept-ranges'] = 'bytes';
  // 稳定的 Last-Modified（网盘文件的更新时间），便于播放器做缓存校验
  if (mtime && !h['last-modified']) h['last-modified'] = httpDate(mtime);
  res.writeHead(upstream.status, h);

  if (req.method === 'HEAD' || !upstream.body) {
    try { if (upstream.body && !upstream.body.locked) upstream.body.cancel(); } catch {}
    res.end();
    return;
  }
  const { Readable } = require('stream');
  const nodeStream = Readable.fromWeb(upstream.body);
  // 客户端断开（播放器探测请求 abort、拖动进度条）时销毁本地流即可，
  // fromWeb 接管后不可再直接 cancel upstream.body（会抛 ERR_INVALID_STATE）
  res.on('close', () => {
    try { nodeStream.destroy(); } catch {}
  });
  nodeStream.on('error', () => {
    try { res.destroy(); } catch {}
  });
  nodeStream.pipe(res);
}

/** GET / HEAD：文件 -> 直链（302 或代理）；目录 -> 简单 HTML */
async function handleGet(req, res, pathname) {
  const item = await tree.resolve(pathname);

  if (item.dir) {
    const html =
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>夸克网盘</title></head>` +
      `<body style="font-family:system-ui;padding:40px;color:#333">` +
      `<h2>这是一个目录</h2><p>请使用 WebDAV 客户端浏览，或访问 <a href="http://${req.headers.host}/">Web 管理页</a></p></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  const url = await quark.downloadUrl(item.fid);

  if (config.mode === 'redirect') {
    res.writeHead(302, { Location: url });
    res.end();
    return;
  }
  await proxyStream(req, res, url, item.mtime);
}

/** WebDAV 统一入口 */
async function handle(req, res, pathname) {
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    res.writeHead(200, {
      DAV: '1', // 只读实现，不声明 Class 2（避免客户端尝试 LOCK）
      'MS-Author-Via': 'DAV',
      Allow: 'OPTIONS, GET, HEAD, PROPFIND',
    });
    res.end();
    return;
  }

  // 只读实现：写方法统一 405
  if (['PUT', 'DELETE', 'MKCOL', 'COPY', 'MOVE', 'LOCK', 'UNLOCK', 'POST'].includes(method)) {
    res.writeHead(405, { Allow: 'OPTIONS, GET, HEAD, PROPFIND' });
    res.end('Method Not Allowed (只读 WebDAV)');
    return;
  }

  if (!checkAuth(req, res)) return;

  if (method === 'PROPFIND') {
    // 消费请求体（部分客户端会发送 body）
    req.resume();
    await new Promise((r) => req.on('end', r).on('close', r).on('error', r));
    await handlePropfind(req, res, pathname);
    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    await handleGet(req, res, pathname);
    return;
  }

  res.writeHead(405, { Allow: 'OPTIONS, GET, HEAD, PROPFIND' });
  res.end('Method Not Allowed');
}

module.exports = { handle, proxyStream, checkAuth, mimeOf, encodePath };
