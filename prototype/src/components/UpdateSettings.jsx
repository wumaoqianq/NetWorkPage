import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowClockwise, CheckCircle, RocketLaunch, ShieldCheck } from '@phosphor-icons/react';
import { api } from '../api.js';
import { Dialog } from './Dialog.jsx';

const stages = {
  verified: '发布包已验证', maintenance_on: '维护中', backed_up: '已备份',
  backup_verified: '备份已试恢复', migrating: '正在迁移', migrated: '迁移完成',
  switched: '正在验证新版', complete: '升级完成', failed: '升级失败',
  rollback_restored: '已恢复备份，正在检查旧版', rolled_back: '已回退到旧版',
  rollback_failed: '回退未完成，需要管理员处理',
};

function releaseLink(repo, tag) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^v?[0-9]+\.[0-9]+\.[0-9]+(?:-[\w.-]+)?$/.test(tag)) return null;
  return `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
}

export function UpdateSettings() {
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState('');
  const [confirming, setConfirming] = useState(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [operationError, setOperationError] = useState('');
  const [reloadRequired, setReloadRequired] = useState('');
  const loadedVersionRef = useRef('');
  const sawApplyingRef = useRef(false);
  const reloadScheduledRef = useRef(false);
  const closeConfirmation = useCallback(() => {
    setConfirming(null); setPassword(''); setConfirmation(''); setOperationError('');
  }, []);
  const refresh = useCallback(async () => {
    try {
      const data = await api.request('/api/update/status');
      if (data?.currentVersion && data.currentVersion !== 'unknown') {
        if (!loadedVersionRef.current) {
          loadedVersionRef.current = data.currentVersion;
        } else if (loadedVersionRef.current !== data.currentVersion) {
          setReloadRequired(data.currentVersion);
        }
      }
      if (data?.job?.phase === 'applying') sawApplyingRef.current = true;
      if (sawApplyingRef.current && data?.job?.phase === 'complete') {
        setReloadRequired(data.currentVersion || data.job.version || 'latest');
      }
      setState({ data });
    } catch (error) {
      setState(previous => ({ data: previous.data, error: error.message }));
    }
  }, []);
  useEffect(() => {
    if (!reloadRequired || reloadScheduledRef.current) return;
    reloadScheduledRef.current = true;
    const timer = setTimeout(() => { window.location.reload(); }, 2000);
    return () => clearTimeout(timer);
  }, [reloadRequired]);
  useEffect(() => {
    void refresh();
    let pending = false;
    const timer = setInterval(async () => {
      if (pending) return;
      pending = true;
      try { await refresh(); } finally { pending = false; }
    }, 2500);
    return () => clearInterval(timer);
  }, [refresh]);

  const data = state.data;
  const latest = data?.available;
  const link = latest && !data?.testEnvironment && releaseLink(data.repo, latest.tag);
  const last = data?.lastUpgrade;
  const job = data?.job;
  const running = ['queued', 'checking', 'applying'].includes(job?.phase);
  const prepared = job?.phase === 'ready' && job.version === latest?.version && job.current === data.currentVersion
    && Date.now() / 1000 - job.at < 1800;
  const activity = {
    queued: '已受理，等待更新服务启动',
    checking: '步骤 1/2：正在下载并验证签名',
    ready: '步骤 1/2 已通过：签名与安装包预检完成',
    applying: '步骤 2/2：正在备份、安装并验证新版',
    complete: '在线升级已完成',
    failed: '操作未完成',
  };
  const availability = {
    update: `发现新版本 ${latest?.version || ''}`,
    current: '当前轨道已是最新版本',
    unavailable: '暂时无法连接 GitHub，收藏和同步不受影响。',
  };

  async function perform(action) {
    if (busy) return;
    setBusy(action); setOperationError('');
    try {
      if (action === 'check') await api.request('/api/update/check', { method: 'POST' });
      else {
        const version = action === 'apply' ? confirming : latest.version;
        await api.request('/api/update/request', { method: 'POST', body: {
          action, version, ...(action === 'apply' ? { password, confirmation } : {}),
        } });
        setState(previous => ({
          data: {
            ...previous.data,
            job: { phase: 'queued', version, message: action === 'apply' ? '已提交在线升级请求，正在准备安装…' : '已提交安全预检请求，正在连接下载源…' },
          },
        }));
      }
        if (action === 'apply') {
          sawApplyingRef.current = true;
          closeConfirmation();
        }
    } catch (error) {
      setOperationError(error.message);
    } finally {
      await refresh(); setBusy('');
    }
  }

  const step1Done = Boolean(latest);
  const step2Active = job?.phase === 'checking' || (job?.phase === 'queued' && !prepared);
  const step2Done = prepared || job?.phase === 'applying' || job?.phase === 'complete';
  const step3Active = job?.phase === 'applying';
  const step3Done = job?.phase === 'complete';

  return <section className="detail-section" aria-busy={Boolean(state.loading)}>
    {state.loading && <p role="status" className="muted">正在读取更新状态…</p>}
    {state.error && <p role="alert" className="form-error">{running ? '服务正在重启切换新版本，稍后会自动恢复连接…' : state.error} <button type="button" className="text-button" onClick={refresh}>重新读取</button></p>}
    {operationError && !confirming && <p role="alert" className="form-error">{operationError}</p>}
    {data && <>
      {data.testEnvironment && <p className="info-banner">本地升级测试环境 · 使用本机签名测试包和独立测试数据。</p>}
      <div className="update-version-row">
        <div><small>当前版本</small><strong>{data.currentVersion === 'unknown' ? '开发环境' : data.currentVersion}</strong></div>
        <div><small>发布轨道</small><strong>{data.track === 'prerelease' ? '预发布' : '稳定版'}</strong></div>
        <div><small>可用更新</small><strong>{latest?.version || '—'}</strong></div>
      </div>
      <p role="status">{availability[data.upstream] || '暂无可用的检查记录'}</p>
      <ol className="update-steps" aria-label="更新流程">
        <li className={step1Done ? 'is-done' : ''}><strong>1. 检查版本</strong><small>{latest ? `已发现新版本 ${latest.version}` : '获取当前发布轨道的可用版本'}</small></li>
        <li className={step2Done ? 'is-done' : step2Active ? 'is-active' : ''}><strong>2. 安全预检</strong><small>{prepared ? '安装包已通过 Ed25519 签名与哈希验证' : '下载并校验安装包签名（直连慢时自动切加速镜像）'}</small></li>
        <li className={step3Done ? 'is-done' : step3Active ? 'is-active' : ''}><strong>3. 备份与安装</strong><small>输入版本号与管理员密码确认后自动备份、迁移并安装</small></li>
        <li className={step3Done ? 'is-done' : ''}><strong>4. 健康检查</strong><small>新版启动验证通过后恢复业务，异常自动回退旧版</small></li>
      </ol>
      {data.lastCheck && <p className="small-text muted">上次检查：{new Date(data.lastCheck).toLocaleString('zh-CN')}</p>}
      {link && <p><a href={link} target="_blank" rel="noreferrer">查看 GitHub 发布说明</a></p>}
      {data.maintenance && <p role="status" className="info-banner">工作台正在升级维护，扩展收藏会安全保留在本地队列。</p>}
      {reloadRequired && (
        <div className="extension-autopair-box" role="status">
          <div>
            <strong><CheckCircle size={16} /> 系统已升级至 v{reloadRequired}，正在刷新加载新版界面…</strong>
            <p className="muted small-text">页面即将自动重新加载以启用新功能；如未自动刷新，请点击右侧按钮。</p>
          </div>
          <button type="button" className="primary-button small-btn" onClick={() => window.location.reload()}>
            <ArrowClockwise size={15} />立即刷新页面
          </button>
        </div>
      )}
      {job?.phase && (
        <div className={`update-progress update-progress-${job.phase}`} role="status">
          <div className="update-progress-head">
            <strong>{activity[job.phase]}</strong>
            {job.version && <span className="mail-chip info">v{job.version}</span>}
          </div>
          {job.message && <p className="small-text">{job.message}</p>}
        </div>
      )}
      {last?.stage && <p className="small-text muted">最近升级记录：{stages[last.stage] || '请查看服务器记录'}{last.target && `（目标 ${last.target}）`}</p>}
      {last?.cleanup && ((last.cleanup.removedReleases?.length || 0) > 0 || (last.cleanup.removedTemp || 0) > 0) && (
        <p className="small-text muted">
          升级现场清理：已移除 {last.cleanup.removedReleases?.length || 0} 个旧版本、{last.cleanup.removedTemp || 0} 处临时文件
          {last.cleanup.reclaimedBytes >= 1024 * 1024 ? `（释放 ${(last.cleanup.reclaimedBytes / (1024 * 1024)).toFixed(1)} MB）` : ''}
        </p>
      )}
      {last?.timerFailures?.length > 0 && <p role="alert" className="form-error">部分定时任务未恢复，请检查服务器升级日志。</p>}

      <div className="settings-actions" style={{ marginTop: 14 }}>
        <button type="button" className="secondary-button" onClick={() => perform('check')} disabled={Boolean(busy || running || data.currentVersion === 'unknown')}>
          <ArrowClockwise size={16} />{busy === 'check' ? '正在检查…' : '检查更新'}
        </button>
        {data.canApply && latest && !data.maintenance && <>
          <button
            type="button"
            className={prepared ? 'secondary-button' : 'primary-button'}
            disabled={Boolean(busy || running)}
            onClick={() => perform('precheck')}
          >
            {prepared ? <CheckCircle size={16} /> : <ShieldCheck size={16} />}
            {busy === 'precheck' || job?.phase === 'checking' ? '正在下载并验签…' : prepared ? '1. 预检已通过（重新预检）' : '1. 安全预检（下载验签）'}
          </button>
          <button
            type="button"
            className={prepared ? 'primary-button' : 'secondary-button'}
            disabled={Boolean(busy || running || !prepared)}
            title={prepared ? `立即升级至 ${latest.version}` : '请先点击左侧「1. 安全预检」完成安装包下载与签名校验'}
            onClick={() => { setConfirmation(latest.version); setConfirming(latest.version); }}
          >
            <RocketLaunch size={16} />
            {prepared ? `2. 执行在线升级（${latest.version}）` : '2. 执行在线升级（需先完成预检）'}
          </button>
        </>}
      </div>
      {data.canApply && latest && !prepared && !running && (
        <p className="small-text muted" style={{ marginTop: 6 }}>
          为保障线上数据零丢失，升级分两步执行：先点「1. 安全预检」完成安装包验签，通过后右侧「2. 执行在线升级」按钮立即解锁。
        </p>
      )}
      {!data.canApply && <p className="small-text muted">{data.deploymentReason || '此部署尚未启用网页安装服务。'}</p>}
      {data.testUrl && <p style={{ marginTop: 10 }}><a className="secondary-button" href={data.testUrl}>打开在线升级测试环境</a></p>}
    </>}
    {confirming && createPortal(<Dialog title={`确认在线升级至 v${confirming}`} onClose={closeConfirmation}>
      <form onSubmit={event => { event.preventDefault(); void perform('apply'); }}>
        <div className="confirm-body">
          <p style={{ marginBottom: 14 }}>升级期间会短暂暂停写入（约 15~30 秒）。系统会先完整备份并试恢复校验，再迁移并切换新版本；若健康检查失败将自动回退旧版。</p>
          <label className="field">确认目标版本号<input value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>
          <label className="field" style={{ marginBottom: 0 }}>当前管理员密码<input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} placeholder="输入管理员密码授权升级" /></label>
          {operationError && <p role="alert" className="form-error" style={{ marginTop: 12, marginBottom: 0 }}>{operationError}</p>}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={closeConfirmation}>取消</button>
          <button type="submit" className="primary-button" disabled={Boolean(busy || running || !prepared || confirmation !== confirming || !password)}>
            {busy === 'apply' ? '正在提交…' : `立即安装 v${confirming}`}
          </button>
        </footer>
      </form>
    </Dialog>, document.body)}
  </section>;
}
