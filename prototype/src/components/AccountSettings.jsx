import { useRef, useState } from 'react';
import { Camera, Copy, SignOut, Trash } from '@phosphor-icons/react';
import { api } from '../api.js';
import { UserAvatar } from './UserAvatar.jsx';

export function AccountSettings({ user, onUserUpdate, onLogout, notify }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [avatarError, setAvatarError] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const accountId = user.accountId || user.id;

  async function uploadAvatar(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setAvatarError('');
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError('头像图片不能超过 5 MB');
      return;
    }
    setAvatarBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await api.request('/api/auth/avatar', { method: 'POST', body: form });
      if (res?.user) onUserUpdate?.(res.user);
      notify?.('账号头像已更新');
    } catch (failure) {
      setAvatarError(failure.message || '头像上传失败');
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    setAvatarError('');
    setAvatarBusy(true);
    try {
      const res = await api.request('/api/auth/avatar', { method: 'DELETE' });
      if (res?.user) onUserUpdate?.(res.user);
      notify?.('已恢复默认文字头像');
    } catch (failure) {
      setAvatarError(failure.message || '移除头像失败');
    } finally {
      setAvatarBusy(false);
    }
  }

  async function change(event) {
    event.preventDefault(); setError('');
    if (password !== confirmation) { setError('两次输入的新密码不一致'); return; }
    setBusy(true);
    try { await api.request('/api/auth/password', { method: 'POST', body: { currentPassword, password } }); location.assign('/'); }
    catch (failure) { setError(failure.message); setBusy(false); }
  }

  return <>
    <section className="detail-section">
      <div className="account-profile-card">
        <div className="account-avatar-column">
          <UserAvatar user={user} size={72} className="account-avatar-lg" />
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={uploadAvatar}
          />
          <div className="account-avatar-actions">
            <button type="button" className="secondary-button small-btn" disabled={avatarBusy} onClick={() => fileRef.current?.click()}>
              <Camera size={15} />{avatarBusy ? '上传中…' : user.avatarUrl ? '更换头像' : '上传头像'}
            </button>
            {user.avatarUrl && (
              <button type="button" className="text-button danger-text" disabled={avatarBusy} onClick={removeAvatar}>
                <Trash size={14} />移除
              </button>
            )}
          </div>
          <small className="muted">支持 PNG/JPG/WebP/GIF（5 MB 以内），自动裁切为正方形高清头像</small>
        </div>
        <div className="account-profile-meta">
          <div className="admin-user-title-row">
            <h3>{user.name || '我的账号'}</h3>
            <span className={`mail-chip ${user.isAdmin ? 'info' : 'muted-chip'}`}>{user.isAdmin ? '管理员' : '普通用户'}</span>
          </div>
          <p>{user.email}</p>
          <div className="account-id-row">
            <span>正式账号 ID：<strong title={accountId}>{accountId}</strong></span>
            <button type="button" className="text-button" onClick={() => navigator.clipboard.writeText(String(accountId)).then(() => notify?.('已复制正式账号 ID')).catch(() => {})}><Copy size={14} />复制 UUID</button>
          </div>
          <p className="small-text muted">头像与主题设置均跟随本账号跨设备同步，网站资料和其他用户相互独立。</p>
          <div className="settings-actions" style={{ marginTop: 10 }}>
            <button type="button" className="secondary-button" disabled={busy} onClick={async () => { setBusy(true); try { await onLogout(); } catch (failure) { setError(failure.message); setBusy(false); } }}>
              <SignOut size={18} />退出登录
            </button>
          </div>
        </div>
      </div>
      {avatarError && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{avatarError}</p>}
    </section>

    <form onSubmit={change} className="detail-section">
      <h3>修改平台登录密码</h3>
      <p className="small-text muted">修改后所有旧会话和扩展设备凭证失效，需要重新登录和配对。此处修改的是本站密码。</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <label className="field">当前密码<input type="password" autoComplete="current-password" required value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} maxLength={128} /></label>
      <label className="field">新密码<input type="password" autoComplete="new-password" required maxLength={128} value={password} onChange={e => setPassword(e.target.value)} /></label>
      <label className="field">确认新密码<input type="password" autoComplete="new-password" required value={confirmation} onChange={e => setConfirmation(e.target.value)} maxLength={128} /></label>
      <button className="primary-button" disabled={busy} type="submit">{busy ? '正在更新…' : '更新并重新登录'}</button>
    </form>
  </>;
}
