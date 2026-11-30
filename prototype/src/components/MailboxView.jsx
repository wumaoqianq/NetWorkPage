import { useCallback, useEffect, useState } from 'react';
import {
  Check, CheckCircle, Copy, DownloadSimple, Envelope, EnvelopeOpen, File as FileIcon, Image as ImageIcon, MagnifyingGlass,
  PaperPlaneTilt, Paperclip, Prohibit, Star, Trash, UserMinus, UserPlus, Users, WarningCircle, X,
} from '@phosphor-icons/react';
import { api } from '../api.js';
import { UserAvatar } from './UserAvatar.jsx';
import { SiteIcon } from './SiteIcon.jsx';
import { Dialog } from './Dialog.jsx';

function formatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function shortId(value) {
  const s = String(value || '');
  return s.length > 13 ? `${s.slice(0, 8)}…${s.slice(-4)}` : s;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / (1024 ** 2)).toFixed(1)} MB`;
  return `${(n / (1024 ** 3)).toFixed(2)} GB`;
}

function formatRemaining(seconds) {
  const s = Math.max(0, Number(seconds || 0));
  if (s <= 0) return '已过期';
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hours > 0) return `剩余约 ${hours} 小时 ${mins} 分钟`;
  return `剩余约 ${Math.max(1, mins)} 分钟`;
}

export function MailboxView({ workspace, user, demo = false, initialMailId = null, onCompose, onClearInitialMail }) {
  const [folder, setFolder] = useState('inbox');
  const [query, setQuery] = useState('');
  const [messages, setMessages] = useState([]);
  const [selectedId, setSelectedId] = useState(initialMailId);
  const [detail, setDetail] = useState(null);
  const [friendsData, setFriendsData] = useState({ friends: [], incoming: [], outgoing: [] });
  const [blocks, setBlocks] = useState([]);
  const [friendTarget, setFriendTarget] = useState('');
  const [friendNote, setFriendNote] = useState('');
  const [blockTarget, setBlockTarget] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState(null);

  const { syncCounts, refreshCounts } = workspace;

  const loadMails = useCallback(async (targetFolder = folder, search = query) => {
    if (demo || targetFolder === 'friends') return;
    setLoading(true); setError('');
    try {
      const qs = new URLSearchParams({ box: targetFolder, ...(search.trim() ? { q: search.trim() } : {}) });
      const data = await api.request(`/api/mail?${qs}`);
      setMessages(data.messages || []);
      syncCounts({
        unreadMail: Number(data.unreadMailCount ?? 0),
        pendingFriends: Number(data.pendingFriendCount ?? 0),
        unreadNotifications: Number(data.unreadNotificationCount ?? 0),
      });
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [demo, folder, query, syncCounts]);

  const loadSocial = useCallback(async () => {
    if (demo) return;
    setLoading(true); setError('');
    try {
      const [fr, bl] = await Promise.all([api.request('/api/friends'), api.request('/api/blocks')]);
      setFriendsData(fr); setBlocks(bl.blocks || []);
      syncCounts({ pendingFriends: (fr.incoming || []).length });
    } catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [demo, syncCounts]);

  const openMail = useCallback(async id => {
    if (demo || !id) return;
    setSelectedId(id); setError('');
    try {
      const data = await api.request(`/api/mail/${id}`);
      setDetail(data.mail);
      setMessages(prev => prev.map(m => m.id === id ? { ...m, readAt: data.mail.readAt, starred: data.mail.starred } : m));
      await refreshCounts();
    } catch (failure) { setError(failure.message); }
  }, [demo, refreshCounts]);

  useEffect(() => {
    if (folder === 'friends') void loadSocial();
    else void loadMails(folder, query);
  }, [folder, loadMails, loadSocial, query]);

  useEffect(() => {
    if (initialMailId) {
      setFolder('inbox');
      void openMail(initialMailId);
      if (onClearInitialMail) onClearInitialMail();
    }
  }, [initialMailId, openMail, onClearInitialMail]);

  if (demo) {
    return <section className="empty-state"><h3>通信箱与好友分享在登录正式账号后可用</h3><p>支持好友申请、黑名单、按正式账号 UUID 直投站内信、附件一键收入网站库以及查看/收取提醒。</p></section>;
  }

  async function acceptMail(attachmentIndex = null) {
    if (!detail || busy) return;
    setBusy(true); setError('');
    try {
      const res = await api.request(`/api/mail/${detail.id}/accept`, {
        method: 'POST',
        body: attachmentIndex === null ? {} : { attachmentIndex },
      });
      setDetail(res.mail);
      await workspace.refresh({ background: true });
      await workspace.refreshCounts();
      workspace.setToast(res.importedCount
        ? `已收入 ${res.importedCount} 个网站到我的网站库${res.skippedCount ? `（跳过 ${res.skippedCount} 个已有网址）` : ''}`
        : `所选网站均已在网站库中（跳过 ${res.skippedCount} 个）`);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function toggleStar(msg) {
    try {
      const res = await api.request(`/api/mail/${msg.id}`, { method: 'PATCH', body: { starred: !msg.starred } });
      setMessages(prev => prev.map(m => m.id === msg.id ? { ...m, starred: res.mail.starred } : m));
      if (detail?.id === msg.id) setDetail(res.mail);
    } catch (failure) { setError(failure.message); }
  }

  async function deleteMail(msg) {
    setBusy(true); setError('');
    try {
      await api.request(`/api/mail/${msg.id}`, { method: 'DELETE' });
      setMessages(prev => prev.filter(m => m.id !== msg.id));
      if (detail?.id === msg.id) { setDetail(null); setSelectedId(null); }
      await workspace.refreshCounts();
      workspace.setToast('信件已删除');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function quickBlock(targetUser) {
    setBusy(true); setError('');
    try {
      await api.request('/api/blocks', { method: 'POST', body: { target: String(targetUser.accountId || targetUser.email), reason: '从通信箱拉黑' } });
      workspace.setToast(`已将 ${targetUser.name} 加入黑名单，后续信件与好友申请将被拦截`);
      if (folder === 'friends') await loadSocial();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function sendFriendRequest(event) {
    event.preventDefault();
    if (!friendTarget.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const res = await api.request('/api/friends/requests', { method: 'POST', body: { target: friendTarget.trim(), note: friendNote.trim() } });
      setFriendTarget(''); setFriendNote('');
      workspace.setToast(res.status === 'accepted' ? `已与 ${res.user.name} 成为好友` : `已向 ${res.to.name} 发送好友申请`);
      await loadSocial();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function respondFriend(id, action) {
    setBusy(true); setError('');
    try {
      await api.request(`/api/friends/requests/${id}/respond`, { method: 'POST', body: { action } });
      workspace.setToast(action === 'accept' ? '已同意好友申请' : '已拒绝好友申请');
      await loadSocial();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function removeFriend(userId) {
    setBusy(true); setError('');
    try {
      await api.request(`/api/friends/${userId}`, { method: 'DELETE' });
      workspace.setToast('已解除好友关系');
      await loadSocial();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function addBlock(event) {
    event.preventDefault();
    if (!blockTarget.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const res = await api.request('/api/blocks', { method: 'POST', body: { target: blockTarget.trim(), reason: blockReason.trim() } });
      setBlockTarget(''); setBlockReason('');
      workspace.setToast(`已将 ${res.user.name} 加入黑名单`);
      await loadSocial();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function unblock(userId) {
    setBusy(true); setError('');
    try {
      await api.request(`/api/blocks/${userId}`, { method: 'DELETE' });
      workspace.setToast('已移出黑名单');
      await loadSocial();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  const myAccountId = String(user.accountId || user.id || '');
  const copyMyId = () => navigator.clipboard.writeText(myAccountId).then(() => workspace.setToast('已复制正式账号 ID（UUID）')).catch(() => {});

  return <section className="mailbox-shell">
    <div className="mailbox-topbar">
      <div className="mailbox-folders" role="tablist">
        <button type="button" role="tab" aria-selected={folder === 'inbox'} className={folder === 'inbox' ? 'selected' : ''} onClick={() => { setFolder('inbox'); setDetail(null); }}>
          <Envelope size={16} />收到的信 {workspace.counts.unreadMail > 0 && <span className="pill-badge">{workspace.counts.unreadMail}</span>}
        </button>
        <button type="button" role="tab" aria-selected={folder === 'starred'} className={folder === 'starred' ? 'selected' : ''} onClick={() => { setFolder('starred'); setDetail(null); }}>
          <Star size={16} />星标
        </button>
        <button type="button" role="tab" aria-selected={folder === 'sent'} className={folder === 'sent' ? 'selected' : ''} onClick={() => { setFolder('sent'); setDetail(null); }}>
          <PaperPlaneTilt size={16} />已发送
        </button>
        <button type="button" role="tab" aria-selected={folder === 'friends'} className={folder === 'friends' ? 'selected' : ''} onClick={() => setFolder('friends')}>
          <Users size={16} />好友与黑名单 {workspace.counts.pendingFriends > 0 && <span className="pill-badge">{workspace.counts.pendingFriends}</span>}
        </button>
      </div>
      <div className="mailbox-right-tools">
        <button type="button" className="account-id-pill" onClick={copyMyId} title={`点击复制完整正式账号 ID：${myAccountId}`}>
          账号 ID <strong>{shortId(myAccountId)}</strong> <Copy size={13} />
        </button>
        <button type="button" className="primary-button small-btn" onClick={() => onCompose({ onSent: () => { if (folder === 'sent') void loadMails('sent', query); } })}>
          <PaperPlaneTilt size={15} />写信 / 分享
        </button>
      </div>
    </div>

    {error && <p className="form-error" role="alert">{error}</p>}

    {folder === 'friends' ? <div className="social-grid">
      <div className="social-card">
        <div className="social-card-head"><h3><UserPlus size={18} />添加好友</h3><span className="muted small-text">输入正式账号 UUID 或注册邮箱</span></div>
        <form className="social-form" onSubmit={sendFriendRequest}>
          <input value={friendTarget} onChange={e => setFriendTarget(e.target.value)} placeholder="正式账号 UUID 或注册邮箱" required />
          <input value={friendNote} maxLength={200} onChange={e => setFriendNote(e.target.value)} placeholder="附言（选填）" />
          <button type="submit" className="primary-button small-btn" disabled={busy}>发送申请</button>
        </form>

        {friendsData.incoming.length > 0 && <div className="social-subsection">
          <h4>待处理申请 ({friendsData.incoming.length})</h4>
          {friendsData.incoming.map(req => <div className="social-row" key={req.id}>
            <div className="social-row-user"><UserAvatar user={req.from} size={34} /><div><strong>{req.from.name} <small title={req.from.accountId}>{shortId(req.from.accountId)}</small></strong><p>{req.from.email}{req.note ? ` · “${req.note}”` : ''}</p></div></div>
            <div className="social-row-actions">
              <button type="button" className="primary-button small-btn" disabled={busy} onClick={() => respondFriend(req.id, 'accept')}><Check size={14} />同意</button>
              <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => respondFriend(req.id, 'decline')}><X size={14} />拒绝</button>
            </div>
          </div>)}
        </div>}

        <div className="social-subsection">
          <h4>我的好友 ({friendsData.friends.length})</h4>
          {!friendsData.friends.length ? <p className="muted small-text">还没有好友，可添加好友或直接通过正式账号 ID 互发站内信。</p>
            : friendsData.friends.map(item => <div className="social-row" key={item.friendshipId}>
              <div className="social-row-user"><UserAvatar user={item.user} size={34} /><div><strong>{item.user.name} <small title={item.user.accountId}>{shortId(item.user.accountId)}</small></strong><p>{item.user.email}</p></div></div>
              <div className="social-row-actions">
                <button type="button" className="secondary-button small-btn" onClick={() => onCompose({ recipient: item.user.accountId })}><PaperPlaneTilt size={14} />写信</button>
                <button type="button" className="text-button danger-text" disabled={busy} onClick={() => removeFriend(item.user.id)}><UserMinus size={14} />移除</button>
              </div>
            </div>)}
        </div>

        {friendsData.outgoing.length > 0 && <div className="social-subsection">
          <h4>我发出的申请 ({friendsData.outgoing.length})</h4>
          {friendsData.outgoing.map(req => <div className="social-row" key={req.id}>
            <div className="social-row-user"><UserAvatar user={req.to} size={34} /><div><strong>{req.to.name} <small title={req.to.accountId}>{shortId(req.to.accountId)}</small></strong><p>等待对方确认 · {formatTime(req.createdAt)}</p></div></div>
          </div>)}
        </div>}
      </div>

      <div className="social-card">
        <div className="social-card-head"><h3><Prohibit size={18} />黑名单管理</h3><span className="muted small-text">拦截恶意好友申请与信件投递</span></div>
        <form className="social-form" onSubmit={addBlock}>
          <input value={blockTarget} onChange={e => setBlockTarget(e.target.value)} placeholder="要拉黑的账号 UUID 或邮箱" required />
          <input value={blockReason} maxLength={200} onChange={e => setBlockReason(e.target.value)} placeholder="拉黑备注（选填）" />
          <button type="submit" className="danger-button small-btn" disabled={busy}>加入黑名单</button>
        </form>
        <div className="social-subsection">
          <h4>已拉黑 ({blocks.length})</h4>
          {!blocks.length ? <p className="muted small-text">黑名单为空。</p>
            : blocks.map(item => <div className="social-row" key={item.user.id}>
              <div className="social-row-user"><UserAvatar user={item.user} size={34} /><div><strong>{item.user.name} <small title={item.user.accountId}>{shortId(item.user.accountId)}</small></strong><p>{item.reason || '已屏蔽其信件与申请'} · {formatTime(item.createdAt)}</p></div></div>
              <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => unblock(item.user.id)}>解除拉黑</button>
            </div>)}
        </div>
      </div>
    </div> : <div className="mailbox-split">
      <div className="mailbox-list-pane">
        <div className="mailbox-search">
          <MagnifyingGlass size={16} />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索主题、正文或联系人…" />
          {query && <button type="button" className="icon-button" onClick={() => setQuery('')} aria-label="清空"><X size={14} /></button>}
        </div>
        <div className="mailbox-list">
          {loading && !messages.length ? <p className="muted small-text pad-box">正在加载信件…</p>
            : !messages.length ? <div className="empty-inline"><p>{folder === 'sent' ? '还没有发送过信件' : folder === 'starred' ? '暂无星标信件' : '通信箱是空的'}</p><small>点击右上角「写信 / 分享」即可给好友或指定账号 UUID 发送网站和工作集。</small></div>
              : messages.map(msg => {
                const peer = folder === 'sent' ? msg.recipient : msg.sender;
                const unread = folder !== 'sent' && !msg.readAt;
                return <div key={msg.id} role="button" tabIndex={0} className={`mail-row ${selectedId === msg.id ? 'active' : ''} ${unread ? 'unread' : ''}`} onClick={() => openMail(msg.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void openMail(msg.id); } }}>
                  <div className="mail-row-top">
                    <span className="mail-peer">{unread && <i className="unread-dot" />}<UserAvatar user={peer} size={22} />{peer.name} <small title={peer.accountId}>{shortId(peer.accountId)}</small></span>
                    <span className="mail-time">{formatTime(msg.createdAt)}</span>
                  </div>
                  <div className="mail-row-subject">{msg.subject}</div>
                  <div className="mail-row-bottom">
                    <span className="mail-preview">{msg.preview || (msg.siteCount ? `附带 ${msg.siteCount} 个网站分享` : msg.fileCount ? `附带 ${msg.fileCount} 个文件附件` : '无正文')}</span>
                    <div className="mail-badges">
                      {msg.siteCount > 0 && <span className="mail-chip">含 {msg.siteCount} 站</span>}
                      {msg.fileCount > 0 && <span className="mail-chip info">含 {msg.fileCount} 文件</span>}
                      {folder === 'sent' && (msg.deliveryStatus === 'failed'
                        ? <span className="mail-chip danger">发送失败</span>
                        : msg.acceptedAt ? <span className="mail-chip success">已收取</span>
                          : msg.readAt ? <span className="mail-chip info">已查看</span>
                            : <span className="mail-chip">已送达</span>)}
                      {folder !== 'sent' && !msg.isFriendDelivery && <span className="mail-chip muted-chip">非好友</span>}
                    </div>
                  </div>
                </div>;
              })}
        </div>
      </div>

      <div className="mailbox-reader-pane">
        {!detail ? <div className="empty-inline reader-empty"><EnvelopeOpen size={34} /><p>选择左侧一封信件阅读</p><small>查看信件会自动向发件人回报已查看状态，附件支持一键收入你的网站库。</small></div> : <article className="mail-detail">
          <header className="mail-detail-head">
            <div>
              <h2>{detail.subject}</h2>
              <p className="mail-detail-meta">
                <span title={detail.direction === 'sent' ? detail.recipient.accountId : detail.sender.accountId}>{detail.direction === 'sent' ? `发给 ${detail.recipient.name} (${shortId(detail.recipient.accountId)})` : `来自 ${detail.sender.name} (${shortId(detail.sender.accountId)})`}</span>
                <span>· {formatTime(detail.createdAt)}</span>
                {detail.direction === 'inbox' && <span>· {detail.isFriendDelivery ? '好友分享' : '非好友按账号 ID 投递'}</span>}
              </p>
            </div>
            <div className="mail-detail-actions">
              {detail.direction === 'inbox' && <>
                <button type="button" className="icon-button" title={detail.starred ? '取消星标' : '加星标'} onClick={() => toggleStar(detail)}><Star size={18} weight={detail.starred ? 'fill' : 'regular'} /></button>
                <button type="button" className="secondary-button small-btn" onClick={() => onCompose({ recipient: detail.sender.accountId, subject: `回复：${detail.subject}` })}><PaperPlaneTilt size={14} />回复</button>
                <button type="button" className="text-button danger-text" disabled={busy} onClick={() => quickBlock(detail.sender)}><Prohibit size={14} />拉黑</button>
              </>}
              <button type="button" className="icon-button danger-text" title="删除信件" disabled={busy} onClick={() => deleteMail(detail)}><Trash size={17} /></button>
            </div>
          </header>

          {detail.deliveryStatus === 'failed' && <div className="mail-status-banner error"><WarningCircle size={18} /><span>发送失败：{detail.failureReason || '对方已拒收'}</span></div>}
          {detail.direction === 'sent' && detail.deliveryStatus === 'delivered' && <div className="mail-status-banner info"><CheckCircle size={17} /><span>{detail.acceptedAt ? `对方已于 ${formatTime(detail.acceptedAt)} 收取了 ${detail.acceptedCount} 个网站` : detail.readAt ? `对方已于 ${formatTime(detail.readAt)} 查看此信件` : '已成功送达对方通信箱，等待对方查看'}</span></div>}
          {detail.direction === 'inbox' && detail.acceptedAt && <div className="mail-status-banner success"><CheckCircle size={17} /><span>你已于 {formatTime(detail.acceptedAt)} 从此信件收取了 {detail.acceptedCount} 个网站</span></div>}

          {detail.body && <div className="mail-body preserve-lines">{detail.body}</div>}

          {detail.files?.length > 0 && <div className="mail-attachments mail-files-section">
            <div className="mail-attachments-head">
              <h3><Paperclip size={15} style={{ verticalAlign: -2, marginRight: 5 }} />文件附件（共 {detail.files.length} 个 · 服务器缓存 24 小时）</h3>
            </div>
            <div className="mail-attachment-list">
              {detail.files.map(file => (
                <div className={`mail-attachment-card mail-file-download-card ${file.expired ? 'is-expired' : ''}`} key={file.id}>
                  <div className="mail-site-head">
                    <div className="mail-file-badge-icon"><FileIcon size={20} /></div>
                    <div className="mail-attachment-info">
                      <strong>{file.name}</strong>
                      <p>
                        {formatBytes(file.size)}
                        {' · '}
                        {file.expired ? '已超过 24 小时缓存期，文件已被服务器自动清理' : `${formatRemaining(file.remainingSeconds)}（过期时间：${formatTime(file.expiresAt)}）`}
                      </p>
                    </div>
                  </div>
                  {file.expired ? (
                    <span className="mail-chip danger">已过期清理</span>
                  ) : (
                    <a className="primary-button small-btn" href={file.downloadUrl} download={file.name}>
                      <DownloadSimple size={14} />下载文件
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>}

          {detail.attachments?.length > 0 && <div className="mail-attachments">
            <div className="mail-attachments-head">
              <h3>分享附件（共 {detail.siteCount} 个网站）</h3>
              {detail.direction === 'inbox' && <button type="button" className="primary-button small-btn" disabled={busy} onClick={() => acceptMail(null)}><DownloadSimple size={15} />一键全部收入网站库</button>}
            </div>
            <div className="mail-attachment-list">
              {detail.attachments.map((att, idx) => {
                const isSite = att.type === 'site';
                const sitePreview = isSite ? att.presentation?.preview : null;
                return <div className="mail-attachment-card mail-attachment-rich" key={idx}>
                  <div className="mail-attachment-top">
                    <div className="mail-attachment-info">
                      {isSite ? (
                        <div className="mail-site-head">
                          <SiteIcon site={att} small />
                          <div>
                            <span className="pill-tag">网站</span>
                            <strong>{att.name || att.label}</strong>
                            <p>{att.purpose || att.description || att.endpoints?.[0]?.url}</p>
                          </div>
                        </div>
                      ) : (
                        <>
                          <span className="pill-tag">{att.type === 'collection' ? '工作集' : '数据包'}</span>
                          <strong>{att.name || att.label}</strong>
                          <p>包含 {(att.sites || []).length} 个网站</p>
                        </>
                      )}
                    </div>
                    {detail.direction === 'inbox' && <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => acceptMail(idx)}><DownloadSimple size={14} />收入此项</button>}
                  </div>
                  {isSite && sitePreview?.present && sitePreview.thumbUrl && (
                    <button
                      type="button"
                      className="shared-preview-thumb mail-preview-thumb"
                      title="点击查看大图截图"
                      onClick={() => setLightbox({ title: att.name, url: sitePreview.fullUrl || sitePreview.thumbUrl })}
                    >
                      <img src={sitePreview.thumbUrl} alt={`${att.name} 网站截图`} loading="lazy" />
                      <span className="shared-preview-badge"><ImageIcon size={13} />查看完整截图</span>
                    </button>
                  )}
                  {!isSite && (att.sites || []).length > 0 && (
                    <div className="mail-bundle-sites">
                      {(att.sites || []).slice(0, 8).map((s, sIdx) => {
                        const sp = s.presentation?.preview;
                        return <div className="mail-bundle-site-row" key={sIdx}>
                          <SiteIcon site={s} small />
                          <div className="mail-bundle-site-copy">
                            <strong>{s.name}</strong>
                            <small>{s.purpose || s.endpoints?.[0]?.url}</small>
                          </div>
                          {sp?.present && sp.thumbUrl && (
                            <button
                              type="button"
                              className="mail-mini-preview-btn"
                              title="查看截图"
                              onClick={() => setLightbox({ title: s.name, url: sp.fullUrl || sp.thumbUrl })}
                            >
                              <img src={sp.thumbUrl} alt={`${s.name} 缩略图`} loading="lazy" />
                            </button>
                          )}
                        </div>;
                      })}
                      {(att.sites || []).length > 8 && <small className="muted">还有 {(att.sites || []).length - 8} 个网站，收取后可在网站库中查看全部。</small>}
                    </div>
                  )}
                </div>;
              })}
            </div>
          </div>}
        </article>}
      </div>
    </div>}
    {lightbox && (
      <Dialog title={`${lightbox.title} · 网站截图`} onClose={() => setLightbox(null)} wide>
        <div className="shared-lightbox-body">
          <img src={lightbox.url} alt={`${lightbox.title} 完整截图`} />
        </div>
      </Dialog>
    )}
  </section>;
}
