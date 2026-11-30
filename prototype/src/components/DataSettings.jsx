import { useRef, useState } from 'react';
import { ArrowClockwise, CheckCircle, Database, DownloadSimple, ShieldCheck, UploadSimple } from '@phosphor-icons/react';
import { api } from '../api.js';
import { initialSites } from '../data.js';
import { prepareBookmarkFile } from '../bookmark-import.js';
import { BrowserImportPanel } from './BrowserImportPanel.jsx';
import { DirectBrowserImport } from './DirectBrowserImport.jsx';
import { canRefreshSiteIcon, getIcon } from '../model.js';

function dateStamp() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

export function DataSettings({ user, workspace, onConnectExtension }) {
  const input = useRef(null);
  const siteInput = useRef(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [repairResult, setRepairResult] = useState(null);

  // 管理员全站数据导入导出状态
  const [siteMode, setSiteMode] = useState('merge');
  const [sitePreview, setSitePreview] = useState(null);
  const [siteResult, setSiteResult] = useState(null);
  const [siteError, setSiteError] = useState('');
  const [siteBusy, setSiteBusy] = useState(false);

  async function browserFile(file, source, browserName) {
    setError(''); setPreview(null); setBusy(true);
    try {
      const payload = await prepareBookmarkFile(file, source);
      const result = await api.request('/api/imports/preview', { method: 'POST', body: payload });
      setPreview({ ...result, browserName, fileName: file.name });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function exportData() {
    setError(''); setBusy(true);
    try {
      const response = await api.request('/api/exports', { raw: true });
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `我的网站工作台-本账户-${dateStamp()}.json`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      workspace.setToast('已导出当前账户的完整资料，请妥善保存');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function readFile(event) {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    setError(''); setPreview(null); setBusy(true);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('单次请选择小于 5MB 的文件，可分批导入');
      const content = (await file.text()).replace(/^\uFEFF/, '');
      setPreview(await api.request('/api/imports/preview', { method: 'POST', body: { content, format: 'json' } }));
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function commit(id) {
    setBusy(true); setError('');
    try {
      const result = await api.request(`/api/imports/${id}/commit`, { method: 'POST', body: {} });
      await workspace.refresh(); setPreview(null);
      workspace.setToast(`已导入 ${result.imported ?? 0} 个网站，跳过 ${(result.skipped ?? 0) + (preview?.duplicates ?? 0)} 条重复资料`);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function examples() {
    setError(''); setBusy(true);
    try {
      const sites = initialSites.slice(0, 6).map(site => ({ ...site, accounts: [], collections: [], notes: site.kind === 'selfhosted' ? '示例入口，请编辑成自己的访问地址。' : site.notes }));
      setPreview(await api.request('/api/imports/preview', { method: 'POST', body: { content: { version: 1, sites }, format: 'json' } }));
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  // 管理员：全站导出与导入
  async function exportFullSite() {
    setSiteError(''); setSiteResult(null); setSiteBusy(true);
    try {
      const response = await api.request('/api/admin/exports', { raw: true });
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `网站工作台-全站数据-${dateStamp()}.json`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      workspace.setToast('已导出全站数据备份（不含密码与设备密钥），请妥善保管');
    } catch (failure) { setSiteError(failure.message); }
    finally { setSiteBusy(false); }
  }

  async function readFullSiteFile(event) {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return;
    setSiteError(''); setSitePreview(null); setSiteResult(null); setSiteBusy(true);
    try {
      if (file.size > 18 * 1024 * 1024) throw new Error('全站导入文件不能超过 18MB');
      const content = (await file.text()).replace(/^\uFEFF/, '');
      const result = await api.request('/api/admin/imports/preview', {
        method: 'POST',
        body: { content, mode: siteMode },
      });
      setSitePreview({ ...result, fileName: file.name });
    } catch (failure) { setSiteError(failure.message); }
    finally { setSiteBusy(false); }
  }

  async function commitFullSite(id) {
    setSiteBusy(true); setSiteError('');
    try {
      const result = await api.request(`/api/admin/imports/${id}/commit`, { method: 'POST', body: {} });
      await workspace.refresh();
      setSitePreview(null);
      setSiteResult(result);
      workspace.setToast(`全站导入完成：新建 ${result.createdAccounts} 个账户，导入 ${result.importedSites} 个网站`);
    } catch (failure) { setSiteError(failure.message); }
    finally { setSiteBusy(false); }
  }

  const missingIcons = workspace.sites.filter(site => !getIcon(site).present && canRefreshSiteIcon(site));
  async function repairIcons() {
    setRepairing(true); setRepairResult(null);
    try { setRepairResult(await workspace.repairMissingIcons(6)); }
    finally { setRepairing(false); }
  }

  return <>
    <DirectBrowserImport onConnect={onConnectExtension} />

    <section className="detail-section">
      <h3>本账户数据导入与导出</h3>
      <p className="muted">仅导出或恢复当前登录账号（{user?.email || '本账户'}）自己的网站、分类与工作集，不会影响站点内其他用户的独立数据。</p>
      <p className="small-text muted">导出文件包含个人备注和网站账号说明，不包含登录密码、设备密钥或第三方密码。导入前会先预览并自动跳过重复网址。</p>
      <div className="settings-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={exportData}><DownloadSimple size={18} />导出本账户 JSON</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => input.current?.click()}><UploadSimple size={18} />导入本账户 JSON</button>
        <input hidden ref={input} type="file" accept=".json,application/json" onChange={readFile} />
      </div>
    </section>

    {error && <p className="form-error" role="alert">{error}</p>}
    {preview && (
      <section className="import-confirm">
        <div className="import-preview">
          <CheckCircle size={22} />
          <div>
            <strong>本账户导入预览：{preview.count} 条可新增资料</strong>
            {preview.browserName && <p>{preview.browserName} · {preview.fileName}</p>}
            <p>{preview.duplicates || 0} 条重复 · {preview.skippedUnsupported || 0} 条不支持；未确认前不会写入。</p>
          </div>
        </div>
        <ul className="import-names">
          {(preview.preview || []).slice(0, 8).map((item, i) => (
            <li key={i}>
              <span className="import-site-name">{item.name}{item.notes?.startsWith('导入文件夹：') && <small>{item.notes}</small>}</span>
              <span>{item.url || item.endpoints?.[0]?.url}</span>
            </li>
          ))}
        </ul>
        {(preview.warnings || []).map((message, i) => <p className="muted small-text" key={i}>{message}</p>)}
        {preview.browserName && !preview.count && <p className="muted">没有可新增的书签，可以取消后选择另一份文件。</p>}
        <div className="settings-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setPreview(null)}>取消预览</button>
          <button type="button" className="primary-button" disabled={busy || Boolean(preview.browserName && !preview.count)} onClick={() => commit(preview.id)}>{busy ? '正在处理…' : '确认导入本账户'}</button>
        </div>
      </section>
    )}

    {user?.isAdmin && (
      <section className="detail-section admin-transfer-box">
        <div className="section-heading">
          <h3 className="inline-heading"><ShieldCheck size={19} />管理员 · 全站数据导入与导出</h3>
          <span className="mail-chip info">仅管理员可见</span>
        </div>
        <p className="muted">导出或迁移整个站点所有账户的网站库、分类、工作集以及账户间好友/通信箱记录。出于安全要求，全站备份永不包含账户登录密码、会话和扩展令牌。</p>
        <div className="admin-transfer-controls">
          <label className="field inline-select-field">
            <span>全站导入策略</span>
            <select value={siteMode} onChange={e => { setSiteMode(e.target.value); setSitePreview(null); }}>
              <option value="merge">合并模式（推荐：保留各账户现有数据，仅补齐新账户与新网址）</option>
              <option value="replace">覆盖重建模式（按备份重建匹配账户的网站、分类和工作集）</option>
            </select>
          </label>
          <div className="settings-actions">
            <button type="button" className="primary-button" disabled={siteBusy} onClick={exportFullSite}><Database size={17} />导出全站数据 JSON</button>
            <button type="button" className="secondary-button" disabled={siteBusy} onClick={() => siteInput.current?.click()}><UploadSimple size={17} />导入全站数据 JSON</button>
            <input hidden ref={siteInput} type="file" accept=".json,application/json" onChange={readFullSiteFile} />
          </div>
        </div>

        {siteError && <p className="form-error" role="alert">{siteError}</p>}

        {sitePreview && (
          <div className="import-confirm" style={{ marginTop: 12 }}>
            <div className="import-preview">
              <CheckCircle size={22} />
              <div>
                <strong>全站导入预览（{sitePreview.mode === 'replace' ? '覆盖重建模式' : '合并模式'}）</strong>
                <p>{sitePreview.fileName} · 共 {sitePreview.totalAccounts} 个账户（已有 {sitePreview.existingAccounts} / 新建 {sitePreview.newAccounts}）</p>
                <p>待写入 {sitePreview.newSites} 个网站（跳过重复 {sitePreview.duplicateSites}）、{sitePreview.totalFriendships} 条好友关系、{sitePreview.totalMails} 封站内信。</p>
              </div>
            </div>
            <ul className="import-names">
              {(sitePreview.accountsPreview || []).map(acc => (
                <li key={acc.email}>
                  <span className="import-site-name">
                    {acc.name}（{acc.email}）
                    <small>{acc.exists ? '已有账户' : '将新建账户'} · {acc.isAdmin ? '管理员' : '普通用户'}</small>
                  </span>
                  <span>+{acc.newSites} 站{acc.duplicateSites ? ` / 跳过 ${acc.duplicateSites}` : ''}</span>
                </li>
              ))}
            </ul>
            {(sitePreview.warnings || []).map((w, idx) => <p className="muted small-text" key={idx}>• {w}</p>)}
            <div className="settings-actions">
              <button type="button" className="secondary-button" disabled={siteBusy} onClick={() => setSitePreview(null)}>取消预览</button>
              <button type="button" className="primary-button" disabled={siteBusy} onClick={() => commitFullSite(sitePreview.id)}>{siteBusy ? '正在导入全站…' : '确认执行全站导入'}</button>
            </div>
          </div>
        )}

        {siteResult && (
          <div className="form-success" role="status" style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10 }}>
            <strong>全站导入已成功完成：</strong>
            新建 {siteResult.createdAccounts} 个账户，更新 {siteResult.updatedAccounts} 个账户，导入 {siteResult.importedSites} 个网站（跳过 {siteResult.skippedSites} 重复）、{siteResult.importedFriendships} 条好友关系、{siteResult.importedMails} 封信件。
            {siteResult.newAccountEmails?.length > 0 && (
              <p className="small-text" style={{ marginTop: 6 }}>
                新建账户尚未设置登录密码（{siteResult.newAccountEmails.join('、')}），请前往「设置 → 用户管理」为其重置密码或生成一次性恢复链接。
              </p>
            )}
          </div>
        )}
      </section>
    )}

    <section className="detail-section">
      <h3>资料维护</h3>
      <p className="muted">自动获取失败的网站图标可以单独刷新。只处理当前缺图的公网站点，已有截图、备注和分类不会改变；私网或需要登录的站点请在浏览器扩展中打开该网站后更新。</p>
      <div className="settings-actions">
        <button type="button" className="secondary-button" disabled={repairing || missingIcons.length === 0} onClick={repairIcons}>
          <ArrowClockwise size={17} />{repairing ? '正在串行修复…' : `修复缺失图标（${missingIcons.length}）`}
        </button>
      </div>
      {missingIcons.length === 0 && <p className="muted small-text">当前没有需要修复的公网图标。</p>}
      {repairResult && <p className="small-text" role="status">本次检查 {repairResult.missing ?? 0} 个缺图站点，更新 {repairResult.updated ?? 0} 个{repairResult.failed?.length ? `，失败 ${repairResult.failed.length} 个（${repairResult.failed.slice(0, 3).map(item => item.name).join('、')}）` : ''}{repairResult.skippedPrivate ? `，跳过 ${repairResult.skippedPrivate} 个非公网站点` : ''}。失败的图标会保留字母回退，不会影响文字资料。</p>}
    </section>

    <details className="fallback-file-import">
      <summary>备用方式：导入已经导出的书签文件</summary>
      <BrowserImportPanel busy={busy} onFile={browserFile} onSourceChange={() => { setPreview(null); setError(''); }} />
    </details>

    <section className="detail-section">
      <h3>从空白开始，或者参考示例</h3>
      <p className="muted">新账号默认是空库。你可以先导入几条示例了解组织方式，确认后再保存。</p>
      <button type="button" className="text-button" disabled={busy} onClick={examples}>预览 6 个示例网站</button>
    </section>
  </>;
}
