// 工具栏小弹窗：只负责交互与截图预览，全部业务写入经后台单一 IndexedDB Outbox。
// 不打开新标签页、不跳转工作台、不要求去收件箱整理；关闭弹窗后已落盘任务继续同步。
import { $, send, showMessage } from './ui.js';
import { compressInPage } from './capture-compress.js';

// 与 manifest.json 同步：识别「目录已更新但浏览器未重新加载」的混合态。
const BUILD_VERSION = '1.16.0';
const MAX_RAW = 8 * 1024 * 1024;
let draftId = null, submitted = false, pollTimer = null, lastPhase = '';
let ready = false;

function setSave(disabled, text) { $('#save').disabled = disabled; if (text) ($('#save-label') || $('#save')).textContent = text; }
function renderTarget(draft, conn) {
  const target = draft?.target || {};
  $('#page-title').textContent = target.title || target.url || '（未命名页面）';
  $('#capture-title').value = (target.title || target.url || '').slice(0, 100);
  $('#capture-description').value = (target.description || '').slice(0, 500);
  $('#capture-scope').value = target.scope || '公网';
  $('#page-address').textContent = target.url || '';
  const desc = $('#page-desc');
  if (target.description) { desc.textContent = target.description; desc.hidden = false; }
  else { desc.hidden = true; desc.textContent = ''; }
  const connText = conn ? `${conn.server.replace(/^https?:\/\//, '')}${conn.user?.email ? ` · ${conn.user.email}` : ''}` : '未连接工作台';
  $('#connection-label').textContent = connText;
  $('#connection-label').parentElement.title = conn ? `${conn.server} · ${conn.user?.email || ''}` : '未连接工作台';
  $('#connected-dot').classList.toggle('connected', !!conn && !conn.paused);
  if (target.unsupportedReason) {
    const messages = { 'no-active-tab': '无法确定目标标签页', incognito: '隐身窗口暂不支持收藏',
      'unsupported-url': '当前标签页不是可收藏的普通 HTTP(S) 网页', 'debug-page': '请点击工具栏图标打开收藏' };
    $('#target-issue').textContent = messages[target.unsupportedReason] || '目标不可用';
    $('#target-issue').hidden = false;
    setSave(true, '目标不可用');
  } else if (!conn || conn.paused) {
    setSave(true, '请先连接工作台');
  }
}
function renderOptions(options) {
  if (!options || submitted) return;
  const select = $('#category');
  const selected = select.value;
  select.replaceChildren(new Option('未分类', ''));
  const categories = Array.isArray(options?.categories) ? options.categories : [];
  for (const name of categories) select.append(new Option(name, name));
  if (selected && !categories.includes(selected)) select.append(new Option(`${selected}（已移除，请重选）`, selected));
  select.value = selected;
  const groups = $('#capture-collections');
  const checked = new Set([...groups.querySelectorAll('input:checked')].map(input => input.value));
  groups.replaceChildren();
  const collections = Array.isArray(options.collections) ? options.collections : [];
  for (const item of collections) {
    const id = String(item.id);
    const label = document.createElement('label');
    label.className = 'collection-chip';
    const input = document.createElement('input');
    input.type = 'checkbox'; input.value = id; input.checked = checked.has(id);
    const text = document.createElement('span');
    text.textContent = item.name;
    label.append(input, text); groups.append(label);
    checked.delete(id);
  }
  if (checked.size) showMessage('有工作集已被移除，请核对当前选择。');
  if (!groups.childElementCount) {
    const empty = document.createElement('span');
    empty.className = 'collection-empty';
    empty.textContent = '暂无工作集（可在工作台新建）';
    groups.append(empty);
  }
  const catText = categories.length ? `${categories.length} 个分类` : '暂无分类';
  const colText = collections.length ? `${collections.length} 个工作集` : '暂无工作集';
  $('#options-hint').textContent = `当前账号：${catText}（单选）· ${colText}（可多选）`;
}
function showResult(title, detail, error = false) {
  const box = $('#cap-result');
  box.hidden = false; box.classList.toggle('error', error);
  $('#cap-result-title').textContent = title;
  $('#cap-result-detail').textContent = detail;
}
function renderShot(mode, note = '', url = '') {
  const box = $('#shot');
  box.dataset.shot = mode;
  const labels = { capturing: '正在截图…', ready: '截图已就绪', unavailable: '截图不可用' };
  $('#shot-label').textContent = labels[mode] || mode;
  const img = $('#shot-img');
  if (url) { img.src = url; img.hidden = false; } else { img.hidden = true; img.removeAttribute('src'); }
  const noteEl = $('#shot-note');
  noteEl.textContent = note; noteEl.hidden = !note;
  $('#shot-retry').hidden = mode !== 'unavailable';
  $('#shot-drop').hidden = !(url && !submitted);
}
function previewPending(status) {
  return status.preview?.state === 'raw' && status.preview.compressAttempts < 3;
}
function phaseText(status) {
  switch (status.phase) {
    case 'draft': return ['保存结果待确认', '本机尚未确认提交，正在继续核对。请暂时保留此窗口。', false];
    case 'local_saved': case 'creating_site': return ['已保存，待同步', '文字已可靠存到本机，正在向工作台确认。', false];
    case 'waiting_network': return ['已保存，待同步', '当前离线，任务与备注已保留，恢复后自动续传；关闭弹窗也会继续。', false];
    case 'uploading_assets': return ['网站已入库', '截图或图标正在后台同步，可以关闭弹窗。', false];
    case 'complete': {
      const outcome = status.receipt?.outcome;
      if (['existing', 'archived', 'trashed'].includes(outcome)) {
        const labels = { existing: '这个网址已在网站库中', archived: '这个网址已归档', trashed: '这个网址在回收站中' };
        return ['已有收藏', `${labels[outcome]}，本次输入未覆盖原资料。`, false];
      }
      const preview = status.preview?.state === 'uploaded' ? '已附截图。'
        : previewPending(status) ? '截图还在后台处理。' : '本次未附截图。';
      const targetPlace = status.receipt?.inbox ? '收件箱' : status.category ? `分类「${status.category}」` : '网站库';
      const groupPart = status.collectionCount > 0 ? `，已加入 ${status.collectionCount} 个工作集` : '';
      return ['已同步', `已收藏到${targetPlace}${groupPart}。${preview}`, false];
    }
    case 'needs_auth': return ['需要重新连接', status.lastError || '凭据失效，请用原账号重新配对；本地任务保留。', true];
    case 'conflict': return ['资料有冲突', status.lastError || '服务器资料已变化，请到工作台确认后再重试；不会覆盖新内容。', true];
    case 'failed': return ['收藏未完成', status.lastError || '请稍后重试。', true];
    case 'cancelled': return ['已取消', '这次收藏已取消，本地任务已移除。', true];
    case 'missing': return ['草稿已过期', '请重新点击工具栏图标打开收藏。', true];
    default: return ['正在处理…', '', false];
  }
}
function renderStatus(status) {
  const [title, detail, error] = phaseText(status);
  showResult(title, detail, error);
  setSave(true, title);
  $('#check-save').hidden = true;
  const done = (status.phase === 'complete' && !previewPending(status)) || ['cancelled', 'missing'].includes(status.phase);
  if (done || ['needs_auth', 'conflict', 'failed'].includes(status.phase)) stopPolling();
}
function statusSignature(s) { return [s.phase, s.preview?.state, s.preview?.compressAttempts, s.icon?.state, s.category, s.lastError].join('|'); }
function stopPolling() { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } }
function startPolling() {
  stopPolling();
  async function poll() {
    try {
      const status = await send({ type: 'capture-status', draftId });
      const sig = statusSignature(status);
      if (sig !== lastPhase) { lastPhase = sig; renderStatus(status); }
    } catch (error) { showMessage(error.message, true); }
    if (pollTimer !== null) pollTimer = setTimeout(poll, 1200);
  }
  pollTimer = setTimeout(poll, 0);
}

