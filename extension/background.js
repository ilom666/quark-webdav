/**
 * 夸克网盘 WebDAV 助手 - 后台 Service Worker
 *
 * 自动同步机制（心跳探活）：
 *  1. 按"自动同步间隔"（默认 1 分钟）轻量探测本地服务器状态
 *  2. 服务器返回 needCookie（无 Cookie / Cookie 失效）或 bootId 变化（服务器重启）时立即推送
 *  3. 夸克页面 Cookie 变化（登录/续期）时即时推送
 *  4. 浏览器启动 / 插件安装时立即探活
 * 全程无需手动干预；同步历史可在弹窗中查看。
 */

const DEFAULT_SERVER = 'http://127.0.0.1:9425';
const TOKEN = 'quarkdav-local'; // 与 server/config.js 保持一致
const ALARM_NAME = 'cookie-sync';
const DEFAULT_PERIOD_MIN = 1; // 默认心跳间隔（分钟）；0 表示关闭自动

let lastPush = { ok: false, account: null, at: 0, error: '' };

async function getServerUrl() {
  const { serverUrl } = await chrome.storage.local.get('serverUrl');
  return serverUrl || DEFAULT_SERVER;
}

/** 读取夸克全部 cookie 并拼接成请求头格式 */
async function readQuarkCookie() {
  const cookies = await chrome.cookies.getAll({ domain: 'quark.cn' });
  if (!cookies.length) return '';
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

/** 同步历史（弹窗展示，便于确认自动同步在工作） */
async function logSync(action, result) {
  const { syncLog = [] } = await chrome.storage.local.get('syncLog');
  syncLog.unshift({
    t: Date.now(),
    action,
    ok: !!result.ok,
    detail: result.ok ? (result.account ? `已同步（${result.account}）` : '已同步') : (result.error || '失败'),
  });
  await chrome.storage.local.set({ syncLog: syncLog.slice(0, 12) });
}

/** 推送 cookie 到本地服务器 */
async function pushCookie() {
  const serverUrl = await getServerUrl();
  const cookie = await readQuarkCookie();

  if (!cookie || !cookie.includes('__puus')) {
    lastPush = { ok: false, account: null, at: Date.now(), error: '未检测到夸克登录状态，请先登录 pan.quark.cn' };
    return lastPush;
  }

  try {
    const res = await fetch(serverUrl + '/internal/cookie', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-plugin-token': TOKEN,
      },
      body: JSON.stringify({ cookie }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      lastPush = { ok: true, account: data.account || null, at: Date.now(), error: '' };
    } else {
      lastPush = { ok: false, account: null, at: Date.now(), error: data.error || `HTTP ${res.status}` };
    }
  } catch (e) {
    lastPush = {
      ok: false,
      account: null,
      at: Date.now(),
      error: '无法连接本地服务器（' + (serverUrl || DEFAULT_SERVER) + '），请确认已运行 node server/index.js',
    };
  }
  return lastPush;
}

/**
 * 心跳：探测服务器状态，仅在需要时推送 Cookie。
 * 正常情况下每分钟只是一个本地 GET（开销极小），不会打扰夸克接口。
 */
async function heartbeat() {
  const serverUrl = await getServerUrl();
  const { lastBootId = null } = await chrome.storage.local.get('lastBootId');
  try {
    const res = await fetch(serverUrl + '/internal/status', {
      headers: { 'x-plugin-token': TOKEN },
    });
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) throw new Error('status 响应异常');

    const serverRestarted = lastBootId !== null && data.bootId !== lastBootId;
    const need = data.needCookie || serverRestarted || lastBootId === null;

    if (need) {
      const r = await pushCookie();
      await logSync(serverRestarted ? '服务器重启，自动恢复' : '自动同步', r);
      if (r.ok) await chrome.storage.local.set({ lastBootId: data.bootId });
      return r;
    }
    // 一切正常：记住服务器实例，不打扰
    await chrome.storage.local.set({ lastBootId: data.bootId });
    lastPush = { ok: true, account: null, at: lastPush.at || Date.now(), error: '' };
    return { ok: true, skipped: true };
  } catch (e) {
    lastPush = {
      ok: false,
      account: null,
      at: Date.now(),
      error: '无法连接本地服务器（' + serverUrl + '），请确认已运行 node server/index.js',
    };
    return lastPush;
  }
}

/** 读取用户设定的同步间隔（分钟），0 = 仅手动 */
async function getSyncPeriod() {
  const { syncPeriod } = await chrome.storage.local.get('syncPeriod');
  const p = Number(syncPeriod);
  return Number.isFinite(p) && p >= 0 ? p : DEFAULT_PERIOD_MIN;
}

/** 按用户设定重建定时器（改完立即生效） */
async function rebuildAlarm() {
  const period = await getSyncPeriod();
  await chrome.alarms.clear(ALARM_NAME);
  if (period > 0) {
    chrome.alarms.create(ALARM_NAME, {
      periodInMinutes: period,
      delayInMinutes: 0.1, // 立刻先跑一次
    });
  }
  return period;
}

// 安装 / 浏览器启动 / 定时心跳
chrome.runtime.onInstalled.addListener(() => {
  rebuildAlarm();
  heartbeat();
});

chrome.runtime.onStartup.addListener(() => {
  rebuildAlarm();
  heartbeat();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) heartbeat();
});

// 夸克页面 cookie 变化时即时同步（登录/续期后立刻生效）
chrome.cookies.onChanged.addListener(async (changeInfo) => {
  const c = changeInfo.cookie;
  if (c.domain && c.domain.endsWith('quark.cn') && c.name === '__puus') {
    // 稍等片刻，等登录流程写完全部 cookie
    setTimeout(() => {
      pushCookie().then(async (r) => {
        await logSync('夸克登录变化，即时同步', r);
        const serverUrl = await getServerUrl();
        fetch(serverUrl + '/internal/status', { headers: { 'x-plugin-token': TOKEN } })
          .then((res) => res.json())
          .then((d) => { if (d && d.ok) chrome.storage.local.set({ lastBootId: d.bootId }); })
          .catch(() => {});
      });
    }, 2000);
  }
});

// popup 消息
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'push') {
    pushCookie().then(async (r) => {
      await logSync('手动同步', r);
      const serverUrl = await getServerUrl();
      try {
        const res = await fetch(serverUrl + '/internal/status', { headers: { 'x-plugin-token': TOKEN } });
        const d = await res.json();
        if (d && d.ok) await chrome.storage.local.set({ lastBootId: d.bootId });
      } catch {}
      sendResponse(r);
    });
    return true; // async
  }
  if (msg && msg.type === 'heartbeat') {
    heartbeat().then(sendResponse);
    return true; // async
  }
  if (msg && msg.type === 'status') {
    sendResponse(lastPush);
    return false;
  }
  if (msg && msg.type === 'log') {
    chrome.storage.local.get('syncLog').then((d) => sendResponse(d.syncLog || []));
    return true;
  }
  if (msg && msg.type === 'setPeriod') {
    chrome.storage.local
      .set({ syncPeriod: Number(msg.value) })
      .then(() => rebuildAlarm())
      .then((period) => sendResponse({ ok: true, period }));
    return true;
  }
});
