const $ = (id) => document.getElementById(id);
const DEFAULT_SERVER = 'http://127.0.0.1:9425';

function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function renderStatus(r) {
  const dot = $('dot');
  const text = $('statusText');
  const detail = $('detail');
  if (r.ok) {
    dot.className = 'dot ok';
    text.textContent = r.account ? `已同步（${r.account}）` : '已同步';
    detail.textContent = `上次同步 ${fmtTime(r.at)}`;
  } else {
    dot.className = 'dot err';
    text.textContent = '未同步';
    detail.textContent = r.error || '点击下方按钮手动同步';
  }
}

async function loadSettings() {
  const { serverUrl, syncPeriod } = await chrome.storage.local.get(['serverUrl', 'syncPeriod']);
  $('serverUrl').value = serverUrl || DEFAULT_SERVER;
  $('syncPeriod').value = String(Number.isFinite(Number(syncPeriod)) && syncPeriod >= 0 ? syncPeriod : 5);
}

// 设定自动同步间隔（立即生效）
$('syncPeriod').onchange = async () => {
  const v = Number($('syncPeriod').value);
  const r = await chrome.runtime.sendMessage({ type: 'setPeriod', value: v }).catch(() => null);
  if (r && r.ok) {
    toast(v > 0 ? `已设定：每 ${v} 分钟自动同步` : '已关闭自动同步（仅手动 / 登录变化时）');
  } else {
    toast('设定失败，请重试');
  }
};

function toast(msg) {
  const hint = $('hint');
  const old = hint.textContent;
  hint.textContent = msg;
  hint.style.color = '#34c07c';
  clearTimeout(hint._h);
  hint._h = setTimeout(() => { hint.textContent = old; hint.style.color = ''; }, 2600);
}

$('btnSync').onclick = async () => {
  $('btnSync').textContent = '同步中…';
  $('btnSync').disabled = true;
  const r = await chrome.runtime.sendMessage({ type: 'push' });
  renderStatus(r || { ok: false, error: '无响应' });
  $('btnSync').textContent = '立即同步 Cookie';
  $('btnSync').disabled = false;
};

$('serverUrl').onchange = async () => {
  let v = $('serverUrl').value.trim().replace(/\/+$/, '');
  if (!v) v = DEFAULT_SERVER;
  if (!/^https?:\/\//.test(v)) v = 'http://' + v;
  $('serverUrl').value = v;
  await chrome.storage.local.set({ serverUrl: v });
};

$('btnOpen').onclick = async () => {
  const { serverUrl } = await chrome.storage.local.get('serverUrl');
  chrome.tabs.create({ url: serverUrl || DEFAULT_SERVER });
};

$('btnQuark').onclick = () => {
  chrome.tabs.create({ url: 'https://pan.quark.cn' });
};

function fmtTime2(ts) {
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function renderSyncLog() {
  const log = await chrome.runtime.sendMessage({ type: 'log' }).catch(() => null);
  const box = $('syncLog');
  if (!log || !log.length) {
    box.innerHTML = '<span class="muted">暂无记录（等待第一次自动心跳…）</span>';
    return;
  }
  box.innerHTML = log
    .slice(0, 8)
    .map((e) => {
      const mark = e.ok ? '🟢' : '🔴';
      return `<div>${mark} <span class="muted">${fmtTime2(e.t)}</span> ${e.action} — ${e.detail}</div>`;
    })
    .join('');
}

(async function init() {
  await loadSettings();
  const r = await chrome.runtime.sendMessage({ type: 'status' }).catch(() => null);
  if (r) renderStatus(r);
  else $('statusText').textContent = '等待后台服务…';
  // 打开弹窗时触发一次心跳（服务器重启或 Cookie 失效时才推送，否则只是轻量探测）
  const hb = await chrome.runtime.sendMessage({ type: 'heartbeat' }).catch(() => null);
  if (hb && (hb.ok || hb.error)) renderStatus(hb.ok && hb.skipped ? (r || hb) : hb);
  await renderSyncLog();
})();