/** 只把不可猜的 draftId 与点击时的 tab 交给后台；URL/标题由后台复核，不猜别的窗口。 */
async function resolveActiveTab() {
  const own = await chrome.tabs.getCurrent().catch(() => null);
  if (own && typeof own.id === 'number') return { tab: null, reason: 'debug-page' };
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (tab && typeof tab.id === 'number') return { tab: { id: tab.id, windowId: tab.windowId,
    url: tab.url, title: tab.title || '', incognito: tab.incognito === true }, reason: '' };
  return { tab: null, reason: 'no-active-tab' };
}

/** 截图压缩在弹窗 DOM/canvas 完成；成功原子替换原始快照，失败明确「这次未附截图」。 */
async function compressDraft(preview) {
  if (!preview || preview.state !== 'raw' || !preview.displayUrl) return null;
  try {
    const compressed = await compressInPage(preview.displayUrl, { maxRawBytes: MAX_RAW });
    if (!compressed) {
      await send({ type: 'capture-cancel-asset', draftId, kind: 'preview' }).catch(() => {});
      return null;
    }
    await send({ type: 'capture-compress', draftId, kind: 'preview', dataUrl: compressed.dataUrl,
      bytes: compressed.bytes, width: compressed.width, height: compressed.height });
    return compressed.dataUrl;
  } catch { return null; }
}
async function showShotFromDraft(draft) {
  const preview = draft?.preview;
  if (preview?.state === 'raw' && preview.displayUrl) {
    const url = await compressDraft(preview);
    if (url) renderShot('ready', '', url);
    else renderShot('unavailable', '这次未附截图（截图压缩失败或超过有界上限），收藏仍可保存。');
  } else if (preview?.displayUrl) {
    renderShot('ready', '', preview.displayUrl);
  } else {
    renderShot('unavailable', '这次未附截图（当前页截图不可用），收藏仍可保存。');
  }
}

