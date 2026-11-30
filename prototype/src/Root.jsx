import { useCallback, useEffect, useState } from 'react';
import { ArrowCounterClockwise } from '@phosphor-icons/react';
import { App } from './App.jsx';
import { api } from './api.js';
import { AuthPage } from './components/AuthPage.jsx';
import { PublicShare } from './components/PublicShare.jsx';
import { Dialog } from './components/Dialog.jsx';
import { applyDocumentTheme, clearLastThemeHint } from './useTheme.js';
import './auth.css';

const demo = new URLSearchParams(location.search).get('demo') === '1';
export function Root() {
  const [urlParams, setUrlParams] = useState(() => new URLSearchParams(location.search));
  const share = urlParams.get('share');
  const pendingInvite = urlParams.get('invite') || urlParams.get('token') || '';
  const pendingRecovery = urlParams.get('recover') || '';
  const [dismissedLinkNotice, setDismissedLinkNotice] = useState(false);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const response = await api.request('/api/auth/session');
      api.setCsrfToken(response.csrfToken);
      if (response.user) {
        applyDocumentTheme(response.user.theme || 'light');
      } else {
        clearLastThemeHint();
        applyDocumentTheme('light');
      }
      setSession(response);
    } catch (failure) { setError(failure.message); }
  }, []);

  useEffect(() => {
    if (demo || share) return;
    load();
    const expired = () => { setSession(current => current ? { ...current, user: null } : null); load(); };
    window.addEventListener('workspace:auth-expired', expired);
    return () => window.removeEventListener('workspace:auth-expired', expired);
  }, [load, share]);

  function clearAuthQuery() {
    const kept = new URLSearchParams();
    for (const key of ['site', 'settings']) if (urlParams.get(key)) kept.set(key, urlParams.get(key));
    history.replaceState({}, '', `${location.pathname}${kept.size ? `?${kept}` : ''}`);
    setUrlParams(kept);
  }

  function authenticated(user, csrfToken) {
    if (csrfToken) api.setCsrfToken(csrfToken);
    if (!user) { load(); return; }
    applyDocumentTheme(user.theme || 'light');
    clearAuthQuery();
    setSession(current => ({ ...current, setupRequired: false, user }));
  }

  const updateUser = useCallback(nextUser => {
    if (!nextUser) return;
    setSession(current => (current ? { ...current, user: nextUser } : current));
  }, []);

  async function logoutAndContinueLink() {
    await api.request('/api/auth/logout', { method: 'POST', body: {} });
    setDismissedLinkNotice(false);
    await load();
  }

  if (share) return <PublicShare token={share} />;
  if (demo) return <App demo user={{ name: '林知夏', email: 'demo@example.com', isAdmin: false }} />;
  if (error || !session) return <main className="connection-state"><img className="brand-mark" src="/assets/workspace-mark.svg" alt="" /><h1>{error ? '暂时无法连接工作台' : '正在打开你的工作台'}</h1><p>{error || '正在检查会话和服务状态…'}</p>{error && <><button className="primary-button" onClick={load}><ArrowCounterClockwise size={18} />重新连接</button><a className="text-button" href="/?demo=1">查看独立演示</a></>}</main>;
  if (!session.user) {
    return <AuthPage
      session={session}
      register={urlParams.get('register') === '1'}
      invite={pendingInvite}
      recovery={pendingRecovery}
      onAuthenticated={authenticated}
      onRetry={load}
    />;
  }

  const showLoggedInLinkDialog = !dismissedLinkNotice && Boolean(pendingInvite || pendingRecovery);
  return <>
    <App key={session.user.id} user={session.user} onUserUpdate={updateUser} onLogout={async () => { await api.request('/api/auth/logout', { method: 'POST', body: {} }); clearLastThemeHint(); applyDocumentTheme('light'); await load(); }} />
    {showLoggedInLinkDialog && (
      <Dialog title={pendingInvite ? '检测到邀请注册链接' : '检测到密码恢复链接'} onClose={() => { setDismissedLinkNotice(true); clearAuthQuery(); }}>
        <div className="confirm-body">
          <p>当前浏览器已登录账号 <strong>{session.user.name}</strong>（{session.user.email}）。</p>
          <p style={{ marginTop: 8 }}>{pendingInvite ? '如需使用该邀请码注册新账号，请先退出当前账号；也可忽略并继续使用当前工作台。' : '如需使用该恢复链接重置密码，请先退出当前账号。'}</p>
          <div className="settings-actions" style={{ marginTop: 16 }}>
            <button type="button" className="secondary-button" onClick={() => { setDismissedLinkNotice(true); clearAuthQuery(); }}>继续使用当前账号</button>
            <button type="button" className="primary-button" onClick={logoutAndContinueLink}>{pendingInvite ? '退出并前往邀请注册' : '退出并重置密码'}</button>
          </div>
        </div>
      </Dialog>
    )}
  </>;
}
