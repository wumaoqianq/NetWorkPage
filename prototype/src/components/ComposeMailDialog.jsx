import { useEffect, useMemo, useState } from 'react';
import { FolderSimple, GlobeHemisphereWest, PaperPlaneTilt, UploadSimple, X } from '@phosphor-icons/react';
import { api } from '../api.js';
import { Dialog } from './Dialog.jsx';

export function ComposeMailDialog({ workspace, initialRecipient = '', initialSubject = '', initialSiteIds = [], onClose, onSent }) {
  const [recipient, setRecipient] = useState(initialRecipient);
  const [subject, setSubject] = useState(initialSubject);
  const [bodyText, setBodyText] = useState('');
  const [friends, setFriends] = useState([]);
  const [pickerTab, setPickerTab] = useState('sites');
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedSiteIds, setSelectedSiteIds] = useState(initialSiteIds);
  const [selectedCollectionIds, setSelectedCollectionIds] = useState([]);
  const [dataBundle, setDataBundle] = useState(null);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeAccounts, setIncludeAccounts] = useState(false);
  const [confirmAccounts, setConfirmAccounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.request('/api/friends').then(res => setFriends(res.friends || [])).catch(() => {});
  }, []);

  const activeSites = useMemo(() => workspace.sites.filter(s => !s.deleted && !s.archived), [workspace.sites]);
  const filteredSites = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return activeSites.slice(0, 30);
    return activeSites.filter(s => `${s.name} ${s.category} ${s.purpose} ${(s.tags || []).join(' ')}`.toLowerCase().includes(q)).slice(0, 30);
  }, [activeSites, pickerQuery]);

  const toggleSite = id => setSelectedSiteIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const toggleCollection = id => setSelectedCollectionIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  async function handleBundleFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      const parsed = JSON.parse(await file.text());
      const sites = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.sites) ? parsed.sites : null;
      if (!sites || !sites.length) throw new Error('JSON 文件需包含非空 sites 数组');
      if (sites.length > 50) throw new Error('单封信件数据包最多附带 50 个网站');
      setDataBundle({ label: file.name.replace(/\.json$/i, ''), sites });
    } catch (failure) {
      setError(`数据包读取失败：${failure.message}`);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (!recipient.trim()) { setError('请填写收件人账号 ID 或邮箱，或点击下方好友快捷选择。'); return; }
    if (!subject.trim()) { setError('请填写信件主题。'); return; }
    if (includeAccounts && !confirmAccounts) { setError('附带账号说明前请先勾选确认。'); return; }
    setBusy(true);
    try {
      const res = await api.request('/api/mail', {
        method: 'POST',
        body: {
          recipient: recipient.trim(),
          subject: subject.trim(),
          body: bodyText.trim(),
          siteIds: selectedSiteIds,
          collectionIds: selectedCollectionIds,
          dataBundle,
          includeNotes,
          includeAccounts,
          confirmAccounts,
        },
      });
      await workspace.refreshCounts();
      if (res.delivered) {
        workspace.setToast('信件已发送至对方通信箱');
      } else {
        workspace.setToast('信件发送失败：对方已拒收该信件，详情见「已发送」和通知');
      }
      if (onSent) onSent(res);
      onClose();
    } catch (failure) {
      setError(failure.message);
      await workspace.refreshCounts();
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title="写站内信 / 分享资料" onClose={onClose} wide>
    <form className="compose-form" onSubmit={submit}>
      <div className="form-scroll">
        {error && <p className="form-error" role="alert">{error}</p>}
        <label className="field">收件人（支持好友、非好友正式账号 ID 或注册邮箱）<span className="required"> *</span>
          <input value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="粘贴对方账号 UUID 或注册邮箱" required />
        </label>
        {friends.length > 0 && <div className="compose-friend-chips">
          <span className="muted small-text">快捷选好友：</span>
          {friends.map(item => <button type="button" key={item.friendshipId} className={`chip-btn ${recipient === item.user.accountId || recipient === item.user.email ? 'selected' : ''}`} title={item.user.accountId} onClick={() => setRecipient(item.user.accountId)}>{item.user.name} <small>{String(item.user.accountId).slice(0, 8)}…</small></button>)}
        </div>}
        <label className="field">信件主题 <span className="required">*</span>
          <input value={subject} maxLength={160} onChange={e => setSubject(e.target.value)} placeholder="例如：分享几个常用的开发部署工具" required />
        </label>
        <label className="field">正文内容
          <textarea rows={3} maxLength={5000} value={bodyText} onChange={e => setBodyText(e.target.value)} placeholder="写几句说明或分享理由…" />
        </label>

        <div className="compose-attach-box">
          <div className="compose-attach-head">
            <strong>快捷附加分享内容</strong>
            <div className="segmented-tabs">
              <button type="button" className={pickerTab === 'sites' ? 'selected' : ''} onClick={() => setPickerTab('sites')}><GlobeHemisphereWest size={14} />网站 ({selectedSiteIds.length})</button>
              <button type="button" className={pickerTab === 'collections' ? 'selected' : ''} onClick={() => setPickerTab('collections')}><FolderSimple size={14} />工作集 ({selectedCollectionIds.length})</button>
              <button type="button" className={pickerTab === 'bundle' ? 'selected' : ''} onClick={() => setPickerTab('bundle')}><UploadSimple size={14} />数据包 {dataBundle ? '(1)' : ''}</button>
            </div>
          </div>

          {pickerTab === 'sites' && <div className="compose-picker">
            <input value={pickerQuery} onChange={e => setPickerQuery(e.target.value)} placeholder="筛选要分享的网站…" />
            <div className="compose-picker-list">
              {!filteredSites.length ? <p className="muted small-text">没有可选网站</p>
                : filteredSites.map(site => <label key={site.id} className="picker-row">
                  <input type="checkbox" checked={selectedSiteIds.includes(site.id)} onChange={() => toggleSite(site.id)} />
                  <span><strong>{site.name}</strong><small>{site.category || '未分类'}{site.purpose ? ` · ${site.purpose}` : ''}</small></span>
                </label>)}
            </div>
          </div>}

          {pickerTab === 'collections' && <div className="compose-picker-list">
            {!workspace.collections.length ? <p className="muted small-text">暂无工作集</p>
              : workspace.collections.map(col => {
                const count = activeSites.filter(s => s.collections?.includes(col.id)).length;
                return <label key={col.id} className="picker-row">
                  <input type="checkbox" checked={selectedCollectionIds.includes(col.id)} onChange={() => toggleCollection(col.id)} />
                  <span><strong>{col.name}</strong><small>{count} 个网站{col.description ? ` · ${col.description}` : ''}</small></span>
                </label>;
              })}
          </div>}

          {pickerTab === 'bundle' && <div className="compose-bundle-area">
            <p className="muted small-text">支持附带工作台导出的 JSON 数据包（最多 50 个网站），收件人可一键导入。</p>
            <label className="secondary-button small-btn file-pick-btn"><UploadSimple size={15} />选择 JSON 数据包<input type="file" accept=".json,application/json" hidden onChange={handleBundleFile} /></label>
            {dataBundle && <div className="bundle-pill"><span>数据包：{dataBundle.label}（{dataBundle.sites.length} 个网站）</span><button type="button" className="icon-button" onClick={() => setDataBundle(null)} aria-label="移除数据包"><X size={14} /></button></div>}
          </div>}

          {(selectedSiteIds.length > 0 || selectedCollectionIds.length > 0 || dataBundle) && <div className="compose-selected-summary">
            {selectedSiteIds.map(id => {
              const s = activeSites.find(item => item.id === id);
              return s ? <span key={id} className="selected-pill">{s.name}<button type="button" onClick={() => toggleSite(id)} aria-label={`移除${s.name}`}><X size={12} /></button></span> : null;
            })}
            {selectedCollectionIds.map(id => {
              const c = workspace.collections.find(item => item.id === id);
              return c ? <span key={id} className="selected-pill collection">{c.name}（工作集）<button type="button" onClick={() => toggleCollection(id)} aria-label={`移除${c.name}`}><X size={12} /></button></span> : null;
            })}
            {dataBundle && <span className="selected-pill bundle">{dataBundle.label}（{dataBundle.sites.length} 站）<button type="button" onClick={() => setDataBundle(null)} aria-label="移除数据包"><X size={12} /></button></span>}
          </div>}

          <div className="compose-privacy">
            <label className="checkbox-line"><input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} />同时附带我的个人备注</label>
            <label className="checkbox-line"><input type="checkbox" checked={includeAccounts} onChange={e => { setIncludeAccounts(e.target.checked); setConfirmAccounts(false); }} />同时附带账号说明（用户名/登录方式，不含密码）</label>
            {includeAccounts && <label className="checkbox-line sensitive-line"><input type="checkbox" checked={confirmAccounts} onChange={e => setConfirmAccounts(e.target.checked)} />我确认对方可查看所选网站的账号说明</label>}
          </div>
        </div>
      </div>
      <footer className="form-footer">
        <span className="muted small-text">非好友也可按账号 ID 投递；若被对方拉黑会收到发送失败提醒</span>
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="primary-button" disabled={busy}><PaperPlaneTilt size={16} />{busy ? '发送中…' : '发送信件'}</button>
      </footer>
    </form>
  </Dialog>;
}