const METHODS = ['邮箱密码', '用户名密码', 'Google 登录', '微信登录', '统一身份登录', '无需登录'];
function addAccountRow() {
  const list = $('#capture-accounts');
  if (list.childElementCount >= 20) return;
  const row = Object.assign(document.createElement('div'), { className: 'account-row' });
  const head = Object.assign(document.createElement('div'), { className: 'account-row-head' });
  const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'quiet danger-text', textContent: '移除' });
  remove.addEventListener('click', () => row.remove());
  head.append(Object.assign(document.createElement('span'), { textContent: `账号说明 #${list.childElementCount + 1}` }), remove);
  const mk = (f, placeholder, maxLength) => Object.assign(document.createElement('input'), { placeholder, maxLength, dataset: { f } });
  const method = Object.assign(document.createElement('select'), { dataset: { f: 'method' } });
  for (const m of METHODS) method.append(new Option(m, m));
  row.append(head, mk('label', '账号用途（如：日常 / 管理员）', 60), mk('username', '用户名或邮箱（勿填密码）', 200), method, mk('notes', '登录备注（选填）', 300));
  list.append(row);
}
const readAccounts = () => [...$('#capture-accounts').querySelectorAll('.account-row')].map(r => ({
  label: r.querySelector('[data-f="label"]').value, username: r.querySelector('[data-f="username"]').value,
  method: r.querySelector('[data-f="method"]').value, notes: r.querySelector('[data-f="notes"]').value,
})).filter(a => a.label.trim() || a.username.trim() || a.notes.trim());
const syncExtra = () => {
  const parts = [$('#selfhosted').checked && '我的部署', $('#pinned').checked && '置顶', $('#notes').value.trim() && `备注 ${$('#notes').value.trim().length} 字`].filter(Boolean);
  const b = $('#extra-summary'); if (b) { b.textContent = parts.length ? parts.join(' · ') : '默认未填'; b.classList.toggle('active', parts.length > 0); }
};
$('#add-account').addEventListener('click', addAccountRow);
for (const sel of ['#selfhosted', '#pinned']) $(sel).addEventListener('change', syncExtra);
$('#notes').addEventListener('input', () => { $('#notes-count').textContent = `${$('#notes').value.length}/2000`; syncExtra(); });
$('#settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('#capture-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!ready || submitted || $('#save').disabled) return;
  const openDetail = (sel, msg) => { $(sel).closest('details').open = true; $(sel).focus(); showMessage(msg, true); };
  if (!$('#capture-title').value.trim()) return openDetail('#capture-title', '请填写网站名称。');
  const homepageUrl = $('#capture-homepage').value.trim();
  if (homepageUrl && !/^https?:\/\//i.test(homepageUrl)) return openDetail('#capture-homepage', '首页地址需以 http:// 或 https:// 开头。');
  submitted = true; setSave(true, '正在保存…');
  $('#shot-retry').disabled = $('#shot-drop').disabled = true;
  showMessage('');
  try {
    const result = await send({ type: 'capture-submit', draftId,
      form: { title: $('#capture-title').value, description: $('#capture-description').value, notes: $('#notes').value,
        purpose: $('#capture-purpose').value, scope: $('#capture-scope').value,
        endpointLabel: $('#capture-endpoint-label').value, homepageUrl,
        tags: $('#capture-tags').value.split(/[,，]/), aliases: $('#capture-aliases').value.split(/[,，]/),
        kind: $('#selfhosted').checked ? 'selfhosted' : 'external',
        pinned: $('#pinned').checked, accounts: readAccounts(),
        collectionIds: [...$('#capture-collections').querySelectorAll('input:checked')].map(input => input.value),
        category: $('#category').value, autoIcon: !$('#no-auto-icon').checked } });
    renderStatus(result);
    for (const fold of document.querySelectorAll('details[open]')) fold.open = false;
    for (const control of $('#capture-form').elements) control.disabled = true;
    $('#shot-drop').hidden = true;
    startPolling();
  } catch (error) {
    if (error.code === 'response_timeout') {
      showResult('正在核对保存结果', '请保留此窗口或稍后重新核对，同一收藏不会再次提交。');
      setSave(true, '保存结果待确认');
      $('#check-save').hidden = false;
      startPolling();
      return;
    }
    submitted = false; setSave(false, '收藏到网站库');
    $('#shot-retry').disabled = $('#shot-drop').disabled = false;
    showMessage(error.message, true);
  }
});
$('#check-save').addEventListener('click', () => startPolling());
$('#update-now')?.addEventListener('click', async () => {
  try {
    const res = await send({ type: 'apply-store-update' });
    if (!res?.reloading) showMessage((await send({ type: 'check-store-update', force: true })).message);
  } catch (error) { showMessage(error.message, true); }
});
$('#shot-retry').addEventListener('click', async () => {
  renderShot('capturing', '正在重新截图…');
  try {
    const result = await send({ type: 'capture-recapture', draftId });
    if (!result.ok) { renderShot('unavailable', result.reason || '原页面已切换或权限不可确认，不采集新页面。'); return; }
    await showShotFromDraft((await send({ type: 'capture-draft', draftId })).draft);
  } catch (error) { renderShot('unavailable', error.message); }
});
$('#shot-drop').addEventListener('click', async () => {
  try { await send({ type: 'capture-cancel-asset', draftId, kind: 'preview' });
    renderShot('unavailable', '这次未附截图，收藏仍可保存。'); } catch (error) { showMessage(error.message, true); }
});

