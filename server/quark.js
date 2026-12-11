/**
 * 夸克网盘 API 封装（参考开源项目 quark-auto-save 的接口实现）
 * - 列目录:  GET  /1/clouddrive/file/sort
 * - 下载直链: POST /1/clouddrive/file/download
 * - 路径转fid: POST /1/clouddrive/file/info/path_list
 * - 账号信息: https://pan.quark.cn/account/info
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const BASE = 'https://drive-pc.quark.cn';
// 参考夸克官方客户端的 UA，实测最稳定
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/3.14.2 Chrome/112.0.5615.165 Electron/24.1.3.8 Safari/537.36 Channel/pckk_other_ch';

class QuarkError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'QuarkError';
    this.code = code || 'QUARK_ERROR';
  }
}

let cookie = '';
let cookieInvalid = false; // 服务器端标记：最近一次调 API 时 Cookie 被判失效
const cookieFile = path.join(config.dataDir, 'cookie.json');

function isCookieInvalid() {
  return cookieInvalid;
}

function markCookieInvalid() {
  cookieInvalid = true;
}

function loadCookie() {
  try {
    const data = JSON.parse(fs.readFileSync(cookieFile, 'utf8'));
    cookie = (data.cookie || '').trim();
    return cookie;
  } catch {
    return '';
  }
}

function persistCookie() {
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(cookieFile, JSON.stringify({ cookie, updatedAt: Date.now() }, null, 2));
    try { fs.chmodSync(cookieFile, 0o600); } catch {}
  } catch (e) {
    console.error('[quark] 保存 cookie 失败:', e.message);
  }
}

function setCookie(str) {
  cookie = String(str || '').trim();
  cookieInvalid = false; // 新 cookie 到达，解除失效标记
  persistCookie();
}

function getCookie() {
  return cookie;
}

function hasCookie() {
  return cookie.includes('__puus') || cookie.includes('__uid') || cookie.length > 20;
}

/** 把上游 set-cookie 合并回内存 cookie（__puus 会周期性刷新，必须回写保活） */
function mergeSetCookie(res) {
  try {
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    if (!setCookies.length) return;
    const map = {};
    cookie.split(';').forEach((p) => {
      p = p.trim();
      if (!p) return;
      const i = p.indexOf('=');
      if (i > 0) map[p.slice(0, i).trim()] = p.slice(i + 1).trim();
    });
    let changed = false;
    setCookies.forEach((line) => {
      const pair = line.split(';')[0];
      const i = pair.indexOf('=');
      if (i <= 0) return;
      const k = pair.slice(0, i).trim();
      const v = pair.slice(i + 1).trim();
      if (k && v) {
        map[k] = v;
        changed = true;
      }
    });
    if (changed) {
      cookie = Object.entries(map).map(([k, v]) => `${k}=${v}`).join('; ');
      persistCookie();
    }
  } catch {}
}

