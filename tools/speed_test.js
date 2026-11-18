/**
 * 诊断脚本：对比 夸克原文件直链 vs 转码流(m3u8) 的下载速度
 * 用法: node tools/speed_test.js <网盘文件路径>
 * 例:   node tools/speed_test.js '/我的视频/电影.mp4'
 */
const fs = require('fs');
const quark = require('../server/quark');
const tree = require('../server/tree');

const target = process.argv[2];

async function speedTest(name, url, seconds = 12, headers = {}) {
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: {
      'user-agent': quark.UA,
      referer: 'https://pan.quark.cn/',
      ...headers,
    },
    redirect: 'follow',
  });
  if (!res.ok && res.status !== 206) {
    console.log(`${name}: HTTP ${res.status} ${res.headers.get('content-type') || ''}`);
    return;
  }
  const reader = res.body.getReader();
  let bytes = 0;
  while (Date.now() - t0 < seconds * 1000) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
  }
  try { await reader.cancel(); } catch {}
  const sec = (Date.now() - t0) / 1000;
  console.log(`${name}: ${(bytes / 1048576).toFixed(2)} MB / ${sec.toFixed(1)}s = ${(bytes / 1048576 / sec).toFixed(2)} MB/s`);
}

async function tryPlayApi(fid) {
  // 尝试夸克转码播放接口
  const attempts = [
    { url: 'https://drive-pc.quark.cn/1/clouddrive/file/v2/play?pr=ucpro&fr=pc', body: { fid, definition: 1080, support_related: 1, resolution: 'normal', redirect_url: 'https://pan.quark.cn/' } },
    { url: 'https://drive-pc.quark.cn/1/clouddrive/file/v2/play?pr=ucpro&fr=pc', body: { fids: [fid], support_related: 1 } },
    { url: 'https://drive-pc.quark.cn/1/clouddrive/file/v2/play?pr=ucpro&fr=pc', body: { fid } },
  ];
  for (const a of attempts) {
    try {
      const res = await fetch(a.url, {
        method: 'POST',
        headers: {
          cookie: quark.getCookie(),
          'content-type': 'application/json',
          'user-agent': quark.UA,
          referer: 'https://pan.quark.cn/',
        },
        body: JSON.stringify(a.body),
      });
      const json = await res.json().catch(() => null);
      if (json && json.code === 0 && json.data) {
        const videos = json.data.video_list || json.data.video_list_resolutions || [];
        if (videos.length) {
          console.log(`play API 成功 (definition=${a.body.definition || 'auto'})`);
          console.log('video_list[0] 字段:', Object.keys(videos[0]).join(', '));
          const s = JSON.stringify(videos[0]);
          console.log('video_list[0] 内容(截断):', s.slice(0, 400));
          return videos;
        }
      }
    } catch (e) {
      // 尝试下一种参数
    }
  }
  console.log('play API 未能获取转码流');
  return [];
}

(async () => {
  if (!target) {
    console.log('用法: node tools/speed_test.js <网盘文件路径>');
    process.exit(1);
  }
  quark.loadCookie();
  if (!quark.hasCookie()) {
    console.log('无 cookie，请先通过浏览器插件同步');
    process.exit(1);
  }
  console.log(`目标文件: ${target}`);
  const item = await tree.resolve(target);
  console.log(`文件: ${item.file_name}  ${(item.size / 1048576).toFixed(1)} MB\n`);

  // 1. 原文件直链测速（必须带 cookie，与服务器代理行为一致）
  try {
    const dl = await quark.downloadUrl(item.fid);
    console.log('--- 原文件直链（WebDAV 当前通道）---');
    await speedTest('原文件直链', dl, 12, { cookie: quark.getCookie() });
  } catch (e) {
    console.log('直链获取失败:', e.message);
  }

  // 2. 转码流
  console.log('\n--- 转码流 m3u8（夸克播放器通道）---');
  const videos = await tryPlayApi(item.fid);
  for (const v of videos.slice(0, 2)) {
    const u = v.url || v.video_url || v.main_url || v.play_url || (v.video_url_list && v.video_url_list[0] && v.video_url_list[0].url);
    if (!u) continue;
    try {
      const r = await fetch(u, { headers: { 'user-agent': quark.UA, referer: 'https://pan.quark.cn/' } });
      const text = await r.text();
      const lines = text.split('\n').filter((l) => l && !l.startsWith('#'));
      console.log(`m3u8 (${v.definition || '?'}p): ${lines.length} 个分片, 前几行:`);
      lines.slice(0, 3).forEach((l) => console.log('   ', l.slice(0, 110)));
      // 取中间一个分片测速
      const seg = lines[Math.floor(lines.length / 2)];
      const segUrl = seg.startsWith('http') ? seg : new URL(seg, u).href;
      await speedTest(`  分片下载(${v.definition || '?'}p)`, segUrl, 10);
      break; // 只测第一个可用清晰度
    } catch (e) {
      console.log('  分片测速失败:', e.message);
    }
  }
  process.exit(0);
})();