async function init() {
  const { tab, reason } = await resolveActiveTab();
  if (!tab) {
    renderTarget({ target: { title: '（未命名页面）', url: '', unsupportedReason: reason } }, null);
    renderShot('unavailable', '当前没有可收藏的普通网页。'); setSave(true, '目标不可用'); return;
  }
  renderShot('capturing');
  try {
    const opened = await send({ type: 'capture-open', tab });
    draftId = opened.draftId;
    if (BUILD_VERSION !== chrome.runtime.getManifest?.().version) {
      showMessage('扩展文件已更新但浏览器尚未重新加载，请在 edge://extensions 点击「重新加载」。', true);
    }
    const data = await send({ type: 'capture-draft', draftId });
    if (data.storeUpdate?.pendingReady) { $('#update-banner-text').textContent = `商店新版 v${data.storeUpdate.pendingVersion} 已就绪`; $('#update-banner').hidden = false; }
    renderTarget(data.draft, data.connection); renderOptions(data.options);
    send({ type: 'capture-options' }).then(renderOptions).catch(() => { if (!data.options) $('#options-hint').textContent = '暂时无法读取整理选项，可以先保存到未分类。'; });
    if (data.draft.icon?.displayUrl) { $('#page-icon').src = data.draft.icon.displayUrl; $('#page-icon').hidden = false; $('#page-letter').hidden = true; }
    await showShotFromDraft(data.draft);
    if (data.restoredStatus) {
      submitted = true; renderStatus(data.restoredStatus);
      if (['local_saved', 'creating_site', 'waiting_network', 'uploading_assets'].includes(data.restoredStatus.phase)) startPolling();
    } else if (data.connection && !data.connection.paused && !data.draft.target.unsupportedReason) {
      ready = true; setSave(false, '收藏到网站库');
    }
  } catch (error) {
    renderShot('unavailable', error.message);
    showResult('无法打开收藏', error.message, true);
    setSave(true, '暂不可用');
  }
}
void init();
