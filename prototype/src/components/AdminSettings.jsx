import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ClockCounterClockwise, Copy, EnvelopeSimple, Key, LinkSimple, MagnifyingGlass,
  PencilSimple, ShieldCheck, SignOut, Trash, UserPlus, Users, XCircle,
} from '@phosphor-icons/react';
import { api } from '../api.js';
import { UserAvatar } from './UserAvatar.jsx';

function formatTime(iso) {
  if (!iso) return '从未';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false });
}

function generateStrongPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*_-+=';
  const all = upper + lower + digits + symbols;
  const pick = set => set[Math.floor(Math.random() * set.length)];
  const chars = [pick(upper), pick(upper), pick(lower), pick(lower), pick(digits), pick(digits), pick(symbols), pick(symbols)];
  while (chars.length < 16) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const INVITE_STATUS = {
  active: ['有效', 'success'],
  used: ['已用完', 'muted-chip'],
  expired: ['已过期', 'danger'],
  revoked: ['已撤销', 'danger'],
};

export function AdminSettings({ user, notify }) {
  const [tab, setTab] = useState('users');
  const [users, setUsers] = useState([]);
  const [summary, setSummary] = useState(null);
  const [invites, setInvites] = useState([]);
  const [auditEvents, setAuditEvents] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // 搜索与筛选
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // 直接创建账号表单
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ name: '', email: '', password: '', isAdmin: false });

  // 邀请码表单与刚签发的明文结果
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteNote, setInviteNote] = useState('');
  const [inviteDays, setInviteDays] = useState(7);
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [issued, setIssued] = useState(null);

  // 账号行内操作态
  const [editingUser, setEditingUser] = useState(null); // { id, name }
  const [resetTarget, setResetTarget] = useState(null); // { id, email, password }
  const [deleteTarget, setDeleteTarget] = useState(null); // { id, email, confirmEmail }
  const [confirmAction, setConfirmAction] = useState(null); // { id, kind }

  const copyText = useCallback((value, label) => {
    navigator.clipboard.writeText(value)
      .then(() => notify(`已复制${label}`))
      .catch(() => setError(`复制受限，请手动复制${label}`));
  }, [notify]);

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [uRes, iRes] = await Promise.all([
        api.request('/api/auth/users'),
        api.request('/api/auth/invites'),
      ]);
      setUsers(uRes.users || []);
      setSummary(uRes.summary || null);
      setInvites(iRes.invites || []);
    } catch (failure) { setError(failure.message); }
  }, []);

  const loadAudit = useCallback(async () => {
    try {
      const res = await api.request('/api/auth/audit-logs');
      setAuditEvents(res.events || []);
    } catch (failure) { setError(failure.message); }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);
  useEffect(() => { if (tab === 'audit') loadAudit(); }, [tab, loadAudit]);

  async function runAction(callback) {
    setBusy(true); setError('');
    try { await callback(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(item => {
      if (roleFilter === 'admin' && !item.isAdmin) return false;
      if (roleFilter === 'member' && item.isAdmin) return false;
      if (statusFilter === 'active' && !item.isActive) return false;
      if (statusFilter === 'disabled' && item.isActive) return false;
      if (!q) return true;
      return (item.name || '').toLowerCase().includes(q)
        || (item.email || '').toLowerCase().includes(q)
        || (item.accountId || '').toLowerCase().includes(q);
    });
  }, [users, query, roleFilter, statusFilter]);

  function normalizeLink(rawUrl) {
    if (!rawUrl) return '';
    return rawUrl.startsWith('/') ? `${location.origin}${rawUrl}` : rawUrl;
  }

  async function handleCreateInvite(event) {
    event.preventDefault();
    await runAction(async () => {
      const payload = {
        email: inviteEmail.trim(),
        note: inviteNote.trim(),
        expiresDays: Number(inviteDays),
        maxUses: inviteEmail.trim() ? 1 : Number(inviteMaxUses),
      };
      const res = await api.request('/api/auth/invites', { method: 'POST', body: payload });
      setIssued({ ...res, url: normalizeLink(res.url), type: 'invite' });
      setInviteEmail('');
      setInviteNote('');
      await loadAll();
      notify('已生成新邀请码');
    });
  }

  async function handleCreateUser(event) {
    event.preventDefault();
    await runAction(async () => {
      const res = await api.request('/api/auth/users', { method: 'POST', body: createForm });
      setShowCreate(false);
      setCreateForm({ name: '', email: '', password: '', isAdmin: false });
      await loadAll();
      notify(`已创建账号 ${res.user.email}`);
    });
  }

  return <div className="admin-panel">
    {error && <p role="alert" className="form-error">{error}</p>}

    {summary && (
      <div className="admin-kpi-grid">
        <div><small>总账号</small><strong>{summary.totalUsers}</strong></div>
        <div><small>启用中</small><strong>{summary.activeUsers}</strong></div>
        <div><small>管理员</small><strong>{summary.adminUsers}</strong></div>
        <div><small>有效邀请码</small><strong>{summary.activeInvites}</strong></div>
        <div><small>全站收藏</small><strong>{summary.totalSites}</strong></div>
      </div>
    )}

    <div className="admin-toolbar-row">
      <div className="segmented-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'users'} className={tab === 'users' ? 'selected' : ''} onClick={() => setTab('users')}>
          <Users size={15} />账号管理（{users.length}）
        </button>
        <button type="button" role="tab" aria-selected={tab === 'invites'} className={tab === 'invites' ? 'selected' : ''} onClick={() => setTab('invites')}>
          <EnvelopeSimple size={15} />邀请码管理（{invites.length}）
        </button>
        <button type="button" role="tab" aria-selected={tab === 'audit'} className={tab === 'audit' ? 'selected' : ''} onClick={() => setTab('audit')}>
          <ClockCounterClockwise size={15} />审计日志
        </button>
      </div>
      <button type="button" className="text-button" onClick={() => { loadAll(); if (tab === 'audit') loadAudit(); }}>刷新</button>
    </div>

    {issued && (
      <div className="issued-link issued-highlight">
        <div className="section-heading">
          <strong>{issued.type === 'invite' ? '新生成的邀请码（仅本次完整显示）' : `一次性账号恢复链接（${issued.targetEmail || ''}）`}</strong>
          <button type="button" className="text-button" onClick={() => setIssued(null)}>关闭提示</button>
        </div>
        <p className="small-text muted">
          有效至 {formatTime(issued.expiresAt)}
          {issued.type === 'invite' ? ` · 可用 ${issued.maxUses || 1} 次${issued.email ? ` · 仅限 ${issued.email}` : ' · 任意邮箱可用'}` : ' · 15 分钟内有效，仅限使用一次'}
        </p>
        {issued.type === 'invite' && (
          <div className="issued-code-row">
            <span className="issued-label">邀请码</span>
            <code>{issued.token}</code>
            <button type="button" className="secondary-button small-btn" onClick={() => copyText(issued.token, '邀请码')}><Copy size={15} />复制邀请码</button>
          </div>
        )}
        <div className="issued-code-row">
          <span className="issued-label">{issued.type === 'invite' ? '注册链接' : '恢复链接'}</span>
          <code>{issued.url}</code>
          <button type="button" className="primary-button small-btn" onClick={() => copyText(issued.url, issued.type === 'invite' ? '注册链接' : '恢复链接')}><LinkSimple size={15} />复制链接</button>
        </div>
      </div>
    )}

    {tab === 'users' && (
      <section className="detail-section">
        <div className="admin-filter-bar">
          <div className="admin-search-input">
            <MagnifyingGlass size={16} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索姓名、邮箱或 UUID 账号 ID…" />
          </div>
          <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} aria-label="按角色筛选">
            <option value="all">全部角色</option>
            <option value="admin">仅管理员</option>
            <option value="member">仅普通用户</option>
          </select>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} aria-label="按状态筛选">
            <option value="all">全部状态</option>
            <option value="active">仅正常</option>
            <option value="disabled">仅已停用</option>
          </select>
          <button type="button" className="primary-button small-btn" onClick={() => setShowCreate(v => !v)}>
            <UserPlus size={15} />{showCreate ? '收起开户' : '直接创建账号'}
          </button>
        </div>

        {showCreate && (
          <form className="admin-subcard" onSubmit={handleCreateUser}>
            <h4>直接创建新账号</h4>
            <p className="muted small-text">创建后用户将拥有完全独立的网站空间，可直接登录使用。普通用户无账户管理与全站导出权限。</p>
            <div className="admin-form-grid">
              <label className="field">显示名称<input value={createForm.name} onChange={e => setCreateForm(f => ({ ...f, name: e.target.value }))} required maxLength={60} placeholder="如：张三" /></label>
              <label className="field">登录邮箱<input type="email" value={createForm.email} onChange={e => setCreateForm(f => ({ ...f, email: e.target.value }))} required maxLength={254} placeholder="user@example.com" /></label>
              <label className="field">初始密码
                <div className="copy-field">
                  <input value={createForm.password} onChange={e => setCreateForm(f => ({ ...f, password: e.target.value }))} required maxLength={128} placeholder="自定义密码，或点右侧自动生成" />
                  <button type="button" className="secondary-button small-btn" onClick={() => setCreateForm(f => ({ ...f, password: generateStrongPassword() }))}>随机生成</button>
                </div>
              </label>
              <label className="field">账号角色
                <select value={createForm.isAdmin ? 'admin' : 'member'} onChange={e => setCreateForm(f => ({ ...f, isAdmin: e.target.value === 'admin' }))}>
                  <option value="member">普通用户（推荐）</option>
                  <option value="admin">管理员</option>
                </select>
              </label>
            </div>
            <div className="settings-actions">
              <button type="button" className="secondary-button small-btn" onClick={() => setShowCreate(false)}>取消</button>
              <button type="submit" className="primary-button small-btn" disabled={busy}>确认创建</button>
            </div>
          </form>
        )}

        <p className="muted small-text">管理员仅管理账号状态与汇总统计，不提供查看他人私人网站库明细的入口。</p>

        <div className="admin-user-list">
          {filteredUsers.map(item => {
            const isSelf = item.id === user.id;
            const isEditing = editingUser?.id === item.id;
            const isResetting = resetTarget?.id === item.id;
            const isDeleting = deleteTarget?.id === item.id;
            const isConfirming = confirmAction?.id === item.id;
            return (
              <div className={`admin-user-card ${!item.isActive ? 'is-disabled' : ''}`} key={item.id}>
                <div className="admin-user-head">
                  <UserAvatar user={item} size={40} />
                  <div className="admin-user-identity">
                    <div className="admin-user-title-row">
                      <strong>{item.name}</strong>
                      <span className={`mail-chip ${item.isAdmin ? 'info' : 'muted-chip'}`}>{item.isAdmin ? '管理员' : '普通用户'}</span>
                      <span className={`mail-chip ${item.isActive ? 'success' : 'danger'}`}>{item.isActive ? '正常' : '已停用'}</span>
                      {isSelf && <span className="mail-chip">当前登录</span>}
                    </div>
                    <p className="admin-user-email">{item.email}</p>
                    <div className="admin-user-meta">
                      <button type="button" className="inline-copy-id" title="点击复制正式账号 ID" onClick={() => copyText(item.accountId, '账号 ID')}>
                        ID: <code>{item.accountId}</code> <Copy size={12} />
                      </button>
                      <span>{item.stats?.sites ?? 0} 网站 · {item.stats?.categories ?? 0} 分类 · {item.stats?.collections ?? 0} 工作集 · {item.stats?.devices ?? 0} 扩展设备</span>
                    </div>
                    <div className="admin-user-meta muted">
                      <span>注册：{formatTime(item.dateJoined)}</span>
                      <span>最近登录：{formatTime(item.lastLogin)}</span>
                    </div>
                  </div>
                </div>

                <div className="admin-user-actions">
                  <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => setEditingUser({ id: item.id, name: item.name })}>
                    <PencilSimple size={14} />改名
                  </button>
                  {!isSelf && <>
                    <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => setResetTarget({ id: item.id, email: item.email, password: '' })}>
                      <Key size={14} />重置密码
                    </button>
                    <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => setConfirmAction({ id: item.id, kind: 'role' })}>
                      <ShieldCheck size={14} />{item.isAdmin ? '降为普通用户' : '设为管理员'}
                    </button>
                    <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => setConfirmAction({ id: item.id, kind: 'kick' })}>
                      <SignOut size={14} />强制下线
                    </button>
                    <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => setConfirmAction({ id: item.id, kind: 'toggle' })}>
                      {item.isActive ? '停用账号' : '重新启用'}
                    </button>
                    <button type="button" className="secondary-button small-btn danger-text" disabled={busy} onClick={() => setDeleteTarget({ id: item.id, email: item.email, confirmEmail: '' })}>
                      <Trash size={14} />删除
                    </button>
                  </>}
                </div>

                {isEditing && (
                  <div className="admin-inline-drawer">
                    <input value={editingUser.name} onChange={e => setEditingUser(prev => ({ ...prev, name: e.target.value }))} maxLength={60} placeholder="新的显示名称" />
                    <button type="button" className="secondary-button small-btn" onClick={() => setEditingUser(null)}>取消</button>
                    <button type="button" className="primary-button small-btn" disabled={busy || !editingUser.name.trim()} onClick={() => runAction(async () => {
                      await api.request(`/api/auth/users/${item.id}`, { method: 'PATCH', body: { name: editingUser.name.trim() } });
                      setEditingUser(null);
                      await loadAll();
                      notify('已更新显示名称');
                    })}>保存名称</button>
                  </div>
                )}

                {isConfirming && (
                  <div className="admin-inline-drawer warning-drawer">
                    <span>
                      {confirmAction.kind === 'toggle' && (item.isActive ? `确认停用 ${item.email}？将立即踢出其所有登录会话和浏览器扩展。` : `确认重新启用 ${item.email}？`)}
                      {confirmAction.kind === 'role' && (item.isAdmin ? `确认将 ${item.email} 降为普通用户？降权后将不再拥有用户管理与全站导入导出权限。` : `确认将 ${item.email} 提升为管理员？`)}
                      {confirmAction.kind === 'kick' && `确认强制下线 ${item.email} 的所有网页会话与已配对扩展设备？`}
                    </span>
                    <div className="inline-confirm">
                      <button type="button" className="secondary-button small-btn" onClick={() => setConfirmAction(null)}>取消</button>
                      <button type="button" className={confirmAction.kind === 'toggle' && item.isActive ? 'danger-button small-btn' : 'primary-button small-btn'} disabled={busy} onClick={() => runAction(async () => {
                        if (confirmAction.kind === 'toggle') {
                          await api.request(`/api/auth/users/${item.id}`, { method: 'PATCH', body: { isActive: !item.isActive } });
                          notify(item.isActive ? '已停用账号并注销全部会话' : '已重新启用账号');
                        } else if (confirmAction.kind === 'role') {
                          await api.request(`/api/auth/users/${item.id}`, { method: 'PATCH', body: { isAdmin: !item.isAdmin } });
                          notify('已更新账号角色');
                        } else if (confirmAction.kind === 'kick') {
                          const res = await api.request(`/api/auth/users/${item.id}/revoke-sessions`, { method: 'POST', body: {} });
                          notify(`已清理 ${res.revokedSessions} 个会话和 ${res.revokedDevices} 台扩展设备`);
                        }
                        setConfirmAction(null);
                        await loadAll();
                      })}>确认执行</button>
                    </div>
                  </div>
                )}

                {isResetting && (
                  <div className="admin-subcard compact-subcard">
                    <div className="section-heading">
                      <strong>重置密码 · {item.email}</strong>
                      <button type="button" className="text-button" onClick={() => setResetTarget(null)}>关闭</button>
                    </div>
                    <div className="reset-options-row">
                      <button type="button" className="secondary-button small-btn" disabled={busy} onClick={() => runAction(async () => {
                        const res = await api.request(`/api/auth/users/${item.id}/recovery`, { method: 'POST', body: {} });
                        setIssued({ ...res, url: normalizeLink(res.url), type: 'recovery', targetEmail: item.email });
                        setResetTarget(null);
                      })}><LinkSimple size={14} />方式一：生成 15 分钟自助恢复链接</button>
                    </div>
                    <div className="copy-field" style={{ marginTop: 8 }}>
                      <input value={resetTarget.password} onChange={e => setResetTarget(prev => ({ ...prev, password: e.target.value }))} placeholder="方式二：直接输入或生成新临时密码" maxLength={128} />
                      <button type="button" className="secondary-button small-btn" onClick={() => setResetTarget(prev => ({ ...prev, password: generateStrongPassword() }))}>随机密码</button>
                      <button type="button" className="primary-button small-btn" disabled={busy || resetTarget.password.length < 12} onClick={() => runAction(async () => {
                        await api.request(`/api/auth/users/${item.id}/reset-password`, { method: 'POST', body: { password: resetTarget.password } });
                        const pwd = resetTarget.password;
                        setResetTarget(null);
                        copyText(pwd, '新临时密码');
                        notify(`已重置 ${item.email} 密码并清理旧会话`);
                      })}>保存并复制</button>
                    </div>
                  </div>
                )}

                {isDeleting && (
                  <div className="admin-subcard danger-subcard">
                    <strong>高危操作：永久删除账号 {item.email}</strong>
                    <p className="small-text">将永久删除该用户的全部私有网站、分类、工作集、扩展设备及历史记录且不可恢复。请输入完整邮箱确认：</p>
                    <div className="copy-field" style={{ marginTop: 8 }}>
                      <input value={deleteTarget.confirmEmail} onChange={e => setDeleteTarget(prev => ({ ...prev, confirmEmail: e.target.value }))} placeholder={`输入 ${item.email} 确认删除`} />
                      <button type="button" className="secondary-button small-btn" onClick={() => setDeleteTarget(null)}>取消</button>
                      <button type="button" className="danger-button small-btn" disabled={busy || deleteTarget.confirmEmail.trim().toLowerCase() !== item.email.toLowerCase()} onClick={() => runAction(async () => {
                        await api.request(`/api/auth/users/${item.id}`, { method: 'DELETE' });
                        setDeleteTarget(null);
                        await loadAll();
                        notify(`已删除账号 ${item.email}`);
                      })}>确认永久删除</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {filteredUsers.length === 0 && <div className="empty-inline"><p>没有符合筛选条件的账号</p></div>}
        </div>
      </section>
    )}

    {tab === 'invites' && (
      <section className="detail-section">
        <h3>签发新邀请码</h3>
        <p className="muted small-text">其他人访问网站即可凭邀请码或注册链接自行注册普通用户账号。每个账号拥有完全独立的网站库，且可通过「通信箱」互发信件分享网站。</p>
        <form className="admin-subcard" onSubmit={handleCreateInvite}>
          <div className="admin-form-grid">
            <label className="field">绑定邮箱（可选）
              <input type="email" value={inviteEmail} onChange={e => { setInviteEmail(e.target.value); if (e.target.value.trim()) setInviteMaxUses(1); }} placeholder="留空则任意邮箱可注册" maxLength={254} />
            </label>
            <label className="field">备注用途（可选）
              <input value={inviteNote} onChange={e => setInviteNote(e.target.value)} placeholder="如：给测试团队 / 给小王" maxLength={120} />
            </label>
            <label className="field">有效期
              <select value={inviteDays} onChange={e => setInviteDays(Number(e.target.value))}>
                <option value={1}>1 天</option>
                <option value={3}>3 天</option>
                <option value={7}>7 天（默认）</option>
                <option value={30}>30 天</option>
                <option value={90}>90 天</option>
              </select>
            </label>
            <label className="field">可用次数
              <select value={inviteEmail.trim() ? 1 : inviteMaxUses} disabled={Boolean(inviteEmail.trim())} onChange={e => setInviteMaxUses(Number(e.target.value))}>
                <option value={1}>1 次（单次邀请）</option>
                <option value={5}>5 次</option>
                <option value={10}>10 次</option>
                <option value={20}>20 次</option>
              </select>
            </label>
          </div>
          <div className="settings-actions">
            <button className="primary-button" disabled={busy} type="submit"><EnvelopeSimple size={17} />生成邀请码与注册链接</button>
          </div>
        </form>

        <h3 style={{ marginTop: 18 }}>已签发邀请码记录</h3>
        <div className="admin-user-list">
          {invites.map(inv => {
            const [label, tone] = INVITE_STATUS[inv.status] || ['未知', 'muted-chip'];
            return (
              <div className="social-row invite-row" key={inv.id}>
                <div className="invite-row-main">
                  <div className="admin-user-title-row">
                    <code>{inv.codeHint}</code>
                    <span className={`mail-chip ${tone}`}>{label}</span>
                    <span className="mail-chip">已用 {inv.usedCount}/{inv.maxUses}</span>
                    {inv.email && <span className="mail-chip info">限定 {inv.email}</span>}
                  </div>
                  <p>
                    {inv.note ? `${inv.note} · ` : ''}
                    有效至 {formatTime(inv.expiresAt)}
                    {inv.usedBy ? ` · 最近注册：${inv.usedBy}` : ''}
                  </p>
                </div>
                {inv.status === 'active' && (
                  <button type="button" className="secondary-button small-btn danger-text" disabled={busy} onClick={() => runAction(async () => {
                    await api.request(`/api/auth/invites/${inv.id}/revoke`, { method: 'POST', body: {} });
                    await loadAll();
                    notify('已撤销该邀请码');
                  })}><XCircle size={14} />撤销</button>
                )}
              </div>
            );
          })}
          {invites.length === 0 && <div className="empty-inline"><p>尚未签发过邀请码</p><small>在上方生成邀请码后，将邀请码或注册链接发送给对方即可注册。</small></div>}
        </div>
      </section>
    )}

    {tab === 'audit' && (
      <section className="detail-section">
        <h3>安全与管理审计日志（最近 100 条）</h3>
        <p className="muted small-text">记录账号创建、邀请码签发/撤销、权限调整、停用/删除、密码重置及全站导入导出事件。</p>
        <div className="admin-user-list">
          {auditEvents.map(ev => (
            <div className="social-row" key={ev.id}>
              <div>
                <strong>{ev.label}</strong>
                <p>
                  操作人：{ev.actor ? `${ev.actor.name}（${ev.actor.email}）` : '系统 / 匿名'}
                  {ev.subject ? ` · 目标：${ev.subject.name}（${ev.subject.email}）` : ev.subjectId ? ` · 目标 #${ev.subjectId}` : ''}
                </p>
              </div>
              <small className="muted">{formatTime(ev.createdAt)}</small>
            </div>
          ))}
          {auditEvents.length === 0 && <div className="empty-inline"><p>暂无审计日志</p></div>}
        </div>
      </section>
    )}
  </div>;
}