async function api(method, apiPath, { query = {}, body } = {}) {
  if (!hasCookie()) {
    throw new QuarkError('尚未获得夸克登录 Cookie：请安装浏览器插件并登录夸克网盘，或在网页中手动填入 Cookie', 'NO_COOKIE');
  }
  const qs = new URLSearchParams({ pr: 'ucpro', fr: 'pc', uc_param_str: '', ...query }).toString();
  const url = `${BASE}/1/clouddrive${apiPath}?${qs}`;
  const res = await fetch(url, {
    method,
    headers: {
      cookie,
      'content-type': 'application/json',
      'user-agent': UA,
      referer: 'https://pan.quark.cn/',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  mergeSetCookie(res);
  const json = await res.json().catch(() => null);
  if (!json) throw new QuarkError(`夸克接口响应异常 (HTTP ${res.status})`);
  if (json.code !== 0) {
    const msg = json.message || '未知错误';
    const invalidCode = json.code === 310 || json.code === 31001 || json.code === 31004;
    const invalidMsg = /登录|凭据|cookie|login|st\s+invalid|token\s*\[?\s*st|code:\s*50051/i.test(msg);
    if (invalidCode || invalidMsg) {
      cookieInvalid = true; // 标记失效，插件心跳会发现并自动推送新 cookie
      throw new QuarkError(`夸克登录态失效：${msg}，请重新登录夸克网盘后点击插件“立即同步”`, 'COOKIE_EXPIRED');
    }
    throw new QuarkError(`夸克接口错误 [${json.code}]: ${msg}`, json.code);
  }
  return json;
}

/** 账号信息（用于状态展示与登录校验） */
async function accountInfo() {
  if (!hasCookie()) return null;
  const res = await fetch('https://pan.quark.cn/account/info?fr=pc&platform=pc', {
    headers: { cookie, 'user-agent': UA, referer: 'https://pan.quark.cn/' },
  });
  const json = await res.json().catch(() => null);
  // 必须有昵称才视为有效登录（无效 cookie 会返回 guest 数据）
  if (json && json.data && (json.data.nickname || json.data.name)) {
    return { ...json.data, nickname: json.data.nickname || json.data.name };
  }
  return null;
}

/** 目录列表缓存（fid -> {list, expire}） */
const dirCache = new Map();

function normalizeItem(f) {
  return {
    fid: f.fid,
    file_name: f.file_name || f.name || '',
    dir: f.dir === true || f.obj_category === 'folder' || f.type === 0,
    size: Number(f.file_size || f.size || 0),
    mtime: Number(f.updated_at || f.lft || 0) || 0,
    category: f.obj_category || '',
  };
}

/** 列出目录下全部文件（自动分页），返回规范化数组 */
async function listDir(pdirFid) {
  const hit = dirCache.get(pdirFid);
  if (hit && hit.expire > Date.now()) return hit.list;
  const list = [];
  let page = 1;
  for (;;) {
    const json = await api('GET', '/file/sort', {
      query: {
        pdir_fid: pdirFid,
        _page: page,
        _size: 100,
        _fetch_total: 1,
        _fetch_sub_dirs: 0,
        _sort: 'file_type:asc,file_name:asc',
        _fetch_full_path: 0,
        fetch_all_file: 1,
        fetch_risk_file_name: 1,
      },
    });
    const batch = (json.data && json.data.list) || [];
    list.push(...batch);
    const total = (json.metadata && json.metadata._total) || list.length;
    if (!batch.length || list.length >= total) break;
    page += 1;
  }
  const normalized = list.map(normalizeItem).sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    return String(a.file_name).localeCompare(String(b.file_name), 'zh-CN');
  });
  dirCache.set(pdirFid, { list: normalized, expire: Date.now() + config.dirCacheTtl });
  return normalized;
}

/** 路径 -> fid（批量，备用接口） */
async function pathFids(filePaths) {
  const json = await api('POST', '/file/info/path_list', {
    body: { file_path: filePaths, namespace: '0' },
  });
  return json.data || [];
}

/** 下载直链（缓存 + 并发去重） */
const urlCache = new Map();
const urlInflight = new Map();

async function downloadUrl(fid) {
  const hit = urlCache.get(fid);
  if (hit && hit.expire > Date.now()) return hit.url;
  if (urlInflight.has(fid)) return urlInflight.get(fid);
  const task = (async () => {
    try {
      const json = await api('POST', '/file/download', {
        body: { fids: [fid] },
      });
      const item = json.data && json.data[0];
      const url = item && (item.download_url || item.video_url);
      if (!url) throw new QuarkError('未能获取下载直链（可能需要会员或文件违规）');
      urlCache.set(fid, { url, expire: Date.now() + config.urlCacheTtl });
      return url;
    } finally {
      urlInflight.delete(fid);
    }
  })();
  urlInflight.set(fid, task);
  return task;
}

module.exports = {
  UA,
  QuarkError,
  loadCookie,
  setCookie,
  getCookie,
  hasCookie,
  isCookieInvalid,
  markCookieInvalid,
  accountInfo,
  listDir,
  pathFids,
  downloadUrl,
};
