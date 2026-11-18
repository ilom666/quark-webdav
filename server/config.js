/**
 * 夸克网盘 WebDAV - 配置
 * 所有配置均可通过环境变量覆盖
 */
const path = require('path');

module.exports = {
  // 监听地址：仅本机，避免 cookie 泄露到局域网
  host: process.env.QUARK_DAV_HOST || '127.0.0.1',
  // WebDAV 服务端口
  port: Number(process.env.QUARK_DAV_PORT || 9425),

  // 插件推送 cookie 时携带的令牌（浏览器插件与服务器需一致）
  token: process.env.QUARK_DAV_TOKEN || 'quarkdav-local',

  // 可选的 WebDAV Basic Auth（某些播放器要求填写账号密码时开启）
  auth: process.env.QUARK_DAV_USER
    ? { user: process.env.QUARK_DAV_USER, pass: process.env.QUARK_DAV_PASS || '' }
    : null,

  // 播放模式：
  //   proxy   - 本地代理视频流（默认，最稳定，支持任意播放器与拖动进度条）
  //   redirect- 302 重定向到夸克直链（性能更好，个别播放器可能不兼容）
  mode: process.env.QUARK_DAV_MODE || 'proxy',

  // 目录列表缓存时间（毫秒）
  dirCacheTtl: 30 * 1000,
  // 路径解析缓存时间（毫秒）
  pathCacheTtl: 60 * 1000,
  // 下载直链缓存时间（毫秒）
  urlCacheTtl: 20 * 60 * 1000,

  // 运行时数据目录（保存 cookie 缓存）
  dataDir: process.env.QUARK_DAV_DATA || path.join(__dirname, '..', 'data'),
};
