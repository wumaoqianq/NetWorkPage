import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowSquareOut, Copy, DownloadSimple, Link, PlugsConnected, RocketLaunch, Storefront, TerminalWindow, Trash, WarningCircle } from '@phosphor-icons/react';
import { api } from '../api.js';
import { compareVersions, handoffPairToExtension } from '../useExtensionPresence.js';
import { Dialog } from './Dialog.jsx';

const formatBytes = value => value ? `${(value / 1024).toFixed(1)} KiB` : '未知';
const downloadPath = '/downloads/website-workspace-extension.zip';

export function DevicesSettings({ notify, presence }) {
  const [devices, setDevices] = useState([]);
  const [release, setRelease] = useState(null);
  const [pairing, setPairing] = useState(null);
  const [error, setError] = useState('');
  const [releaseError, setReleaseError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [autoPairing, setAutoPairing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revoke, setRevoke] = useState(null);
  const [steps, setSteps] = useState(false);
  const [notes, setNotes] = useState(false);
  const [now, setNow] = useState(Date.now());
  const ua = navigator.userAgent || '';
  const isEdge = ua.includes('Edg/');
  const isMac = /Mac OS X|Macintosh/i.test(ua);
  const managementUrl = isEdge ? 'edge://extensions' : 'chrome://extensions';
  const winInstallerUrl = `${release?.installers?.windows || '/downloads/install-extension-windows.cmd'}?browser=${isEdge ? 'edge' : 'chrome'}`;
  const macInstallerUrl = release?.installers?.macos || '/downloads/install-extension-macos.command';
  const edgeStoreUrl = release?.stores?.edge || '';
  const chromeStoreUrl = release?.stores?.chrome || '';
  const hasStore = Boolean(edgeStoreUrl || chromeStoreUrl);
  const canDirectStore = Boolean((isEdge && edgeStoreUrl) || chromeStoreUrl);
  const isInstalled = presence?.status === 'installed';
  const needsUpdate = isInstalled && release?.version && compareVersions(presence.version, release.version) < 0;

  useEffect(() => { load(); }, []);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('autopair') === '1' && isInstalled && !autoPairing) {
      params.delete('autopair');
      history.replaceState({}, '', `${location.pathname}${params.size ? `?${params}` : ''}`);
      void autoPairExtension();
    }
  }, [isInstalled]);
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pairing]);

  async function load() {
    setError(''); setReleaseError('');
    await Promise.allSettled([
      api.request('/api/extension/devices').then(data => setDevices(data.devices)).catch(failure => setError(failure.message)),
      api.request('/api/extension/release').then(setRelease).catch(failure => setReleaseError(failure.message)),
    ]);
  }

  async function downloadExtension() {
    setDownloading(true); setDownloadError('');
    try {
      const response = await fetch(downloadPath, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}），请稍后重试。`);
      const blob = await response.blob();
      if (blob.type !== 'application/zip' || !blob.size) throw new Error('站点没有返回有效的 ZIP 安装包，请稍后重试。');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers.get('Content-Disposition')?.match(/website-workspace-extension-\d+\.\d+\.\d+\.zip/)?.[0] || 'website-workspace-extension.zip';
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      notify('安装包已交给浏览器下载。下载后请解压并加载扩展。');
    } catch (failure) { setDownloadError(failure.message || '下载失败，请重试。'); }
    finally { setDownloading(false); }
  }

  function downloadInstaller(url, label) {
    const link = document.createElement('a');
    link.href = url;
    document.body.append(link);
    link.click();
    link.remove();
    notify(`已开始下载 ${label}，双击运行即可自动下载校验并原地解压到固定目录。`);
  }

  async function createCode() {
    setBusy(true); setError('');
    try { setPairing(await api.request('/api/extension/pairing-code', { method: 'POST', body: {} })); setNow(Date.now()); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function autoPairExtension() {
    setAutoPairing(true); setError('');
    try {
      const issued = await api.request('/api/extension/pairing-code', { method: 'POST', body: {} });
      setPairing(issued);
      setNow(Date.now());
      const res = await handoffPairToExtension(issued.code);
      if (res.accepted) {
        notify('已自动打开扩展配对确认页，点击「授权此服务器并连接」即可一键完成配对！');
      } else {
        notify('当前已装扩展版本暂不支持网页自动传码，已在下方展示一次性配对码供手动粘贴，建议更新扩展至 v1.12.0。');
      }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setAutoPairing(false);
    }
  }

  async function copy(value, label) {
    try { await navigator.clipboard.writeText(value); notify(`已复制${label}`); }
    catch { setError(`浏览器未允许复制，请手动选择${label}`); }
  }

  async function removeDevice(id) {
    setError(''); setBusy(true);
    try { await api.request(`/api/extension/devices/${id}`, { method: 'DELETE' }); setRevoke(null); await load(); notify('设备凭证已撤销，其未同步任务已暂停'); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  const remaining = pairing ? Math.max(0, Math.ceil((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;
  const revokeDevice = devices.find(item => item.id === revoke) || null;

  return <div className="extension-center">
    <section className="extension-hero">
      <h3>选分类、写备注，其他交给软件</h3>
      <p>新版扩展支持网页一键安装助手、一键自动配对，收藏时可完整配置分类、工作集与「我的部署」，自动准备图标与截图。</p>
    </section>

    {needsUpdate && (
      <section className="extension-update-banner" role="status">
        <div>
          <strong><RocketLaunch size={16} /> 发现新版浏览器扩展 v{release.version}（当前已装 v{presence.version}）</strong>
          <p>下载下方「一键安装/更新助手」双击运行即可自动原地覆盖，随后在 <code>{managementUrl}</code> 点击「重新加载」即完成升级，不丢本地配置。</p>
        </div>
        <button type="button" className="primary-button small-btn" onClick={() => downloadInstaller(isMac ? macInstallerUrl : winInstallerUrl, isMac ? 'macOS 更新助手' : 'Windows 更新助手')}>
          <TerminalWindow size={15} />下载一键更新助手
        </button>
      </section>
    )}

    <section className="detail-section release-card">
      <div className="section-heading">
        <div>
          <h3>获取与安装浏览器扩展</h3>
          <p className="muted">{release ? `最新版本 v${release.version} · ${new Date(release.releasedAt).toLocaleDateString('zh-CN')} · ${formatBytes(release.sizeBytes)}` : releaseError ? '暂时无法读取发行清单' : '正在读取发行清单…'}</p>
        </div>
      </div>

      {hasStore && (
        <div className="extension-store-row">
          <div className="extension-store-copy">
            <strong><Storefront size={16} /> {canDirectStore ? '官方扩展商店一键安装（推荐 · 后续自动静默更新）' : '官方商店渠道说明'}</strong>
            <small>
              {canDirectStore
                ? '直接从浏览器官方商店安装，无需开启开发者模式，发版后自动更新。'
                : 'Microsoft Edge 商店网页会拦截非 Edge 内核浏览器（如 Chrome / ego lite 会显示「与你的浏览器不兼容」）。当前浏览器请先使用下方「一键安装/更新助手」，或在 Chrome 商店上架后一键直装。'}
            </small>
          </div>
          <div className="settings-actions">
            {chromeStoreUrl && <a className={!isEdge || !edgeStoreUrl ? 'primary-button small-btn' : 'secondary-button small-btn'} href={chromeStoreUrl} target="_blank" rel="noreferrer">Chrome 商店安装 <ArrowSquareOut size={14} /></a>}
            {edgeStoreUrl && <a className={isEdge ? 'primary-button small-btn' : 'secondary-button small-btn'} href={edgeStoreUrl} target="_blank" rel="noreferrer">Edge 商店安装 <ArrowSquareOut size={14} /></a>}
          </div>
        </div>
      )}

      <div className="extension-install-actions">
        <button type="button" className={!canDirectStore && !isMac ? 'primary-button' : 'secondary-button'} onClick={() => downloadInstaller(winInstallerUrl, 'Windows 一键安装/更新助手')}>
          <TerminalWindow size={17} />Windows 一键安装/更新助手 (.cmd)
        </button>
        <button type="button" className={!canDirectStore && isMac ? 'primary-button' : 'secondary-button'} onClick={() => downloadInstaller(macInstallerUrl, 'macOS / Linux 一键安装助手')}>
          <TerminalWindow size={17} />macOS / Linux 助手 (.command)
        </button>
        <button type="button" className="secondary-button" disabled={downloading} onClick={downloadExtension}>
          <DownloadSimple size={17} />{downloading ? '正在获取安装包…' : '手动下载 ZIP'}
        </button>
      </div>
      <p className="muted small-text">
        一键助手会自动下载扩展包、校验 SHA-256、原地解包到固定共享目录并复制路径到剪贴板。<strong>Edge、Chrome、ego lite 等全部 Chromium 浏览器均可同时加载这同一个目录</strong>，以后运行一次助手即可同步更新所有浏览器；若某个浏览器此前从旧目录加载，可在助手菜单选 [4] 直接拖入旧目录原地覆盖。
      </p>

      <p className="muted small-text" role="status" style={{ marginTop: 8 }}>
        {presence?.status === 'installed' ? `已检测到当前浏览器的扩展 v${presence.version}。` : presence?.status === 'not-detected' ? '当前浏览器未检测到扩展；安装或重新加载后可点击下方重新检测。' : presence?.status === 'checking' ? '正在检测当前浏览器…' : '当前浏览器或站点无法自动检测，可按下方步骤安装。'}
      </p>
      {presence && presence.status !== 'unavailable' && <button type="button" className="text-button" onClick={presence.recheck}>重新检测扩展</button>}
      {downloadError && <p className="form-error" role="alert">{downloadError} <a href={downloadPath}>打开直接下载链接</a></p>}
      <div className="release-facts"><span>支持：桌面 Chrome、Edge</span><span>最低浏览器：{release?.minBrowserVersion || '未知'}</span><span>协议：{release ? `${release.protocolRange.min}–${release.protocolRange.max}` : '未知'}</span><span>API：{release ? '兼容' : '待检查'}</span></div>
      {release && <div className="hash-row"><code>SHA-256: {release.sha256}</code><button className="icon-button" aria-label="复制扩展包 SHA-256" onClick={() => copy(release.sha256, 'SHA-256')}><Copy size={18} /></button></div>}
      {releaseError && <p className="form-error" role="alert">发行清单读取失败，仍可直接下载安装包。 <button type="button" className="text-button" onClick={load}>重试发行信息</button></p>}
      <div className="settings-actions">
        <button className="text-button" onClick={() => setSteps(!steps)}>{steps ? '收起安装步骤' : '查看详细手动步骤'}</button>
        <button className="text-button" disabled={!release} onClick={() => setNotes(!notes)}>查看本版变更</button>
      </div>
      {notes && release && <p className="release-notes">{release.releaseNotes}</p>}
    </section>

    {steps && <section className="detail-section">
      <h3>详细安装与更新步骤</h3>
      <ol className="extension-setup-steps">
        <li>推荐下载上方「一键安装/更新助手」双击运行（或手动下载 ZIP 解压到固定目录，加载后请勿删除该目录）。</li>
        <li><span>复制 <code>{managementUrl}</code> <button className="text-button" onClick={() => copy(managementUrl, '扩展管理页地址')}>复制地址</button>，粘贴到地址栏打开。</span></li>
        <li>打开右上角「开发人员模式」，点击「加载解压缩的扩展」，直接按 Ctrl+V 粘贴助手复制的目录路径即可。</li>
        <li>返回本页点击「重新检测扩展」，然后点击下方「一键自动连接当前浏览器扩展」即可免复制完成配对。</li>
      </ol>
      <p className="muted small-text">更新时双击一键助手原地覆写文件，再在扩展管理页点击原扩展的「重新加载」即可，切勿先卸载（卸载会清空本地待同步队列）。</p>
    </section>}

    <section className="detail-section">
      <h3>配对当前账号</h3>
      <div className="extension-autopair-box">
        <div>
          <strong>{isInstalled ? `已检测到浏览器扩展 v${presence.version}` : '一键自动连接当前浏览器扩展'}</strong>
          <p className="muted small-text">
            {isInstalled
              ? '无需手动复制服务器地址与配对码，点击即可自动拉起扩展确认页一键授权绑定。'
              : '刚从 Edge 商店装好或刷新了扩展？浏览器不会自动往已打开的旧标签页注入脚本，点右侧刷新一次即可自动拉起配对。'}
          </p>
        </div>
        {isInstalled ? (
          <button type="button" className="primary-button" disabled={autoPairing || busy} onClick={autoPairExtension}>
            <PlugsConnected size={18} />{autoPairing ? '正在拉起扩展…' : '一键自动连接当前浏览器扩展'}
          </button>
        ) : (
          <button type="button" className="primary-button" disabled={autoPairing || busy} onClick={() => {
            const params = new URLSearchParams(location.search);
            params.set('settings', 'devices');
            params.set('autopair', '1');
            window.location.href = `${location.pathname}?${params}`;
          }}>
            <PlugsConnected size={18} />刷新页面并一键自动连接
          </button>
        )}
      </div>
      <label className="field">服务器完整地址（手动配对备用）
        <div className="copy-field">
          <input readOnly value={location.origin} />
          <button className="icon-button" aria-label="复制服务器地址" onClick={() => copy(location.origin, '服务器地址')}><Copy size={18} /></button>
        </div>
      </label>
      <button className={isInstalled ? 'secondary-button' : 'primary-button'} disabled={busy || autoPairing} onClick={createCode}>
        <Link size={18} />{busy ? '正在生成…' : '生成手动配对码'}
      </button>
      {pairing && (
        <div className="pairing-code">
          <span>一次性配对码 · {remaining > 0 ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} 后过期` : '已过期'}</span>
          <strong>{pairing.code}</strong>
          <button className="icon-button" aria-label="复制配对码" onClick={() => copy(pairing.code, '配对码')}><Copy size={19} /></button>
          <small>有效至 {new Date(pairing.expiresAt).toLocaleString('zh-CN')}。刷新页面不会复显已生成密钥。</small>
        </div>
      )}
    </section>

    {error && <p className="form-error" role="alert">{error}</p>}

    <section className="detail-section">
      <div className="section-heading"><h3>已连接设备</h3><button className="text-button" onClick={load}>刷新列表</button></div>
      {!devices.length && <p className="muted">还没有连接的扩展设备；仅下载或配对码本身不表示已连接。</p>}
      <div className="device-list">
        {devices.map(device => (
          <div className="device-item" key={device.id}>
            <div>
              <strong>{device.name}</strong>
              <p>版本 {device.extensionVersion || '未知'} · 协议 {device.protocolVersion || 1} · 有效至 {new Date(device.expiresAt).toLocaleDateString('zh-CN')}</p>
              <small>最近活动：{device.lastActiveAt ? new Date(device.lastActiveAt).toLocaleString('zh-CN') : '暂无记录'}</small>
            </div>
            <button type="button" className="icon-button danger-text" aria-label={`撤销${device.name}`} title="撤销此设备配对" onClick={() => setRevoke(device.id)}>
              <Trash size={18} />
            </button>
          </div>
        ))}
      </div>
    </section>

    {revokeDevice && createPortal(
      <Dialog title="撤销此扩展设备的连接？" onClose={() => { if (!busy) setRevoke(null); }}>
        <div className="confirm-body">
          <div className="confirm-target-card">
            <strong>{revokeDevice.name}</strong>
            <p>版本 {revokeDevice.extensionVersion || '未知'} · 协议 {revokeDevice.protocolVersion || 1} · 有效至 {new Date(revokeDevice.expiresAt).toLocaleDateString('zh-CN')}</p>
          </div>
          <div className="confirm-warning-note">
            <WarningCircle size={18} />
            <span>撤销后会立即停用该设备的访问凭证并暂停其未同步任务，但不会删除浏览器本地待同步队列；后续重新配对即可恢复同步。</span>
          </div>
        </div>
        <footer className="dialog-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setRevoke(null)}>取消</button>
          <button type="button" className="danger-button" disabled={busy} onClick={() => removeDevice(revokeDevice.id)}>
            <Trash size={16} />{busy ? '正在撤销…' : '确认撤销'}
          </button>
        </footer>
      </Dialog>,
      document.body,
    )}

    <details className="detail-section extension-help">
      <summary>故障帮助与商店发布说明</summary>
      <ul>
        <li>为什么无法网页点一下静默安装？Chrome / Edge 安全策略禁止非商店网页静默安装扩展；可通过一键助手快速本地部署，或在服务端配置 <code>EXTENSION_EDGE_STORE_URL</code> / <code>EXTENSION_CHROME_STORE_URL</code> 启用官方商店一键安装与自动静默更新。</li>
        <li>Windows 双击 <code>.cmd</code> 如遇 SmartScreen 提示，点击「更多信息 → 仍要运行」即可；脚本会严格校验扩展包 SHA-256。</li>
        <li>配对过期请重新点击一键连接或生成新配对码。</li>
      </ul>
    </details>
  </div>;
}
