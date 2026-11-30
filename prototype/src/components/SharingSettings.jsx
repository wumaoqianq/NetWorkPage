import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ShareNetwork, Trash } from '@phosphor-icons/react';
import { api } from '../api.js';

const KIND_META = {
  mail_received: { label: '新信件', tone: 'info' },
  mail_viewed: { label: '信件已查看', tone: 'muted' },
  mail_accepted: { label: '信件已收取', tone: 'success' },
  mail_failed: { label: '发送失败', tone: 'danger' },
  site_created: { label: '新增收藏', tone: 'success' },
  site_updated: { label: '扩展更新', tone: 'info' },
  device_paired: { label: '扩展连接', tone: 'info' },
  device_revoked: { label: '扩展撤销', tone: 'warm' },
  import_completed: { label: '导入完成', tone: 'success' },
  share_created: { label: '外部分享', tone: 'info' },
  share_revoked: { label: '分享撤销', tone: 'muted' },
  friend_request: { label: '好友申请', tone: 'info' },
  friend_accepted: { label: '好友通过', tone: 'success' },
  security_event: { label: '安全提醒', tone: 'danger' },
  invite_used: { label: '邀请注册', tone: 'success' },
  welcome: { label: '欢迎加入', tone: 'success' },
  system_update: { label: '系统更新', tone: 'info' },
  reminder: { label: '到期提醒', tone: 'warm' },
};

