/**
 * 路径解析：/影视/电影/a.mkv -> 夸克文件对象
 * 逐级查目录（带缓存），并对完整路径做短缓存以应对播放器的 Range 请求
 */
const config = require('./config');
const quark = require('./quark');

class NotFound extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'NotFound';
    this.code = 'NOT_FOUND';
  }
}

const pathCache = new Map();

/** pathname: '/a/b/c.mkv'（各段可能已 percent-encode） */
async function resolve(pathname) {
  const key = pathname;
  const hit = pathCache.get(key);
  if (hit && hit.expire > Date.now()) return hit.item;

  const parts = String(pathname || '/')
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

  let fid = '0';
  let item = { fid: '0', file_name: '', dir: true, size: 0, mtime: 0, category: '' };

  for (const name of parts) {
    const listing = await quark.listDir(fid);
    let next =
      listing.find((x) => x.file_name === name) ||
      listing.find((x) => String(x.file_name).toLowerCase() === name.toLowerCase());
    if (!next) {
      throw new NotFound(`文件不存在: ${name}`);
    }
    item = next;
    fid = next.fid;
  }

  pathCache.set(key, { item, expire: Date.now() + config.pathCacheTtl });
  return item;
}

function clearCache() {
  pathCache.clear();
}

module.exports = { resolve, clearCache, NotFound };
