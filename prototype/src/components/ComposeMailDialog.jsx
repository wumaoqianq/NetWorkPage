import { useEffect, useMemo, useRef, useState } from 'react';
import { File as FileIcon, FolderSimple, GlobeHemisphereWest, PaperPlaneTilt, Paperclip, UploadSimple, X } from '@phosphor-icons/react';
import { api } from '../api.js';
import { Dialog } from './Dialog.jsx';

const MAX_MAIL_FILE_BYTES = Math.floor(2.5 * 1024 * 1024 * 1024); // 2.5 GiB
const MAX_FILES_PER_MAIL = 10;

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / (1024 ** 2)).toFixed(1)} MB`;
  return `${(n / (1024 ** 3)).toFixed(2)} GB`;
}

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
  const [attachedFiles, setAttachedFiles] = useState([]); // [{ localId, serverId, name, size, uploadedBytes, status, error }]
  const [dragOver, setDragOver] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [includeAccounts, setIncludeAccounts] = useState(false);
  const [confirmAccounts, setConfirmAccounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controllers = useRef(new Map());
  const sentRef = useRef(false);
  const draftServerIdsRef = useRef(new Set());

  useEffect(() => {
    api.request('/api/friends').then(res => setFriends(res.friends || [])).catch(() => {});
  }, []);

  // 如果未发送直接关闭写信弹窗，自动中止上传并清理未关联的服务器草稿文件
  useEffect(() => () => {
    for (const ctrl of controllers.current.values()) ctrl.abort();
    controllers.current.clear();
    if (!sentRef.current) {
      for (const sid of draftServerIdsRef.current) {
        api.request(`/api/mail/files/${encodeURIComponent(sid)}`, { method: 'DELETE' }).catch(() => {});
      }
    }
  }, []);

  const activeSites = useMemo(() => workspace.sites.filter(s => !s.deleted && !s.archived), [workspace.sites]);
  const filteredSites = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return activeSites.slice(0, 30);
    return activeSites.filter(s => `${s.name} ${s.category} ${s.purpose} ${(s.tags || []).join(' ')}`.toLowerCase().includes(q)).slice(0, 30);
  }, [activeSites, pickerQuery]);

  const toggleSite = id => setSelectedSiteIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const toggleCollection = id => setSelectedCollectionIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const uploadingCount = attachedFiles.filter(f => f.status === 'uploading').length;
  const readyFiles = attachedFiles.filter(f => f.status === 'ready' && f.serverId);

  async function uploadSingleFile(file) {
    const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    controllers.current.set(localId, controller);
    setAttachedFiles(prev => [...prev, { localId, serverId: '', name: file.name, size: file.size, uploadedBytes: 0, status: 'uploading', error: '' }]);

    let serverId = '';
    try {
      const init = await api.request('/api/mail/files/init', {
        method: 'POST',
        body: { name: file.name, size: file.size, mime: file.type || 'application/octet-stream' },
        signal: controller.signal,
      });
      serverId = init.file.id;
      const chunkSize = Number(init.chunkSize || 4 * 1024 * 1024);
      draftServerIdsRef.current.add(serverId);
      setAttachedFiles(prev => prev.map(item => item.localId === localId ? { ...item, serverId } : item));

      let offset = 0;
      while (offset < file.size) {
        if (controller.signal.aborted) throw Object.assign(new Error('已取消上传'), { code: 'aborted' });
        const end = Math.min(offset + chunkSize, file.size);
        const slice = file.slice(offset, end);
        let attempt = 0;
        while (true) {
          try {
            const res = await api.request(`/api/mail/files/${encodeURIComponent(serverId)}/chunk?offset=${offset}`, {
              method: 'POST',
              binary: slice,
              signal: controller.signal,
              timeoutMs: 90000,
            });
            offset = Number(res.uploadedBytes);
            setAttachedFiles(prev => prev.map(item => item.localId === localId ? { ...item, uploadedBytes: offset } : item));
            break;
          } catch (chunkErr) {
            if (chunkErr.code === 'aborted' || controller.signal.aborted) throw chunkErr;
            attempt += 1;
            if (attempt >= 3 || (chunkErr.status && chunkErr.status >= 400 && chunkErr.status < 500 && chunkErr.status !== 408 && chunkErr.status !== 429)) {
              throw chunkErr;
            }
            await new Promise(resolve => setTimeout(resolve, attempt * 1000));
          }
        }
      }

      const completed = await api.request(`/api/mail/files/${encodeURIComponent(serverId)}/complete`, {
        method: 'POST',
        body: {},
        signal: controller.signal,
      });
      setAttachedFiles(prev => prev.map(item => item.localId === localId ? {
        ...item,
        serverId: completed.file.id,
        uploadedBytes: file.size,
        status: 'ready',
      } : item));
    } catch (failure) {
      if (serverId) {
        draftServerIdsRef.current.delete(serverId);
        api.request(`/api/mail/files/${encodeURIComponent(serverId)}`, { method: 'DELETE' }).catch(() => {});
      }
      if (failure.code === 'aborted') {
        setAttachedFiles(prev => prev.filter(item => item.localId !== localId));
      } else {
        setAttachedFiles(prev => prev.map(item => item.localId === localId ? { ...item, status: 'error', error: failure.message || '上传失败' } : item));
      }
    } finally {
      controllers.current.delete(localId);
    }
  }

  function enqueueFiles(fileList) {
    setError('');
    const picked = Array.from(fileList || []);
    if (!picked.length) return;
    const activeFiles = attachedFiles.filter(f => f.status !== 'error');
    if (activeFiles.length + picked.length > MAX_FILES_PER_MAIL) {
      setError(`单封信件最多附带 ${MAX_FILES_PER_MAIL} 个文件附件`);
      return;
    }
    let totalBytes = activeFiles.reduce((sum, item) => sum + item.size, 0);
    const accepted = [];
    for (const file of picked) {
      if (file.size <= 0) {
        setError(`文件「${file.name}」为空文件（0 字节），无法上传`);
        continue;
      }
      if (file.size > MAX_MAIL_FILE_BYTES) {
        setError(`文件「${file.name}」超过 2.5 GB 大小限制`);
        continue;
      }
      if (totalBytes + file.size > MAX_MAIL_FILE_BYTES) {
        setError('单封信件所有文件附件总大小不能超过 2.5 GB');
        break;
      }
      totalBytes += file.size;
      accepted.push(file);
    }
    for (const file of accepted) {
      void uploadSingleFile(file);
    }
  }

  function removeAttachedFile(item) {
    const ctrl = controllers.current.get(item.localId);
    if (ctrl) ctrl.abort();
    if (item.serverId) {
      draftServerIdsRef.current.delete(item.serverId);
      api.request(`/api/mail/files/${encodeURIComponent(item.serverId)}`, { method: 'DELETE' }).catch(() => {});
    }
    setAttachedFiles(prev => prev.filter(f => f.localId !== item.localId));
  }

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
    if (busy || uploadingCount > 0) return;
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
          fileAttachmentIds: readyFiles.map(f => f.serverId),
          includeNotes,
          includeAccounts,
          confirmAccounts,
        },
      });
      sentRef.current = true;
      draftServerIdsRef.current.clear();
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
          <input value={subject} maxLength={160} onChange={e => setSubject(e.target.value)} placeholder="例如：分享几个常用的开发部署工具 / 传送项目附件" required />
        </label>
        <label className="field">正文内容
          <textarea rows={3} maxLength={5000} value={bodyText} onChange={e => setBodyText(e.target.value)} placeholder="写几句说明或分享理由…" />
        </label>

        <div className="compose-attach-box">
          <div className="compose-attach-head">
            <strong>快捷附加分享内容与文件</strong>
            <div className="segmented-tabs">
              <button type="button" className={pickerTab === 'sites' ? 'selected' : ''} onClick={() => setPickerTab('sites')}><GlobeHemisphereWest size={14} />网站 ({selectedSiteIds.length})</button>
              <button type="button" className={pickerTab === 'collections' ? 'selected' : ''} onClick={() => setPickerTab('collections')}><FolderSimple size={14} />工作集 ({selectedCollectionIds.length})</button>
              <button type="button" className={pickerTab === 'files' ? 'selected' : ''} onClick={() => setPickerTab('files')}><Paperclip size={14} />文件附件 ({readyFiles.length + uploadingCount})</button>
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

          {pickerTab === 'files' && <div className="compose-files-area">
            <div
              className={`mail-file-dropzone ${dragOver ? 'is-dragover' : ''}`}
              onDragOver={e => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={e => { e.preventDefault(); setDragOver(false); enqueueFiles(e.dataTransfer.files); }}
            >
              <Paperclip size={20} />
              <p>拖拽任意格式文件到这里，或点击选择文件上传</p>
              <small>支持文档、压缩包、视频、镜像等任意文件；单封信件总大小上限 2.5 GB（4 MB 分片续传），服务器缓存 24 小时后自动清理。</small>
              <label className="secondary-button small-btn file-pick-btn">
                <UploadSimple size={15} />选择文件（最多 10 个）
                <input type="file" multiple hidden onChange={e => { enqueueFiles(e.target.files); e.target.value = ''; }} />
              </label>
            </div>
            {attachedFiles.length > 0 && (
              <div className="mail-file-list">
                {attachedFiles.map(item => {
                  const pct = item.size > 0 ? Math.min(100, Math.round((item.uploadedBytes / item.size) * 100)) : 0;
                  return <div className={`mail-file-row ${item.status}`} key={item.localId}>
                    <FileIcon size={18} className="mail-file-icon" />
                    <div className="mail-file-copy">
                      <div className="mail-file-title">
                        <strong>{item.name}</strong>
                        <span>{formatBytes(item.size)}</span>
                      </div>
                      {item.status === 'uploading' && (
                        <>
                          <div className="mail-file-progress"><div className="mail-file-progress-bar" style={{ width: `${pct}%` }} /></div>
                          <small className="muted">正在分片上传：{formatBytes(item.uploadedBytes)} / {formatBytes(item.size)}（{pct}%）</small>
                        </>
                      )}
                      {item.status === 'ready' && <small className="green-text">已上传至服务器缓存（发送后保存 24 小时）</small>}
                      {item.status === 'error' && <small className="danger-text">上传失败：{item.error}</small>}
                    </div>
                    <button type="button" className="icon-button" title={item.status === 'uploading' ? '取消上传' : '移除文件'} onClick={() => removeAttachedFile(item)}><X size={15} /></button>
                  </div>;
                })}
              </div>
            )}
          </div>}

          {pickerTab === 'bundle' && <div className="compose-bundle-area">
            <p className="muted small-text">支持附带工作台导出的 JSON 数据包（最多 50 个网站），收件人可一键导入。</p>
            <label className="secondary-button small-btn file-pick-btn"><UploadSimple size={15} />选择 JSON 数据包<input type="file" accept=".json,application/json" hidden onChange={handleBundleFile} /></label>
            {dataBundle && <div className="bundle-pill"><span>数据包：{dataBundle.label}（{dataBundle.sites.length} 个网站）</span><button type="button" className="icon-button" onClick={() => setDataBundle(null)} aria-label="移除数据包"><X size={14} /></button></div>}
          </div>}

          {(selectedSiteIds.length > 0 || selectedCollectionIds.length > 0 || dataBundle || readyFiles.length > 0) && <div className="compose-selected-summary">
            {selectedSiteIds.map(id => {
              const s = activeSites.find(item => item.id === id);
              return s ? <span key={id} className="selected-pill">{s.name}<button type="button" onClick={() => toggleSite(id)} aria-label={`移除${s.name}`}><X size={12} /></button></span> : null;
            })}
            {selectedCollectionIds.map(id => {
              const c = workspace.collections.find(item => item.id === id);
              return c ? <span key={id} className="selected-pill collection">{c.name}（工作集）<button type="button" onClick={() => toggleCollection(id)} aria-label={`移除${c.name}`}><X size={12} /></button></span> : null;
            })}
            {readyFiles.map(f => (
              <span key={f.localId} className="selected-pill"><Paperclip size={11} />{f.name}（{formatBytes(f.size)}）<button type="button" onClick={() => removeAttachedFile(f)} aria-label={`移除${f.name}`}><X size={12} /></button></span>
            ))}
            {dataBundle && <span className="selected-pill bundle">{dataBundle.label}（{dataBundle.sites.length} 站）<button type="button" onClick={() => setDataBundle(null)} aria-label="移除数据包"><X size={12} /></button></span>}
          </div>}

          {(selectedSiteIds.length > 0 || selectedCollectionIds.length > 0) && (
            <div className="compose-privacy">
              <label className="checkbox-line"><input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} />同时附带我的个人备注</label>
              <label className="checkbox-line"><input type="checkbox" checked={includeAccounts} onChange={e => { setIncludeAccounts(e.target.checked); setConfirmAccounts(false); }} />同时附带账号说明（用户名/登录方式，不含密码）</label>
              {includeAccounts && <label className="checkbox-line sensitive-line"><input type="checkbox" checked={confirmAccounts} onChange={e => setConfirmAccounts(e.target.checked)} />我确认对方可查看所选网站的账号说明</label>}
            </div>
          )}
        </div>
      </div>
      <footer className="form-footer">
        <span className="muted small-text">{uploadingCount > 0 ? `还有 ${uploadingCount} 个文件正在上传，请稍候…` : '支持网站分享与最大 2.5 GB 文件附件（服务器缓存 24 小时）'}</span>
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className="primary-button" disabled={busy || uploadingCount > 0}><PaperPlaneTilt size={16} />{uploadingCount > 0 ? '等待上传完成…' : busy ? '发送中…' : '发送信件'}</button>
      </footer>
    </form>
  </Dialog>;
}
