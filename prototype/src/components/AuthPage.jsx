import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle, LockKey, WarningCircle } from '@phosphor-icons/react';
import { api } from '../api.js';

function parseInviteToken(value) {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (/^[\w-]{8,200}$/.test(trimmed)) return trimmed;
  try {
    const link = new URL(trimmed, location.origin);
    if (!['http:', 'https:'].includes(link.protocol)) return '';
    const candidate = (link.searchParams.get('invite') || link.searchParams.get('token') || '').trim();
    return /^[\w-]{8,200}$/.test(candidate) ? candidate : '';
  } catch { return ''; }
}

export function AuthPage({ session, register, invite, recovery, onAuthenticated, onRetry }) {
  const isSetup = session.setupRequired;
  const [mode, setMode] = useState(() => (register || invite) ? 'register' : 'login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [inviteInput, setInviteInput] = useState(invite || '');
  const [inviteState, setInviteState] = useState({ status: 'idle', info: null, message: '' });

  const joining = !recovery && !isSetup && mode === 'register';
  const creating = isSetup || joining || Boolean(recovery);
  const resolvedToken = joining ? parseInviteToken(invite || inviteInput) : '';

  useEffect(() => {
    if (invite) {
      setMode('register');
      setInviteInput(invite);
    }
  }, [invite]);

  // 自动核验邀请码有效性并回填绑定邮箱
  useEffect(() => {
    if (!joining) { setInviteState({ status: 'idle', info: null, message: '' }); return undefined; }
    if (!resolvedToken) {
      setInviteState(inviteInput.trim() ? { status: 'invalid', info: null, message: '邀请码或邀请链接格式不正确，请检查是否完整粘贴。' } : { status: 'idle', info: null, message: '' });
      return undefined;
    }
    let cancelled = false;
    setInviteState({ status: 'checking', info: null, message: '' });
    const timer = setTimeout(async () => {
      try {
        const info = await api.request(`/api/auth/invites/${encodeURIComponent(resolvedToken)}`);
        if (cancelled) return;
        setInviteState({ status: 'valid', info, message: '' });
        if (info.email) setEmail(info.email);
      } catch (failure) {
        if (cancelled) return;
        setInviteState({ status: 'invalid', info: null, message: failure.message || '邀请码无效或已过期' });
      }
    }, invite ? 0 : 280);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [joining, resolvedToken, inviteInput, invite]);

  const title = recovery ? '设置新的登录密码' : isSetup ? '创建你的私人网站空间' : joining ? '通过邀请码注册账号' : '欢迎回到你的工作台';
  const boundEmail = joining && inviteState.status === 'valid' ? (inviteState.info?.email || '') : '';

  function switchMode(next) {
    setMode(next);
    setError('');
    setPassword('');
    setConfirmation('');
    const nextUrl = next === 'register' ? '/?register=1' : '/';
    history.replaceState({}, '', nextUrl);
  }

  async function submit(event) {
    event.preventDefault(); setError('');
    if (creating && password !== confirmation) { setError('两次输入的密码不一致'); return; }
    if (joining && !resolvedToken) { setError('请填写管理员提供的邀请码，或粘贴完整邀请链接。'); return; }
    if (joining && inviteState.status === 'invalid') { setError(inviteState.message || '当前邀请码不可用'); return; }
    setBusy(true);
    try {
      const endpoint = recovery ? 'recover' : isSetup ? 'setup' : joining ? 'register' : 'login';
      const body = recovery
        ? { token: recovery, password }
        : {
          email: boundEmail || email,
          password,
          ...(creating ? { name } : {}),
          ...(isSetup ? { setupToken } : {}),
          ...(joining ? { token: resolvedToken } : {}),
        };
      const response = await api.request(`/api/auth/${endpoint}`, { method: 'POST', body });
      setPassword(''); setConfirmation('');
      if (recovery && !response.user) { location.assign('/'); return; }
      onAuthenticated(response.user, response.csrfToken);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <main className="auth-page"><div className="auth-brand"><img className="brand-mark" src="/assets/workspace-mark.svg" alt="" />网站工作台</div>
    <section className="auth-layout"><div className="auth-introduction"><span className="eyebrow">YOUR PERSONAL WEB WORKSPACE</span><h1>把网站留下，<br />也把用途记住。</h1><p>云端服务、本地项目、常用工具，<br />都收进你自己的空间。</p><div className="auth-benefits"><span>独立私人空间</span><span>站内通信箱分享</span><span>浏览器快速收藏</span></div><a className="text-button" href="/?demo=1">先看看交互演示 <ArrowRight size={17} /></a></div>
      <form className="auth-form" onSubmit={submit}><div className="auth-form-icon"><LockKey size={25} /></div><h2>{title}</h2>
        {!recovery && !isSetup && (
          <div className="segmented-tabs auth-mode-tabs" role="tablist" aria-label="登录或注册">
            <button type="button" role="tab" aria-selected={!joining} className={!joining ? 'selected' : ''} onClick={() => switchMode('login')}>账号登录</button>
            <button type="button" role="tab" aria-selected={joining} className={joining ? 'selected' : ''} onClick={() => switchMode('register')}>邀请码注册</button>
          </div>
        )}
        <p>{recovery ? '恢复链接只能使用一次，修改后旧会话和设备凭证会失效。' : isSetup ? '首次使用，先创建管理员账号。其他用户可通过邀请码注册加入。' : joining ? '每个账户的数据完全独立，注册后为普通用户，可通过「通信箱」与其他成员互发网站。' : '登录后继续整理和访问自己的私有网站库。'}</p>
        {error && <div className="form-error" role="alert">{error}</div>}

        {joining && (
          <label className="field">邀请码或邀请链接
            <input
              value={inviteInput}
              onChange={e => setInviteInput(e.target.value)}
              placeholder="粘贴邀请码，或粘贴完整注册链接"
              autoComplete="off"
              required
              maxLength={500}
              readOnly={Boolean(invite)}
            />
            {inviteState.status === 'checking' && <small>正在校验邀请码…</small>}
            {inviteState.status === 'valid' && (
              <div className="invite-verify-box valid">
                <CheckCircle size={16} weight="fill" />
                <div>
                  <strong>邀请码有效</strong>
                  <span>
                    剩余可用 {inviteState.info.remainingUses} 次 · 有效至 {new Date(inviteState.info.expiresAt).toLocaleString('zh-CN')}
                    {inviteState.info.note ? ` · ${inviteState.info.note}` : ''}
                  </span>
                </div>
              </div>
            )}
            {inviteState.status === 'invalid' && (
              <div className="invite-verify-box invalid" role="alert">
                <WarningCircle size={16} weight="fill" />
                <span>{inviteState.message}</span>
              </div>
            )}
            {inviteState.status === 'idle' && <small>请联系管理员在「设置 → 用户管理 → 邀请码管理」生成邀请码。</small>}
          </label>
        )}

        {!recovery && <>
          {creating && <label className="field">显示名称<input value={name} onChange={e => setName(e.target.value)} placeholder="如：林知夏" maxLength={60} autoComplete="name" required /></label>}
          <label className="field">邮箱
            <input
              type="email"
              value={boundEmail || email}
              onChange={e => setEmail(e.target.value)}
              autoComplete="username"
              required
              maxLength={254}
              readOnly={Boolean(boundEmail)}
            />
            {boundEmail && <small>此邀请码已绑定该邮箱，直接使用该邮箱完成注册。</small>}
          </label>
        </>}

        {isSetup && session.setupTokenRequired && <label className="field">服务器初始化码<input value={setupToken} onChange={e => setSetupToken(e.target.value)} autoComplete="off" required /><small>由服务器维护者在部署时生成。</small></label>}
        <label className="field">{recovery ? '新密码' : '登录密码'}<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete={creating ? 'new-password' : 'current-password'} minLength={creating ? 12 : undefined} maxLength={128} required />{creating && <small>至少 12 位，大写、小写、数字、符号至少包含三类。</small>}</label>
        {creating && <label className="field">确认密码<input type="password" value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="new-password" maxLength={128} required /></label>}
        <button className="primary-button full-width" disabled={busy || (joining && inviteState.status === 'invalid')} type="submit">{busy ? '正在验证…' : recovery ? '更新密码' : isSetup ? '创建并进入工作台' : joining ? '注册并进入工作台' : '登录工作台'}{!busy && <ArrowRight size={18} />}</button>
        <p className="auth-footnote">网站的账号说明与你的登录账号分开管理。第三方网站密码继续由独立密码管理器保存。</p>
        {!creating && <p className="auth-help">无法登录？请联系管理员生成一次性恢复链接或重置密码。</p>}
        {!creating && <a className="text-button auth-retry" href="/downloads/website-workspace-extension.zip">下载浏览器扩展</a>}
        <button className="text-button auth-retry" type="button" onClick={onRetry}>重新检查服务状态</button>
      </form>
    </section><footer className="auth-page-footer">你的收藏，你的空间。</footer>
  </main>;
}