export function SharingSettings({ workspace, section, onOpenMail, onOpenSite, onOpenUpdates, onClose }) {
  const [shares, setShares] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [target, setTarget] = useState('');
  const [days, setDays] = useState(7);
  const [accounts, setAccounts] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [issued, setIssued] = useState(null);
  const [revoke, setRevoke] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const { syncCounts } = workspace;

  const load = useCallback(async () => {
    try {
      if (section === 'sharing') setShares((await api.request('/api/enhancements/shares')).shares);
      else {
        const res = await api.request('/api/notifications');
        setNotifications(res.notifications || []);
        syncCounts({ unreadNotifications: Number(res.unreadCount ?? 0) });
      }
    } catch (failure) { setError(failure.message); }
  }, [section, syncCounts]);

  useEffect(() => { void load(); }, [load]);

  async function action(callback) {
    setError(''); setBusy(true);
    try { await callback(); } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  function submit(event) {
    event.preventDefault();
    void action(async () => {
      const [kind, id] = target.split(':');
      const response = await api.request('/api/enhancements/shares', { method: 'POST', body: { [kind === 'collection' ? 'collectionId' : 'siteId']: id, expiresInDays: Number(days), includeAccounts: accounts, confirmAccounts: confirmed } });
      setIssued(response); await load();
    });
  }

  const unreadCount = notifications.filter(item => !item.read).length;

  return <>
    {error && <p className="form-error" role="alert">{error}</p>}
    {section === 'notifications' && <section className="detail-section notifications-panel">
      <div className="notifications-header">
        <p className="muted small-text">涵盖浏览器扩展连接/撤销、收藏新增与更新、书签导入、通信箱信件动态、外部限时分享、账号安全与系统更新通知。</p>
        {unreadCount > 0 && <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => action(async () => { await api.request('/api/notifications/read-all', { method: 'POST', body: {} }); await load(); })}><Check size={14} />全部标为已读 ({unreadCount})</button>}
      </div>
      {!notifications.length && <div className="empty-inline"><p>暂时没有通知。</p><small>当收到好友信件、信件被查看或收取、或新增收藏站时，提醒会出现在这里。</small></div>}
      <div className="notifications-list">
        {notifications.map(item => {
          const meta = KIND_META[item.kind] || { label: '系统通知', tone: 'muted' };
          return <div className={`notification ${item.read ? 'is-read' : ''}`} key={item.id}>
            <div className="notification-body">
              <div className="notification-top">
                <span className={`notif-badge ${meta.tone}`}>{meta.label}</span>
                <strong>{item.title || meta.label}</strong>
                <small>{new Date(item.createdAt).toLocaleString('zh-CN')}</small>
              </div>
              <p>{item.description}</p>
            </div>
            <div className="notification-actions">
              {item.kind === 'system_update' && onOpenUpdates && <button type="button" className="text-button" onClick={() => { if (!item.read) void api.request(`/api/notifications/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { read: true } }).then(() => workspace.refreshCounts()).catch(() => {}); onOpenUpdates(); }}>前往更新</button>}
              {item.mailId && onOpenMail && <button type="button" className="text-button" onClick={() => { if (!item.read) void api.request(`/api/notifications/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { read: true } }).then(() => workspace.refreshCounts()).catch(() => {}); if (onClose) onClose(); onOpenMail(item.mailId); }}>查看信件</button>}
              {item.siteId && !item.mailId && onOpenSite && <button type="button" className="text-button" onClick={() => { if (onClose) onClose(); onOpenSite(item.siteId); }}>查看网站</button>}
              {!item.read && <button type="button" className="text-button" disabled={busy} onClick={() => action(async () => { await api.request(`/api/notifications/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: { read: true } }); await load(); })}>标为已读</button>}
              <button type="button" className="icon-button" title="删除通知" disabled={busy} onClick={() => action(async () => { await api.request(`/api/notifications/${encodeURIComponent(item.id)}`, { method: 'DELETE' }); await load(); })}><Trash size={15} /></button>
            </div>
          </div>;
        })}
      </div>
    </section>}
    {section === 'sharing' && <>
      <section className="detail-section"><h3>明确选择要分享的内容</h3><p className="muted small-text">生成对外只读限时链接；如需向同站好友或指定账号 ID 发送可一键收入的站内信，请使用左侧「通信箱 → 写信 / 分享」。</p><form onSubmit={submit}><label className="field">分享对象<select required value={target} onChange={e => setTarget(e.target.value)}><option value="">请选择网站或工作集</option><optgroup label="网站">{workspace.sites.filter(site => !site.deleted && !site.archived).map(site => <option key={site.id} value={`site:${site.id}`}>{site.name}</option>)}</optgroup><optgroup label="工作集">{workspace.collections.map(group => <option key={group.id} value={`collection:${group.id}`}>{group.name}</option>)}</optgroup></select></label><label className="field">有效天数<input type="number" min="1" max="30" required value={days} onChange={e => setDays(e.target.value)} /></label><label className="checkbox-line"><input type="checkbox" checked={accounts} onChange={e => { setAccounts(e.target.checked); setConfirmed(false); }} />同时包含账号说明（用户名、登录方式与登录备注）</label>{accounts && <div className="sensitive-confirm"><p>持有链接的人将可以读取这些账号资料。请确认接收者与内容均合适。</p><label className="checkbox-line"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />我确认分享所选对象的账号说明</label></div>}<div className="settings-actions"><button className="primary-button" disabled={busy || (accounts && !confirmed)} type="submit"><ShareNetwork size={18} />生成限时分享链接</button></div></form></section>
      {issued && <div className="issued-link"><strong>分享链接已生成</strong><code>{issued.url}</code><button className="secondary-button" onClick={() => navigator.clipboard.writeText(issued.url).then(() => workspace.setToast('已复制分享链接')).catch(() => setError('复制受限，请手工复制'))}><Copy size={17} />复制链接</button></div>}
      <section className="detail-section"><h3>已创建的分享</h3>{!shares.length && <p className="muted small-text">还没有分享。</p>}{shares.map(item => <div className="device-item" key={item.id}><div><strong>{item.title}</strong><p>{item.revokedAt ? '已撤销' : `有效至 ${new Date(item.expiresAt).toLocaleString('zh-CN')}`}{item.includeAccounts ? ' · 含账号说明' : ''}</p></div>{!item.revokedAt && (revoke === item.id ? <div className="inline-confirm"><button type="button" className="secondary-button small-btn" onClick={() => setRevoke(null)}>取消</button><button type="button" disabled={busy} className="danger-button small-btn" onClick={() => action(async () => { await api.request(`/api/enhancements/shares/${item.id}`, { method: 'DELETE' }); setRevoke(null); await load(); })}>确认撤销</button></div> : <button type="button" className="text-button" onClick={() => setRevoke(item.id)}>撤销分享</button>)}</div>)}</section>
    </>}
  </>;
}
