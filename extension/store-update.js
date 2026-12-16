// 原生商店在线更新控制器：免开发者模式自动应用商店更新 + 扩展内一键手动触发商店检查。
// 兼容 Microsoft Edge Add-ons 与 Chrome Web Store（以及支持商店更新源的 Chromium / ego lite 内核）。

const COOLDOWN_MS = 30 * 60 * 1000;

export function compareVersions(a, b) {
  const pa = String(a || '').split('.').map(n => Number.parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map(n => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function detectChannel(updateUrl) {
  const url = String(updateUrl || '').toLowerCase();
  if (!url) return 'unpacked';
  if (url.includes('microsoft.com') || url.includes('edge')) return 'edge';
  if (url.includes('google.com') || url.includes('chrome')) return 'chrome';
  return 'store';
}

export function channelLabel(channel) {
  return ({ edge: 'Edge 商店自动更新', chrome: 'Chrome 商店自动更新',
    store: '应用商店自动更新', unpacked: '本地开发者加载' })[channel] || '本地开发者加载';
}

export function createStoreUpdater({
  getManifest = () => ({}),
  requestUpdateCheck = null,
  reload = () => {},
  hasActiveViews = async () => false,
  now = Date.now,
} = {}) {
  let pending = null;
  let lastCheckAt = 0;

  function state() {
    const manifest = getManifest() || {};
    const updateUrl = String(manifest.update_url || '');
    const channel = detectChannel(updateUrl);
    return {
      currentVersion: String(manifest.version || ''),
      managed: channel !== 'unpacked',
      channel,
      channelLabel: channelLabel(channel),
      pendingVersion: pending?.version || '',
      pendingReady: Boolean(pending),
    };
  }

  async function tryAutoApply() {
    if (!pending) return { applied: false, reason: 'no_pending' };
    if (await hasActiveViews()) return { applied: false, reason: 'active_views', version: pending.version };
    const version = pending.version;
    reload();
    return { applied: true, version };
  }

  async function onUpdateAvailable(details) {
    const version = String(details?.version || '');
    pending = { version, detectedAt: now() };
    return tryAutoApply();
  }

  function applyUpdate() {
    if (!pending) return { ...state(), reloading: false, message: '当前没有已下载待应用的新版本。' };
    const version = pending.version;
    reload();
    return { ...state(), reloading: true, version, message: `正在应用新版 v${version}…` };
  }

  async function check({ force = false } = {}) {
    const info = state();
    if (!info.managed) {
      return { ...info, status: 'unpacked',
        message: '当前为本地开发者加载版，不会自动从商店更新；请从应用商店安装正式版以启用自动在线更新。' };
    }
    if (pending) {
      return { ...info, status: 'update_ready', version: pending.version,
        message: `商店新版 v${pending.version} 已下载就绪，点击「立即重启应用」即可生效。` };
    }
    if (!force && lastCheckAt && now() - lastCheckAt < COOLDOWN_MS) {
      return { ...info, status: 'cooldown', message: '近期已检查过商店更新，浏览器会在后台自动同步。' };
    }
    if (typeof requestUpdateCheck !== 'function') {
      return { ...info, status: 'unsupported', message: '当前浏览器环境不支持主动触发更新检查，将由浏览器后台自动更新。' };
    }
    try {
      const result = await new Promise((resolve, reject) => {
        try {
          const maybePromise = requestUpdateCheck((status, details) => resolve({ status, details }));
          if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(val => { if (val && typeof val === 'object') resolve(val); }, reject);
          }
        } catch (err) { reject(err); }
      });
      const status = String(result?.status || 'no_update');
      const version = String(result?.details?.version || result?.version || '');
      if (status !== 'throttled') lastCheckAt = now();
      if (status === 'update_available') {
        return { ...state(), status, version,
          message: `发现商店新版${version ? ` v${version}` : ''}，浏览器正在后台下载，完成后会自动生效（也可点击立即重启应用）。` };
      }
      if (status === 'throttled') {
        return { ...state(), status, version: '',
          message: '检查过于频繁，浏览器已暂时限流；商店更新会自动在后台完成，无需开启开发者模式。' };
      }
      return { ...state(), status: 'no_update', version: '',
        message: `当前 v${info.currentVersion} 已是商店最新版，浏览器已开启后台自动在线更新。` };
    } catch (error) {
      return { ...state(), status: 'error', version: '',
        message: `在线检查更新暂时不可用：${error?.message || '请稍后重试'}` };
    }
  }

  return { state, onUpdateAvailable, tryAutoApply, applyUpdate, check };
}
